import { appController } from "./app-controller.ts";
import type { ProgramRun, WindowCycleOutcome } from "./app-controller.ts";
import { chromeController } from "./chrome-controller.ts";
import { pressLine } from "./press-line.ts";
import type { FrontmostAfterPress } from "./press-line.ts";
import type { PressRecord } from "./press-record.ts";
import { profileLaunch } from "./profile-launch.ts";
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
  readonly launchMissed?: boolean;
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

const chromeApp = "Google Chrome";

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
  if (moved.ok)
    return { observed: true, succeeded: true, profileLine: moved.line };
  if (moved.empty === true) return reopenIntoProfile(run, record, place);
  return { observed: moved.observed, succeeded: false, failure: moved.message };
}

async function reopenIntoProfile(
  run: ProgramRun,
  record: PressRecord,
  place: ProfileCycleFolder,
): Promise<FocusStepsOutcome> {
  const opened = await appController(run).perform({
    kind: "reopen",
    app: chromeApp,
  });
  if (!opened.succeeded)
    return {
      observed: opened.observed,
      succeeded: false,
      failure: opened.failure,
    };
  const launched = await profileLaunch(
    chromeController(run),
    place.folder,
    place.slot,
    record,
  );
  return launched.ok
    ? {
        observed: true,
        succeeded: true,
        profileLine: launched.line.replace(
          "Chrome launched",
          "Chrome reopened",
        ),
      }
    : { observed: true, succeeded: false, failure: launched.message };
}

async function reopened(
  app: string,
  run: ProgramRun,
  record: PressRecord,
): Promise<FocusStepsOutcome> {
  const controller = appController(run);
  const began = Date.now();
  if (app === chromeApp) {
    const chrome = await chromeController(run).readWindows();
    if (chrome.readable && chrome.windows.length > 0) {
      record.event("press.reopen", {
        app,
        windowAppeared: true,
        windowsOnOtherSpaces: chrome.windows.filter(
          (window) => window.seenTitle === null && !window.ambiguous,
        ).length,
        waitedMilliseconds: Date.now() - began,
      });
      return {
        observed: true,
        succeeded: true,
        front: { name: app, window: chrome.windows[0]?.title ?? null },
      };
    }
  }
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

async function chromeLaunch(
  step: FocusStep,
  run: ProgramRun,
  record: PressRecord,
  place: ProfileCycleFolder,
): Promise<FocusStepsOutcome | undefined> {
  if (!place.profiles || step.kind !== "activate" || step.app !== chromeApp)
    return undefined;
  const chrome = chromeController(run);
  if ((await chrome.isRunning()) !== false) return undefined;
  const opened = await appController(run).perform(step);
  if (!opened.succeeded)
    return {
      observed: opened.observed,
      succeeded: false,
      failure: opened.failure,
    };
  const launched = await profileLaunch(
    chrome,
    place.folder,
    place.slot,
    record,
  );
  return launched.ok
    ? { observed: true, succeeded: true, profileLine: launched.line }
    : {
        observed: true,
        succeeded: false,
        failure: launched.message,
        launchMissed: launched.missed === true,
      };
}

async function plainStep(
  step: FocusStep,
  run: ProgramRun,
  record: PressRecord,
): Promise<FocusStepsOutcome> {
  const outcome = await appController(run).perform(step);
  if (outcome.cycle !== undefined) recordCycle(record, outcome.cycle);
  if (!outcome.succeeded)
    return {
      observed: outcome.observed,
      succeeded: false,
      failure: outcome.failure,
      cycle: outcome.cycle,
    };
  if (step.kind === "reopen") return reopened(step.app, run, record);
  return { observed: true, succeeded: true, cycle: outcome.cycle };
}

async function frontAfter(
  controller: ReturnType<typeof appController>,
): Promise<FocusStepsOutcome> {
  const reading = await controller.frontmostProcess();
  return {
    observed: true,
    succeeded: true,
    front: reading.readable
      ? { name: reading.name, window: reading.window }
      : undefined,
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
    const done =
      step.kind === "cycle-profiles"
        ? await profileStep(run, record, place)
        : ((await chromeLaunch(step, run, record, place)) ??
          (await plainStep(step, run, record)));
    if (!done.succeeded || done.front !== undefined) return done;
    cycle = done.cycle ?? cycle;
    profileLine = done.profileLine ?? profileLine;
  }
  return cycle !== undefined || profileLine !== undefined
    ? { observed: true, succeeded: true, cycle, profileLine }
    : frontAfter(controller);
}

export function pressProblem(
  done: FocusStepsOutcome,
  slot: string,
  frontmost: string,
) {
  if (done.launchMissed === true)
    return {
      causeCode: "DOMAIN_HYPERFLOW_PROFILE_LAUNCH_MISSED" as const,
      message: `${done.failure ?? "Chrome launched in another profile"}.`,
    };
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
