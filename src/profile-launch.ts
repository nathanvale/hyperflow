import type { ChromeController } from "./chrome-controller.ts";
import { titleProfile } from "./profile-cycle.ts";
import type { ChromeWindows } from "./profile-cycle.ts";
import { readChrome } from "./profile-cycle-run.ts";
import type { ChromeRead } from "./profile-cycle-run.ts";
import {
  readProfileCycleState,
  recordProfileCycleState,
} from "./profile-cycle-state.ts";
import { titleText } from "./press-line.ts";
import type { PressRecord } from "./press-record.ts";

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

async function bringForward(
  chrome: ChromeController,
  reading: ChromeWindows,
  target: string | null,
): Promise<{ readonly action: LaunchAction; readonly after: string | null }> {
  const front = reading.titles[0] ?? null;
  const owners = reading.titles.map(titleProfile);
  if (target === null || owners[0] === target)
    return { action: "kept", after: front };
  const missed = { action: "missed" as const, after: front };
  const showing = owners.indexOf(target);
  if (showing >= 0) {
    const step = await chrome.raiseWindow(
      reading.ids[showing] ?? "",
      reading.titles[showing] ?? "",
    );
    return step.done ? { action: "raised", after: step.after } : missed;
  }
  const hidden = reading.minimised.map(titleProfile).indexOf(target);
  if (hidden >= 0) {
    const step = await chrome.restoreWindow(
      reading.minimisedIds[hidden] ?? "",
      reading.minimised[hidden] ?? "",
    );
    return step.done ? { action: "restored", after: step.after } : missed;
  }
  if (reading.profiles?.includes(target) !== true) return missed;
  const step = await chrome.openProfile(target);
  return step.done ? { action: "opened", after: step.after } : missed;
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
  const target = last ?? reading.profiles?.[0] ?? null;
  const launchedProfile = titleProfile(reading.titles[0] ?? "");
  const moved = await bringForward(chrome, reading, target);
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
    windowProfiles: read.known,
  });
  return {
    ok: true,
    line: `Chrome launched, ${titleText(landed ?? "no profile")}: ${titleText(moved.after)}`,
  };
}
