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
      readonly message: string;
    };

export async function cycleProfiles(
  chrome: ChromeController,
  stateFolder: string,
  slot: string,
  record: PressRecord,
): Promise<ProfileCycleOutcome> {
  const reading = await chrome.readWindows();
  if (!reading.readable)
    return { ok: false, observed: true, message: reading.reason };
  const now = Date.now();
  const state = await readProfileCycleState(stateFolder, slot);
  const move = planProfileMove(reading, state, now, pressGapMilliseconds);
  record.event("press.profile", {
    chromeVersion: reading.version,
    windows: reading.titles.length,
    profile: move?.profile ?? null,
    windowsInProfile: move?.windowsInProfile ?? 0,
    presses: move?.state.presses ?? null,
  });
  if (move === undefined)
    return {
      ok: false,
      observed: true,
      message: "Google Chrome has no standard window to cycle",
    };
  const step = await chrome.raiseWindow(move.title, move.index);
  if (!step.done)
    return { ok: false, observed: step.observed, message: step.failure };
  await recordProfileCycleState(stateFolder, slot, move.state);
  const profile = titleText(move.profile ?? "no profile");
  return {
    ok: true,
    line: `Chrome, ${profile} (${String(move.windowsInProfile)} windows): ${titleText(step.after)}`,
  };
}
