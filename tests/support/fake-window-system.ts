import { chromeGroupingProviderName } from "../../src/grouping-provider/rules.ts";
import { chromeWindowsRead } from "../../src/window-system/chrome-controller.ts";
import type { ChromeStep } from "../../src/window-system/chrome-controller.ts";
import { chromeGroupingProvider } from "../../src/window-system/chrome-grouping-provider.ts";
import type {
  FocusStepResult,
  FrontmostApp,
} from "../../src/window-system/real-app-windows.ts";
import type { WindowSystemStep } from "../../src/slot/rules.ts";
import type { WindowSystem } from "../../src/window-system/window-system.ts";

export const chrome = "Google Chrome";
const desktopSpace = 1;
const fullScreenSpaces = 100;
const standardWindow = "AXStandardWindow";
const chromeSuffix = " - Google Chrome – ";
const openPanel = "Open";
const newTab = "New tab";
const fullScreenBounds = [0, 0, 1512, 982] as const;
const fullScreenSubrole = "AXUnknown";
const minimisedSubrole = "AXDialog";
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
export type ReopenHabit = "new-window" | "open-panel";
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
export type FakeAppSpec = {
  readonly running?: boolean;
  readonly hidden?: boolean;
  readonly windows?: readonly FakeWindowSpec[];
  readonly reopen?: ReopenHabit;
  readonly launchProfile?: string | null;
};
export type FakeWorldSpec = {
  readonly front?: string;
  readonly space?: number;
  readonly modifiers?: readonly string[];
  readonly chromeProfiles?: readonly string[] | null;
  readonly accessibility?: boolean;
  readonly newChromeWindowBounds?: Bounds;
  readonly apps?: Readonly<Record<string, FakeAppSpec>>;
};
function makeApp(app: FakeAppSpec = {}, running = false): FakeApp {
  return {
    running: app.running ?? running,
    hidden: app.hidden ?? false,
    windows: [],
    reopen: app.reopen ?? "new-window",
    lastProfile: app.launchProfile ?? null,
  };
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
export function appOf(world: FakeWorld, name: string): FakeApp {
  const found = world.apps.get(name);
  if (found !== undefined) return found;
  const made = makeApp();
  world.apps.set(name, made);
  return made;
}
function addWindow(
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
      landedNumber: (rearmost ?? standard[0])?.id ?? null,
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
    windowNumber: first?.id ?? null,
    windowBounds: first ? first.bounds.join(",") : null,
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
});

const accessibilityDenied = {
  granted: false,
  reason: "Accessibility permission is not granted.",
} as const;
const accessibilityGranted = { granted: true } as const;
export function fakeWindowSystem(world: FakeWorld): WindowSystem {
  const perform = (step: WindowSystemStep): FocusStepResult => {
    if (step.kind === "activate" || step.kind === "reopen") {
      openApp(world, step.app);
      return done;
    }
    return step.kind === "cycle-windows"
      ? cycleWindows(world)
      : restoreFinder(world);
  };
  const focusChrome = (id: string, title: string, restore: boolean) => {
    const window = appOf(world, chrome).windows.find((w) => w.id === id);
    if (window === undefined) return Promise.resolve(vanished);
    if (restore) window.minimised = false;
    bringForward(world, chrome, window);
    return Promise.resolve(stepDone(title));
  };
  const chromeControl = {
    showing: () => {
      const owner = appOf(world, chrome);
      const minimised = owner.windows.filter((w) => w.minimised).length;
      return Promise.resolve({
        running: owner.running,
        showing: owner.running ? owner.windows.length - minimised : null,
        minimised: owner.running ? minimised : null,
      });
    },
    readWindows: () => Promise.resolve(chromeWindowsRead(chromeReading(world))),
    raiseWindow: (id: string, title: string) => focusChrome(id, title, false),
    restoreWindow: (id: string, title: string) => focusChrome(id, title, true),
    openProfile: (profile: string): Promise<ChromeStep> => {
      const existing = showingWindows(world, chrome).find(
        (item) => item.profile === profile,
      );
      if (existing !== undefined) {
        bringForward(world, chrome, existing);
        return Promise.resolve({
          observed: true,
          done: false,
          vanished: true,
          failure: "Chrome could not open a window for that profile",
        });
      }
      const window = addWindow(world, chrome, { tab: newTab, profile });
      bringForward(world, chrome, window);
      return Promise.resolve({
        observed: true,
        done: true,
        after: axTitle(world, chrome, window),
        opened: window.id,
      });
    },
  };
  return {
    frontmost: () => Promise.resolve(frontmost(world)),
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
