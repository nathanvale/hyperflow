import type { ChromeController } from "../../src/window-system/chrome-controller.ts";
import { readPressSnapshot } from "../../src/window-system/press-snapshot.ts";
import type {
  PressSnapshotInput,
  PressSnapshotResult,
} from "../../src/window-system/press-snapshot.ts";
import type {
  FocusStepResult,
  FrontmostApp,
  ProgramRun,
} from "../../src/window-system/real-app-windows.ts";
import type {
  FrontmostWindow,
  ProgramOutcome,
} from "../../src/window-system/rules.ts";

type Bounds = readonly [number, number, number, number];
export type FakeWindow = {
  readonly id: string;
  tab: string;
  readonly profile: string | null;
  subrole: string;
  minimised: boolean;
  space: number;
  bounds: Bounds;
};
type ReopenHabit = "new-window" | "open-panel";
export type FakeApp = {
  running: boolean;
  hidden: boolean;
  windows: FakeWindow[];
  readonly reopen: ReopenHabit;
  lastProfile: string | null;
};
export type FakeWorld = {
  readonly apps: Map<string, FakeApp>;
  front: string;
  space: number;
  modifiers: readonly string[];
  readonly chromeProfiles: readonly string[] | null;
  readonly chromeVersion: string;
  readonly accessibility: boolean;
  readonly newChromeWindowBounds: Bounds | undefined;
  nextId: number;
  nextSpace: number;
};
export type FakeWindowSpec = {
  readonly tab: string;
  readonly profile?: string;
  readonly minimised?: boolean;
  readonly space?: number;
  readonly subrole?: string;
  readonly bounds?: Bounds;
};
type FakeAppSpec = {
  readonly running?: boolean;
  readonly hidden?: boolean;
  readonly windows?: readonly FakeWindowSpec[];
  readonly reopen?: ReopenHabit;
  readonly launchProfile?: string | null;
};
type FakeWorldSpec = {
  readonly front?: string;
  readonly space?: number;
  readonly modifiers?: readonly string[];
  readonly chromeProfiles?: readonly string[] | null;
  readonly accessibility?: boolean;
  readonly newChromeWindowBounds?: Bounds;
  readonly apps?: Readonly<Record<string, FakeAppSpec>>;
};

export const chrome = "Google Chrome";
const desktopSpace = 1;
const fullScreenSpaces = 100;
const standardWindow = "AXStandardWindow";

function makeApp(app: FakeAppSpec = {}, running = false): FakeApp {
  return {
    running: app.running ?? running,
    hidden: app.hidden ?? false,
    windows: [],
    reopen: app.reopen ?? "new-window",
    lastProfile: app.launchProfile ?? null,
  };
}

export function appOf(world: FakeWorld, name: string): FakeApp {
  const found = world.apps.get(name);
  if (found !== undefined) return found;
  const made = makeApp();
  world.apps.set(name, made);
  return made;
}

export function addWindow(
  world: FakeWorld,
  app: string,
  spec: FakeWindowSpec,
  place: "front" | "back" = "front",
): FakeWindow {
  world.nextId += 1;
  const window: FakeWindow = {
    id: String(world.nextId),
    tab: spec.tab,
    profile: spec.profile ?? null,
    subrole: spec.subrole ?? standardWindow,
    minimised: spec.minimised ?? false,
    space:
      spec.space ??
      (world.space >= fullScreenSpaces ? desktopSpace : world.space),
    bounds: spec.bounds ??
      (app === chrome ? world.newChromeWindowBounds : undefined) ?? [
        world.nextId - 1000,
        33,
        1200,
        800,
      ],
  };
  const owner = appOf(world, app);
  owner.running = true;
  if (place === "front") owner.windows.unshift(window);
  else owner.windows.push(window);
  return window;
}

export function fakeWorld(spec: FakeWorldSpec = {}): FakeWorld {
  const world: FakeWorld = {
    apps: new Map(),
    front: spec.front ?? "Finder",
    space: spec.space ?? desktopSpace,
    modifiers: spec.modifiers ?? [],
    chromeProfiles: spec.chromeProfiles ?? null,
    chromeVersion: "158.0",
    accessibility: spec.accessibility ?? true,
    newChromeWindowBounds: spec.newChromeWindowBounds,
    nextId: 1000,
    nextSpace: fullScreenSpaces,
  };
  for (const [name, app] of Object.entries(spec.apps ?? {})) {
    world.apps.set(name, makeApp(app, true));
    for (const window of app.windows ?? [])
      addWindow(world, name, window, "back");
  }
  return world;
}

export function landedFromFrontmost(
  reading: FrontmostApp,
): FrontmostWindow | undefined {
  return reading.readable
    ? {
        name: reading.name,
        window: reading.window,
        number: reading.windowNumber ?? null,
      }
    : undefined;
}

function frontmostPayload(reading: FrontmostApp) {
  if (!reading.readable) return undefined;
  const bounds =
    reading.windowBounds === null || reading.windowBounds === undefined
      ? null
      : reading.windowBounds.split(",").map(Number);
  return {
    name: reading.name,
    window: reading.window,
    subrole: reading.windowSubrole,
    number: reading.windowNumber ?? null,
    bounds,
    modifiers: [...reading.modifiers],
  };
}

export function snapshotFromFakeState(
  reading: FrontmostApp,
  chromeRunning: boolean,
  chromeRead: () => Record<string, unknown>,
  options: PressSnapshotInput,
): PressSnapshotResult {
  if (!reading.readable) return { ok: false, reason: reading.reason };
  return readPressSnapshot(
    JSON.stringify({
      frontmost: frontmostPayload(reading),
      ...(options.includeChrome
        ? {
            chrome: chromeRunning
              ? { running: true, ...chromeRead() }
              : { running: false },
          }
        : {}),
    }),
    options,
  );
}

export function okProgramOutcome(
  stdout: string,
  truncated = false,
): ProgramOutcome {
  return {
    observed: true,
    exitCode: 0,
    stdout,
    stderr: "",
    timedOut: false,
    truncated,
    durationMilliseconds: 1,
  };
}

type FakeProgramOps = {
  readonly openApp: (app: string) => void;
  readonly frontmost: () => FrontmostApp;
  readonly chromeRunning: () => boolean;
  readonly chromeShowing: () => {
    readonly running: boolean;
    readonly showing: number | null;
    readonly minimised: number | null;
  };
  readonly chromeReading: () => Record<string, unknown>;
  readonly focusChrome: (
    id: string,
    title: string,
    restore: boolean,
  ) => ChromeStep;
  readonly openProfile: (profile: string) => {
    readonly done: boolean;
    readonly after?: string;
    readonly before?: readonly string[];
    readonly now?: readonly string[];
  };
  readonly cycleWindows: () => FocusStepResult;
  readonly restoreFinder: () => FocusStepResult;
};

export type ChromeStep = Awaited<ReturnType<ChromeController["raiseWindow"]>>;

function chromeStepOutcome(step: ChromeStep): ProgramOutcome {
  return okProgramOutcome(
    JSON.stringify(
      step.done ? { done: true, after: step.after } : { done: false },
    ),
  );
}

function handleChromeScript(
  ops: FakeProgramOps,
  script: string,
  extra: readonly string[],
): ProgramOutcome | undefined {
  if (script.includes("hyperflow-chrome-running"))
    return okProgramOutcome(JSON.stringify(ops.chromeShowing()));
  if (script.includes("hyperflow-chrome-read"))
    return okProgramOutcome(JSON.stringify(ops.chromeReading()));
  if (script.includes("hyperflow-chrome-raise"))
    return chromeStepOutcome(
      ops.focusChrome(extra[0] ?? "", extra[1] ?? "", false),
    );
  if (script.includes("hyperflow-chrome-restore"))
    return chromeStepOutcome(
      ops.focusChrome(extra[0] ?? "", extra[1] ?? "", true),
    );
  if (script.includes("hyperflow-chrome-open-profile"))
    return okProgramOutcome(JSON.stringify(ops.openProfile(extra[0] ?? "")));
  return undefined;
}

function handleOsascript(
  ops: FakeProgramOps,
  script: string,
  extra: readonly string[],
): ProgramOutcome {
  if (script.includes("hyperflow-press-snapshot")) {
    const includeChrome = extra[0] === "1";
    const chromeState = ops.chromeRunning()
      ? { running: true, ...ops.chromeReading() }
      : { running: false };
    return okProgramOutcome(
      JSON.stringify({
        frontmost: frontmostPayload(ops.frontmost()),
        ...(includeChrome ? { chrome: chromeState } : {}),
      }),
    );
  }
  const chromeOutcome = handleChromeScript(ops, script, extra);
  if (chromeOutcome !== undefined) return chromeOutcome;
  if (script.includes("AXRaise")) {
    const cycled = ops.cycleWindows();
    return okProgramOutcome(JSON.stringify(cycled.cycle ?? { windows: 0 }));
  }
  if (script.includes('tell application "Finder"')) {
    ops.restoreFinder();
    return okProgramOutcome("");
  }
  return okProgramOutcome(JSON.stringify(frontmostPayload(ops.frontmost())));
}

export function countingProgramRunFrom(ops: FakeProgramOps): {
  readonly run: ProgramRun;
  readonly counts: () => { readonly osascript: number; readonly open: number };
  readonly reset: () => void;
} {
  let osascript = 0;
  let open = 0;
  const run: ProgramRun = (tool, args) => {
    if (tool === "open") {
      open += 1;
      ops.openApp(args[1] ?? "");
      return Promise.resolve(okProgramOutcome(""));
    }
    osascript += 1;
    const script = args[args.indexOf("-e") + 1] ?? "";
    const extra = args.slice(args.indexOf("-e") + 2);
    return Promise.resolve(handleOsascript(ops, script, extra));
  };
  return {
    run,
    counts: () => ({ osascript, open }),
    reset: () => {
      osascript = 0;
      open = 0;
    },
  };
}
