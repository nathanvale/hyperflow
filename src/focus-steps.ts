import { appController } from "./app-controller.ts";
import type { ProgramRun, WindowCycleOutcome } from "./app-controller.ts";
import { chromeController } from "./chrome-controller.ts";
import { pressLine } from "./press-line.ts";
import type { FrontmostAfterPress } from "./press-line.ts";
import type { PressRecord } from "./press-record.ts";
import { cycleProfiles, startProfileCycle } from "./profile-cycle-run.ts";
import type { FocusStep } from "./rules.ts";

export type FocusStepsOutcome = {
  readonly observed: boolean;
  readonly succeeded: boolean;
  readonly failure?: string | undefined;
  readonly cycle?: WindowCycleOutcome | undefined;
  readonly profileLine?: string | undefined;
  readonly front?: FrontmostAfterPress | undefined;
  readonly reopenedWithoutWindow?: boolean;
};

const reopenWaitMilliseconds = 1_500;
const standardWindow = "AXStandardWindow";
const reopenPollMilliseconds = 250;

type WindowSeen = FrontmostAfterPress & { readonly subrole: string | null };

async function windowAfterReopen(
  controller: ReturnType<typeof appController>,
): Promise<{
  readonly standard: WindowSeen | undefined;
  readonly other: WindowSeen | undefined;
}> {
  const began = Date.now();
  let other: WindowSeen | undefined;
  for (;;) {
    const reading = await controller.frontmostProcess();
    if (reading.readable && reading.window !== null) {
      const seen = {
        name: reading.name,
        window: reading.window,
        subrole: reading.windowSubrole,
      };
      if (reading.windowSubrole === standardWindow)
        return { standard: seen, other: undefined };
      other = seen;
    }
    if (Date.now() - began >= reopenWaitMilliseconds)
      return { standard: undefined, other };
    await new Promise((resolve) => setTimeout(resolve, reopenPollMilliseconds));
  }
}

export type ProfileCycleFolder = {
  readonly folder: string;
  readonly slot: string;
  readonly profiles: boolean;
};

function recordCycle(record: PressRecord, cycle: WindowCycleOutcome): void {
  record.event("press.cycle", {
    app: cycle.app,
    windows: cycle.windows,
    raised: cycle.raised,
    beforeWindow: cycle.before,
    afterWindow: cycle.after,
    windowChanged: cycle.windows > 1 && cycle.before !== cycle.after,
    modifiers: [...cycle.modifiers],
  });
}

async function profileStep(
  run: ProgramRun,
  record: PressRecord,
  place: ProfileCycleFolder,
): Promise<FocusStepsOutcome> {
  const moved = await cycleProfiles(
    chromeController(run),
    place.folder,
    place.slot,
    record,
  );
  return moved.ok
    ? { observed: true, succeeded: true, profileLine: moved.line }
    : {
        observed: moved.observed,
        succeeded: false,
        failure: moved.message,
      };
}

async function reopened(
  app: string,
  controller: ReturnType<typeof appController>,
  record: PressRecord,
): Promise<FocusStepsOutcome> {
  const began = Date.now();
  const seen = await windowAfterReopen(controller);
  const front = seen.standard;
  record.event("press.reopen", {
    app,
    windowAppeared: front !== undefined,
    windowSubrole: (front ?? seen.other)?.subrole ?? null,
    waitedMilliseconds: Date.now() - began,
  });
  return front === undefined
    ? {
        observed: true,
        succeeded: false,
        failure: "no window appeared after reopening",
        reopenedWithoutWindow: true,
      }
    : {
        observed: true,
        succeeded: true,
        front: { name: front.name, window: front.window },
      };
}

export async function runFocusSteps(
  steps: readonly FocusStep[],
  run: ProgramRun,
  record: PressRecord,
  place: ProfileCycleFolder,
): Promise<FocusStepsOutcome> {
  const done = await runSteps(steps, run, record, place);
  const broughtForward = steps.some(
    (step) => step.kind === "activate" || step.kind === "reopen",
  );
  if (done.succeeded && place.profiles && broughtForward)
    await startProfileCycle(
      chromeController(run),
      place.folder,
      place.slot,
      record,
    );
  return done;
}

async function runSteps(
  steps: readonly FocusStep[],
  run: ProgramRun,
  record: PressRecord,
  place: ProfileCycleFolder,
): Promise<FocusStepsOutcome> {
  const controller = appController(run);
  let cycle: WindowCycleOutcome | undefined;
  let profileLine: string | undefined;
  for (const step of steps) {
    if (step.kind === "cycle-profiles") {
      const moved = await profileStep(run, record, place);
      if (!moved.succeeded) return moved;
      profileLine = moved.profileLine;
      continue;
    }
    const outcome = await controller.perform(step);
    if (outcome.cycle !== undefined) {
      cycle = outcome.cycle;
      recordCycle(record, cycle);
    }
    if (!outcome.succeeded)
      return {
        observed: outcome.observed,
        succeeded: false,
        failure: outcome.failure,
        cycle,
      };
    if (step.kind === "reopen") return reopened(step.app, controller, record);
  }
  if (cycle !== undefined || profileLine !== undefined)
    return { observed: true, succeeded: true, cycle, profileLine };
  const reading = await controller.frontmostProcess();
  return {
    observed: true,
    succeeded: true,
    front: reading.readable
      ? { name: reading.name, window: reading.window }
      : undefined,
  };
}

export function pressProblem(
  done: FocusStepsOutcome,
  slot: string,
  frontmost: string,
) {
  if (done.reopenedWithoutWindow === true)
    return {
      causeCode: "DOMAIN_HYPERFLOW_APP_NO_WINDOWS" as const,
      message: `${frontmost} was reopened, but no window appeared.`,
    };
  if (done.cycle?.windows === 0)
    return {
      causeCode: "DOMAIN_HYPERFLOW_APP_NO_WINDOWS" as const,
      message: `${frontmost} has no standard window to cycle.`,
    };
  return {
    causeCode: "DOMAIN_HYPERFLOW_SLOT_NOT_FOCUSED" as const,
    message: `A step for slot ${slot} failed: ${done.failure ?? "unknown"}.`,
  };
}

export function pressMessage(
  slot: string,
  done: FocusStepsOutcome,
  steps: readonly FocusStep[],
  frontmost: string,
  processNames: ReadonlyMap<string, string>,
): string {
  return done.profileLine !== undefined
    ? `Slot ${slot}: ${done.profileLine}`
    : pressLine(slot, steps, frontmost, done.cycle, done.front, processNames);
}
