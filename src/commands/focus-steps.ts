import type { GroupingProvider } from "../grouping-provider/rules.ts";
import type { WindowCycleOutcome } from "../window-system/rules.ts";
import {
  cycleMemoryWindow,
  recordCycleMemory,
} from "../shared/cycle-memory.ts";
import type { CycleMemoryPath } from "../shared/cycle-memory.ts";
import { pressLine } from "../press/press-line.ts";
import type { FrontmostAfterPress } from "../press/press-line.ts";
import type { PressRecord } from "../shared/press-record.ts";
import type { LegacyPathRecord } from "../storage/rules.ts";
import { profileLaunch } from "./profile-launch.ts";
import {
  cycleProfiles,
  raiseLastWindow,
  startProfileCycle,
} from "./profile-cycle-run.ts";
import type { FocusStep, WindowSystemStep } from "../slot/rules.ts";
import type {
  ChromeWindowsSnapshot,
  PressSnapshot,
} from "../window-system/press-snapshot.ts";
import type { WindowSystem } from "../window-system/window-system.ts";

export type FocusStepsOutcome = {
  readonly observed: boolean;
  readonly succeeded: boolean;
  readonly failure?: string | undefined;
  readonly cycle?: WindowCycleOutcome | undefined;
  readonly profileLine?: string | undefined;
  readonly front?: FrontmostAfterPress | undefined;
  readonly afterChrome?: ChromeWindowsSnapshot | undefined;
  readonly reopenedWithoutWindow?: boolean;
  readonly launchMissed?: boolean;
};

const reopenWaitMilliseconds = 1_500;
const standardWindow = "AXStandardWindow";
const reopenPollMilliseconds = 250;

type WindowSeen = FrontmostAfterPress & { readonly subrole: string | null };

async function windowAfterReopen(windows: WindowSystem): Promise<{
  readonly standard: WindowSeen | undefined;
  readonly other: WindowSeen | undefined;
}> {
  const began = Date.now();
  let other: WindowSeen | undefined;
  for (;;) {
    const reading = await windows.frontmost();
    if (reading.readable && reading.window !== null) {
      const seen = {
        name: reading.name,
        window: reading.window,
        number: reading.windowNumber ?? null,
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
  readonly folder: CycleMemoryPath;
  readonly slot: string;
  readonly apps: readonly string[];
  readonly grouping: string | undefined;
  readonly memoryFolder: CycleMemoryPath;
  readonly onLegacy?: LegacyPathRecord;
  readonly snapshot?: PressSnapshot | undefined;
};

const chromeApp = "Google Chrome";

function providerOf(
  windows: WindowSystem,
  place: ProfileCycleFolder,
): GroupingProvider | undefined {
  if (place.grouping === undefined || place.apps.length !== 1) return undefined;
  const provider = windows.groupingProviders.get(place.grouping);
  return provider !== undefined && provider.app === place.apps[0]
    ? provider
    : undefined;
}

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

function runningChromeOf(
  place: ProfileCycleFolder,
): ChromeWindowsSnapshot | undefined {
  return place.snapshot?.chrome.state === "running"
    ? place.snapshot.chrome
    : undefined;
}

async function profileStep(
  provider: GroupingProvider,
  windows: WindowSystem,
  record: PressRecord,
  place: ProfileCycleFolder,
): Promise<FocusStepsOutcome> {
  const moved = await cycleProfiles(
    provider,
    place.folder,
    place.slot,
    record,
    place.onLegacy,
    runningChromeOf(place),
  );
  if (moved.ok)
    return {
      observed: true,
      succeeded: true,
      profileLine: moved.line,
      afterChrome: moved.afterChrome,
    };
  if (moved.empty === true)
    return reopenIntoProfile(provider, windows, record, place);
  return { observed: moved.observed, succeeded: false, failure: moved.message };
}

async function launchWithProvider(
  step: WindowSystemStep,
  provider: GroupingProvider,
  windows: WindowSystem,
  record: PressRecord,
  place: ProfileCycleFolder,
  reopen: boolean,
): Promise<FocusStepsOutcome> {
  const opened = await windows.perform(step);
  if (!opened.succeeded)
    return {
      observed: opened.observed,
      succeeded: false,
      failure: opened.failure,
    };
  const launched = await profileLaunch(
    provider,
    place.folder,
    place.slot,
    record,
    place.onLegacy,
  );
  if (!launched.ok)
    return {
      observed: true,
      succeeded: false,
      failure: launched.message,
      ...(reopen ? {} : { launchMissed: launched.missed === true }),
    };
  const profileLine = reopen
    ? launched.line.replace(
        `${provider.label} launched`,
        `${provider.label} reopened`,
      )
    : launched.line;
  return { observed: true, succeeded: true, profileLine };
}

async function reopenIntoProfile(
  provider: GroupingProvider,
  windows: WindowSystem,
  record: PressRecord,
  place: ProfileCycleFolder,
): Promise<FocusStepsOutcome> {
  return launchWithProvider(
    { kind: "reopen", app: provider.app },
    provider,
    windows,
    record,
    place,
    true,
  );
}

async function reopened(
  app: string,
  windows: WindowSystem,
  record: PressRecord,
): Promise<FocusStepsOutcome> {
  const began = Date.now();
  if (app === chromeApp) {
    const chrome = await windows.chrome.readWindows();
    if (chrome.readable && chrome.windows.length > 0) {
      record.event("press.reopen", {
        app,
        windowAppeared: true,
        windowsOnOtherSpaces: chrome.windows.filter(
          (window) => window.seenTitle === null && !window.ambiguous,
        ).length,
        waitedMilliseconds: Date.now() - began,
      });
      const reading = await windows.frontmost();
      return {
        observed: true,
        succeeded: true,
        front:
          reading.readable && reading.name === app
            ? {
                name: app,
                window: reading.window,
                number: reading.windowNumber ?? null,
              }
            : { name: app, window: chrome.windows[0]?.title ?? null },
      };
    }
  }
  const seen = await windowAfterReopen(windows);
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
        front: {
          name: front.name,
          window: front.window,
          number: front.number ?? null,
        },
      };
}

async function chromeLaunch(
  step: FocusStep,
  windows: WindowSystem,
  record: PressRecord,
  place: ProfileCycleFolder,
): Promise<FocusStepsOutcome | undefined> {
  if (step.kind !== "activate" || step.app !== chromeApp) return undefined;
  const chrome = windows.chrome;
  const chromeSnapshot = place.snapshot?.chrome;
  const counted =
    chromeSnapshot?.state === "running"
      ? {
          running: true,
          showing: chromeSnapshot.showing,
          minimised: chromeSnapshot.minimised,
        }
      : chromeSnapshot?.state === "not-running"
        ? { running: false, showing: null, minimised: null }
        : await chrome.showing();
  if (counted?.running === true && (counted.showing ?? 0) > 0) {
    const raised = await raiseLastWindow(
      chrome,
      record,
      place,
      runningChromeOf(place),
    );
    return raised.raised
      ? {
          observed: true,
          succeeded: true,
          front: raised.front,
          afterChrome: raised.afterChrome,
        }
      : undefined;
  }
  const provider = providerOf(windows, place);
  if (provider === undefined) return undefined;
  if (counted?.running === true && (counted.minimised ?? 0) > 0)
    return profileStep(provider, windows, record, place);
  if (counted?.running !== false) return undefined;
  return launchWithProvider(step, provider, windows, record, place, false);
}

async function plainStep(
  step: WindowSystemStep,
  windows: WindowSystem,
  record: PressRecord,
  readFrontAfter: boolean,
): Promise<FocusStepsOutcome> {
  const outcome = await windows.perform(step, { readFrontAfter });
  if (outcome.cycle !== undefined) recordCycle(record, outcome.cycle);
  if (!outcome.succeeded)
    return {
      observed: outcome.observed,
      succeeded: false,
      failure: outcome.failure,
      cycle: outcome.cycle,
    };
  if (step.kind === "reopen") return reopened(step.app, windows, record);
  return {
    observed: true,
    succeeded: true,
    cycle: outcome.cycle,
    front: outcome.front,
  };
}

async function frontAfter(windows: WindowSystem): Promise<FocusStepsOutcome> {
  const reading = await windows.frontmost();
  return {
    observed: true,
    succeeded: true,
    front: reading.readable
      ? {
          name: reading.name,
          window: reading.window,
          number: reading.windowNumber ?? null,
        }
      : undefined,
  };
}

export async function runFocusSteps(
  steps: readonly FocusStep[],
  windows: WindowSystem,
  record: PressRecord,
  place: ProfileCycleFolder,
): Promise<FocusStepsOutcome> {
  const provider = providerOf(windows, place);
  const done = await runSteps(steps, windows, record, place, provider);
  const broughtForward = steps.some(
    (step) => step.kind === "activate" || step.kind === "reopen",
  );
  if (done.succeeded && provider !== undefined && broughtForward)
    await startProfileCycle(
      provider,
      place.folder,
      place.slot,
      record,
      place.onLegacy,
      done.afterChrome,
    );
  const landed = done.succeeded
    ? done.cycle === undefined
      ? cycleMemoryWindow(done.front?.number, done.front?.window)
      : cycleMemoryWindow(done.cycle.landedNumber, done.cycle.after)
    : undefined;
  if (provider === undefined && landed !== undefined)
    await recordCycleMemory(
      place.memoryFolder,
      place.slot,
      landed,
      place.onLegacy,
    );
  return done;
}

async function runOneStep(
  step: FocusStep,
  windows: WindowSystem,
  record: PressRecord,
  place: ProfileCycleFolder,
  provider: GroupingProvider | undefined,
  readFrontAfter: boolean,
): Promise<FocusStepsOutcome> {
  if (step.kind === "keep-window")
    return place.snapshot !== undefined
      ? {
          observed: true,
          succeeded: true,
          front: {
            name: place.snapshot.frontmost.name,
            window: place.snapshot.frontmost.window,
            number: place.snapshot.frontmost.windowNumber?.value ?? null,
          },
        }
      : frontAfter(windows);
  if (step.kind === "cycle-profiles")
    return provider === undefined
      ? {
          observed: false,
          succeeded: false,
          failure: `grouping provider ${place.grouping ?? ""} does not match ${place.apps.join(", ")}`,
        }
      : profileStep(provider, windows, record, place);
  return (
    (await chromeLaunch(step, windows, record, place)) ??
    (await plainStep(step, windows, record, readFrontAfter))
  );
}

async function runSteps(
  steps: readonly FocusStep[],
  windows: WindowSystem,
  record: PressRecord,
  place: ProfileCycleFolder,
  provider: GroupingProvider | undefined,
): Promise<FocusStepsOutcome> {
  let cycle: WindowCycleOutcome | undefined;
  let profileLine: string | undefined;
  let front: FrontmostAfterPress | undefined;
  let afterChrome: ChromeWindowsSnapshot | undefined;
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index];
    if (step === undefined) continue;
    const done = await runOneStep(
      step,
      windows,
      record,
      place,
      provider,
      index === steps.length - 1,
    );
    if (!done.succeeded) return done;
    cycle = done.cycle ?? cycle;
    profileLine = done.profileLine ?? profileLine;
    front = done.front ?? front;
    afterChrome = done.afterChrome ?? afterChrome;
  }
  return cycle !== undefined || profileLine !== undefined || front !== undefined
    ? {
        observed: true,
        succeeded: true,
        cycle,
        profileLine,
        front,
        afterChrome,
      }
    : frontAfter(windows);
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
