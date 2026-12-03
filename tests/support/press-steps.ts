import fc from "fast-check";
import type { FakeDesk } from "./fake-press.ts";
import {
  appOf,
  axWindows,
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
import {
  chromeQuit,
  judgePress,
  noteReadable,
  noteUnseenMove,
  seeDesk,
  userFocused,
  userLanded,
} from "./press-rules.ts";
import type { CycleMemory } from "./press-rules.ts";

export const profiles = ["Work", "Home", "Club"] as const;

export type Act =
  | { readonly kind: "press" }
  | { readonly kind: "open"; readonly profile: number }
  | { readonly kind: "close"; readonly window: number }
  | { readonly kind: "minimise"; readonly window: number }
  | { readonly kind: "full-screen"; readonly window: number }
  | { readonly kind: "switch-away" }
  | { readonly kind: "hide" }
  | { readonly kind: "quit" };

export const act: fc.Arbitrary<Act> = fc.oneof(
  { arbitrary: fc.constant({ kind: "press" as const }), weight: 8 },
  {
    arbitrary: fc.record({
      kind: fc.constant("open" as const),
      profile: fc.nat(2),
    }),
    weight: 2,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant("close" as const),
      window: fc.nat(5),
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant("minimise" as const),
      window: fc.nat(5),
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant("full-screen" as const),
      window: fc.nat(5),
    }),
    weight: 1,
  },
  { arbitrary: fc.constant({ kind: "switch-away" as const }), weight: 1 },
  { arbitrary: fc.constant({ kind: "hide" as const }), weight: 1 },
  { arbitrary: fc.constant({ kind: "quit" as const }), weight: 1 },
);

function windowAt(world: FakeWorld, at: number) {
  const owner = appOf(world, chrome);
  if (world.front !== chrome || owner.hidden) return undefined;
  const windows = axWindows(world, chrome).filter(
    (window) => !window.minimised,
  );
  return windows[at % Math.max(windows.length, 1)];
}

export type TwoFullScreenWindows = "allowed" | "left out";

function hasFullScreenWindow(world: FakeWorld): boolean {
  return appOf(world, chrome).windows.some((window) => window.space > 1);
}

type ActContext = {
  readonly world: FakeWorld;
  readonly memory: CycleMemory;
  readonly target: ReturnType<typeof windowAt>;
  readonly twoFullScreenWindows: TwoFullScreenWindows;
};

function opensWindow({ world, memory }: ActContext, profile: number) {
  const owner = appOf(world, chrome);
  if (!owner.running || owner.hidden) return;
  userOpensWindow(world, profiles[profile] ?? "Work");
  userLanded(memory, seeDesk(world));
  if (hasFullScreenWindow(world)) noteUnseenMove(memory);
}

function makesFullScreen(context: ActContext) {
  const { world, memory, target } = context;
  if (target === undefined) return;
  if (context.twoFullScreenWindows === "left out" && hasFullScreenWindow(world))
    return;
  userMakesFullScreen(world, target.id);
  userLanded(memory, seeDesk(world));
  if (hasFullScreenWindow(world)) noteUnseenMove(memory);
}

function hides({ world, memory }: ActContext) {
  const owner = appOf(world, chrome);
  if (owner.running && owner.windows.length > 0) {
    userHidesChrome(world);
    if (hasFullScreenWindow(world)) noteUnseenMove(memory);
  }
}

function quits({ world, memory }: ActContext) {
  if (!appOf(world, chrome).running) return;
  userQuitsChrome(world);
  chromeQuit(memory);
}

const acts: Readonly<
  Record<Exclude<Act["kind"], "press" | "open">, (context: ActContext) => void>
> = {
  close: ({ world, memory, target }) => {
    if (target === undefined) return;
    const hadFullScreen = hasFullScreenWindow(world);
    userClosesWindow(world, target.id);
    userFocused(memory, seeDesk(world));
    if (hadFullScreen || hasFullScreenWindow(world)) noteUnseenMove(memory);
  },
  minimise: ({ world, memory, target }) => {
    if (target === undefined) return;
    userMinimisesWindow(world, target.id);
    userFocused(memory, seeDesk(world));
    if (hasFullScreenWindow(world)) noteUnseenMove(memory);
  },
  "full-screen": makesFullScreen,
  "switch-away": ({ world, memory }) => {
    userSwitchesAway(world);
    if (hasFullScreenWindow(world)) noteUnseenMove(memory);
  },
  hide: hides,
  quit: quits,
};

export function userActs(
  world: FakeWorld,
  memory: CycleMemory,
  step: Act,
  twoFullScreenWindows: TwoFullScreenWindows = "left out",
): void {
  const context: ActContext = {
    world,
    memory,
    target: windowAt(world, "window" in step ? step.window : 0),
    twoFullScreenWindows,
  };
  if (step.kind === "open") opensWindow(context, step.profile);
  else if (step.kind !== "press") acts[step.kind](context);
}

export async function pressAndJudge(desk: FakeDesk, memory: CycleMemory) {
  const { world } = desk;
  const before = seeDesk(world);
  if (before.chromeFront) noteReadable(memory, world);
  const result = await desk.press("3");
  if (!before.chromeFront) noteReadable(memory, world);
  return {
    result,
    broken: judgePress(before, seeDesk(world), memory, "Work"),
  };
}

export function startingWorld() {
  return fakeWorld({
    front: "Finder",
    chromeProfiles: [...profiles],
    apps: {
      [chrome]: {
        running: false,
        launchProfile: "Work",
      },
    },
  });
}
