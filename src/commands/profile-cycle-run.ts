import type { ChromeController } from "../window-system/chrome-controller.ts";
import { chromeSnapshotWithFrontmostWindow } from "../window-system/press-snapshot.ts";
import type { ChromeWindowsSnapshot } from "../window-system/press-snapshot.ts";
import { chromeGroupingProviderName } from "../grouping-provider/rules.ts";
import type {
  GroupingProvider,
  GroupingStep,
} from "../grouping-provider/rules.ts";
import { chromeWindowsFrom, planProfileMove } from "../profile-cycle/rules.ts";
import type {
  ChromeWindow,
  ChromeWindows,
  LastChromeWindow,
  ProfileCycleState,
  ProfileMove,
} from "../profile-cycle/rules.ts";
import {
  readLastChromeWindow,
  readProfileCycleState,
  recordLastChromeWindow,
  recordProfileCycleState,
} from "../profile-cycle/profile-cycle-state.ts";
import type { FocusStep, SlotMap } from "../slot/rules.ts";
import { titleText } from "../press/press-line.ts";
import type { FrontmostAfterPress } from "../press/press-line.ts";
import type { CycleMemoryPath } from "../shared/cycle-memory.ts";
import type { PressRecord } from "../shared/press-record.ts";
import type { LegacyPathRecord } from "../storage/rules.ts";

export type ProfileCycleOutcome =
  | {
      readonly ok: true;
      readonly line: string;
      readonly afterChrome?: ChromeWindowsSnapshot | undefined;
    }
  | {
      readonly ok: false;
      readonly observed: boolean;
      readonly empty?: boolean;
      readonly message: string;
    };

type Attempt =
  | {
      readonly kind: "raised";
      readonly move: ProfileMove;
      readonly step: { readonly after: string | null };
    }
  | { readonly kind: "vanished" }
  | {
      readonly kind: "failed";
      readonly observed: boolean;
      readonly empty?: boolean;
      readonly message: string;
    };

export type ChromeRead =
  | {
      readonly readable: true;
      readonly windows: ChromeWindows;
      readonly state: ProfileCycleState | undefined;
      readonly known: Readonly<Record<string, string>>;
    }
  | { readonly readable: false; readonly reason: string };

export async function readGroupingWindows(
  provider: GroupingProvider,
  stateFolder: CycleMemoryPath,
  slot: string,
  onLegacy?: LegacyPathRecord,
  initialChrome?: ChromeWindowsSnapshot,
): Promise<ChromeRead> {
  const fromSnapshot =
    initialChrome !== undefined && provider.name === chromeGroupingProviderName;
  const reading = fromSnapshot
    ? {
        readable: true as const,
        version: initialChrome.version,
        windows: initialChrome.windows,
      }
    : await provider.readWindows();
  if (!reading.readable) return reading;
  const groups = fromSnapshot
    ? initialChrome.profiles
    : provider.supports.listGroups
      ? await provider.listGroups()
      : null;
  const state = await readProfileCycleState(stateFolder, slot, onLegacy);
  const built = chromeWindowsFrom(
    reading.version,
    groups,
    reading.windows,
    state?.windowProfiles ?? {},
    provider.supports.windowGroup
      ? (entry) => provider.windowGroup(entry)
      : () => null,
  );
  return { readable: true, windows: built.windows, state, known: built.known };
}

export function withWindowProfile(
  known: Readonly<Record<string, string>>,
  opened: string | undefined,
  profile: string | null,
): Readonly<Record<string, string>> {
  return opened === undefined || profile === null
    ? known
    : { ...known, [opened]: profile };
}

export function recordProfileWindow(
  record: PressRecord,
  step: GroupingStep,
): void {
  if (step.done)
    record.event("press.opened-window", {
      window: step.opened ?? null,
      unrecorded: step.unrecorded ?? null,
    });
}

function landedOn(
  move: ProfileMove,
  reading: ChromeWindows,
  opened: string | undefined,
): readonly string[] {
  if (move.kind === "raise") return move.state.visited ?? [];
  const id =
    move.kind === "restore" ? reading.minimisedIds[move.index] : opened;
  return id === undefined ? [] : [id];
}

function unsupported(label: string, action: string): GroupingStep {
  return {
    observed: true,
    done: false,
    vanished: false,
    failure: `${label} does not support ${action}`,
  };
}

async function takeMove(
  provider: GroupingProvider,
  reading: ChromeWindows,
  move: ProfileMove,
  record: PressRecord,
): Promise<GroupingStep> {
  if (move.kind === "raise") {
    if (!provider.supports.raiseWindow)
      return unsupported(provider.label, "raising a window");
    return provider.raiseWindow(
      reading.ids[move.index] ?? "",
      move.title,
      move.profile,
    );
  }
  if (move.kind === "restore") {
    const id = reading.minimisedIds[move.index] ?? "";
    if (provider.restoreWindow !== undefined)
      return provider.restoreWindow(id, move.title);
    if (!provider.supports.raiseWindow)
      return unsupported(provider.label, "raising a window");
    return provider.raiseWindow(id, move.title, move.profile);
  }
  if (!provider.supports.openWindow)
    return unsupported(provider.label, "opening a window");
  const step = await provider.openWindow(move.profile);
  recordProfileWindow(record, step);
  return step;
}

async function planAndRaise(
  provider: GroupingProvider,
  stateFolder: CycleMemoryPath,
  slot: string,
  record: PressRecord,
  onLegacy?: LegacyPathRecord,
  initialChrome?: ChromeWindowsSnapshot,
): Promise<Attempt> {
  const read = await readGroupingWindows(
    provider,
    stateFolder,
    slot,
    onLegacy,
    initialChrome,
  );
  if (!read.readable)
    return { kind: "failed", observed: true, message: read.reason };
  const reading = read.windows;
  const now = Date.now();
  const move = planProfileMove(
    reading,
    read.state,
    now,
    provider.supports.openWindow,
  );
  record.event("press.profile", {
    chromeVersion: reading.version,
    windows: reading.titles.length,
    windowsOnOtherSpaces: reading.otherSpaces,
    ambiguousWindows: reading.ambiguous,
    profiles: reading.profiles === null ? null : reading.profiles.length,
    move: move?.kind ?? null,
    profile: move?.profile ?? null,
    windowsInProfile: move?.kind === "raise" ? move.windowsInProfile : 0,
    presses: move?.state.presses ?? null,
  });
  if (move === undefined)
    return {
      kind: "failed",
      observed: true,
      empty: reading.minimised.length === 0,
      message: `${provider.app} has no standard window to cycle`,
    };
  const step = await takeMove(provider, reading, move, record);
  if (step.done) {
    const visited = landedOn(move, reading, step.opened);
    const landed = visited.at(-1);
    return {
      kind: "raised",
      move: {
        ...move,
        state: {
          ...move.state,
          visited,
          ...(landed === undefined ? {} : { landed }),
          windowProfiles: withWindowProfile(
            read.known,
            step.opened,
            move.profile,
          ),
        },
      },
      step,
    };
  }
  return move.kind !== "open-profile" && step.observed && step.vanished
    ? { kind: "vanished" }
    : { kind: "failed", observed: step.observed, message: step.failure };
}

export async function cycleProfiles(
  provider: GroupingProvider,
  stateFolder: CycleMemoryPath,
  slot: string,
  record: PressRecord,
  onLegacy?: LegacyPathRecord,
  initialChrome?: ChromeWindowsSnapshot,
): Promise<ProfileCycleOutcome> {
  const first = await planAndRaise(
    provider,
    stateFolder,
    slot,
    record,
    onLegacy,
    initialChrome,
  );
  const done =
    first.kind === "vanished"
      ? await planAndRaise(provider, stateFolder, slot, record, onLegacy)
      : first;
  if (done.kind === "vanished")
    return {
      ok: false,
      observed: true,
      message: `the chosen ${provider.label} window closed or changed twice in a row`,
    };
  if (done.kind === "failed")
    return {
      ok: false,
      observed: done.observed,
      empty: done.empty === true,
      message: done.message,
    };
  const { move, step } = done;
  await recordProfileCycleState(stateFolder, slot, move.state, onLegacy);
  const profile = titleText(move.profile ?? "no profile");
  const landedId = move.state.landed;
  const afterChrome =
    initialChrome !== undefined &&
    first.kind === "raised" &&
    landedId !== undefined &&
    move.kind !== "open-profile"
      ? chromeSnapshotWithFrontmostWindow(
          initialChrome,
          landedId,
          move.kind === "restore",
        )
      : undefined;
  return {
    ok: true,
    line: `${provider.label}, ${profile} (${move.kind === "raise" ? `${String(move.windowsInProfile)} windows` : move.kind === "restore" ? "restored" : "new window"}): ${titleText(step.after)}`,
    afterChrome,
  };
}

export async function startProfileCycle(
  provider: GroupingProvider,
  stateFolder: CycleMemoryPath,
  slot: string,
  record: PressRecord,
  onLegacy?: LegacyPathRecord,
  initialChrome?: ChromeWindowsSnapshot,
): Promise<void> {
  const read = await readGroupingWindows(
    provider,
    stateFolder,
    slot,
    onLegacy,
    initialChrome,
  );
  const front =
    read.readable && read.windows.titles.length > 0
      ? (read.windows.groups[0] ?? null)
      : ((await readProfileCycleState(stateFolder, slot, onLegacy))?.profile ??
        null);
  record.event("press.profile", { move: "restart", profile: front });
  const landed = read.readable ? read.windows.ids[0] : undefined;
  await recordProfileCycleState(
    stateFolder,
    slot,
    {
      profile: front,
      presses: 1,
      at: Date.now(),
      visited: landed === undefined ? [] : [landed],
      ...(landed === undefined ? {} : { landed }),
      ...(read.readable ? { windowProfiles: read.known } : {}),
    },
    onLegacy,
  );
}

function isOtherSpace(window: ChromeWindow): boolean {
  return window.seenTitle === null && !window.ambiguous;
}

function titleMatches(window: ChromeWindow, title: string): boolean {
  return (
    window.seenTitle === title ||
    (window.title.length > 0 &&
      title.startsWith(`${window.title} - Google Chrome`))
  );
}

function matchRecordedWindow(
  showing: readonly ChromeWindow[],
  recorded: LastChromeWindow,
  landed: string | undefined,
): ChromeWindow | undefined {
  const byBounds =
    recorded.bounds !== null && recorded.bounds.length > 0
      ? showing.filter((entry) => entry.bounds === recorded.bounds)
      : [];
  if (byBounds.length === 1) return byBounds[0];
  const pool = byBounds.length > 1 ? byBounds : showing;
  if (recorded.title !== null && recorded.title.length > 0) {
    const byTitle = pool.filter((entry) =>
      titleMatches(entry, recorded.title ?? ""),
    );
    if (byTitle.length === 1) return byTitle[0];
  }
  if (byBounds.length > 1 && landed !== undefined) {
    const byLanded = byBounds.filter((entry) => entry.id === landed);
    if (byLanded.length === 1) return byLanded[0];
  }
  return undefined;
}

const chromeApp = "Google Chrome";

export async function recordChromeSlotWindow(
  frontmost: string,
  steps: readonly FocusStep[],
  map: SlotMap,
  last: LastChromeWindow,
  profileMemoryFolder: CycleMemoryPath,
  memoryFolder: CycleMemoryPath,
  record: PressRecord,
  onLegacy?: LegacyPathRecord,
): Promise<void> {
  if (frontmost !== chromeApp) return;
  const leavesChrome = steps.some(
    (step) =>
      step.kind === "restore-finder" ||
      (step.kind === "activate" && step.app !== chromeApp),
  );
  if (!leavesChrome) return;
  for (const [slotId, slot] of map.slots)
    if (slot.apps.includes(chromeApp))
      try {
        await recordLastChromeWindow(
          slot.grouping === chromeGroupingProviderName
            ? profileMemoryFolder
            : memoryFolder,
          slotId,
          last,
          onLegacy,
        );
      } catch (error) {
        record.event("press.return-record-failed", {
          slot: slotId,
          reason: error instanceof Error ? error.message : String(error),
        });
      }
}

function pickReturnWindow(
  showing: readonly ChromeWindow[],
  recorded: LastChromeWindow | undefined,
  state: ProfileCycleState | undefined,
): ChromeWindow | undefined {
  const first = showing[0];
  if (first === undefined || recorded === undefined) return first;
  const matched = matchRecordedWindow(showing, recorded, state?.landed);
  return matched !== undefined && isOtherSpace(matched) ? matched : first;
}

export type LastWindowOutcome =
  | {
      readonly raised: true;
      readonly front: FrontmostAfterPress | undefined;
      readonly afterChrome: ChromeWindowsSnapshot | undefined;
    }
  | { readonly raised: false };

function lastWindowOutcome(
  window: ChromeWindow,
  after: string | null,
  grouped: boolean,
  known: Readonly<Record<string, string>> | undefined,
  snapshot: ChromeWindowsSnapshot | undefined,
): LastWindowOutcome {
  const stale =
    (isOtherSpace(window) && known?.[window.id] === undefined) ||
    window.ambiguous;
  const front =
    grouped && !stale
      ? { name: chromeApp, window: window.seenTitle ?? after ?? window.title }
      : undefined;
  const afterChrome =
    snapshot === undefined || stale
      ? undefined
      : chromeSnapshotWithFrontmostWindow(snapshot, window.id, false);
  return { raised: true, front, afterChrome };
}

export async function raiseLastWindow(
  chrome: ChromeController,
  record: PressRecord,
  place?: {
    readonly folder: CycleMemoryPath;
    readonly slot: string;
    readonly grouping: string | undefined;
    readonly memoryFolder: CycleMemoryPath;
    readonly onLegacy?: LegacyPathRecord;
  },
  initialChrome?: ChromeWindowsSnapshot,
): Promise<LastWindowOutcome> {
  const reading = initialChrome
    ? { readable: true as const, windows: initialChrome.windows }
    : await chrome.readWindows();
  const showing = reading.readable
    ? reading.windows.filter((entry) => !entry.minimised)
    : [];
  const grouped = place?.grouping === chromeGroupingProviderName;
  const state =
    place !== undefined && grouped
      ? await readProfileCycleState(place.folder, place.slot, place.onLegacy)
      : undefined;
  const recorded =
    place === undefined
      ? undefined
      : await readLastChromeWindow(
          grouped ? place.folder : place.memoryFolder,
          place.slot,
          place.onLegacy,
        );
  const window = pickReturnWindow(showing, recorded, state);
  if (window === undefined) return { raised: false };
  const step = await chrome.raiseWindow(window.id, window.title);
  record.event("press.return", {
    raised: step.done,
    onOtherSpace: isOtherSpace(window),
    fromRecordedWindow: window !== showing[0],
  });
  return step.done
    ? lastWindowOutcome(
        window,
        step.after,
        grouped,
        state?.windowProfiles,
        initialChrome,
      )
    : { raised: false };
}
