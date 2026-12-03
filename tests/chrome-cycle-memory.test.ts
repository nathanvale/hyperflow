import { expect, test } from "bun:test";
import { chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import fc from "fast-check";
import { fakeDesk } from "./support/fake-press.ts";
import type { FakeDesk } from "./support/fake-press.ts";
import {
  appOf,
  chrome,
  fakeWorld,
  userBringsForward,
  userClosesWindow,
  userMakesFullScreen,
  userSwitchesAway,
} from "./support/fake-window-system.ts";
import {
  pressAndJudge,
  startingWorld,
  userActs,
} from "./support/press-steps.ts";
import type { Act } from "./support/press-steps.ts";
import { freshMemory, seeDesk } from "./support/press-rules.ts";

async function brokenRulesAfter(acts: readonly Act[]) {
  const desk = fakeDesk(startingWorld());
  const memory = freshMemory();
  const broken: string[] = [];
  try {
    for (const step of acts)
      if (step.kind === "press") {
        const judged = await pressAndJudge(desk, memory);
        if (judged.result.causeCode !== "SUCCESS_COMPLETED")
          broken.push(judged.result.causeCode);
        broken.push(...judged.broken);
      } else userActs(desk.world, memory, step);
    return broken;
  } finally {
    desk.dispose();
  }
}

const press = { kind: "press" } as const;

test("a press with Chrome in front and every window minimised restores one", async () => {
  expect(
    await brokenRulesAfter([press, { kind: "minimise", window: 0 }, press]),
  ).toEqual([]);
});

test("a window a press opened keeps its profile after you leave its Space", async () => {
  expect(
    await brokenRulesAfter([
      press,
      press,
      press,
      { kind: "full-screen", window: 1 },
      press,
      { kind: "quit" },
      press,
    ]),
  ).toEqual([]);
});

test("coming back after switching away manually from a full-screen window lands on that profile", async () => {
  expect(
    await brokenRulesAfter([
      press,
      press,
      { kind: "full-screen", window: 0 },
      { kind: "switch-away" },
      press,
      { kind: "minimise", window: 0 },
    ]),
  ).toEqual([]);
});

test("coming back from a full-screen window after switching away manually and then quitting keeps every press rule", async () => {
  expect(
    await brokenRulesAfter([
      press,
      press,
      { kind: "full-screen", window: 0 },
      { kind: "switch-away" },
      press,
      { kind: "quit" },
      press,
    ]),
  ).toEqual([]);
});

test("a press with Chrome in front after minimising the only window on this Space raises the full-screen window instead of moving on", async () => {
  expect(
    await brokenRulesAfter([
      press,
      { kind: "full-screen", window: 0 },
      { kind: "open", profile: 0 },
      { kind: "minimise", window: 0 },
      press,
      { kind: "full-screen", window: 0 },
    ]),
  ).toEqual([]);
});

test("opening windows mid-cycle still visits each one before the next profile", async () => {
  expect(
    await brokenRulesAfter([
      press,
      { kind: "open", profile: 0 },
      press,
      { kind: "open", profile: 0 },
      { kind: "open", profile: 0 },
      press,
      press,
      press,
    ]),
  ).toEqual([]);
});

test("after a restore and a window you open yourself, the next press keeps that window and the one after moves on", async () => {
  const desk = fakeDesk(startingWorld());
  const memory = freshMemory();
  try {
    await pressAndJudge(desk, memory);
    userActs(desk.world, memory, { kind: "minimise", window: 0 });
    await pressAndJudge(desk, memory);
    userActs(desk.world, memory, { kind: "open", profile: 0 });
    const opened = seeDesk(desk.world).landed?.id;
    await pressAndJudge(desk, memory);
    const kept = seeDesk(desk.world).landed?.id;
    await pressAndJudge(desk, memory);
    expect({ kept, movedOn: seeDesk(desk.world).landed?.profile }).toEqual({
      kept: opened,
      movedOn: "Home",
    });
  } finally {
    desk.dispose();
  }
});

test.failing("with two full-screen Chrome windows, pressing visits both", async () => {
  const desk = fakeDesk(startingWorld());
  const memory = freshMemory();
  const acts: readonly Act[] = [
    press,
    { kind: "full-screen", window: 0 },
    press,
    press,
    { kind: "full-screen", window: 0 },
  ];
  try {
    for (const step of acts)
      if (step.kind === "press") await pressAndJudge(desk, memory);
      else userActs(desk.world, memory, step, "allowed");
    const showing = appOf(desk.world, chrome)
      .windows.filter((window) => !window.minimised)
      .map((window) => window.id);
    const visited = new Set<string>();
    for (let again = 0; again < 2 * showing.length + 3; again += 1) {
      await desk.press("3");
      const landed = seeDesk(desk.world).landed;
      if (landed !== null) visited.add(landed.id);
    }
    expect(showing.filter((id) => !visited.has(id))).toEqual([]);
  } finally {
    desk.dispose();
  }
});

test("after you open a window in another profile yourself and quit Chrome, a press reopens Chrome in that profile", async () => {
  const desk = fakeDesk(startingWorld());
  const memory = freshMemory();
  try {
    await pressAndJudge(desk, memory);
    userActs(desk.world, memory, { kind: "open", profile: 1 });
    userActs(desk.world, memory, { kind: "quit" });
    const judged = await pressAndJudge(desk, memory);
    expect(judged.broken).toEqual([]);
    expect(seeDesk(desk.world).landed?.profile).toBe("Home");
  } finally {
    desk.dispose();
  }
});

function twoProfilesOneAway() {
  return fakeWorld({
    front: "Finder",
    space: 2,
    chromeProfiles: ["Work", "Home"],
    apps: {
      [chrome]: {
        windows: [
          { tab: "Inbox", profile: "Work", space: 2 },
          { tab: "Recipes", profile: "Home", space: 1 },
        ],
      },
      TextEdit: { windows: [{ tab: "Notes", space: 1 }] },
    },
  });
}

function chromeLanded(desk: FakeDesk) {
  const landed = seeDesk(desk.world).landed;
  return landed === null ? null : { id: landed.id, profile: landed.profile };
}

const awayWork = { id: "1001", profile: "Work" };
const hereHome = { id: "1002", profile: "Home" };

test("coming back to Chrome from another app lands on the window you left, and only the next press switches profile", async () => {
  const desk = fakeDesk(twoProfilesOneAway());
  try {
    await desk.press("3");
    const left = chromeLanded(desk);
    await desk.press("5");
    await desk.press("3");
    const back = chromeLanded(desk);
    await desk.press("3");
    expect({ left, back, switched: chromeLanded(desk) }).toEqual({
      left: awayWork,
      back: awayWork,
      switched: hereHome,
    });
  } finally {
    desk.dispose();
  }
});

test("a press on a Chrome window you brought forward yourself stays on it", async () => {
  const desk = fakeDesk(twoProfilesOneAway());
  try {
    await desk.press("3");
    userBringsForward(desk.world, hereHome.id);
    await desk.press("3");
    const kept = chromeLanded(desk);
    await desk.press("3");
    expect({ kept, next: chromeLanded(desk) }).toEqual({
      kept: hereHome,
      next: awayWork,
    });
  } finally {
    desk.dispose();
  }
});

test("coming back to Chrome lands on the window you brought forward yourself before you left", async () => {
  const desk = fakeDesk(twoProfilesOneAway());
  try {
    await desk.press("3");
    userBringsForward(desk.world, hereHome.id);
    userSwitchesAway(desk.world);
    desk.world.space = 2;
    await desk.press("3");
    expect(chromeLanded(desk)).toEqual(hereHome);
  } finally {
    desk.dispose();
  }
});

const fullScreenSlots = {
  "3": { apps: ["Google Chrome"], profiles: true, description: "Chrome" },
  "4": { apps: ["Claude"], description: "Claude" },
  "6": { apps: ["Finder"], description: "Finder" },
};

function chromeWithFullScreen() {
  const world = fakeWorld({
    front: chrome,
    space: 1,
    chromeProfiles: ["Work", "Personal"],
    apps: {
      [chrome]: {
        windows: [
          { tab: "Monash", profile: "Work", space: 1 },
          { tab: "Docs", profile: "Personal", space: 1 },
        ],
      },
      Claude: { windows: [{ tab: "Chat", space: 1 }] },
    },
  });
  const [normal, fullScreen] = appOf(world, chrome).windows;
  if (normal === undefined || fullScreen === undefined)
    throw new Error("Expected two Chrome windows.");
  userMakesFullScreen(world, fullScreen.id);
  userBringsForward(world, normal.id);
  return {
    world,
    normal: { id: normal.id, profile: normal.profile },
    fullScreen: { id: fullScreen.id, profile: fullScreen.profile },
  };
}

test("coming back to Chrome lands on a full-screen window left for another slot", async () => {
  const setup = chromeWithFullScreen();
  const desk = fakeDesk(setup.world, fullScreenSlots);
  try {
    await desk.press("3");
    const left = chromeLanded(desk);
    await desk.press("4");
    await desk.press("3");
    expect({ left, back: chromeLanded(desk) }).toEqual({
      left: setup.fullScreen,
      back: setup.fullScreen,
    });
  } finally {
    desk.dispose();
  }
});

test("coming back to Chrome lands on a full-screen window left for Finder", async () => {
  const setup = chromeWithFullScreen();
  const desk = fakeDesk(setup.world, fullScreenSlots);
  try {
    await desk.press("3");
    await desk.press("6");
    await desk.press("3");
    expect(chromeLanded(desk)).toEqual(setup.fullScreen);
  } finally {
    desk.dispose();
  }
});

test("clicking a normal Chrome window still wins over a full-screen window after leaving via another slot", async () => {
  const setup = chromeWithFullScreen();
  const desk = fakeDesk(setup.world, fullScreenSlots);
  try {
    await desk.press("3");
    userBringsForward(desk.world, setup.normal.id);
    await desk.press("4");
    await desk.press("3");
    expect(chromeLanded(desk)).toEqual(setup.normal);
  } finally {
    desk.dispose();
  }
});

test("coming back to Chrome lands on a full-screen window you brought forward yourself before pressing another slot", async () => {
  const setup = chromeWithFullScreen();
  const desk = fakeDesk(setup.world, fullScreenSlots);
  try {
    userBringsForward(desk.world, setup.fullScreen.id);
    await desk.press("4");
    await desk.press("3");
    expect(chromeLanded(desk)).toEqual(setup.fullScreen);
  } finally {
    desk.dispose();
  }
});

test("coming back to Chrome falls back to the remaining normal window when the full-screen window closed", async () => {
  const setup = chromeWithFullScreen();
  const desk = fakeDesk(setup.world, fullScreenSlots);
  try {
    await desk.press("3");
    await desk.press("4");
    userClosesWindow(desk.world, setup.fullScreen.id);
    await desk.press("3");
    expect(chromeLanded(desk)).toEqual(setup.normal);
  } finally {
    desk.dispose();
  }
});

test("leaving full-screen Chrome via a shared non-profile slot still returns to the full-screen window", async () => {
  const setup = chromeWithFullScreen();
  const desk = fakeDesk(setup.world, {
    "3": {
      apps: ["Google Chrome", "Claude"],
      description: "Chrome and Claude",
    },
  });
  try {
    userBringsForward(desk.world, setup.fullScreen.id);
    const leave = await desk.press("3");
    const back = await desk.press("3");
    expect({
      leave: leave.causeCode,
      back: back.causeCode,
      landed: chromeLanded(desk),
    }).toEqual({
      leave: "SUCCESS_COMPLETED",
      back: "SUCCESS_COMPLETED",
      landed: setup.fullScreen,
    });
  } finally {
    desk.dispose();
  }
});

test("pressing another slot still activates it and records a diagnostic when the Chrome slot folder is unwritable", async () => {
  const setup = chromeWithFullScreen();
  const desk = fakeDesk(setup.world, fullScreenSlots);
  const profileFolder = join(desk.stateHome, "hyperflow", "profile-cycle");
  mkdirSync(profileFolder, { recursive: true });
  chmodSync(profileFolder, 0o500);
  try {
    userBringsForward(desk.world, setup.fullScreen.id);
    const pressed = await desk.press("4");
    const failureEvents = desk
      .events()
      .filter((line) => line.includes('"press.return-record-failed"'));
    expect({
      causeCode: pressed.causeCode,
      front: desk.world.front,
      recordedFailure: failureEvents.length > 0,
    }).toEqual({
      causeCode: "SUCCESS_COMPLETED",
      front: "Claude",
      recordedFailure: true,
    });
  } finally {
    chmodSync(profileFolder, 0o700);
    desk.dispose();
  }
});

type ReturnStep =
  | { readonly kind: "press-chrome" }
  | { readonly kind: "focus"; readonly window: number }
  | { readonly kind: "leave-and-return" };

const returnStep: fc.Arbitrary<ReturnStep> = fc.oneof(
  { arbitrary: fc.constant({ kind: "press-chrome" as const }), weight: 3 },
  {
    arbitrary: fc.record({
      kind: fc.constant("focus" as const),
      window: fc.nat(3),
    }),
    weight: 2,
  },
  { arbitrary: fc.constant({ kind: "leave-and-return" as const }), weight: 3 },
);

test("leaving Chrome for another slot and returning lands on the window you left, full screen or normal", async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.integer({ min: 1, max: 3 }),
      fc.array(returnStep, { minLength: 1, maxLength: 12 }),
      async (normalCount, steps) => {
        const profiles = ["Work", "Personal", "Club"];
        const world = fakeWorld({
          front: chrome,
          space: 1,
          chromeProfiles: profiles,
          apps: {
            [chrome]: {
              windows: [
                ...Array.from({ length: normalCount }, (_, at) => ({
                  tab: `Normal ${String(at + 1)}`,
                  profile: profiles[at % profiles.length] ?? "Work",
                  space: 1,
                })),
                { tab: "Full Screen", profile: "Personal", space: 1 },
              ],
            },
            Claude: { windows: [{ tab: "Chat", space: 1 }] },
          },
        });
        const windows = appOf(world, chrome).windows;
        const fullScreen = windows.at(-1);
        const firstNormal = windows[0];
        if (fullScreen === undefined || firstNormal === undefined)
          throw new Error("Expected Chrome windows.");
        userMakesFullScreen(world, fullScreen.id);
        userBringsForward(world, firstNormal.id);
        const desk = fakeDesk(world, fullScreenSlots);
        const sequence: readonly ReturnStep[] = [
          ...steps,
          { kind: "leave-and-return" },
        ];
        try {
          for (const step of sequence) {
            if (step.kind === "press-chrome") {
              await desk.press("3");
            } else if (step.kind === "focus") {
              const all = appOf(world, chrome).windows;
              const target = all[step.window % all.length];
              if (target !== undefined) userBringsForward(world, target.id);
            } else {
              const before = chromeLanded(desk);
              await desk.press("4");
              await desk.press("3");
              expect(chromeLanded(desk)).toEqual(before);
            }
          }
        } finally {
          desk.dispose();
        }
      },
    ),
    { numRuns: 40 },
  );
});
