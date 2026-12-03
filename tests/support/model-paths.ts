import { fakeDesk } from "./fake-press.ts";
import type { FakeDesk } from "./fake-press.ts";
import {
  appOf,
  chrome,
  fakeWorld,
  userClosesWindow,
  userHidesChrome,
  userMakesFullScreen,
  userMinimisesWindow,
  userOpensWindow,
  userQuitsChrome,
  userSwitchesAway,
} from "./fake-window-system.ts";
import type { FakeWorld } from "./fake-window-system.ts";
import { seeDesk } from "./press-rules.ts";

export type ModelState = {
  readonly running: boolean;
  readonly hidden: boolean;
  readonly open: readonly string[];
  readonly mini: readonly string[];
  readonly fullScreen?: readonly string[];
  readonly front: string;
  readonly lastProf: string;
  readonly unseenMove?: boolean;
};

export type ModelStep = {
  readonly action: string;
  readonly after: ModelState;
};

export type DivergenceGroup =
  | "last profile counts windows you open"
  | "front window lost to a close or minimise"
  | "Chrome reopens in its own last profile"
  | "unseen move involving a full-screen window"
  | "unexplained";

export type Divergence = {
  readonly step: number;
  readonly action: string;
  readonly expected: string;
  readonly found: string;
  readonly group: DivergenceGroup;
};

function listOf(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

function namesOf(value: unknown): readonly string[] {
  return listOf(value).map(String);
}

function stepOf(value: unknown): ModelStep {
  const after: unknown = Reflect.get(Object(value), "after");
  const read = (key: string): unknown => Reflect.get(Object(after), key);
  return {
    action: String(Reflect.get(Object(value), "action")),
    after: {
      running: read("running") === true,
      hidden: read("hidden") === true,
      open: namesOf(read("open")),
      mini: namesOf(read("mini")),
      fullScreen: namesOf(read("fullScreen")),
      front: String(read("front")),
      lastProf: String(read("lastProf")),
      unseenMove: read("unseenMove") === true,
    },
  };
}

export function modelPaths(text: string): readonly (readonly ModelStep[])[] {
  const parsed: unknown = JSON.parse(text);
  return listOf(parsed).map((path) => listOf(path).map(stepOf));
}

const ownerOf = (window: string) => window.slice(0, 1).toUpperCase();
const added = (now: readonly string[], was: readonly string[]) =>
  now.filter((item) => !was.includes(item));

const startingState: ModelState = {
  running: false,
  hidden: false,
  open: [],
  mini: [],
  fullScreen: [],
  front: "none",
  lastProf: "none",
  unseenMove: false,
};

type Replay = {
  readonly world: FakeWorld;
  readonly desk: FakeDesk;
  readonly fakeOf: Map<string, string>;
  readonly modelOf: Map<string, string>;
  pressProfile: string;
  focusLost: boolean;
};

function link(replay: Replay, model: string, fake: string) {
  replay.fakeOf.set(model, fake);
  replay.modelOf.set(fake, model);
}

export type PressHistory = {
  readonly pressProfile: string;
  readonly focusLost: boolean;
};

export type PressFound =
  | { readonly kind: "failed" }
  | { readonly kind: "window count" }
  | {
      readonly kind: "landed";
      readonly profile: string;
      readonly window?: string;
    };

export function groupOf(
  history: PressHistory,
  before: ModelState,
  expected: string,
  found: PressFound,
): DivergenceGroup {
  if (found.kind === "failed") return "unexplained";
  if (
    found.kind === "landed" &&
    before.running &&
    before.open.length === 0 &&
    found.profile !== ownerOf(expected)
  )
    return "Chrome reopens in its own last profile";
  if (
    before.lastProf !== history.pressProfile &&
    ownerOf(expected) === before.lastProf
  )
    return "last profile counts windows you open";
  if (history.focusLost) return "front window lost to a close or minimise";
  const fullScreen = before.fullScreen ?? [];
  const involvesFullScreen =
    fullScreen.includes(expected) ||
    (found.kind === "landed" &&
      found.window !== undefined &&
      fullScreen.includes(found.window));
  if (
    found.kind === "landed" &&
    involvesFullScreen &&
    (before.unseenMove === true || ownerOf(expected) === found.profile)
  )
    return "unseen move involving a full-screen window";
  return "unexplained";
}

type OpenedWrong = {
  readonly expected: string;
  readonly found: string;
  readonly seen: PressFound;
};

function checkOpened(
  replay: Replay,
  known: ReadonlySet<string>,
  opened: readonly string[],
): OpenedWrong | undefined {
  const fresh = appOf(replay.world, chrome).windows.filter(
    (w) => !known.has(w.id),
  );
  if (fresh.length !== opened.length)
    return {
      expected: `opens ${opened.join(",") || "nothing"}`,
      found: `opened ${String(fresh.length)}`,
      seen: { kind: "window count" },
    };
  const [model] = opened;
  const [fake] = fresh;
  if (model === undefined || fake === undefined) return undefined;
  if (fake.profile !== ownerOf(model))
    return {
      expected: `opens ${model}`,
      found: `opened one in ${String(fake.profile)}`,
      seen: { kind: "landed", profile: String(fake.profile) },
    };
  link(replay, model, fake.id);
  return undefined;
}

async function press(
  replay: Replay,
  at: number,
  step: ModelStep,
  before: ModelState,
): Promise<Divergence | undefined> {
  const { world, desk } = replay;
  const { action, after } = step;
  const known = new Set(appOf(world, chrome).windows.map((w) => w.id));
  if (action === "YouLaunchChrome")
    appOf(world, chrome).lastProfile = ownerOf(after.front);
  const result = await desk.press("3");
  const diverged = (
    expected: string,
    found: string,
    seen: PressFound,
  ): Divergence => ({
    step: at,
    action,
    expected,
    found,
    group: groupOf(replay, before, after.front, seen),
  });
  if (result.causeCode !== "SUCCESS_COMPLETED")
    return diverged("success", result.message, { kind: "failed" });
  const openedWrong = checkOpened(
    replay,
    known,
    added(after.open, before.open),
  );
  if (openedWrong !== undefined)
    return diverged(openedWrong.expected, openedWrong.found, openedWrong.seen);
  const landed = seeDesk(world).landed;
  const found =
    landed === null ? "none" : (replay.modelOf.get(landed.id) ?? "?");
  const sameChoice =
    before.mini.includes(found) &&
    before.mini.includes(after.front) &&
    ownerOf(found) === ownerOf(after.front);
  if (sameChoice) {
    const foundFake = replay.fakeOf.get(found) ?? "";
    const expectedFake = replay.fakeOf.get(after.front) ?? "";
    link(replay, after.front, foundFake);
    link(replay, found, expectedFake);
  } else if (found !== after.front)
    return diverged(after.front, found, {
      kind: "landed",
      profile: landed?.profile ?? "none",
      window: found,
    });
  replay.pressProfile = ownerOf(after.front);
  replay.focusLost = false;
  return undefined;
}

const userActionHandlers: Readonly<
  Record<
    string,
    (replay: Replay, after: ModelState, before: ModelState) => void
  >
> = {
  YouOpenAWindow: (replay, after, before) => {
    const [model = ""] = added(after.open, before.open);
    link(replay, model, userOpensWindow(replay.world, ownerOf(model)).id);
  },
  YouCloseAWindow: ({ world, fakeOf }, after, before) => {
    for (const gone of added(before.open, after.open))
      userClosesWindow(world, fakeOf.get(gone) ?? "");
  },
  YouMinimiseAWindow: ({ world, fakeOf }, after, before) => {
    for (const hidden of added(after.mini, before.mini))
      userMinimisesWindow(world, fakeOf.get(hidden) ?? "");
  },
  YouMakeFullScreen: ({ world, fakeOf }, after, before) => {
    for (const full of added(after.fullScreen ?? [], before.fullScreen ?? []))
      userMakesFullScreen(world, fakeOf.get(full) ?? "");
  },
  YouHideChrome: ({ world }) => userHidesChrome(world),
  YouQuitChrome: ({ world }) => userQuitsChrome(world),
  YouSwitchToAnotherApp: ({ world }) => userSwitchesAway(world),
};

function userActs(replay: Replay, step: ModelStep, before: ModelState) {
  const { action, after } = step;
  userActionHandlers[action]?.(replay, after, before);
  const lostFront =
    (action === "YouCloseAWindow" || action === "YouMinimiseAWindow") &&
    before.front !== "none" &&
    after.front === "none";
  if (lostFront) {
    userSwitchesAway(replay.world);
    replay.focusLost = true;
  }
}

export async function replayPath(
  path: readonly ModelStep[],
): Promise<Divergence | undefined> {
  const world = fakeWorld({
    front: "Finder",
    chromeProfiles: ["A", "B"],
    apps: {
      [chrome]: {
        running: false,
        launchProfile: "A",
      },
    },
  });
  const replay: Replay = {
    world,
    desk: fakeDesk(world),
    fakeOf: new Map(),
    modelOf: new Map(),
    pressProfile: "none",
    focusLost: false,
  };
  let before = startingState;
  try {
    for (const [at, step] of path.entries()) {
      if (step.action === "YouLaunchChrome" || step.action === "YouPress") {
        const diverged = await press(replay, at, step, before);
        if (diverged !== undefined) return diverged;
      } else userActs(replay, step, before);
      before = step.after;
    }
    return undefined;
  } finally {
    replay.desk.dispose();
  }
}
