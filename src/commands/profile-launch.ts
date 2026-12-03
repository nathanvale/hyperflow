import type {
  GroupingProvider,
  GroupingStep,
} from "../grouping-provider/rules.ts";
import type { ChromeWindows } from "../profile-cycle/rules.ts";
import {
  readGroupingWindows,
  recordProfileWindow,
  withWindowProfile,
} from "./profile-cycle-run.ts";
import type { ChromeRead } from "./profile-cycle-run.ts";
import {
  readProfileCycleState,
  recordProfileCycleState,
} from "../profile-cycle/profile-cycle-state.ts";
import { titleText } from "../press/press-line.ts";
import type { CycleMemoryPath } from "../shared/cycle-memory.ts";
import type { PressRecord } from "../shared/press-record.ts";
import type { LegacyPathRecord } from "../storage/rules.ts";

const launchWaitMilliseconds = 3_000;
const launchPollMilliseconds = 250;

export type ProfileLaunchOutcome =
  | { readonly ok: true; readonly line: string }
  | {
      readonly ok: false;
      readonly message: string;
      readonly missed?: boolean;
    };

async function windowsAfterLaunch(
  provider: GroupingProvider,
  stateFolder: CycleMemoryPath,
  slot: string,
  onLegacy?: LegacyPathRecord,
): Promise<ChromeRead> {
  const began = Date.now();
  for (;;) {
    const reading = await readGroupingWindows(
      provider,
      stateFolder,
      slot,
      onLegacy,
    );
    if (reading.readable && reading.windows.titles.length > 0) return reading;
    if (Date.now() - began >= launchWaitMilliseconds) return reading;
    await new Promise((resolve) => setTimeout(resolve, launchPollMilliseconds));
  }
}

type LaunchAction = "kept" | "raised" | "restored" | "opened" | "missed";

type BroughtForward = {
  readonly action: LaunchAction;
  readonly after: string | null;
  readonly opened?: string;
  readonly landed?: string | undefined;
};

function broughtBy(
  action: LaunchAction,
  step: GroupingStep,
  missed: BroughtForward,
  landed?: string,
): BroughtForward {
  if (!step.done) return missed;
  return step.opened === undefined
    ? { action, after: step.after, landed }
    : { action, after: step.after, opened: step.opened, landed: step.opened };
}

async function restoreHiddenWindow(
  provider: GroupingProvider,
  id: string,
  title: string,
  target: string,
  missed: BroughtForward,
): Promise<BroughtForward> {
  if (provider.restoreWindow !== undefined)
    return broughtBy(
      "restored",
      await provider.restoreWindow(id, title),
      missed,
      id,
    );
  if (!provider.supports.raiseWindow) return missed;
  return broughtBy(
    "restored",
    await provider.raiseWindow(id, title, target),
    missed,
    id,
  );
}

async function bringForward(
  provider: GroupingProvider,
  reading: ChromeWindows,
  target: string | null,
  record: PressRecord,
): Promise<BroughtForward> {
  const front = reading.titles[0] ?? null;
  const owners = reading.groups;
  if (target === null || owners[0] === target)
    return { action: "kept", after: front, landed: reading.ids[0] };
  const missed = { action: "missed" as const, after: front };
  const showing = owners.indexOf(target);
  if (showing >= 0) {
    if (!provider.supports.raiseWindow) return missed;
    const id = reading.ids[showing] ?? "";
    const step = await provider.raiseWindow(
      id,
      reading.titles[showing] ?? "",
      target,
    );
    return broughtBy("raised", step, missed, id);
  }
  const hidden = reading.minimisedGroups.indexOf(target);
  if (hidden >= 0)
    return restoreHiddenWindow(
      provider,
      reading.minimisedIds[hidden] ?? "",
      reading.minimised[hidden] ?? "",
      target,
      missed,
    );
  if (
    !provider.supports.openWindow ||
    reading.profiles?.includes(target) !== true
  )
    return missed;
  const opened = await provider.openWindow(target);
  recordProfileWindow(record, opened);
  return broughtBy("opened", opened, missed);
}

export async function profileLaunch(
  provider: GroupingProvider,
  stateFolder: CycleMemoryPath,
  slot: string,
  record: PressRecord,
  onLegacy?: LegacyPathRecord,
): Promise<ProfileLaunchOutcome> {
  const read = await windowsAfterLaunch(provider, stateFolder, slot, onLegacy);
  if (!read.readable) return { ok: false, message: read.reason };
  const reading = read.windows;
  if (reading.titles.length === 0)
    return {
      ok: false,
      message: `${provider.label} launched, but no window appeared`,
    };
  const last =
    (await readProfileCycleState(stateFolder, slot, onLegacy))?.profile ?? null;
  const launchedProfile = reading.groups[0] ?? null;
  const target = launchedProfile ?? last ?? reading.profiles?.[0] ?? null;
  const moved = await bringForward(provider, reading, target, record);
  record.event("press.launch", {
    lastProfile: last,
    target,
    launchedProfile,
    action: moved.action,
  });
  if (moved.action === "missed")
    return {
      ok: false,
      missed: true,
      message: `${provider.label} launched, but no window in ${titleText(target ?? "no profile")} could be brought to the front`,
    };
  const landed = moved.action === "kept" ? launchedProfile : target;
  await recordProfileCycleState(
    stateFolder,
    slot,
    {
      profile: landed,
      presses: 1,
      at: Date.now(),
      windowProfiles: withWindowProfile(read.known, moved.opened, target),
      ...(moved.landed === undefined ? {} : { landed: moved.landed }),
    },
    onLegacy,
  );
  return {
    ok: true,
    line: `${provider.label} launched, ${titleText(landed ?? "no profile")}: ${titleText(moved.after)}`,
  };
}
