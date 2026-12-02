import { afterAll, expect, test } from "bun:test";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeSlotFixture } from "./support/slot-fixture.ts";
import type { SlotFixture } from "./support/slot-fixture.ts";

const fixtures: SlotFixture[] = [];

afterAll(() => {
  for (const fixture of fixtures) fixture.dispose();
});

const suffix = " - Google Chrome – ";

function chromeWith(titles: string[], vanish?: string) {
  const fixture = makeSlotFixture({
    config: JSON.stringify({
      workspaces: { "3": { apps: ["Google Chrome"], profiles: true } },
    }),
    frontmost: "Google Chrome",
    chrome:
      vanish === undefined
        ? { version: "158.0", titles }
        : { version: "158.0", titles, vanish },
  });
  fixtures.push(fixture);
  return fixture;
}

function frontProfile(fixture: SlotFixture): string {
  const title = fixture.chromeTitles()[0] ?? "";
  const at = title.lastIndexOf(suffix);
  return at < 0 ? "(none)" : title.slice(at + suffix.length);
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

async function pressTimes(fixture: SlotFixture, times: number) {
  const seen: string[] = [];
  for (let press = 0; press < times; press += 1) {
    expect(await fixture.run(["slot", "focus", "3"])).toMatchObject({
      causeCode: "SUCCESS_COMPLETED",
    });
    seen.push(frontProfile(fixture));
  }
  return seen;
}

test("presses visit every window of the current profile, then the next profile's", async () => {
  const fixture = chromeWith([
    `A${suffix}Work`,
    `B${suffix}Home`,
    `Fake${suffix}Home${suffix}Work`,
  ]);
  expect(await pressTimes(fixture, 4)).toEqual([
    "Work",
    "Home",
    "Work",
    "Work",
  ]);
});

test("the press line names the profile and its window count", async () => {
  const fixture = chromeWith([`A${suffix}Work`, `C${suffix}Work`]);
  await fixture.run(["slot", "focus", "3"]);
  expect(recordText(fixture)).toContain(
    `Slot 3: Chrome, Work (2 windows): C${suffix}Work`,
  );
});

test("only windows that exist are visited; no window is ever opened", async () => {
  const fixture = chromeWith([`A${suffix}Work`, `B${suffix}Work`]);
  expect(await pressTimes(fixture, 3)).toEqual(["Work", "Work", "Work"]);
  expect(fixture.log().filter((line) => line.startsWith("open"))).toEqual([]);
});

test("a pause between presses starts counting again in the current profile", async () => {
  const fixture = chromeWith([
    `A${suffix}Work`,
    `B${suffix}Home`,
    `C${suffix}Work`,
  ]);
  await fixture.run(["slot", "focus", "3"]);
  const file = join(fixture.stateHome, "hyperflow", "profile-cycle", "3.json");
  const saved: unknown = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, JSON.stringify({ ...Object(saved), at: 0 }));
  await fixture.run(["slot", "focus", "3"]);
  expect(frontProfile(fixture)).toBe("Work");
});

test("windows without a profile name are cycled as one group, last", async () => {
  const fixture = chromeWith([`A${suffix}Work`, "Incognito - Google Chrome"]);
  expect(await pressTimes(fixture, 2)).toEqual(["(none)", "Work"]);
  expect(recordText(fixture)).toContain(
    "Slot 3: Chrome, no profile (1 windows)",
  );
});

test("the press record holds the Chrome version", async () => {
  const fixture = chromeWith([`A${suffix}Work`]);
  await fixture.run(["slot", "focus", "3"]);
  expect(recordText(fixture)).toContain('"chromeVersion":"158.0"');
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

test("a window that closes before the raise is skipped: the press picks again and raises another", async () => {
  const fixture = chromeWith(
    [`A${suffix}Work`, `B${suffix}Work`, `C${suffix}Work`],
    `C${suffix}Work`,
  );
  expect(await fixture.run(["slot", "focus", "3"])).toMatchObject({
    causeCode: "SUCCESS_COMPLETED",
  });
  expect(fixture.chromeTitles()[0]).toBe(`B${suffix}Work`);
  expect(
    fixture.log().filter((line) => line.startsWith("chrome raise")),
  ).toEqual([`chrome raise C${suffix}Work`, `chrome raise B${suffix}Work`]);
});
