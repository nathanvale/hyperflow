import type { ChromeController, ChromeStep } from "./chrome-controller.ts";
import {
  chromeWindowsFrom,
  planProfileMove,
  titleProfile,
} from "./profile-cycle.ts";
import type { ChromeWindows, ProfileCycleState } from "./profile-cycle.ts";
import type { ProfileMove } from "./profile-cycle.ts";
import {
  readProfileCycleState,
  recordProfileCycleState,
} from "./profile-cycle-state.ts";
import { titleText } from "./press-line.ts";
import type { PressRecord } from "./press-record.ts";

export type ProfileCycleOutcome =
  | { readonly ok: true; readonly line: string }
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

export async function readChrome(
  chrome: ChromeController,
  stateFolder: string,
  slot: string,
): Promise<ChromeRead> {
  const reading = await chrome.readWindows();
  if (!reading.readable) return reading;
  const state = await readProfileCycleState(stateFolder, slot);
  const built = chromeWindowsFrom(
    reading.version,
    reading.profiles,
    reading.windows,
    state?.windowProfiles ?? {},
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
  step: ChromeStep,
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

async function takeMove(
  chrome: ChromeController,
  reading: ChromeWindows,
  move: ProfileMove,
  record: PressRecord,
): Promise<ChromeStep> {
  if (move.kind === "raise")
    return chrome.raiseWindow(reading.ids[move.index] ?? "", move.title);
  if (move.kind === "restore")
    return chrome.restoreWindow(
      reading.minimisedIds[move.index] ?? "",
      move.title,
    );
  const step = await chrome.openProfile(move.profile);
  recordProfileWindow(record, step);
  return step;
}

async function planAndRaise(
  chrome: ChromeController,
  stateFolder: string,
  slot: string,
  record: PressRecord,
): Promise<Attempt> {
  const read = await readChrome(chrome, stateFolder, slot);
  if (!read.readable)
    return { kind: "failed", observed: true, message: read.reason };
  const reading = read.windows;
  const now = Date.now();
  const move = planProfileMove(reading, read.state, now);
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
      message: "Google Chrome has no standard window to cycle",
    };
  const step = await takeMove(chrome, reading, move, record);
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
  chrome: ChromeController,
  stateFolder: string,
  slot: string,
  record: PressRecord,
): Promise<ProfileCycleOutcome> {
  const first = await planAndRaise(chrome, stateFolder, slot, record);
  const done =
    first.kind === "vanished"
      ? await planAndRaise(chrome, stateFolder, slot, record)
      : first;
  if (done.kind === "vanished")
    return {
      ok: false,
      observed: true,
      message: "the chosen Chrome window closed or changed twice in a row",
    };
  if (done.kind === "failed")
    return {
      ok: false,
      observed: done.observed,
      empty: done.empty === true,
      message: done.message,
    };
  const { move, step } = done;
  await recordProfileCycleState(stateFolder, slot, move.state);
  const profile = titleText(move.profile ?? "no profile");
  return {
    ok: true,
    line: `Chrome, ${profile} (${move.kind === "raise" ? `${String(move.windowsInProfile)} windows` : move.kind === "restore" ? "restored" : "new window"}): ${titleText(step.after)}`,
  };
}

export async function startProfileCycle(
  chrome: ChromeController,
  stateFolder: string,
  slot: string,
  record: PressRecord,
): Promise<void> {
  const read = await readChrome(chrome, stateFolder, slot);
  const front =
    read.readable && read.windows.titles.length > 0
      ? titleProfile(read.windows.titles[0] ?? "")
      : ((await readProfileCycleState(stateFolder, slot))?.profile ?? null);
  record.event("press.profile", { move: "restart", profile: front });
  const landed = read.readable ? read.windows.ids[0] : undefined;
  await recordProfileCycleState(stateFolder, slot, {
    profile: front,
    presses: 1,
    at: Date.now(),
    visited: landed === undefined ? [] : [landed],
    ...(landed === undefined ? {} : { landed }),
    ...(read.readable ? { windowProfiles: read.known } : {}),
  });
}

export async function raiseLastWindow(
  chrome: ChromeController,
  record: PressRecord,
): Promise<boolean> {
  const reading = await chrome.readWindows();
  const window = reading.readable
    ? reading.windows.find((entry) => !entry.minimised)
    : undefined;
  if (window === undefined) return false;
  const step = await chrome.raiseWindow(window.id, window.title);
  record.event("press.return", {
    raised: step.done,
    onOtherSpace: window.seenTitle === null && !window.ambiguous,
  });
  return step.done;
}
