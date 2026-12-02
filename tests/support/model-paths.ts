import { fakeDesk } from "./fake-press.ts";
import type { FakeDesk } from "./fake-press.ts";
import {
  appOf,
  chrome,
  fakeWorld,
  userClosesWindow,
  userHidesChrome,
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
  readonly front: string;
  readonly lastProf: string;
};

export type ModelStep = {
  readonly action: string;
  readonly after: ModelState;
};

export type DivergenceGroup =
  | "last profile counts windows you open"
  | "front window lost to a close or minimise"
  | "Chrome reopens in its own last profile"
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
      front: String(read("front")),
      lastProf: String(read("lastProf")),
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
  front: "none",
  lastProf: "none",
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
  | { readonly kind: "landed"; readonly profile: string };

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
    });
  replay.pressProfile = ownerOf(after.front);
  replay.focusLost = false;
  return undefined;
}

function userActs(replay: Replay, step: ModelStep, before: ModelState) {
  const { world, fakeOf } = replay;
  const { action, after } = step;
  if (action === "YouOpenAWindow") {
    const [model = ""] = added(after.open, before.open);
    link(replay, model, userOpensWindow(world, ownerOf(model)).id);
  } else if (action === "YouCloseAWindow")
    for (const gone of added(before.open, after.open))
      userClosesWindow(world, fakeOf.get(gone) ?? "");
  else if (action === "YouMinimiseAWindow")
    for (const hidden of added(after.mini, before.mini))
      userMinimisesWindow(world, fakeOf.get(hidden) ?? "");
  else if (action === "YouHideChrome") userHidesChrome(world);
  else if (action === "YouQuitChrome") userQuitsChrome(world);
  else if (action === "YouSwitchToAnotherApp") userSwitchesAway(world);
  const lostFront =
    (action === "YouCloseAWindow" || action === "YouMinimiseAWindow") &&
    before.front !== "none" &&
    after.front === "none";
  if (lostFront) {
    userSwitchesAway(world);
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
