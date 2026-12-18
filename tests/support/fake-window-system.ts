import { chromeGroupingProviderName } from "../../src/grouping-provider/rules.ts";
import { chromeController } from "../../src/window-system/chrome-controller.ts";
import { chromeGroupingProvider } from "../../src/window-system/chrome-grouping-provider.ts";
import {
  addWindow,
  appOf,
  chrome,
  countingProgramRunFrom,
  fakeWorld,
  landedFromFrontmost,
  okProgramOutcome,
  snapshotFromFakeState,
} from "./fake-window-snapshot.ts";
export { appOf, chrome, fakeWorld, okProgramOutcome };
import type {
  ChromeStep,
  FakeApp,
  FakeWindow,
  FakeWindowSpec,
  FakeWorld,
} from "./fake-window-snapshot.ts";
export type { FakeWorld } from "./fake-window-snapshot.ts";
import type {
  FocusStepResult,
  FrontmostApp,
} from "../../src/window-system/real-app-windows.ts";
import type { WindowSystemStep } from "../../src/slot/rules.ts";
import type { WindowSystem } from "../../src/window-system/window-system.ts";

const desktopSpace = 1;
const fullScreenSpaces = 100;
const standardWindow = "AXStandardWindow";
const chromeSuffix = " - Google Chrome – ";
const openPanel = "Open";
const newTab = "New tab";
const fullScreenBounds = [0, 0, 1512, 982] as const;
const fullScreenSubrole = "AXUnknown";
const minimisedSubrole = "AXDialog";
function axTitle(world: FakeWorld, app: string, window: FakeWindow) {
  return app === chrome &&
    window.profile !== null &&
    world.chromeProfiles !== null
    ? `${window.tab}${chromeSuffix}${window.profile}`
    : window.tab;
}
export function axWindows(
  world: FakeWorld,
  app: string,
): readonly FakeWindow[] {
  const { running, windows } = appOf(world, app);
  if (!running) return [];
  return [
    ...windows.filter((w) => w.space === world.space && !w.minimised),
    ...windows.filter((w) => w.minimised),
  ];
}

function showingWindows(world: FakeWorld, app: string) {
  return appOf(world, app).windows.filter((window) => !window.minimised);
}

function focusWindow(owner: FakeApp, window: FakeWindow) {
  owner.windows = [window, ...owner.windows.filter((item) => item !== window)];
  if (window.profile !== null) owner.lastProfile = window.profile;
}

function moveFullScreenChromeBehind(world: FakeWorld) {
  if (world.space >= fullScreenSpaces) return;
  const browser = appOf(world, chrome);
  const away = (w: FakeWindow) => isFullScreen(w) && w.space !== world.space;
  browser.windows = [
    ...browser.windows.filter((w) => !away(w)),
    ...browser.windows.filter(away),
  ];
}

function bringForward(world: FakeWorld, app: string, window?: FakeWindow) {
  const owner = appOf(world, app);
  owner.hidden = false;
  world.front = app;
  const key = window ?? showingWindows(world, app)[0];
  if (key !== undefined) {
    focusWindow(owner, key);
    world.space = key.space;
  }
  if (app !== chrome) moveFullScreenChromeBehind(world);
}

function defaultWindowSpec(
  world: FakeWorld,
  app: string,
  owner: FakeApp,
  fallbackTab: string,
): FakeWindowSpec {
  if (app === chrome)
    return {
      tab: newTab,
      profile: owner.lastProfile ?? world.chromeProfiles?.[0] ?? "Default",
    };
  return { tab: owner.reopen === "open-panel" ? openPanel : fallbackTab };
}

function launch(world: FakeWorld, app: string) {
  const owner = appOf(world, app);
  owner.running = true;
  owner.hidden = false;
  addWindow(world, app, defaultWindowSpec(world, app, owner, "Untitled"));
}

function reopen(world: FakeWorld, app: string) {
  const owner = appOf(world, app);
  const minimised = owner.windows.find((window) => window.minimised);
  if (minimised !== undefined) {
    minimised.minimised = false;
    minimised.space = world.space;
    bringForward(world, app, minimised);
    return;
  }
  addWindow(world, app, defaultWindowSpec(world, app, owner, newTab));
  bringForward(world, app);
}

function openApp(world: FakeWorld, app: string) {
  const owner = appOf(world, app);
  if (!owner.running) launch(world, app);
  else if (showingWindows(world, app).length === 0) reopen(world, app);
  const here =
    app === chrome
      ? showingWindows(world, app).find((w) => w.space === world.space)
      : undefined;
  bringForward(world, app, here);
}

const done: FocusStepResult = {
  observed: true,
  succeeded: true,
  failure: undefined,
  cycle: undefined,
};

function cycleWindows(world: FakeWorld): FocusStepResult {
  const listed = axWindows(world, world.front);
  const standard = listed.filter(
    (window) => window.subrole === standardWindow && !window.minimised,
  );
  const before =
    listed[0] === undefined ? null : axTitle(world, world.front, listed[0]);
  const rearmost =
    standard.length > 1 ? standard[standard.length - 1] : undefined;
  if (rearmost !== undefined) bringForward(world, world.front, rearmost);
  const raised =
    rearmost === undefined ? null : axTitle(world, world.front, rearmost);
  return {
    observed: true,
    succeeded: standard.length > 0,
    failure:
      standard.length > 0
        ? undefined
        : "the app has no standard window to cycle",
    cycle: {
      app: world.front,
      windows: standard.length,
      raised,
      before,
      after: standard.length > 1 ? raised : before,
      landedNumber:
        rearmost !== undefined
          ? rearmost.id
          : standard.length > 0 &&
              listed[0] !== undefined &&
              !listed[0].minimised
            ? listed[0].id
            : null,
      modifiers: [...world.modifiers],
    },
  };
}

function restoreFinder(world: FakeWorld): FocusStepResult {
  const finder = appOf(world, "Finder");
  finder.running = true;
  if (finder.windows[0] === undefined)
    addWindow(world, "Finder", { tab: "Home" });
  else finder.windows[0].minimised = false;
  bringForward(world, "Finder", finder.windows[0]);
  return done;
}

export const isFullScreen = (w: FakeWindow) => w.space >= fullScreenSpaces;

function frontmost(world: FakeWorld): FrontmostApp {
  const first = axWindows(world, world.front)[0];
  const fullScreen =
    world.front === chrome && first !== undefined && isFullScreen(first);
  return {
    readable: true,
    name: world.front,
    window: first
      ? fullScreen
        ? ""
        : axTitle(world, world.front, first)
      : null,
    windowSubrole: !first
      ? null
      : first.minimised
        ? minimisedSubrole
        : fullScreen
          ? fullScreenSubrole
          : first.subrole,
    windowNumber: first && !first.minimised ? first.id : null,
    windowBounds: first && !first.minimised ? first.bounds.join(",") : null,
    modifiers: [...world.modifiers],
  };
}

function chromeReading(world: FakeWorld) {
  const { windows } = appOf(world, chrome);
  return {
    version: world.chromeVersion,
    profiles: world.chromeProfiles === null ? null : [...world.chromeProfiles],
    windows: windows.map((w, at) => ({
      id: w.id,
      order: at + 1,
      title: w.tab,
      minimised: w.minimised,
      bounds: [...w.bounds],
    })),
    seen: axWindows(world, chrome).map((w) => ({
      title: axTitle(world, chrome, w),
      bounds: [...w.bounds],
    })),
  };
}

const vanished: ChromeStep = {
  observed: true,
  done: false,
  vanished: true,
  failure: "Chrome could not raise that window",
};

const stepDone = (after: string): ChromeStep => ({
  observed: true,
  done: true,
  after,
  front: { name: chrome, window: after },
});

const accessibilityDenied = {
  granted: false,
  reason: "Accessibility permission is not granted.",
} as const;
const accessibilityGranted = { granted: true } as const;
function chromeShowing(world: FakeWorld) {
  const owner = appOf(world, chrome);
  const minimised = owner.windows.filter((w) => w.minimised).length;
  return {
    running: owner.running,
    showing: owner.running ? owner.windows.length - minimised : null,
    minimised: owner.running ? minimised : null,
  };
}

function focusChromeWindow(
  world: FakeWorld,
  id: string,
  title: string,
  restore: boolean,
): ChromeStep {
  const window = appOf(world, chrome).windows.find((w) => w.id === id);
  if (window === undefined) return vanished;
  if (restore) window.minimised = false;
  bringForward(world, chrome, window);
  return stepDone(title);
}

function openChromeProfile(world: FakeWorld, profile: string): ChromeStep {
  const existing = showingWindows(world, chrome).find(
    (item) => item.profile === profile,
  );
  if (existing !== undefined) {
    bringForward(world, chrome, existing);
    return {
      observed: true,
      done: false,
      vanished: true,
      failure: "Chrome could not open a window for that profile",
    };
  }
  const window = addWindow(world, chrome, { tab: newTab, profile });
  bringForward(world, chrome, window);
  return {
    observed: true,
    done: true,
    after: axTitle(world, chrome, window),
    opened: window.id,
  };
}

export function makeCountingProgramRun(world: FakeWorld) {
  return countingProgramRunFrom({
    openApp: (app) => openApp(world, app),
    frontmost: () => frontmost(world),
    chromeRunning: () => appOf(world, chrome).running,
    chromeShowing: () => chromeShowing(world),
    chromeReading: () => chromeReading(world),
    focusChrome: (id, title, restore) =>
      focusChromeWindow(world, id, title, restore),
    openProfile: (profile) => {
      const before = appOf(world, chrome).windows.map((w) => w.id);
      const step = openChromeProfile(world, profile);
      const now = appOf(world, chrome).windows.map((w) => w.id);
      return step.done
        ? { done: true, after: step.after ?? "", before, now }
        : { done: false };
    },
    cycleWindows: () => cycleWindows(world),
    restoreFinder: () => restoreFinder(world),
  });
}

export function fakeWindowSystem(world: FakeWorld): WindowSystem {
  const perform = (step: WindowSystemStep): FocusStepResult => {
    if (step.kind === "activate" || step.kind === "reopen") {
      openApp(world, step.app);
      return { ...done, front: landedFromFrontmost(frontmost(world)) };
    }
    if (step.kind === "cycle-windows") {
      const cycled = cycleWindows(world);
      return cycled.succeeded
        ? { ...cycled, front: landedFromFrontmost(frontmost(world)) }
        : cycled;
    }
    return {
      ...restoreFinder(world),
      front: landedFromFrontmost(frontmost(world)),
    };
  };
  const chromeControl = {
    showing: () => Promise.resolve(chromeShowing(world)),
    readWindows: () =>
      chromeController(() =>
        Promise.resolve(okProgramOutcome(JSON.stringify(chromeReading(world)))),
      ).readWindows(),
    raiseWindow: (id: string, title: string) =>
      Promise.resolve(focusChromeWindow(world, id, title, false)),
    restoreWindow: (id: string, title: string) =>
      Promise.resolve(focusChromeWindow(world, id, title, true)),
    openProfile: (profile: string): Promise<ChromeStep> =>
      Promise.resolve(openChromeProfile(world, profile)),
  };
  return {
    frontmost: () => Promise.resolve(frontmost(world)),
    snapshot: (options) =>
      Promise.resolve(
        snapshotFromFakeState(
          frontmost(world),
          appOf(world, chrome).running,
          () => chromeReading(world),
          options,
        ),
      ),
    perform: (step) => Promise.resolve(perform(step)),
    accessibility: () =>
      Promise.resolve(
        world.accessibility ? accessibilityGranted : accessibilityDenied,
      ),
    chrome: chromeControl,
    groupingProviders: new Map([
      [chromeGroupingProviderName, chromeGroupingProvider(chromeControl)],
    ]),
  };
}

export const userOpensWindow = (
  world: FakeWorld,
  profile: string,
): FakeWindow => userOpensDocument(world, chrome, newTab, profile);
export function userOpensDocument(
  world: FakeWorld,
  app: string,
  tab: string,
  profile?: string,
): FakeWindow {
  const window = addWindow(
    world,
    app,
    profile === undefined ? { tab } : { tab, profile },
  );
  bringForward(world, app, window);
  return window;
}
function ownerOfWindow(world: FakeWorld, id: string) {
  for (const [name, app] of world.apps) {
    const window = app.windows.find((item) => item.id === id);
    if (window !== undefined) return { name, app, window };
  }
  return undefined;
}
function nextKeyWindow(world: FakeWorld, app: string): void {
  const owner = appOf(world, app);
  const key = owner.windows.find(
    (w) => !w.minimised && w.space === world.space,
  );
  if (key !== undefined) focusWindow(owner, key);
}
export function userClosesWindow(world: FakeWorld, id: string): void {
  const found = ownerOfWindow(world, id);
  if (found === undefined) return;
  found.app.windows = found.app.windows.filter((w) => w.id !== id);
  if (isFullScreen(found.window)) world.space = desktopSpace;
  nextKeyWindow(world, found.name);
}
export function userMinimisesWindow(world: FakeWorld, id: string): void {
  const found = ownerOfWindow(world, id);
  if (found === undefined) return;
  if (!isFullScreen(found.window)) found.window.minimised = true;
  nextKeyWindow(world, found.name);
}
export function userMakesFullScreen(world: FakeWorld, id: string): void {
  const found = ownerOfWindow(world, id);
  if (
    found === undefined ||
    found.window.minimised ||
    isFullScreen(found.window)
  )
    return;
  world.nextSpace += 1;
  found.window.space = world.nextSpace;
  found.window.bounds = fullScreenBounds;
  bringForward(world, found.name, found.window);
}
export function userSwitchesAway(world: FakeWorld): void {
  world.front = "Finder";
  world.space = desktopSpace;
  moveFullScreenChromeBehind(world);
}
export function userHides(world: FakeWorld, app: string): void {
  appOf(world, app).hidden = true;
  if (world.front === app) world.front = "Finder";
  world.space = desktopSpace;
}
export const userHidesChrome = (world: FakeWorld): void =>
  userHides(world, chrome);
export function userQuits(world: FakeWorld, app: string): void {
  const owner = appOf(world, app);
  owner.running = false;
  owner.hidden = false;
  owner.windows = [];
  if (world.front === app) world.front = "Finder";
}
export const userQuitsChrome = (world: FakeWorld): void =>
  userQuits(world, chrome);
export function userBringsForward(world: FakeWorld, id: string): void {
  const found = ownerOfWindow(world, id);
  if (found === undefined || found.window.minimised) return;
  bringForward(world, found.name, found.window);
}
