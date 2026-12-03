import type {
  ChromeController,
  ChromeStep,
} from "../window-system/chrome-controller.ts";
import { titleProfile } from "../profile-cycle/rules.ts";
import type { ChromeWindows } from "../profile-cycle/rules.ts";
import {
  readChrome,
  recordProfileWindow,
  withWindowProfile,
} from "./profile-cycle-run.ts";
import type { ChromeRead } from "./profile-cycle-run.ts";
import {
  readProfileCycleState,
  recordProfileCycleState,
} from "../profile-cycle/profile-cycle-state.ts";
import { titleText } from "../press/press-line.ts";
import type { PressRecord } from "../shared/press-record.ts";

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
  chrome: ChromeController,
  stateFolder: string,
  slot: string,
): Promise<ChromeRead> {
  const began = Date.now();
  for (;;) {
    const reading = await readChrome(chrome, stateFolder, slot);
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
  step: ChromeStep,
  missed: BroughtForward,
  landed?: string,
): BroughtForward {
  if (!step.done) return missed;
  return step.opened === undefined
    ? { action, after: step.after, landed }
    : { action, after: step.after, opened: step.opened, landed: step.opened };
}

async function bringForward(
  chrome: ChromeController,
  reading: ChromeWindows,
  target: string | null,
  record: PressRecord,
): Promise<BroughtForward> {
  const front = reading.titles[0] ?? null;
  const owners = reading.titles.map(titleProfile);
  if (target === null || owners[0] === target)
    return { action: "kept", after: front, landed: reading.ids[0] };
  const missed = { action: "missed" as const, after: front };
  const showing = owners.indexOf(target);
  if (showing >= 0) {
    const id = reading.ids[showing] ?? "";
    const step = await chrome.raiseWindow(id, reading.titles[showing] ?? "");
    return broughtBy("raised", step, missed, id);
  }
  const hidden = reading.minimised.map(titleProfile).indexOf(target);
  if (hidden >= 0) {
    const id = reading.minimisedIds[hidden] ?? "";
    const step = await chrome.restoreWindow(
      id,
      reading.minimised[hidden] ?? "",
    );
    return broughtBy("restored", step, missed, id);
  }
  if (reading.profiles?.includes(target) !== true) return missed;
  const opened = await chrome.openProfile(target);
  recordProfileWindow(record, opened);
  return broughtBy("opened", opened, missed);
}

export async function profileLaunch(
  chrome: ChromeController,
  stateFolder: string,
  slot: string,
  record: PressRecord,
): Promise<ProfileLaunchOutcome> {
  const read = await windowsAfterLaunch(chrome, stateFolder, slot);
  if (!read.readable) return { ok: false, message: read.reason };
  const reading = read.windows;
  if (reading.titles.length === 0)
    return { ok: false, message: "Chrome launched, but no window appeared" };
  const last =
    (await readProfileCycleState(stateFolder, slot))?.profile ?? null;
  const launchedProfile = titleProfile(reading.titles[0] ?? "");
  const target = launchedProfile ?? last ?? reading.profiles?.[0] ?? null;
  const moved = await bringForward(chrome, reading, target, record);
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
      message: `Chrome launched, but no window in ${titleText(target ?? "no profile")} could be brought to the front`,
    };
  const landed = moved.action === "kept" ? launchedProfile : target;
  await recordProfileCycleState(stateFolder, slot, {
    profile: landed,
    presses: 1,
    at: Date.now(),
    windowProfiles: withWindowProfile(read.known, moved.opened, target),
    ...(moved.landed === undefined ? {} : { landed: moved.landed }),
  });
  return {
    ok: true,
    line: `Chrome launched, ${titleText(landed ?? "no profile")}: ${titleText(moved.after)}`,
  };
}
