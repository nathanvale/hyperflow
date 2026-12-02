import type { ChromeController } from "./chrome-controller.ts";
import { planProfileMove, titleProfile } from "./profile-cycle.ts";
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
      readonly message: string;
    };

async function planAndRaise(
  chrome: ChromeController,
  stateFolder: string,
  slot: string,
  record: PressRecord,
): Promise<Attempt> {
  const reading = await chrome.readWindows();
  if (!reading.readable)
    return { kind: "failed", observed: true, message: reading.reason };
  const now = Date.now();
  const state = await readProfileCycleState(stateFolder, slot);
  const move = planProfileMove(reading, state, now);
  record.event("press.profile", {
    chromeVersion: reading.version,
    windows: reading.titles.length,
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
      message: "Google Chrome has no standard window to cycle",
    };
  const step =
    move.kind === "raise"
      ? await chrome.raiseWindow(move.title, move.index)
      : move.kind === "restore"
        ? await chrome.restoreWindow(move.title, move.index)
        : await chrome.openProfile(move.profile);
  if (step.done) return { kind: "raised", move, step };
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
    return { ok: false, observed: done.observed, message: done.message };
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
  const reading = await chrome.readWindows();
  const front =
    reading.readable && reading.titles.length > 0
      ? titleProfile(reading.titles[0] ?? "")
      : ((await readProfileCycleState(stateFolder, slot))?.profile ?? null);
  record.event("press.profile", { move: "restart", profile: front });
  await recordProfileCycleState(stateFolder, slot, {
    profile: front,
    presses: 1,
    at: Date.now(),
  });
}
