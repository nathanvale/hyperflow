import { expect, test } from "bun:test";
import fc from "fast-check";
import { fakeDesk } from "./support/fake-press.ts";
import {
  act,
  pressAndJudge,
  profiles,
  startingWorld,
  userActs,
} from "./support/press-steps.ts";
import {
  appOf,
  chrome,
  fakeWorld,
  userBringsForward,
  userMakesFullScreen,
} from "./support/fake-window-system.ts";
import { freshMemory, seeDesk } from "./support/press-rules.ts";

test("every press keeps every press rule", async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(act, { minLength: 1, maxLength: 25 }),
      async (acts) => {
        const world = startingWorld();
        const desk = fakeDesk(world);
        const memory = freshMemory();
        try {
          for (const [at, step] of acts.entries()) {
            if (step.kind !== "press") {
              userActs(world, memory, step);
              continue;
            }
            const { result, broken } = await pressAndJudge(desk, memory);
            if (result.causeCode !== "SUCCESS_COMPLETED" || broken.length > 0)
              throw new Error(
                `press ${String(at)} ${result.causeCode} ${result.message} broke ${broken.join(", ")}`,
              );
          }
        } finally {
          desk.dispose();
        }
      },
    ),
    { numRuns: 150 },
  );
}, 120_000);

test("pressing again and again visits every showing window", async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(act, { maxLength: 15 }), async (acts) => {
      const world = startingWorld();
      const desk = fakeDesk(world);
      const memory = freshMemory();
      try {
        for (const step of acts)
          if (step.kind === "press") {
            await pressAndJudge(desk, memory);
          } else userActs(world, memory, step);
        await desk.press("3");
        const showing = new Set(
          appOf(world, chrome)
            .windows.filter((window) => !window.minimised)
            .map((window) => window.id),
        );
        const visited = new Set<string>();
        for (
          let press = 0;
          press < 2 * showing.size + profiles.length;
          press += 1
        ) {
          await desk.press("3");
          const landed = seeDesk(world).landed;
          if (landed !== null) visited.add(landed.id);
        }
        expect([...showing].filter((id) => !visited.has(id))).toEqual([]);
      } finally {
        desk.dispose();
      }
    }),
    { numRuns: 100 },
  );
}, 120_000);

test("after an unseen move away from a full-screen window, ComesBackToYourLastProfile is not judged", async () => {
  const desk = fakeDesk(startingWorld());
  const memory = freshMemory();
  try {
    await pressAndJudge(desk, memory);
    await pressAndJudge(desk, memory);
    userActs(desk.world, memory, { kind: "full-screen", window: 0 });
    userActs(desk.world, memory, { kind: "switch-away" });
    const judged = await pressAndJudge(desk, memory);
    expect({
      causeCode: judged.result.causeCode,
      broken: judged.broken,
      landedProfile: seeDesk(desk.world).landed?.profile,
      unseenMove: memory.unseenMove,
    }).toEqual({
      causeCode: "SUCCESS_COMPLETED",
      broken: [],
      landedProfile: "Work",
      unseenMove: false,
    });
  } finally {
    desk.dispose();
  }
});

test("leaving full-screen Chrome by a slot press keeps ComesBackToYourLastProfile active and returns to it", async () => {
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
  const desk = fakeDesk(world, {
    "3": { apps: ["Google Chrome"], profiles: true, description: "Chrome" },
    "4": { apps: ["Claude"], description: "Claude" },
  });
  const memory = freshMemory();
  try {
    await pressAndJudge(desk, memory);
    await desk.press("4");
    const judged = await pressAndJudge(desk, memory);
    const landed = seeDesk(desk.world).landed;
    expect({
      causeCode: judged.result.causeCode,
      broken: judged.broken,
      landed:
        landed === null ? null : { id: landed.id, profile: landed.profile },
      unseenMove: memory.unseenMove,
    }).toEqual({
      causeCode: "SUCCESS_COMPLETED",
      broken: [],
      landed: { id: fullScreen.id, profile: fullScreen.profile },
      unseenMove: false,
    });
  } finally {
    desk.dispose();
  }
});

test("after an unseen move away from a full-screen window in the same profile, BringsYouBackToTheWindowYouLeft is not judged", async () => {
  const desk = fakeDesk(startingWorld());
  const memory = freshMemory();
  try {
    await pressAndJudge(desk, memory);
    userActs(desk.world, memory, { kind: "open", profile: 0 });
    userActs(desk.world, memory, { kind: "full-screen", window: 3 });
    userActs(desk.world, memory, { kind: "switch-away" });
    const judged = await pressAndJudge(desk, memory);
    expect({
      causeCode: judged.result.causeCode,
      broken: judged.broken,
      landedProfile: seeDesk(desk.world).landed?.profile,
      unseenMove: memory.unseenMove,
    }).toEqual({
      causeCode: "SUCCESS_COMPLETED",
      broken: [],
      landedProfile: "Work",
      unseenMove: false,
    });
  } finally {
    desk.dispose();
  }
});

test("leaving a full-screen window by a slot press keeps BringsYouBackToTheWindowYouLeft active and returns to it", async () => {
  const world = fakeWorld({
    front: chrome,
    space: 1,
    chromeProfiles: ["Work"],
    apps: {
      [chrome]: {
        windows: [
          { tab: "Monash", profile: "Work", space: 1 },
          { tab: "Docs", profile: "Work", space: 1 },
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
  const desk = fakeDesk(world, {
    "3": { apps: ["Google Chrome"], profiles: true, description: "Chrome" },
    "4": { apps: ["Claude"], description: "Claude" },
  });
  const memory = freshMemory();
  try {
    await pressAndJudge(desk, memory);
    await desk.press("4");
    const judged = await pressAndJudge(desk, memory);
    const landed = seeDesk(desk.world).landed;
    expect({
      causeCode: judged.result.causeCode,
      broken: judged.broken,
      landed:
        landed === null ? null : { id: landed.id, profile: landed.profile },
      unseenMove: memory.unseenMove,
    }).toEqual({
      causeCode: "SUCCESS_COMPLETED",
      broken: [],
      landed: { id: fullScreen.id, profile: fullScreen.profile },
      unseenMove: false,
    });
  } finally {
    desk.dispose();
  }
});

test("after an unseen switch-away with a normal window on another desktop Space, return rules are still judged", async () => {
  const world = fakeWorld({
    front: "Finder",
    space: 1,
    chromeProfiles: ["Work", "Personal"],
    apps: {
      [chrome]: {
        windows: [
          { tab: "Monash", profile: "Work", space: 2 },
          { tab: "Docs", profile: "Personal", space: 2 },
        ],
      },
    },
  });
  const [, second] = appOf(world, chrome).windows;
  if (second === undefined) throw new Error("Expected two Chrome windows.");
  const desk = fakeDesk(world);
  const memory = freshMemory();
  try {
    await pressAndJudge(desk, memory);
    await pressAndJudge(desk, memory);
    userActs(desk.world, memory, { kind: "switch-away" });
    const unseenMoveBeforePress = memory.unseenMove;
    const judged = await pressAndJudge(desk, memory);
    const landed = seeDesk(desk.world).landed;
    expect({
      unseenMoveBeforePress,
      causeCode: judged.result.causeCode,
      broken: judged.broken,
      landed:
        landed === null ? null : { id: landed.id, profile: landed.profile },
      unseenMove: memory.unseenMove,
    }).toEqual({
      unseenMoveBeforePress: false,
      causeCode: "SUCCESS_COMPLETED",
      broken: [],
      landed: { id: second.id, profile: second.profile },
      unseenMove: false,
    });
  } finally {
    desk.dispose();
  }
});

test("after an unseen move reorders another profile, a press resyncs cycle memory before returning to it", async () => {
  const desk = fakeDesk(startingWorld());
  const memory = freshMemory();
  try {
    await pressAndJudge(desk, memory);
    userActs(desk.world, memory, { kind: "open", profile: 0 });
    const [normalWork, fullScreenWork] = appOf(desk.world, chrome).windows;
    if (normalWork === undefined || fullScreenWork === undefined)
      throw new Error("Expected two Work windows.");
    userActs(desk.world, memory, { kind: "full-screen", window: 1 });
    expect(memory.lastIn.get("Work")).toBe(fullScreenWork.id);
    userActs(desk.world, memory, { kind: "switch-away" });
    userActs(desk.world, memory, { kind: "open", profile: 1 });
    const homeWindow = seeDesk(desk.world).landed;
    if (homeWindow === null) throw new Error("Expected a Home window.");
    const first = await pressAndJudge(desk, memory);
    const workAfterResync = memory.lastIn.get("Work");
    const homeAfterResync = memory.lastIn.get("Home");
    const second = await pressAndJudge(desk, memory);
    const third = await pressAndJudge(desk, memory);
    const landed = seeDesk(desk.world).landed;
    expect({
      first: first.broken,
      second: second.broken,
      third: third.broken,
      workAfterResync,
      homeAfterResync,
      landed:
        landed === null ? null : { id: landed.id, profile: landed.profile },
      workRemembered: memory.lastIn.get("Work"),
      unseenMove: memory.unseenMove,
    }).toEqual({
      first: [],
      second: [],
      third: [],
      workAfterResync: undefined,
      homeAfterResync: homeWindow.id,
      landed: { id: normalWork.id, profile: "Work" },
      workRemembered: normalWork.id,
      unseenMove: false,
    });
  } finally {
    desk.dispose();
  }
});

test("an unseen move involving a full-screen window in another profile keeps normal-window lastIn intact", async () => {
  const world = fakeWorld({
    front: chrome,
    space: 1,
    chromeProfiles: ["Work", "Home", "Club"],
    apps: {
      [chrome]: {
        windows: [
          { tab: "W1", profile: "Work", space: 1 },
          { tab: "W2", profile: "Work", space: 1 },
          { tab: "H1", profile: "Home", space: 1 },
        ],
      },
    },
  });
  const [w1, w2, h1] = appOf(world, chrome).windows;
  if (w1 === undefined || w2 === undefined || h1 === undefined)
    throw new Error("Expected three Chrome windows.");
  userMakesFullScreen(world, h1.id);
  userBringsForward(world, w1.id);
  const desk = fakeDesk(world);
  const memory = freshMemory();
  try {
    await pressAndJudge(desk, memory);
    await pressAndJudge(desk, memory);
    expect(seeDesk(desk.world).landed?.id).toBe(h1.id);
    expect(memory.lastIn.get("Work")).toBe(w2.id);
    userActs(desk.world, memory, { kind: "close", window: 0 });
    userActs(desk.world, memory, { kind: "open", profile: 2 });
    expect(memory.unseenMove).toBe(true);
    const kept = await pressAndJudge(desk, memory);
    expect({
      broken: kept.broken,
      unseenMove: memory.unseenMove,
      workRemembered: memory.lastIn.get("Work"),
    }).toEqual({
      broken: [],
      unseenMove: false,
      workRemembered: w2.id,
    });
    const switched = await pressAndJudge(desk, memory);
    expect({
      broken: switched.broken,
      landed: seeDesk(desk.world).landed?.id,
      workRemembered: memory.lastIn.get("Work"),
    }).toEqual({
      broken: [],
      landed: w2.id,
      workRemembered: w2.id,
    });
  } finally {
    desk.dispose();
  }
});

test("switching to a normal-window profile while unseenMove is set still judges BringsYouBackToTheWindowYouLeft", async () => {
  const world = fakeWorld({
    front: chrome,
    space: 1,
    chromeProfiles: ["Work", "Home", "Club"],
    apps: {
      [chrome]: {
        windows: [
          { tab: "W1", profile: "Work", space: 1 },
          { tab: "W2", profile: "Work", space: 1 },
          { tab: "H1", profile: "Home", space: 1 },
          { tab: "C1", profile: "Club", space: 1 },
          { tab: "C2", profile: "Club", space: 1 },
        ],
      },
    },
  });
  const [, w2, h1] = appOf(world, chrome).windows;
  if (w2 === undefined || h1 === undefined)
    throw new Error("Expected five Chrome windows.");
  const desk = fakeDesk(world);
  const memory = freshMemory();
  try {
    await pressAndJudge(desk, memory);
    await pressAndJudge(desk, memory);
    expect(seeDesk(desk.world).landed?.id).toBe(h1.id);
    userActs(desk.world, memory, { kind: "full-screen", window: 0 });
    await pressAndJudge(desk, memory);
    await pressAndJudge(desk, memory);
    const clubFront = seeDesk(desk.world).landed;
    expect(clubFront?.profile).toBe("Club");
    expect(memory.lastIn.get("Work")).toBe(w2.id);
    expect(memory.unseenMove).toBe(false);
    const spaceOne = appOf(desk.world, chrome).windows.filter(
      (window) => !window.minimised && window.space === 1,
    );
    const otherClubIndex = spaceOne.findIndex(
      (window) => window.profile === "Club" && window.id !== clubFront?.id,
    );
    userActs(desk.world, memory, { kind: "minimise", window: otherClubIndex });
    expect(memory.unseenMove).toBe(true);
    expect(seeDesk(desk.world).landed?.id).toBe(clubFront?.id);
    const switched = await pressAndJudge(desk, memory);
    expect({
      broken: switched.broken,
      landed: seeDesk(desk.world).landed?.id,
      workRemembered: memory.lastIn.get("Work"),
      unseenMove: memory.unseenMove,
    }).toEqual({
      broken: [],
      landed: w2.id,
      workRemembered: w2.id,
      unseenMove: false,
    });
  } finally {
    desk.dispose();
  }
});
