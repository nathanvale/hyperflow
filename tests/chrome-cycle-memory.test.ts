import { expect, test } from "bun:test";
import { fakeDesk } from "./support/fake-press.ts";
import type { FakeDesk } from "./support/fake-press.ts";
import {
  appOf,
  chrome,
  fakeWorld,
  userBringsForward,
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
