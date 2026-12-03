import { afterAll, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { makeSlotFixture } from "./support/slot-fixture.ts";
import type { SlotFixture } from "./support/slot-fixture.ts";

const fixtures: SlotFixture[] = [];

afterAll(() => {
  for (const fixture of fixtures) fixture.dispose();
});

const suffix = " - Google Chrome – ";
const workTab = `New Tab${suffix}Work`;
const homeTab = `New Tab${suffix}Home`;

function chromeWithOneWorkTab(openAlso?: string) {
  const fixture = makeSlotFixture({
    config: JSON.stringify({
      workspaces: { "3": { apps: ["Google Chrome"], profiles: true } },
    }),
    frontmost: "Google Chrome",
    chrome: {
      version: "158.0",
      titles: [workTab],
      profiles: ["Work", "Home"],
      ...(openAlso === undefined ? {} : { openAlso }),
    },
  });
  fixtures.push(fixture);
  return fixture;
}

function savedWindowProfiles(fixture: SlotFixture): unknown {
  const saved: unknown = JSON.parse(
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
  return Reflect.get(Object(saved), "windowProfiles");
}

function recordText(fixture: SlotFixture): string {
  const folder = join(
    fixture.stateHome,
    "my-agent-dojo",
    "hyperflow",
    "diagnostics",
  );
  return readdirSync(folder)
    .filter((name) => name.endsWith(".jsonl"))
    .map((name) => readFileSync(join(folder, name), "utf8"))
    .join("\n");
}

test("a window opened for a profile beside another New Tab window gets that profile, by its window id", async () => {
  const fixture = chromeWithOneWorkTab();
  expect(await fixture.run(["slot", "focus", "3"])).toMatchObject({
    causeCode: "SUCCESS_COMPLETED",
  });
  expect(fixture.log()).toContain("chrome open-profile Home");
  const known = savedWindowProfiles(fixture);
  expect(known).toMatchObject({ [homeTab]: "Home" });
  expect(Reflect.get(Object(known), workTab)).not.toBe("Home");
});

test("when two windows appear after the profile click, no profile is recorded for either and the press record says so", async () => {
  const restored = `Restored${suffix}Work`;
  const fixture = chromeWithOneWorkTab(restored);
  expect(await fixture.run(["slot", "focus", "3"])).toMatchObject({
    causeCode: "SUCCESS_COMPLETED",
  });
  const known: unknown = savedWindowProfiles(fixture);
  expect(Reflect.get(Object(known), homeTab)).toBeUndefined();
  expect(Reflect.get(Object(known), restored)).toBeUndefined();
  expect(recordText(fixture)).toContain(
    '"unrecorded":"2 new windows appeared after the profile click"',
  );
});
