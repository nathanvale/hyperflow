import { afterAll, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeSlotFixture } from "./support/slot-fixture.ts";
import type { SlotFixture } from "./support/slot-fixture.ts";

const fixtures: SlotFixture[] = [];

afterAll(() => {
  for (const fixture of fixtures) fixture.dispose();
});

const profileSlot = JSON.stringify({
  workspaces: { "3": { apps: ["Google Chrome"], profiles: true } },
});

function chromeWith(profiles: readonly string[] | null, titles: string[]) {
  const fixture = makeSlotFixture({
    config: profileSlot,
    frontmost: "Google Chrome",
    chrome: { version: "158.0", profiles, titles },
  });
  fixtures.push(fixture);
  return fixture;
}

const suffix = " - Google Chrome – ";

function frontProfile(fixture: SlotFixture): string {
  const title = fixture.chromeTitles()[0] ?? "";
  return title.slice(title.lastIndexOf(suffix) + suffix.length);
}

function lastLine(fixture: SlotFixture): string {
  const folder = join(
    fixture.stateHome,
    "my-agent-dojo",
    "hyperflow",
    "diagnostics",
  );
  const presses = Bun.spawnSync(["ls", "-t", folder])
    .stdout.toString()
    .split("\n");
  const newest = presses.find((name) => name.endsWith(".jsonl")) ?? "";
  const text = readFileSync(join(folder, newest), "utf8");
  return /"message":"(Slot [^"]*)"/.exec(text)?.[1] ?? "";
}

test("presses visit every window of the current profile, then move to the next profile", async () => {
  const fixture = chromeWith(
    ["Work", "Home"],
    [`A${suffix}Work`, `B${suffix}Home`, `Fake${suffix}Home${suffix}Work`],
  );
  const seen: string[] = [];
  for (let press = 0; press < 4; press += 1) {
    expect(await fixture.run(["slot", "focus", "3"])).toMatchObject({
      causeCode: "SUCCESS_COMPLETED",
    });
    seen.push(frontProfile(fixture));
  }
  expect(seen).toEqual(["Work", "Home", "Work", "Work"]);
});

test("the press line names the profile and its window count", async () => {
  const fixture = chromeWith(
    ["Work", "Home"],
    [`A${suffix}Work`, `C${suffix}Work`],
  );
  await fixture.run(["slot", "focus", "3"]);
  expect(lastLine(fixture)).toBe(
    `Slot 3: Chrome, Work (2 windows): C${suffix}Work`,
  );
});

test("a profile with no window is opened from the Profiles menu", async () => {
  const fixture = chromeWith(["Work", "Home"], [`A${suffix}Work`]);
  await fixture.run(["slot", "focus", "3"]);
  expect(fixture.log()).toContain("chrome open-profile Home");
  expect(frontProfile(fixture)).toBe("Home");
  expect(lastLine(fixture)).toBe(`Slot 3: Chrome, Home: New Tab${suffix}Home`);
});

test("a pause between presses starts counting again in the current profile", async () => {
  const fixture = chromeWith(
    ["Work", "Home"],
    [`A${suffix}Work`, `B${suffix}Home`, `C${suffix}Work`],
  );
  await fixture.run(["slot", "focus", "3"]);
  const memory = join(
    fixture.stateHome,
    "hyperflow",
    "profile-cycle",
    "3.json",
  );
  const saved: unknown = JSON.parse(readFileSync(memory, "utf8"));
  writeFileSync(memory, JSON.stringify({ ...Object(saved), at: 0 }));
  await fixture.run(["slot", "focus", "3"]);
  expect(frontProfile(fixture)).toBe("Work");
});

test("with one profile, windows without a profile name belong to it", async () => {
  const fixture = chromeWith(
    ["Solo"],
    ["A - Google Chrome", "B - Google Chrome"],
  );
  await fixture.run(["slot", "focus", "3"]);
  await fixture.run(["slot", "focus", "3"]);
  expect(fixture.log().some((line) => line.includes("open-profile"))).toBe(
    false,
  );
});

test("a missing Profiles menu fails with its own cause and records the Chrome version", async () => {
  const fixture = chromeWith(null, [`A${suffix}Work`]);
  expect(await fixture.run(["slot", "focus", "3"])).toMatchObject({
    exitCode: 3,
    causeCode: "DOMAIN_HYPERFLOW_CHROME_PROFILES_UNREADABLE",
  });
  const folder = join(
    fixture.stateHome,
    "my-agent-dojo",
    "hyperflow",
    "diagnostics",
  );
  const name =
    Bun.spawnSync(["ls", folder])
      .stdout.toString()
      .split("\n")
      .find((entry) => entry.endsWith(".jsonl")) ?? "";
  expect(readFileSync(join(folder, name), "utf8")).toContain(
    '"chromeVersion":"158.0"',
  );
});

test("window titles without a profile name fail when Chrome lists several profiles", async () => {
  const fixture = chromeWith(
    ["Work", "Home"],
    ["A - Google Chrome", "B - Google Chrome"],
  );
  expect(await fixture.run(["slot", "focus", "3"])).toMatchObject({
    causeCode: "DOMAIN_HYPERFLOW_CHROME_PROFILES_UNREADABLE",
  });
});

test("profiles on a slot that is not just Google Chrome is refused as a broken slot map", async () => {
  const fixture = makeSlotFixture({
    config: JSON.stringify({
      workspaces: { "2": { apps: ["Safari"], profiles: true } },
    }),
  });
  fixtures.push(fixture);
  expect(await fixture.run(["slot", "list"])).toMatchObject({
    causeCode: "DOMAIN_HYPERFLOW_CONFIG_UNUSABLE",
  });
});
