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
import { appOf, chrome } from "./support/fake-window-system.ts";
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
