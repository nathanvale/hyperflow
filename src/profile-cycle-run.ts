import type { ChromeController } from "./chrome-controller.ts";
import { planProfileMove } from "./profile-cycle.ts";
import {
  readProfileCycleState,
  recordProfileCycleState,
} from "./profile-cycle-state.ts";
import { titleText } from "./press-line.ts";
import type { PressRecord } from "./press-record.ts";

const pressGapMilliseconds = 5_000;

export type ProfileCycleOutcome =
  | { readonly ok: true; readonly line: string }
  | {
      readonly ok: false;
      readonly observed: boolean;
      readonly unreadable: boolean;
      readonly message: string;
    };

export async function cycleProfiles(
  chrome: ChromeController,
  memoryFolder: string,
  slot: string,
  record: PressRecord,
): Promise<ProfileCycleOutcome> {
  const reading = await chrome.readWindows();
  if (!reading.readable)
    return {
      ok: false,
      observed: true,
      unreadable: false,
      message: reading.reason,
    };
  const now = Date.now();
  const memory = await readProfileCycleState(memoryFolder, slot);
  const move = planProfileMove(reading, memory, now, pressGapMilliseconds);
  record.event("press.profile", {
    chromeVersion: reading.version,
    profiles: reading.profiles === null ? null : reading.profiles.length,
    windows: reading.titles.length,
    move: move.kind,
    profile: move.kind === "unreadable" ? null : move.profile,
    windowsInProfile: move.kind === "raise" ? move.windowsInProfile : 0,
    presses: move.kind === "unreadable" ? null : move.memory.presses,
    reason: move.kind === "unreadable" ? move.reason : null,
  });
  if (move.kind === "unreadable")
    return {
      ok: false,
      observed: true,
      unreadable: true,
      message: `${move.reason} (Chrome ${reading.version ?? "version unknown"}).`,
    };
  const step =
    move.kind === "raise"
      ? await chrome.raiseWindow(move.title, move.index)
      : await chrome.openProfile(move.profile);
  if (!step.done)
    return {
      ok: false,
      observed: step.observed,
      unreadable: false,
      message: step.failure,
    };
  await recordProfileCycleState(memoryFolder, slot, move.memory);
  const profile = titleText(move.profile ?? "no profile");
  const windows =
    move.kind === "raise" ? ` (${String(move.windowsInProfile)} windows)` : "";
  return {
    ok: true,
    line: `Chrome, ${profile}${windows}: ${titleText(step.after)}`,
  };
}
