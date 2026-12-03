import { afterAll, expect, test } from "bun:test";
import fc from "fast-check";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  epochMillisecondsFrom,
  planKindFrom,
  pressUsageLineFrom,
  readPressUsageLine,
  slotStatsFrom,
} from "../src/press/rules.ts";
import { millisecondsFrom } from "../src/window-system/rules.ts";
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

function usageFolderOf(fixture: SlotFixture): string {
  return join(fixture.stateHome, "nathanvale", "hyperflow", "press-usage");
}

function usageLinesIn(folder: string): readonly string[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .filter((name) => name.endsWith(".jsonl"))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .flatMap((name) =>
      readFileSync(join(folder, name), "utf8")
        .split("\n")
        .filter((line) => line.length > 0),
    );
}

function diagnosticEventsIn(fixture: SlotFixture): readonly unknown[] {
  const folder = join(
    fixture.stateHome,
    "my-agent-dojo",
    "hyperflow",
    "diagnostics",
  );
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .filter((name) => name.endsWith(".jsonl"))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .flatMap((name) =>
      readFileSync(join(folder, name), "utf8")
        .split("\n")
        .filter((line) => line.length > 0)
        .map((line): unknown => JSON.parse(line)),
    );
}

test("slot focus writes a private summary file with mode 0600 in a 0700 folder and records previous gap and slot", async () => {
  let now = Date.parse("2026-12-03T10:00:00.000Z");
  const fixture = fixtureWith({
    slots: { "3": ["Google Chrome"], "4": ["Claude"] },
    frontmost: "Ghostty",
    clock: () => now,
  });

  const first = await fixture.run(["slot", "focus", "3"]);
  expect(first.causeCode).toBe("SUCCESS_COMPLETED");

  now = Date.parse("2026-12-03T10:00:01.750Z");
  const second = await fixture.run(["slot", "focus", "3"]);
  expect(second.causeCode).toBe("SUCCESS_COMPLETED");

  const folder = usageFolderOf(fixture);
  expect(statSync(folder).mode & 0o777).toBe(0o700);
  const file = join(folder, "2026-12-03.jsonl");
  expect(statSync(file).mode & 0o777).toBe(0o600);

  const rawLines = usageLinesIn(folder);
  expect(rawLines).toHaveLength(2);
  const parsed = rawLines.map((line) => readPressUsageLine(line));
  expect(parsed[0]).toEqual({
    ok: true,
    value: {
      kind: "go",
      time: "2026-12-03T10:00:00.000Z",
      timeMilliseconds: {
        kind: "epoch-milliseconds",
        value: Date.parse("2026-12-03T10:00:00.000Z"),
      },
      slot: "3",
      durationMilliseconds: { kind: "milliseconds", value: 0 },
      causeCode: "SUCCESS_COMPLETED",
      previous: { kind: "none" },
    },
  });
  expect(parsed[1]).toEqual({
    ok: true,
    value: {
      kind: "cycle",
      time: "2026-12-03T10:00:01.750Z",
      timeMilliseconds: {
        kind: "epoch-milliseconds",
        value: Date.parse("2026-12-03T10:00:01.750Z"),
      },
      slot: "3",
      durationMilliseconds: { kind: "milliseconds", value: 0 },
      causeCode: "SUCCESS_COMPLETED",
      previous: {
        kind: "previous",
        slot: "3",
        gapMilliseconds: { kind: "milliseconds", value: 1750 },
      },
    },
  });
});

test("planted window title appears in press output and diagnostics but never in press usage summaries", async () => {
  const secretTitle = "SECRET_WINDOW_TITLE_94812_DO_NOT_LEAK";
  const now = Date.parse("2026-12-03T10:15:00.000Z");
  const fixture = fixtureWith({
    slots: { "3": ["Google Chrome"] },
    frontmost: "Ghostty",
    windowBefore: secretTitle,
    windowAfter: secretTitle,
    clock: () => now,
  });

  const focused = await fixture.run(["slot", "focus", "3"]);
  expect(focused.causeCode).toBe("SUCCESS_COMPLETED");
  expect(focused.message).toContain(secretTitle);

  const folder = usageFolderOf(fixture);
  const files = readdirSync(folder);
  expect(files).toHaveLength(1);
  const allUsageText = files
    .map((name) => readFileSync(join(folder, name), "utf8"))
    .join("\n");
  expect(allUsageText.length).toBeGreaterThan(0);
  expect(allUsageText).not.toContain(secretTitle);
});

test("pruning on write removes records strictly older than 30 days and keeps records at exactly 30 days", async () => {
  const now = Date.parse("2026-12-03T10:00:00.000Z");
  const fixture = fixtureWith({
    slots: { "3": ["Google Chrome"] },
    frontmost: "Ghostty",
    clock: () => now,
  });

  const folder = usageFolderOf(fixture);
  mkdirSync(folder, { recursive: true, mode: 0o700 });

  const oldDayFile = join(folder, "2026-11-02.jsonl");
  writeFileSync(
    oldDayFile,
    `${JSON.stringify({
      time: "2026-11-02T23:59:59.999Z",
      slot: "1",
      kind: "go",
      durationMilliseconds: 100,
      causeCode: "SUCCESS_COMPLETED",
      previousGapMilliseconds: null,
      previousSlot: null,
    })}\n`,
    { mode: 0o600 },
  );

  const boundaryDayFile = join(folder, "2026-11-03.jsonl");
  const expiredBoundary = JSON.stringify({
    time: "2026-11-03T09:59:59.999Z",
    slot: "1",
    kind: "go",
    durationMilliseconds: 110,
    causeCode: "SUCCESS_COMPLETED",
    previousGapMilliseconds: null,
    previousSlot: null,
  });
  const exactBoundary = JSON.stringify({
    time: "2026-11-03T10:00:00.000Z",
    slot: "2",
    kind: "cycle",
    durationMilliseconds: 120,
    causeCode: "SUCCESS_COMPLETED",
    previousGapMilliseconds: 1,
    previousSlot: "1",
  });
  writeFileSync(boundaryDayFile, `${expiredBoundary}\n${exactBoundary}\n`, {
    mode: 0o600,
  });

  const focused = await fixture.run(["slot", "focus", "3"]);
  expect(focused.causeCode).toBe("SUCCESS_COMPLETED");

  expect(existsSync(oldDayFile)).toBe(false);
  expect(existsSync(boundaryDayFile)).toBe(true);
  expect(statSync(boundaryDayFile).mode & 0o777).toBe(0o600);

  const remaining = usageLinesIn(folder).map((line) => {
    const parsed = readPressUsageLine(line);
    if (!parsed.ok) throw new Error(parsed.reason);
    return parsed.value.time;
  });
  expect(remaining).toEqual([
    "2026-11-03T10:00:00.000Z",
    "2026-12-03T10:00:00.000Z",
  ]);
});

test("an unwritable press-usage folder never fails slot focus and records a warning diagnostic", async () => {
  const now = Date.parse("2026-12-03T10:30:00.000Z");
  const fixture = fixtureWith({
    slots: { "3": ["Google Chrome"] },
    frontmost: "Ghostty",
    clock: () => now,
  });

  const folder = usageFolderOf(fixture);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  chmodSync(folder, 0o500);
  try {
    const focused = await fixture.run(["slot", "focus", "3"]);
    expect(focused.exitCode).toBe(0);
    expect(focused.causeCode).toBe("SUCCESS_COMPLETED");

    const events = diagnosticEventsIn(fixture);
    const failedEvent = events.find(
      (item) =>
        typeof item === "object" &&
        item !== null &&
        Reflect.get(item, "event") === "press.usage-failed",
    );
    expect(failedEvent).toBeDefined();
  } finally {
    chmodSync(folder, 0o700);
  }
});

test("planKindFrom maps every focus step sequence to its plan kind", () => {
  expect(planKindFrom([])).toBe("unplanned");
  expect(planKindFrom([{ kind: "activate", app: "Claude" }])).toBe("go");
  expect(planKindFrom([{ kind: "reopen", app: "Claude" }])).toBe("go");
  expect(planKindFrom([{ kind: "restore-finder" }])).toBe("go");
  expect(planKindFrom([{ kind: "cycle-windows" }])).toBe("cycle");
  expect(
    planKindFrom([{ kind: "restore-finder" }, { kind: "cycle-windows" }]),
  ).toBe("cycle");
  expect(planKindFrom([{ kind: "keep-window", app: "Claude" }])).toBe("keep");
  expect(
    planKindFrom([
      { kind: "restore-finder" },
      { kind: "keep-window", app: "Finder" },
    ]),
  ).toBe("keep");
  expect(planKindFrom([{ kind: "cycle-profiles" }])).toBe("profile");
});

const kindArb = fc.constantFrom(
  "go" as const,
  "cycle" as const,
  "keep" as const,
  "profile" as const,
  "unplanned" as const,
);
const slotArb = fc.constantFrom("1", "2", "3", "4", "H3");
const causeArb = fc.constantFrom(
  "SUCCESS_COMPLETED",
  "DOMAIN_HYPERFLOW_SLOT_HELD",
  "DOMAIN_HYPERFLOW_SLOT_NOT_FOCUSED",
);

test("property: every formatted press usage summary round-trips through readPressUsageLine and satisfies aggregation invariants", () => {
  const recordArb = fc
    .record({
      offsetMs: fc.integer({ min: 0, max: 100_000 }),
      slot: slotArb,
      kind: kindArb,
      durationMs: fc.integer({ min: 0, max: 5_000 }),
      causeCode: causeArb,
      hasPrevious: fc.boolean(),
      prevSlot: slotArb,
      prevGapMs: fc.integer({ min: 0, max: 10_000 }),
    })
    .map((item) => {
      const epoch = epochMillisecondsFrom(
        Date.parse("2026-12-03T10:00:00.000Z") + item.offsetMs,
      );
      const duration = millisecondsFrom(item.durationMs);
      const gap = millisecondsFrom(item.prevGapMs);
      if (!epoch.ok || !duration.ok || !gap.ok)
        throw new Error("Invalid generated duration.");
      return {
        kind: item.kind,
        time: new Date(epoch.value.value).toISOString(),
        timeMilliseconds: epoch.value,
        slot: item.slot,
        durationMilliseconds: duration.value,
        causeCode: item.causeCode,
        previous: item.hasPrevious
          ? ({
              kind: "previous",
              slot: item.prevSlot,
              gapMilliseconds: gap.value,
            } as const)
          : ({ kind: "none" } as const),
      };
    });

  fc.assert(
    fc.property(
      fc.array(recordArb, { minLength: 1, maxLength: 20 }),
      (records) => {
        for (const rec of records) {
          const line = pressUsageLineFrom(rec);
          const reparsed = readPressUsageLine(line);
          expect(reparsed).toEqual({ ok: true, value: rec });
        }
        const stats = slotStatsFrom(records);
        expect(stats.total.count).toBe(records.length);
        const slotSum = Object.values(stats.bySlot).reduce(
          (sum, bucket) => sum + bucket.count,
          0,
        );
        const kindSum = Object.values(stats.byKind).reduce(
          (sum, bucket) => sum + bucket.count,
          0,
        );
        expect(slotSum).toBe(records.length);
        expect(kindSum).toBe(records.length);
        expect(stats.total.sameSlotRepeatRate).toBeGreaterThanOrEqual(0);
        expect(stats.total.sameSlotRepeatRate).toBeLessThanOrEqual(1);
        expect(stats.total.leaveSlotRate).toBeGreaterThanOrEqual(0);
        expect(stats.total.leaveSlotRate).toBeLessThanOrEqual(1);
        if (
          stats.total.medianDurationMilliseconds !== null &&
          stats.total.p90DurationMilliseconds !== null
        ) {
          expect(stats.total.medianDurationMilliseconds).toBeLessThanOrEqual(
            stats.total.p90DurationMilliseconds,
          );
        }
      },
    ),
  );
});
