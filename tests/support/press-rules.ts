import {
  appOf,
  axWindows,
  chrome,
  isFullScreen,
} from "./fake-window-system.ts";
import type { FakeWorld } from "./fake-window-system.ts";

export type WindowSeen = {
  readonly id: string;
  readonly profile: string | null;
  readonly minimised: boolean;
  readonly fullScreen: boolean;
};

export type DeskSeen = {
  readonly running: boolean;
  readonly hidden: boolean;
  readonly chromeFront: boolean;
  readonly landed: WindowSeen | null;
  readonly windows: readonly WindowSeen[];
};

export function noteReadable(memory: CycleMemory, world: FakeWorld): void {
  if (!appOf(world, chrome).running) return;
  for (const window of axWindows(world, chrome))
    memory.learnable.add(window.id);
}

export function seeDesk(world: FakeWorld): DeskSeen {
  const owner = appOf(world, chrome);
  const windows = owner.windows.map((window) => ({
    id: window.id,
    profile: window.profile,
    minimised: window.minimised,
    fullScreen: isFullScreen(window),
  }));
  const chromeFront = world.front === chrome && owner.running;
  const first = chromeFront ? axWindows(world, chrome)[0] : undefined;
  const landed =
    first === undefined || first.minimised
      ? null
      : (windows.find((window) => window.id === first.id) ?? null);
  return {
    running: owner.running,
    hidden: owner.hidden,
    chromeFront,
    landed,
    windows,
  };
}

const showing = (
  desk: DeskSeen,
  profile: string | null,
  learnable?: ReadonlySet<string>,
) =>
  desk.windows.filter(
    (window) =>
      !window.minimised &&
      window.profile === profile &&
      (learnable === undefined || learnable.has(window.id)),
  );

export type PressRule =
  | "PressAlwaysLandsOnAWindow"
  | "LeavesAProfileOnlyAfterVisitingAllItsWindows"
  | "AOneWindowProfileMovesOn"
  | "OpensANewWindowOnlyForAProfileWithNone"
  | "RestoresAMinimisedWindowOnlyWhenNoneIsVisible"
  | "BringsYouBackToTheWindowYouLeft"
  | "NeverOpensANewWindowWhileChromeHasOne"
  | "ReopensChromeInYourLastProfile"
  | "KeepsAWindowYouBroughtForward"
  | "ComesBackToYourLastProfile";

export type CycleMemory = {
  readonly lastIn: Map<string | null, string>;
  lastProfile: string | null;
  cycleProfile: string | null | undefined;
  seen: Set<string>;
  readonly learnable: Set<string>;
  pressLanded: string | undefined;
  unseenMove: boolean;
};

export function freshMemory(): CycleMemory {
  return {
    lastIn: new Map(),
    lastProfile: null,
    cycleProfile: undefined,
    seen: new Set(),
    learnable: new Set(),
    pressLanded: undefined,
    unseenMove: false,
  };
}

function land(memory: CycleMemory, window: WindowSeen) {
  memory.lastIn.set(window.profile, window.id);
  memory.lastProfile = window.profile;
}

export function userLanded(memory: CycleMemory, desk: DeskSeen): void {
  if (desk.landed !== null) land(memory, desk.landed);
}

export function userFocused(memory: CycleMemory, desk: DeskSeen): void {
  if (desk.landed !== null) memory.lastProfile = desk.landed.profile;
}

export function noteUnseenMove(memory: CycleMemory): void {
  memory.unseenMove = true;
}

function resyncMemory(
  memory: CycleMemory,
  after: DeskSeen,
  landed: WindowSeen,
): void {
  if (memory.unseenMove) {
    const fullScreen = new Set(
      after.windows
        .filter((window) => window.fullScreen)
        .map((window) => window.id),
    );
    for (const [profile, id] of memory.lastIn)
      if (fullScreen.has(id)) memory.lastIn.delete(profile);
  }
  land(memory, landed);
  memory.unseenMove = false;
}

export function chromeQuit(memory: CycleMemory): void {
  memory.pressLanded = undefined;
  memory.cycleProfile = undefined;
  memory.seen = new Set();
  memory.unseenMove = false;
}

type PressSeen = {
  readonly before: DeskSeen;
  readonly landed: WindowSeen;
  readonly from: WindowSeen | null;
  readonly created: readonly WindowSeen[];
  readonly restored: readonly WindowSeen[];
  readonly memory: CycleMemory;
  readonly defaultProfile: string | null;
};

function fromPressWindow(press: PressSeen): boolean {
  const { from, memory } = press;
  return (
    from !== null &&
    (memory.pressLanded === undefined || from.id === memory.pressLanded)
  );
}

function comesBack(press: PressSeen): boolean {
  const { before, from, landed, memory } = press;
  return (
    from !== null ||
    !before.running ||
    memory.unseenMove ||
    memory.lastProfile === null ||
    showing(before, memory.lastProfile).length === 0 ||
    landed.profile === memory.lastProfile
  );
}

function seenBefore(press: PressSeen): Set<string> {
  const { from, memory } = press;
  if (from === null) return new Set();
  return memory.cycleProfile === from.profile
    ? new Set([...memory.seen, from.id])
    : new Set([from.id]);
}

function leftProfile(press: PressSeen): boolean {
  const { from, landed, memory } = press;
  return (
    from !== null &&
    (landed.profile !== from.profile || !memory.learnable.has(landed.id))
  );
}

function knownFromWindows(press: PressSeen) {
  return press.from === null
    ? []
    : showing(press.before, press.from.profile, press.memory.learnable);
}

function bringsYouBack(press: PressSeen): boolean {
  const { before, from, landed, memory } = press;
  const entered =
    (from === null && !memory.unseenMove) ||
    (from !== null && from.profile !== landed.profile);
  const remembered = memory.lastIn.get(landed.profile);
  const rememberedShowing = showing(
    before,
    landed.profile,
    memory.learnable,
  ).some((window) => window.id === remembered);
  return (
    !entered ||
    !before.running ||
    !memory.learnable.has(landed.id) ||
    !rememberedShowing ||
    remembered === landed.id
  );
}

const pressRules: readonly (readonly [
  PressRule,
  (press: PressSeen) => boolean,
])[] = [
  [
    "LeavesAProfileOnlyAfterVisitingAllItsWindows",
    (press) => {
      const seen = seenBefore(press);
      return (
        !fromPressWindow(press) ||
        !leftProfile(press) ||
        knownFromWindows(press).every((window) => seen.has(window.id))
      );
    },
  ],
  [
    "AOneWindowProfileMovesOn",
    (press) =>
      !fromPressWindow(press) ||
      knownFromWindows(press).length !== 1 ||
      leftProfile(press),
  ],
  [
    "OpensANewWindowOnlyForAProfileWithNone",
    (press) =>
      press.created.every(
        (window) =>
          !press.before.windows.some((old) => old.profile === window.profile),
      ),
  ],
  [
    "RestoresAMinimisedWindowOnlyWhenNoneIsVisible",
    (press) =>
      press.restored.every(
        (window) =>
          showing(press.before, window.profile, press.memory.learnable)
            .length === 0,
      ),
  ],
  ["BringsYouBackToTheWindowYouLeft", bringsYouBack],
  [
    "KeepsAWindowYouBroughtForward",
    (press) =>
      press.from === null ||
      fromPressWindow(press) ||
      press.landed.id === press.from.id,
  ],
  ["ComesBackToYourLastProfile", comesBack],
  [
    "NeverOpensANewWindowWhileChromeHasOne",
    (press) =>
      press.before.chromeFront ||
      press.before.windows.length === 0 ||
      press.created.length === 0,
  ],
  [
    "ReopensChromeInYourLastProfile",
    (press) =>
      press.before.running ||
      press.landed.profile ===
        (press.memory.lastProfile ?? press.defaultProfile),
  ],
];

function brokenRules(
  before: DeskSeen,
  after: DeskSeen,
  memory: CycleMemory,
  defaultProfile: string | null,
): PressRule[] {
  const landed = after.landed;
  if (landed === null || !after.chromeFront || after.hidden)
    return ["PressAlwaysLandsOnAWindow"];
  const ids = new Set(before.windows.map((window) => window.id));
  const press: PressSeen = {
    before,
    landed,
    from: before.chromeFront ? before.landed : null,
    created: after.windows.filter((window) => !ids.has(window.id)),
    restored: after.windows.filter(
      (window) =>
        !window.minimised &&
        before.windows.some((old) => old.id === window.id && old.minimised),
    ),
    memory,
    defaultProfile,
  };
  return pressRules.flatMap(([rule, holds]) => (holds(press) ? [] : [rule]));
}

export function judgePress(
  before: DeskSeen,
  after: DeskSeen,
  memory: CycleMemory,
  defaultProfile: string | null,
): PressRule[] {
  const broken = brokenRules(before, after, memory, defaultProfile);
  const landed = after.landed;
  if (landed === null) return broken;
  const from = before.chromeFront ? before.landed : null;
  if (from !== null && from.profile === landed.profile) {
    const seen =
      memory.cycleProfile === from.profile
        ? new Set([...memory.seen, from.id])
        : new Set([from.id]);
    seen.add(landed.id);
    memory.seen = seen;
  } else memory.seen = new Set([landed.id]);
  memory.cycleProfile = landed.profile;
  memory.pressLanded = landed.id;
  resyncMemory(memory, after, landed);
  for (const window of after.windows)
    if (!before.windows.some((old) => old.id === window.id))
      memory.learnable.add(window.id);
  return broken;
}
