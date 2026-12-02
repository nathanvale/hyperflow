import { chromeWindowsRead } from "../../src/chrome-controller.ts";
import type { ChromeStep } from "../../src/chrome-controller.ts";
import type {
  FocusStepResult,
  FrontmostApp,
} from "../../src/app-controller.ts";
import type { WindowSystemStep } from "../../src/rules.ts";
import type { WindowSystem } from "../../src/window-system.ts";

export const chrome = "Google Chrome";
const desktopSpace = 1;
const fullScreenSpaces = 100;
const standardWindow = "AXStandardWindow";
const chromeSuffix = " - Google Chrome – ";
const openPanel = "Open";
const newTab = "New tab";
const fullScreenBounds = [0, 0, 1512, 982] as const;
const minimisedSubrole = "AXDialog";

export type FakeWindow = {
  readonly id: string;
  tab: string;
  readonly profile: string | null;
  subrole: string;
  minimised: boolean;
  space: number;
  bounds: readonly [number, number, number, number];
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
  readonly newChromeWindowBounds:
    | readonly [number, number, number, number]
    | undefined;
  nextId: number;
  nextSpace: number;
};

export type FakeWindowSpec = {
  readonly tab: string;
  readonly profile?: string;
  readonly minimised?: boolean;
  readonly space?: number;
  readonly subrole?: string;
  readonly bounds?: readonly [number, number, number, number];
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
  readonly newChromeWindowBounds?: readonly [number, number, number, number];
  readonly apps?: Readonly<Record<string, FakeAppSpec>>;
};

export function fakeWorld(spec: FakeWorldSpec = {}): FakeWorld {
  const world: FakeWorld = {
    apps: new Map(),
    front: spec.front ?? "Finder",
    space: spec.space ?? desktopSpace,
    modifiers: spec.modifiers ?? [],
    chromeProfiles: spec.chromeProfiles ?? null,
    chromeVersion: "158.0",
    newChromeWindowBounds: spec.newChromeWindowBounds,
    nextId: 1000,
    nextSpace: fullScreenSpaces,
  };
  for (const [name, app] of Object.entries(spec.apps ?? {})) {
    world.apps.set(name, {
      running: app.running ?? true,
      hidden: app.hidden ?? false,
      windows: [],
      reopen: app.reopen ?? "new-window",
      lastProfile: app.launchProfile ?? null,
    });
    for (const window of app.windows ?? [])
      addWindow(world, name, window, "back");
  }
  return world;
}

export function appOf(world: FakeWorld, name: string): FakeApp {
  const found = world.apps.get(name);
  if (found !== undefined) return found;
  const made: FakeApp = {
    running: false,
    hidden: false,
    windows: [],
    reopen: "new-window",
    lastProfile: null,
  };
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
  const owner = appOf(world, app);
  if (!owner.running) return [];
  const here = owner.windows.filter(
    (window) => window.space === world.space && !window.minimised,
  );
  const minimised = owner.windows.filter((window) => window.minimised);
  return [...here, ...minimised];
}

function showingWindows(world: FakeWorld, app: string) {
  return appOf(world, app).windows.filter((window) => !window.minimised);
}

function focusWindow(owner: FakeApp, window: FakeWindow) {
  owner.windows = [window, ...owner.windows.filter((item) => item !== window)];
  if (window.profile !== null) owner.lastProfile = window.profile;
}

function bringForward(world: FakeWorld, app: string, window?: FakeWindow) {
  const owner = appOf(world, app);
  owner.hidden = false;
  world.front = app;
  const key = window ?? showingWindows(world, app)[0];
  if (key === undefined) return;
  focusWindow(owner, key);
  world.space = key.space;
}

function launch(world: FakeWorld, app: string) {
  const owner = appOf(world, app);
  owner.running = true;
  owner.hidden = false;
  if (app === chrome)
    addWindow(world, app, {
      tab: newTab,
      profile: owner.lastProfile ?? world.chromeProfiles?.[0] ?? "Default",
    });
  else
    addWindow(world, app, {
      tab: owner.reopen === "open-panel" ? openPanel : "Untitled",
    });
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
  if (owner.reopen === "open-panel") {
    addWindow(world, app, { tab: openPanel });
    bringForward(world, app);
    return;
  }
  addWindow(world, app, {
    tab: newTab,
    ...(app === chrome
      ? {
          profile: owner.lastProfile ?? world.chromeProfiles?.[0] ?? "Default",
        }
      : {}),
  });
  bringForward(world, app);
}

function openApp(world: FakeWorld, app: string) {
  const owner = appOf(world, app);
  if (!owner.running) launch(world, app);
  else if (showingWindows(world, app).length === 0) reopen(world, app);
  const here =
    app === chrome
      ? showingWindows(world, app).find(
          (window) => window.space === world.space,
        )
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
  const first = finder.windows[0];
  if (first === undefined) addWindow(world, "Finder", { tab: "Home" });
  else first.minimised = false;
  bringForward(world, "Finder", finder.windows[0]);
  return done;
}

function frontmost(world: FakeWorld): FrontmostApp {
  const first = axWindows(world, world.front)[0];
  return {
    readable: true,
    name: world.front,
    window: first === undefined ? null : axTitle(world, world.front, first),
    windowSubrole:
      first === undefined
        ? null
        : first.minimised
          ? minimisedSubrole
          : first.subrole,
    windowNumber: first?.id ?? null,
    modifiers: [...world.modifiers],
  };
}

function chromeReading(world: FakeWorld) {
  const owner = appOf(world, chrome);
  const seen = axWindows(world, chrome).map((window) => ({
    title: axTitle(world, chrome, window),
    bounds: [...window.bounds],
  }));
  return {
    version: world.chromeVersion,
    profiles: world.chromeProfiles === null ? null : [...world.chromeProfiles],
    windows: owner.windows.map((window, at) => ({
      id: window.id,
      order: at + 1,
      title: window.tab,
      minimised: window.minimised,
      bounds: [...window.bounds],
    })),
    seen,
  };
}

function chromeWindow(world: FakeWorld, id: string) {
  return appOf(world, chrome).windows.find((window) => window.id === id);
}

const vanished: ChromeStep = {
  observed: true,
  done: false,
  vanished: true,
  failure: "Chrome could not raise that window",
};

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
  return {
    frontmost: () => Promise.resolve(frontmost(world)),
    perform: (step) => Promise.resolve(perform(step)),
    chrome: {
      showing: () => {
        const owner = appOf(world, chrome);
        const minimised = owner.windows.filter((w) => w.minimised).length;
        return Promise.resolve({
          running: owner.running,
          showing: owner.running ? owner.windows.length - minimised : null,
          minimised: owner.running ? minimised : null,
        });
      },
      readWindows: () =>
        Promise.resolve(chromeWindowsRead(chromeReading(world))),
      raiseWindow: (id, title) => {
        const window = chromeWindow(world, id);
        if (window === undefined) return Promise.resolve(vanished);
        bringForward(world, chrome, window);
        return Promise.resolve({ observed: true, done: true, after: title });
      },
      restoreWindow: (id, title) => {
        const window = chromeWindow(world, id);
        if (window === undefined) return Promise.resolve(vanished);
        window.minimised = false;
        bringForward(world, chrome, window);
        return Promise.resolve({ observed: true, done: true, after: title });
      },
      openProfile: (profile) => {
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
    },
  };
}

export function userOpensWindow(world: FakeWorld, profile: string): FakeWindow {
  return userOpensDocument(world, chrome, newTab, profile);
}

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

export function userClosesWindow(world: FakeWorld, id: string): void {
  const found = ownerOfWindow(world, id);
  if (found === undefined) return;
  found.app.windows = found.app.windows.filter((window) => window.id !== id);
  if (found.window.space >= fullScreenSpaces) world.space = desktopSpace;
  nextKeyWindow(world, found.name);
}

function nextKeyWindow(world: FakeWorld, app: string): void {
  const owner = appOf(world, app);
  const key = owner.windows.find(
    (window) => !window.minimised && window.space === world.space,
  );
  if (key !== undefined) focusWindow(owner, key);
}

export function userMinimisesWindow(world: FakeWorld, id: string): void {
  const found = ownerOfWindow(world, id);
  if (found === undefined) return;
  if (found.window.space < fullScreenSpaces) found.window.minimised = true;
  nextKeyWindow(world, found.name);
}

export function userMakesFullScreen(world: FakeWorld, id: string): void {
  const found = ownerOfWindow(world, id);
  if (
    found === undefined ||
    found.window.minimised ||
    found.window.space >= fullScreenSpaces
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
}

export function userHides(world: FakeWorld, app: string): void {
  appOf(world, app).hidden = true;
  if (world.front === app) world.front = "Finder";
  world.space = desktopSpace;
}

export function userHidesChrome(world: FakeWorld): void {
  userHides(world, chrome);
}

export function userQuits(world: FakeWorld, app: string): void {
  const owner = appOf(world, app);
  owner.running = false;
  owner.hidden = false;
  owner.windows = [];
  if (world.front === app) world.front = "Finder";
}

export function userQuitsChrome(world: FakeWorld): void {
  userQuits(world, chrome);
}

export function userBringsForward(world: FakeWorld, id: string): void {
  const found = ownerOfWindow(world, id);
  if (found === undefined || found.window.minimised) return;
  bringForward(world, found.name, found.window);
}
