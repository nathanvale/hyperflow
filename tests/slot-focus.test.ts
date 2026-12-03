import { afterAll, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeSlotFixture } from "./support/slot-fixture.ts";
import type { SlotFixture } from "./support/slot-fixture.ts";

const fixtures: SlotFixture[] = [];

afterAll(() => {
  for (const fixture of fixtures) fixture.dispose();
});

function fixtureWith(options: Parameters<typeof makeSlotFixture>[0]) {
  const fixture = makeSlotFixture(options);
  fixtures.push(fixture);
  return fixture;
}

test("an app that is not in front is opened, once", async () => {
  const fixture = fixtureWith({
    slots: { "3": ["Google Chrome"] },
    frontmost: "Ghostty",
  });
  expect(await fixture.run(["slot", "focus", "3"])).toMatchObject({
    exitCode: 0,
    causeCode: "SUCCESS_COMPLETED",
  });
  expect(fixture.log()).toEqual(["open -a Google Chrome"]);
});

test("an app that is already in front steps to its next window and is not opened again", async () => {
  const fixture = fixtureWith({
    slots: { "3": ["Google Chrome"] },
    frontmost: "Google Chrome",
  });
  expect(await fixture.run(["slot", "focus", "3"])).toMatchObject({
    causeCode: "SUCCESS_COMPLETED",
  });
  expect(fixture.log()).toHaveLength(1);
  expect(fixture.log()[0]).toContain("AXRaise");
});

test("pressing the same slot again keeps stepping through windows", async () => {
  const fixture = fixtureWith({
    slots: { "3": ["Google Chrome"] },
    frontmost: "Ghostty",
  });
  await fixture.run(["slot", "focus", "3"]);
  fixture.setFrontmost("Google Chrome");
  await fixture.run(["slot", "focus", "3"]);
  await fixture.run(["slot", "focus", "3"]);
  expect(fixture.log().map((line) => line.split(" ")[0])).toEqual([
    "open",
    "osascript",
    "osascript",
  ]);
});

test("an app whose process has another name is recognised as in front", async () => {
  const fixture = fixtureWith({
    slots: { "2": ["Visual Studio Code"] },
    frontmost: "Code",
  });
  await fixture.run(["slot", "focus", "2"]);
  expect(fixture.log()[0]).toContain("AXRaise");
});

test("a config can name a process for an app", async () => {
  const fixture = fixtureWith({
    config: JSON.stringify({
      workspaces: { 9: { apps: ["Odd App"] } },
      processNames: { "Odd App": "oddapp" },
    }),
    frontmost: "oddapp",
  });
  await fixture.run(["slot", "focus", "9"]);
  expect(fixture.log()[0]).toContain("AXRaise");
});

test("a slot with several apps opens them all and ends on the first", async () => {
  const fixture = fixtureWith({
    slots: { H: ["Mail", "Calendar", "Music"] },
    frontmost: "Ghostty",
  });
  await fixture.run(["slot", "focus", "H"]);
  expect(fixture.log()).toEqual([
    "open -a Calendar",
    "open -a Music",
    "open -a Mail",
  ]);
});

test("a slot with several apps moves to the next app, and wraps", async () => {
  const fixture = fixtureWith({
    slots: { H: ["Mail", "Calendar"] },
    frontmost: "Mail",
  });
  await fixture.run(["slot", "focus", "H"]);
  fixture.setFrontmost("Calendar");
  await fixture.run(["slot", "focus", "H"]);
  expect(fixture.log()).toEqual(["open -a Calendar", "open -a Mail"]);
});

test("Finder gets a window on every press, and steps windows when already in front", async () => {
  const fixture = fixtureWith({
    slots: { F: ["Finder"] },
    frontmost: "Ghostty",
  });
  await fixture.run(["slot", "focus", "F"]);
  fixture.setFrontmost("Finder");
  await fixture.run(["slot", "focus", "F"]);
  const lines = fixture.log();
  expect(lines).toHaveLength(3);
  expect(lines[0]).toContain("make new Finder window");
  expect(lines[1]).toContain("make new Finder window");
  expect(lines[2]).toContain("AXRaise");
});

test("an unknown slot is refused and points at slot list", async () => {
  const fixture = fixtureWith({ slots: { "3": ["Google Chrome"] } });
  expect(await fixture.run(["slot", "focus", "Z"])).toMatchObject({
    exitCode: 3,
    causeCode: "DOMAIN_HYPERFLOW_UNKNOWN_SLOT",
    next: { kind: "command", command: "hyperflow.slot-list", args: [] },
  });
  expect(fixture.log()).toEqual([]);
});

test("an empty slot map file is refused", async () => {
  const fixture = fixtureWith({ slots: {} });
  writeFileSync(
    join(fixture.configHome, "nathanvale", "hyperflow", "workspaces.json"),
    "",
  );
  expect(await fixture.run(["slot", "focus", "1"])).toMatchObject({
    causeCode: "DOMAIN_HYPERFLOW_CONFIG_UNUSABLE",
  });
});

test("a slot map with no apps for a slot is refused", async () => {
  const fixture = fixtureWith({
    config: JSON.stringify({ workspaces: { 1: { apps: [] } } }),
  });
  expect(await fixture.run(["slot", "list"])).toMatchObject({
    causeCode: "DOMAIN_HYPERFLOW_CONFIG_UNUSABLE",
  });
});

test("the work profile selects its own slot map, and a bad selector is ignored", async () => {
  const fixture = fixtureWith({ slots: { "1": ["Base App"] } });
  const folder = join(fixture.configHome, "nathanvale", "hyperflow");
  writeFileSync(
    join(folder, "workspaces.acme.json"),
    JSON.stringify({ workspaces: { "1": { apps: ["Work App"] } } }),
  );
  const state = join(fixture.home, ".dotfiles_state");
  mkdirSync(state, { recursive: true });
  writeFileSync(join(state, "work-profile"), "acme\n");
  expect(await fixture.run(["slot", "focus", "1"])).toMatchObject({
    causeCode: "SUCCESS_COMPLETED",
  });
  expect(fixture.log()).toEqual(["open -a Work App"]);
  writeFileSync(join(state, "work-profile"), "acme\nextra\n");
  fixture.setFrontmost("Finder");
  await fixture.run(["slot", "focus", "1"]);
  writeFileSync(join(state, "work-profile"), "../acme");
  fixture.setFrontmost("Finder");
  await fixture.run(["slot", "focus", "1"]);
  writeFileSync(join(state, "work-profile"), "other");
  fixture.setFrontmost("Finder");
  await fixture.run(["slot", "focus", "1"]);
  expect(fixture.log().slice(1)).toEqual([
    "open -a Base App",
    "open -a Base App",
    "open -a Base App",
  ]);
});

test("a step that exits non-zero fails with a handoff, leaves nothing pending, and the next press runs", async () => {
  const fixture = fixtureWith({
    slots: { "3": ["Google Chrome"] },
    frontmost: "Ghostty",
    openExit: 1,
  });
  expect(await fixture.run(["slot", "focus", "3"])).toMatchObject({
    exitCode: 3,
    causeCode: "DOMAIN_HYPERFLOW_SLOT_NOT_FOCUSED",
  });
  expect(await fixture.run(["slot", "pending"])).toMatchObject({
    data: { unfinished: [] },
  });
  const healthy = fixture.again({ openExit: 0 });
  expect(await healthy(["slot", "focus", "3"])).toMatchObject({
    causeCode: "SUCCESS_COMPLETED",
  });
});

test("a step that outlasts its time limit is not confirmed, and the next press clears its case", async () => {
  const fixture = fixtureWith({
    slots: { "3": ["Google Chrome"] },
    frontmost: "Ghostty",
    openSleepSeconds: 30,
    timeoutMilliseconds: 800,
  });
  expect(await fixture.run(["slot", "focus", "3"])).toMatchObject({
    exitCode: 3,
    causeCode: "DOMAIN_HYPERFLOW_SLOT_UNCONFIRMED",
  });
  const next = fixture.again();
  expect(await next(["slot", "pending"])).toMatchObject({
    data: { unfinished: [{ slot: "3" }] },
  });
  const pressed = await next(["slot", "focus", "3"]);
  expect(pressed).toMatchObject({ causeCode: "SUCCESS_COMPLETED" });
  expect(pressed.superseded).toHaveLength(1);
  expect(await next(["slot", "pending"])).toMatchObject({
    data: { unfinished: [] },
  });
});

test("a state folder that cannot take a change is refused", async () => {
  const fixture = fixtureWith({ slots: { "3": ["Google Chrome"] } });
  mkdirSync(join(fixture.stateHome, "nathanvale"), { recursive: true });
  writeFileSync(
    join(fixture.stateHome, "nathanvale", "hyperflow"),
    "not a folder",
  );
  expect(await fixture.run(["slot", "focus", "3"])).toMatchObject({
    causeCode: "DOMAIN_HYPERFLOW_SLOT_UNAVAILABLE",
  });
});

test("a second press of the same slot while the first runs is held", async () => {
  const fixture = fixtureWith({
    slots: { "3": ["Google Chrome"] },
    frontmost: "Ghostty",
    gated: true,
  });
  const first = fixture.run(["slot", "focus", "3"]);
  await Bun.spawn(["cat", fixture.readyFifo], { stdout: "ignore" }).exited;
  const second = await fixture.run(["slot", "focus", "3"]);
  await Bun.spawn(["sh", "-c", `echo go > '${fixture.releaseFifo}'`]).exited;
  expect(second).toMatchObject({ causeCode: "DOMAIN_HYPERFLOW_SLOT_HELD" });
  expect(await first).toMatchObject({ causeCode: "SUCCESS_COMPLETED" });
});

test("slot list returns each slot with its apps", async () => {
  const fixture = fixtureWith({
    slots: { "3": ["Google Chrome"], H: ["A", "B"] },
  });
  expect(await fixture.run(["slot", "list"])).toMatchObject({
    data: {
      slots: [
        { slot: "3", apps: ["Google Chrome"] },
        { slot: "H", apps: ["A", "B"] },
      ],
    },
  });
});

test("slot plan shows the steps without running them", async () => {
  const fixture = fixtureWith({
    slots: { "3": ["Google Chrome"] },
    frontmost: "Google Chrome",
  });
  expect(await fixture.run(["slot", "plan", "3"])).toMatchObject({
    causeCode: "SUCCESS_UNCHANGED",
    data: { frontmost: "Google Chrome", steps: ["cycle-windows"] },
  });
  expect(fixture.log()).toEqual([]);
});

test("slot plan refuses an unknown slot and a broken slot map", async () => {
  const fixture = fixtureWith({ slots: { "3": ["Google Chrome"] } });
  expect(await fixture.run(["slot", "plan", "Z"])).toMatchObject({
    causeCode: "DOMAIN_HYPERFLOW_UNKNOWN_SLOT",
  });
  writeFileSync(
    join(fixture.configHome, "nathanvale", "hyperflow", "workspaces.json"),
    "{",
  );
  expect(await fixture.run(["slot", "plan", "3"])).toMatchObject({
    causeCode: "DOMAIN_HYPERFLOW_CONFIG_UNUSABLE",
  });
});

test("runtime state goes under the state home, never /tmp", async () => {
  const fixture = fixtureWith({ slots: { "3": ["Google Chrome"] } });
  await fixture.run(["slot", "focus", "3"]);
  const entries = new Bun.Glob("nathanvale/hyperflow/**").scanSync({
    cwd: fixture.stateHome,
    dot: true,
  });
  expect([...entries].length).toBeGreaterThan(0);
});

test("a press blocked while reading the frontmost app still holds its slot", async () => {
  const fixture = fixtureWith({
    slots: { "3": ["Google Chrome"] },
    frontmost: "Ghostty",
    frontmostGated: true,
  });
  const first = fixture.run(["slot", "focus", "3"]);
  await Bun.spawn(["cat", fixture.readyFifo], { stdout: "ignore" }).exited;
  expect(await fixture.run(["slot", "focus", "3"])).toMatchObject({
    causeCode: "DOMAIN_HYPERFLOW_SLOT_HELD",
  });
  await Bun.spawn(["sh", "-c", `echo go > '${fixture.releaseFifo}'`]).exited;
  expect(await first).toMatchObject({ causeCode: "SUCCESS_COMPLETED" });
});

test("a press that cannot read the frontmost app is refused and opens nothing", async () => {
  const fixture = fixtureWith({
    slots: { "3": ["Google Chrome"] },
    frontmost: "",
  });
  expect(await fixture.run(["slot", "focus", "3"])).toMatchObject({
    exitCode: 3,
    causeCode: "DOMAIN_HYPERFLOW_FRONTMOST_UNREADABLE",
  });
  expect(await fixture.run(["slot", "plan", "3"])).toMatchObject({
    causeCode: "DOMAIN_HYPERFLOW_FRONTMOST_UNREADABLE",
  });
  expect(fixture.log()).toEqual([]);
  expect(await fixture.run(["slot", "pending"])).toMatchObject({
    data: { unfinished: [] },
  });
});
