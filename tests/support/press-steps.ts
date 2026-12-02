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
  seeDesk,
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

export function userActs(
  world: FakeWorld,
  memory: CycleMemory,
  step: Act,
  twoFullScreenWindows: TwoFullScreenWindows = "left out",
): void {
  const owner = appOf(world, chrome);
  const target = windowAt(world, "window" in step ? step.window : 0);
  if (step.kind === "open" && owner.running && !owner.hidden) {
    userOpensWindow(world, profiles[step.profile] ?? "Work");
    userLanded(memory, seeDesk(world));
  } else if (step.kind === "close" && target !== undefined)
    userClosesWindow(world, target.id);
  else if (step.kind === "minimise" && target !== undefined)
    userMinimisesWindow(world, target.id);
  else if (
    step.kind === "full-screen" &&
    target !== undefined &&
    (twoFullScreenWindows === "allowed" || !hasFullScreenWindow(world))
  ) {
    userMakesFullScreen(world, target.id);
    userLanded(memory, seeDesk(world));
  } else if (step.kind === "switch-away") userSwitchesAway(world);
  else if (step.kind === "hide" && owner.running && owner.windows.length > 0)
    userHidesChrome(world);
  else if (step.kind === "quit" && owner.running) {
    userQuitsChrome(world);
    chromeQuit(memory);
  }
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
