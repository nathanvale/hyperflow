import type { ProgramRun } from "../../src/window-system/real-app-windows.ts";
import type { ProgramOutcome } from "../../src/window-system/rules.ts";
import { axWindows, chrome } from "./fake-window-system.ts";
import type { FakeWorld } from "./fake-window-system.ts";

const chromeSuffix = " - Google Chrome – ";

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

function windowTitle(
  world: FakeWorld,
  tab: string,
  profile: string | null,
  fullScreen: boolean,
): string {
  if (fullScreen) return "";
  if (
    world.front === chrome &&
    profile !== null &&
    world.chromeProfiles !== null
  )
    return `${tab}${chromeSuffix}${profile}`;
  return tab;
}

function windowSubrole(
  subrole: string,
  minimised: boolean,
  fullScreen: boolean,
): string {
  if (minimised) return "AXDialog";
  if (fullScreen) return "AXUnknown";
  return subrole;
}

function frontmostPayload(world: FakeWorld) {
  const first = axWindows(world, world.front)[0];
  if (first === undefined)
    return {
      name: world.front,
      window: null,
      subrole: null,
      number: null,
      bounds: null,
      modifiers: [...world.modifiers],
    };
  const fullScreen = world.front === chrome && first.space >= 100;
  return {
    name: world.front,
    window: windowTitle(world, first.tab, first.profile, fullScreen),
    subrole: windowSubrole(first.subrole, first.minimised, fullScreen),
    number: first.id,
    bounds: [...first.bounds],
    modifiers: [...world.modifiers],
  };
}

function chromePayload(world: FakeWorld) {
  const owner = world.apps.get(chrome);
  if (owner?.running !== true) return { running: false };
  return {
    running: true,
    version: world.chromeVersion,
    profiles: world.chromeProfiles === null ? null : [...world.chromeProfiles],
    windows: owner.windows.map((window, index) => ({
      id: window.id,
      order: index + 1,
      title: window.tab,
      minimised: window.minimised,
      bounds: [...window.bounds],
    })),
    seen: axWindows(world, chrome).map((window) => ({
      title:
        window.profile !== null && world.chromeProfiles !== null
          ? `${window.tab}${chromeSuffix}${window.profile}`
          : window.tab,
      bounds: [...window.bounds],
    })),
  };
}

function handleChromeRaise(
  world: FakeWorld,
  id: string,
  title: string,
): ProgramOutcome {
  const owner = world.apps.get(chrome);
  const found = owner?.windows.find((window) => window.id === id);
  if (owner === undefined || found === undefined)
    return okProgramOutcome(JSON.stringify({ done: false }));
  owner.windows = [
    found,
    ...owner.windows.filter((window) => window.id !== id),
  ];
  world.front = chrome;
  return okProgramOutcome(JSON.stringify({ done: true, after: title }));
}

function handleCycleWindows(world: FakeWorld): ProgramOutcome {
  const owner = world.apps.get(world.front);
  const listed = axWindows(world, world.front).filter(
    (window) => window.subrole === "AXStandardWindow" && !window.minimised,
  );
  const before = listed[0]?.tab ?? null;
  const rearmost = listed.length > 1 ? listed[listed.length - 1] : undefined;
  if (owner !== undefined && rearmost !== undefined)
    owner.windows = [
      rearmost,
      ...owner.windows.filter((window) => window.id !== rearmost.id),
    ];
  const raised = rearmost?.tab ?? null;
  return okProgramOutcome(
    JSON.stringify({
      app: world.front,
      windows: listed.length,
      raised,
      before,
      after: listed.length > 1 ? raised : before,
      landedNumber: (rearmost ?? listed[0])?.id ?? null,
      modifiers: [],
    }),
  );
}

function handleOsascript(
  world: FakeWorld,
  script: string,
  extra: readonly string[],
): ProgramOutcome {
  if (script.includes("hyperflow-press-snapshot")) {
    const includeChrome = extra[0] === "1";
    return okProgramOutcome(
      JSON.stringify({
        frontmost: frontmostPayload(world),
        ...(includeChrome ? { chrome: chromePayload(world) } : {}),
      }),
    );
  }
  if (script.includes("hyperflow-chrome-running")) {
    const owner = world.apps.get(chrome);
    const running = owner?.running === true;
    const minimised = running
      ? owner.windows.filter((window) => window.minimised).length
      : null;
    const showing =
      running && minimised !== null ? owner.windows.length - minimised : null;
    return okProgramOutcome(JSON.stringify({ running, showing, minimised }));
  }
  if (script.includes("hyperflow-chrome-read"))
    return okProgramOutcome(JSON.stringify(chromePayload(world)));
  if (script.includes("hyperflow-chrome-raise"))
    return handleChromeRaise(world, extra[0] ?? "", extra[1] ?? "");
  if (script.includes("AXRaise")) return handleCycleWindows(world);
  return okProgramOutcome(JSON.stringify(frontmostPayload(world)));
}

export function makeCountingProgramRun(world: FakeWorld): {
  readonly run: ProgramRun;
  readonly counts: () => { readonly osascript: number; readonly open: number };
  readonly reset: () => void;
} {
  let osascript = 0;
  let open = 0;
  const run: ProgramRun = (tool, args) => {
    if (tool === "open") {
      open += 1;
      const app = args[1] ?? "";
      const owner = world.apps.get(app);
      if (owner !== undefined) {
        owner.running = true;
        owner.hidden = false;
        world.front = app;
      }
      return Promise.resolve(okProgramOutcome(""));
    }
    osascript += 1;
    const script = args[args.indexOf("-e") + 1] ?? "";
    const extra = args.slice(args.indexOf("-e") + 2);
    return Promise.resolve(handleOsascript(world, script, extra));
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
