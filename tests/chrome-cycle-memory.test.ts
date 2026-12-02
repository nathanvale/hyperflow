import { expect, test } from "bun:test";
import { fakeDesk } from "./support/fake-press.ts";
import { appOf, chrome } from "./support/fake-window-system.ts";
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

test("after a restore, the next press moves on instead of revisiting it", async () => {
  const desk = fakeDesk(startingWorld());
  const memory = freshMemory();
  try {
    await pressAndJudge(desk, memory);
    userActs(desk.world, memory, { kind: "minimise", window: 0 });
    await pressAndJudge(desk, memory);
    userActs(desk.world, memory, { kind: "open", profile: 0 });
    await pressAndJudge(desk, memory);
    expect(seeDesk(desk.world).landed?.profile).toBe("Home");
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
