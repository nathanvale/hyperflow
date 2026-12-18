import { afterAll, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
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

function recordsFolder(fixture: SlotFixture) {
  return join(fixture.stateHome, "my-agent-dojo", "hyperflow", "diagnostics");
}

function recordFiles(fixture: SlotFixture) {
  const folder = recordsFolder(fixture);
  return readdirSync(folder)
    .filter((name) => name.endsWith(".jsonl"))
    .map((name) => join(folder, name));
}

function eventsOf(path: string) {
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line): unknown => JSON.parse(line));
}

test("a press writes one record file with its plan, each program and its result", async () => {
  const fixture = fixtureWith({
    slots: { "3": ["Google Chrome"] },
    frontmost: "Ghostty",
  });
  await fixture.run(["slot", "focus", "3"]);
  const files = recordFiles(fixture);
  expect(files).toHaveLength(1);
  const events = eventsOf(files[0] ?? "");
  expect(events).toMatchObject([
    { event: "press.start", facts: { slot: "3" } },
    { event: "press.program", facts: { program: "osascript", exitCode: 0 } },
    {
      event: "press.plan",
      facts: { frontmost: "Ghostty", steps: ["activate Google Chrome"] },
    },
    {
      event: "press.program",
      facts: {
        program: "open",
        arguments: ["-a", "Google Chrome"],
        exitCode: 0,
        timedOut: false,
      },
    },
    { event: "press.program", facts: { program: "osascript", exitCode: 0 } },
    {
      event: "press.result",
      facts: {
        causeCode: "SUCCESS_COMPLETED",
        message: "Slot 3: Google Chrome: Window A",
      },
    },
  ]);
});

test("a window cycle refused by macOS keeps its stderr in the record and in the failure", async () => {
  const fixture = fixtureWith({
    slots: { "3": ["Google Chrome"] },
    frontmost: "Google Chrome",
    cycleFailure: "osascript is not allowed to send keystrokes. (1002)",
  });
  expect(await fixture.run(["slot", "focus", "3"])).toMatchObject({
    exitCode: 3,
    causeCode: "DOMAIN_HYPERFLOW_SLOT_NOT_FOCUSED",
  });
  const presses = await fixture.run(["slot", "presses"]);
  expect(JSON.stringify(presses.data)).toContain(
    "not allowed to send keystrokes",
  );
  expect(presses).toMatchObject({
    data: {
      presses: [
        {
          slot: "3",
          causeCode: "DOMAIN_HYPERFLOW_SLOT_NOT_FOCUSED",
          programs: [
            { program: "osascript", exitCode: 0 },
            {
              program: "osascript",
              exitCode: 1,
              stderr: "osascript is not allowed to send keystrokes. (1002)",
            },
          ],
        },
      ],
    },
  });
});

test("a frontmost read that hangs fails fast with a named cause and leaves the slot free", async () => {
  const fixture = fixtureWith({
    slots: { "3": ["Google Chrome"] },
    frontmost: "Ghostty",
    frontmostSleepSeconds: 30,
    timeoutMilliseconds: 800,
  });
  const began = Date.now();
  expect(await fixture.run(["slot", "focus", "3"])).toMatchObject({
    exitCode: 3,
    causeCode: "DOMAIN_HYPERFLOW_FRONTMOST_UNREADABLE",
  });
  expect(Date.now() - began).toBeLessThan(5_000);
  const presses = await fixture.run(["slot", "presses"]);
  expect(JSON.stringify(presses.data)).toContain("no answer within");
  expect(presses).toMatchObject({
    data: {
      presses: [
        {
          causeCode: "DOMAIN_HYPERFLOW_FRONTMOST_UNREADABLE",
          programs: [{ program: "osascript", timedOut: true }],
        },
      ],
    },
  });
  expect(await fixture.run(["slot", "pending"])).toMatchObject({
    data: { unfinished: [] },
  });
});

test("slot presses lists the latest first and honours --last", async () => {
  const fixture = fixtureWith({
    slots: { "3": ["Google Chrome"], "4": ["Claude"] },
    frontmost: "Ghostty",
  });
  await fixture.run(["slot", "focus", "3"]);
  await fixture.run(["slot", "focus", "4"]);
  const both = await fixture.run(["slot", "presses"]);
  expect(both).toMatchObject({
    data: { presses: [{ slot: "4" }, { slot: "3" }] },
  });
  expect(await fixture.run(["slot", "presses", "--last", "1"])).toMatchObject({
    data: { presses: [{ slot: "4" }] },
  });
});

test("slot presses is empty before any press and ignores files that are not press records", async () => {
  const fixture = fixtureWith({ slots: { "3": ["Google Chrome"] } });
  expect(await fixture.run(["slot", "presses"])).toMatchObject({
    data: { presses: [] },
  });
  await fixture.run(["slot", "list"]);
  expect(await fixture.run(["slot", "presses"])).toMatchObject({
    data: { presses: [] },
  });
});

test("a window cycle records the front window before and after, and the modifiers held", async () => {
  const fixture = fixtureWith({
    slots: { "3": ["Google Chrome"] },
    frontmost: "Google Chrome",
    windowBefore: "Tab A",
    windowAfter: "Tab B",
    modifiers: ["control"],
  });
  await fixture.run(["slot", "focus", "3"]);
  const text = JSON.stringify(eventsOf(recordFiles(fixture)[0] ?? ""));
  for (const fragment of [
    '"event":"press.cycle"',
    '"beforeWindow":"Tab A"',
    '"afterWindow":"Tab B"',
    '"windowChanged":true',
    '"windows":2',
    '"modifiers":["control"]',
  ])
    expect(text).toContain(fragment);
  expect(text).toContain("Slot 3: Google Chrome (2 windows): Tab B");
});

test("a window cycle that leaves the window unchanged says so in the record", async () => {
  const fixture = fixtureWith({
    slots: { "3": ["Google Chrome"] },
    frontmost: "Google Chrome",
    windowBefore: "Tab A",
  });
  await fixture.run(["slot", "focus", "3"]);
  expect(JSON.stringify(eventsOf(recordFiles(fixture)[0] ?? ""))).toContain(
    '"windowChanged":false',
  );
});

test("an app with one window is left alone and the press says so", async () => {
  const fixture = fixtureWith({
    slots: { "4": ["Claude"] },
    frontmost: "Claude",
    windowCount: 1,
  });
  expect(await fixture.run(["slot", "focus", "4"])).toMatchObject({
    causeCode: "SUCCESS_COMPLETED",
  });
  const text = JSON.stringify(eventsOf(recordFiles(fixture)[0] ?? ""));
  expect(text).toContain("Slot 4: Claude has one window: Window A");
  expect(text).toContain('"windowChanged":false');
});

test("an app with no standard window fails with its own cause and a record", async () => {
  const fixture = fixtureWith({
    slots: { "4": ["Claude"] },
    frontmost: "Claude",
    windowCount: 0,
  });
  expect(await fixture.run(["slot", "focus", "4"])).toMatchObject({
    exitCode: 3,
    causeCode: "DOMAIN_HYPERFLOW_APP_NO_WINDOWS",
  });
  expect(JSON.stringify(eventsOf(recordFiles(fixture)[0] ?? ""))).toContain(
    "Claude has no standard window to cycle.",
  );
  expect(await fixture.run(["slot", "pending"])).toMatchObject({
    data: { unfinished: [] },
  });
});

function lastMessage(fixture: SlotFixture): string {
  const files = recordFiles(fixture);
  const text = JSON.stringify(eventsOf(files[files.length - 1] ?? ""));
  const found = /"message":"(Slot [^"]*)"/.exec(text);
  return found?.[1] ?? "";
}

test("a long window title is cut to 60 characters with an ellipsis", async () => {
  const fixture = fixtureWith({
    slots: { "3": ["Google Chrome"] },
    frontmost: "Google Chrome",
    windowBefore: "Tab A",
    windowAfter: "x".repeat(80),
  });
  await fixture.run(["slot", "focus", "3"]);
  expect(lastMessage(fixture)).toBe(
    `Slot 3: Google Chrome (2 windows): ${"x".repeat(59)}…`,
  );
});

test("an unreadable window title is named as unreadable, not left blank", async () => {
  const fixture = fixtureWith({
    slots: { "3": ["Google Chrome"] },
    frontmost: "Google Chrome",
    windowBefore: "Tab A",
    windowAfter: "",
  });
  await fixture.run(["slot", "focus", "3"]);
  expect(lastMessage(fixture)).toBe(
    "Slot 3: Google Chrome (2 windows): window title not readable",
  );
});

test("an activation names only the app when the app reports no window title", async () => {
  const fixture = fixtureWith({
    slots: { "3": ["Google Chrome"] },
    frontmost: "Ghostty",
    windowBefore: "",
    reopenMakesNoWindow: true,
  });
  await fixture.run(["slot", "focus", "3"]);
  expect(lastMessage(fixture)).toBe("Slot 3: Google Chrome");
});

test("a running app in front with no window is reopened, not cycled", async () => {
  const fixture = fixtureWith({
    slots: { "3": ["TextEdit"] },
    frontmost: "TextEdit",
    noWindow: true,
  });
  expect(await fixture.run(["slot", "plan", "3"])).toMatchObject({
    data: { steps: ["reopen TextEdit"] },
  });
  expect(await fixture.run(["slot", "focus", "3"])).toMatchObject({
    causeCode: "SUCCESS_COMPLETED",
  });
  expect(fixture.log()).toEqual(["open -a TextEdit"]);
  expect(
    JSON.stringify(recordFiles(fixture).map((file) => eventsOf(file))),
  ).toContain("Slot 3: TextEdit reopened: Reopened window");
  expect(
    JSON.stringify(recordFiles(fixture).map((file) => eventsOf(file))),
  ).toContain('"windowAppeared":true');
});

test("a profile slot with no Chrome window reopens Chrome inside the profile cycle", async () => {
  const fixture = fixtureWith({
    config: JSON.stringify({
      workspaces: { "3": { apps: ["Google Chrome"], profiles: true } },
    }),
    frontmost: "Google Chrome",
    noWindow: true,
  });
  expect(await fixture.run(["slot", "plan", "3"])).toMatchObject({
    data: { steps: ["cycle-profiles"] },
  });
  expect(await fixture.run(["slot", "focus", "3"])).toMatchObject({
    causeCode: "SUCCESS_COMPLETED",
  });
  expect(fixture.log()).toContain("open -a Google Chrome");
});
test("a reopen that brings back no window fails with its own cause", async () => {
  const fixture = fixtureWith({
    slots: { "3": ["TextEdit"] },
    frontmost: "TextEdit",
    noWindow: true,
    reopenMakesNoWindow: true,
  });
  expect(await fixture.run(["slot", "focus", "3"])).toMatchObject({
    exitCode: 3,
    causeCode: "DOMAIN_HYPERFLOW_APP_NO_WINDOWS",
  });
  expect(
    JSON.stringify(recordFiles(fixture).map((file) => eventsOf(file))),
  ).toContain("TextEdit was reopened, but no window appeared.");
});

test("a reopen that brings back only a dialog is not counted as a window", async () => {
  const fixture = fixtureWith({
    slots: { "3": ["TextEdit"] },
    frontmost: "TextEdit",
    noWindow: true,
    reopenSubrole: "AXDialog",
  });
  expect(await fixture.run(["slot", "focus", "3"])).toMatchObject({
    causeCode: "DOMAIN_HYPERFLOW_APP_NO_WINDOWS",
  });
  const text = JSON.stringify(
    recordFiles(fixture).map((file) => eventsOf(file)),
  );
  expect(text).toContain('"windowAppeared":false');
  expect(text).toContain('"windowSubrole":"AXDialog"');
});

const utf8 = (text: string) => new TextEncoder().encode(text);

function startLine(slot: string): string {
  return `${JSON.stringify({
    time: "2026-12-03T00:00:00.000Z",
    event: "press.start",
    facts: { command: "hyperflow.slot-focus", slot },
  })}\n`;
}

function seedRecord(fixture: SlotFixture, name: string, bytes: Uint8Array) {
  const folder = recordsFolder(fixture);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const path = join(folder, name);
  writeFileSync(path, bytes);
  return path;
}

test("slot presses refuses a press record that is not valid UTF-8 and names it", async () => {
  const fixture = fixtureWith({ slots: { "3": ["Google Chrome"] } });
  const path = seedRecord(fixture, "run-1.jsonl", utf8(startLine("3")));
  const valid = await fixture.run(["slot", "presses"]);
  seedRecord(
    fixture,
    "run-1.jsonl",
    new Uint8Array([...utf8(startLine("3")), 0x7b, 0xff, 0x7d, 0x0a]),
  );
  const failed = await fixture.run(["slot", "presses"]);
  expect({ valid: valid.data, ...failed }).toMatchObject({
    valid: { presses: [{ slot: "3" }] },
    exitCode: 3,
    causeCode: "DOMAIN_HYPERFLOW_PRESS_RECORDS_UNREADABLE",
    message: `Press record ${path} is not valid UTF-8 text; delete it, then run this command again.`,
  });
});

test("slot presses refuses a press record it cannot read and names it", async () => {
  const fixture = fixtureWith({ slots: { "3": ["Google Chrome"] } });
  seedRecord(fixture, "run-1.jsonl", utf8(startLine("3")));
  const unreadable = join(recordsFolder(fixture), "run-2.jsonl");
  mkdirSync(unreadable);
  const failed = await fixture.run(["slot", "presses"]);
  expect(failed).toMatchObject({
    exitCode: 3,
    causeCode: "DOMAIN_HYPERFLOW_PRESS_RECORDS_UNREADABLE",
  });
  expect(failed.message).toStartWith(
    `Could not read press record ${unreadable}: `,
  );
});

test("slot presses lists a record longer than its read limit even when the limit splits a character", async () => {
  const fixture = fixtureWith({ slots: { "3": ["Google Chrome"] } });
  const start = utf8(startLine("3"));
  const fillerOpen = utf8('{"event":"filler","facts":"');
  const before = 1_000_000 - start.length - fillerOpen.length - 1;
  const filler = new Uint8Array([
    ...fillerOpen,
    ...new Uint8Array(before).fill(0x61),
    ...utf8("é"),
    ...utf8('"}\n'),
  ]);
  seedRecord(fixture, "run-1.jsonl", new Uint8Array([...start, ...filler]));
  expect(await fixture.run(["slot", "presses"])).toMatchObject({
    exitCode: 0,
    data: { presses: [{ slot: "3" }] },
  });
});

test("slot presses refuses a press records folder it cannot read and names it", async () => {
  const fixture = fixtureWith({ slots: { "3": ["Google Chrome"] } });
  const folder = recordsFolder(fixture);
  mkdirSync(join(folder, ".."), { recursive: true });
  writeFileSync(folder, "not a folder");
  const failed = await fixture.run(["slot", "presses"]);
  expect(failed).toMatchObject({
    exitCode: 3,
    causeCode: "DOMAIN_HYPERFLOW_PRESS_RECORDS_UNREADABLE",
  });
  expect(failed.message).toStartWith(
    `Could not read press records folder ${folder}: `,
  );
});
