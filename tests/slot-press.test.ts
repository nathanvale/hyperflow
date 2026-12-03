import { afterAll, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { makeSlotFixture } from "./support/slot-fixture.ts";
import type { SlotFixture } from "./support/slot-fixture.ts";

const fixtures: SlotFixture[] = [];

afterAll(() => {
  for (const fixture of fixtures) fixture.dispose();
});

const tail = " - Google Chrome – ";

function recordFolder(fixture: SlotFixture): string {
  return join(fixture.stateHome, "my-agent-dojo", "hyperflow", "diagnostics");
}

function pressFiles(fixture: SlotFixture): readonly string[] {
  return readdirSync(recordFolder(fixture)).filter((name) =>
    name.endsWith(".jsonl"),
  );
}

test("a burst of presses while one runs: each extra press is refused and logged, and the cycle moves once", async () => {
  const fixture = makeSlotFixture({
    config: JSON.stringify({
      workspaces: { "3": { apps: ["Google Chrome"], profiles: true } },
    }),
    frontmost: "Google Chrome",
    frontmostGated: true,
    chrome: {
      version: "158.0",
      titles: [`A${tail}Work`, `B${tail}Work`, `C${tail}Home`],
      profiles: ["Work", "Home"],
    },
  });
  fixtures.push(fixture);
  const first = fixture.run(["slot", "focus", "3"]);
  await Bun.spawn(["cat", fixture.readyFifo], { stdout: "ignore" }).exited;
  const refused = [];
  for (let press = 0; press < 3; press += 1)
    refused.push(await fixture.run(["slot", "focus", "3"]));
  await Bun.spawn(["sh", "-c", `echo go > '${fixture.releaseFifo}'`]).exited;
  expect(await first).toMatchObject({ causeCode: "SUCCESS_COMPLETED" });
  expect(refused.map((result) => result.causeCode)).toEqual([
    "DOMAIN_HYPERFLOW_SLOT_HELD",
    "DOMAIN_HYPERFLOW_SLOT_HELD",
    "DOMAIN_HYPERFLOW_SLOT_HELD",
  ]);
  expect(
    fixture.log().filter((line) => line.startsWith("chrome raise")),
  ).toHaveLength(1);
  const state: unknown = JSON.parse(
    readFileSync(
      join(
        fixture.stateHome,
        "nathanvale",
        "hyperflow",
        "profile-cycle",
        "3.json",
      ),
      "utf8",
    ),
  );
  expect(state).toMatchObject({ profile: "Work", presses: 2 });
  expect(pressFiles(fixture)).toHaveLength(4);
});

test("press records are pruned: after many presses at most 50 record files remain", async () => {
  const fixture = makeSlotFixture({
    slots: { "3": ["Google Chrome"] },
    frontmost: "Ghostty",
  });
  fixtures.push(fixture);
  for (let press = 0; press < 55; press += 1)
    await fixture.run(["slot", "plan", "3"]);
  expect(pressFiles(fixture).length).toBeLessThanOrEqual(50);
  expect(pressFiles(fixture).length).toBeGreaterThan(40);
});
