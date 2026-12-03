import { afterAll, expect, test } from "bun:test";
import fc from "fast-check";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { readPressUsage } from "../src/press/press-usage.ts";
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
import { testFolder } from "./support/test-folder.ts";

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

test("slot focus writes a private summary file with mode 0600 in a 0700 folder with non-zero duration and independent JSONL oracle", async () => {
  const ticks = [
    Date.parse("2026-12-03T10:00:00.000Z"),
    Date.parse("2026-12-03T10:00:00.042Z"),
    Date.parse("2026-12-03T10:00:01.750Z"),
    Date.parse("2026-12-03T10:00:01.815Z"),
  ];
  let tickIndex = 0;
  const fixture = fixtureWith({
    slots: { "3": ["Google Chrome"], "4": ["Claude"] },
    frontmost: "Ghostty",
    clock: () => {
      const value = ticks[tickIndex];
      tickIndex += 1;
      return value ?? ticks[ticks.length - 1] ?? 0;
    },
  });

  const first = await fixture.run(["slot", "focus", "3"]);
  expect(first.causeCode).toBe("SUCCESS_COMPLETED");

  const second = await fixture.run(["slot", "focus", "3"]);
  expect(second.causeCode).toBe("SUCCESS_COMPLETED");

  const folder = usageFolderOf(fixture);
  expect(statSync(folder).mode & 0o777).toBe(0o700);
  const file = join(folder, "2026-12-03.jsonl");
  expect(statSync(file).mode & 0o777).toBe(0o600);

  const rawLines = usageLinesIn(folder);
  expect(rawLines).toEqual([
    '{"time":"2026-12-03T10:00:00.000Z","slot":"3","kind":"go","durationMilliseconds":42,"causeCode":"SUCCESS_COMPLETED"}',
    '{"time":"2026-12-03T10:00:01.750Z","slot":"3","kind":"cycle","durationMilliseconds":65,"causeCode":"SUCCESS_COMPLETED"}',
  ]);
});

test("slot focus tightens pre-existing 0755 folder and 0644 day file to 0700 and 0600", async () => {
  const ticks = [
    Date.parse("2026-12-03T10:05:00.000Z"),
    Date.parse("2026-12-03T10:05:00.015Z"),
  ];
  let tickIndex = 0;
  const fixture = fixtureWith({
    slots: { "3": ["Google Chrome"] },
    frontmost: "Ghostty",
    clock: () => {
      const value = ticks[tickIndex];
      tickIndex += 1;
      return value ?? ticks[ticks.length - 1] ?? 0;
    },
  });

  const folder = usageFolderOf(fixture);
  mkdirSync(folder, { recursive: true, mode: 0o755 });
  chmodSync(folder, 0o755);
  const file = join(folder, "2026-12-03.jsonl");
  writeFileSync(
    file,
    '{"time":"2026-12-03T09:00:00.000Z","slot":"3","kind":"go","durationMilliseconds":10,"causeCode":"SUCCESS_COMPLETED"}\n',
    { mode: 0o644 },
  );
  chmodSync(file, 0o644);

  const focused = await fixture.run(["slot", "focus", "3"]);
  expect(focused.causeCode).toBe("SUCCESS_COMPLETED");
  expect(statSync(folder).mode & 0o777).toBe(0o700);
  expect(statSync(file).mode & 0o777).toBe(0o600);
});

test("overlapping presses that finish out of timestamp order still yield exact repeat stats", async () => {
  let now = Date.parse("2026-12-03T10:00:01.000Z");
  const fixture = fixtureWith({
    slots: { "1": ["Ghostty"], "3": ["Google Chrome"] },
    frontmost: "Finder",
    gated: true,
    clock: () => now,
  });
  const folder = usageFolderOf(fixture);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const dayFile = join(folder, "2026-12-03.jsonl");
  writeFileSync(
    dayFile,
    '{"time":"2026-12-03T10:00:00.000Z","slot":"1","kind":"go","durationMilliseconds":25,"causeCode":"SUCCESS_COMPLETED"}\n',
    { mode: 0o600 },
  );

  const firstPress = fixture.run(["slot", "focus", "3"]);
  await Bun.spawn(["cat", fixture.readyFifo], { stdout: "ignore" }).exited;

  now = Date.parse("2026-12-03T10:00:01.100Z");
  const secondPress = await fixture.run(["slot", "focus", "3"]);
  expect(secondPress.causeCode).toBe("DOMAIN_HYPERFLOW_SLOT_HELD");

  now = Date.parse("2026-12-03T10:00:01.250Z");
  await Bun.spawn(["sh", "-c", `echo go > '${fixture.releaseFifo}'`]).exited;
  const firstResult = await firstPress;
  expect(firstResult.causeCode).toBe("SUCCESS_COMPLETED");

  now = Date.parse("2026-12-03T10:00:01.500Z");
  const thirdPress = await fixture.run(["slot", "focus", "3"]);
  expect(thirdPress.causeCode).toBe("SUCCESS_COMPLETED");

  const lines = usageLinesIn(folder);
  expect(lines).toHaveLength(4);
  const statsResult = await fixture.run(["slot", "stats"]);
  expect(statsResult.exitCode).toBe(0);
  expect(statsResult.data).toMatchObject({
    bySlot: {
      "3": {
        count: 3,
        sameSlotRepeatCount: 2,
        sameSlotRepeatRate: 2 / 3,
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

test("slot focus never rewrites old day files; slot stats deletes whole day files older than 30 days", async () => {
  const ticks = [
    Date.parse("2026-12-03T10:00:00.000Z"),
    Date.parse("2026-12-03T10:00:00.030Z"),
    Date.parse("2026-12-03T10:00:01.000Z"),
  ];
  let tickIndex = 0;
  const fixture = fixtureWith({
    slots: { "3": ["Google Chrome"] },
    frontmost: "Ghostty",
    clock: () => {
      const value = ticks[tickIndex];
      tickIndex += 1;
      return value ?? ticks[ticks.length - 1] ?? 0;
    },
  });

  const folder = usageFolderOf(fixture);
  mkdirSync(folder, { recursive: true, mode: 0o700 });

  const oldDayFile = join(folder, "2026-11-02.jsonl");
  const oldRow =
    '{"time":"2026-11-02T23:59:59.999Z","slot":"1","kind":"go","durationMilliseconds":100,"causeCode":"SUCCESS_COMPLETED"}';
  writeFileSync(oldDayFile, `${oldRow}\n`, { mode: 0o600 });

  const boundaryDayFile = join(folder, "2026-11-03.jsonl");
  const boundaryRow =
    '{"time":"2026-11-03T09:59:59.999Z","slot":"2","kind":"cycle","durationMilliseconds":120,"causeCode":"SUCCESS_COMPLETED"}';
  writeFileSync(boundaryDayFile, `${boundaryRow}\n`, { mode: 0o600 });

  const focused = await fixture.run(["slot", "focus", "3"]);
  expect(focused.causeCode).toBe("SUCCESS_COMPLETED");

  expect(existsSync(oldDayFile)).toBe(true);
  expect(readFileSync(boundaryDayFile, "utf8")).toBe(`${boundaryRow}\n`);

  const stats = await fixture.run(["slot", "stats"]);
  expect(stats.exitCode).toBe(0);
  expect(existsSync(oldDayFile)).toBe(false);
  expect(existsSync(boundaryDayFile)).toBe(true);
  expect(statSync(boundaryDayFile).mode & 0o777).toBe(0o600);

  expect(usageLinesIn(folder)).toEqual([
    boundaryRow,
    '{"time":"2026-12-03T10:00:00.000Z","slot":"3","kind":"go","durationMilliseconds":30,"causeCode":"SUCCESS_COMPLETED"}',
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
    })
    .map((item) => {
      const epoch = epochMillisecondsFrom(
        Date.parse("2026-12-03T10:00:00.000Z") + item.offsetMs,
      );
      const duration = millisecondsFrom(item.durationMs);
      if (!epoch.ok || !duration.ok)
        throw new Error("Invalid generated duration.");
      return {
        kind: item.kind,
        time: new Date(epoch.value.value).toISOString(),
        timeMilliseconds: epoch.value,
        slot: item.slot,
        durationMilliseconds: duration.value,
        causeCode: item.causeCode,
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

const independentRetentionWindowMilliseconds = 30 * 24 * 60 * 60 * 1000;

test("property: readPressUsage excludes every record older than 30 days even in a read-only folder", async () => {
  const nowMs = Date.parse("2026-12-03T12:00:00.000Z");
  const nowEpoch = epochMillisecondsFrom(nowMs);
  if (!nowEpoch.ok) throw new Error("Invalid fixed clock.");
  const cutoffMs = nowMs - independentRetentionWindowMilliseconds;
  const ageMsArb = fc.oneof(
    fc.constant(independentRetentionWindowMilliseconds + 1),
    fc.constant(independentRetentionWindowMilliseconds),
    fc.constant(independentRetentionWindowMilliseconds - 1),
    fc.integer({ min: 0, max: 60 * 24 * 60 * 60 * 1000 }),
  );

  await fc.assert(
    fc.asyncProperty(
      fc.array(
        fc.record({
          ageMs: ageMsArb,
          slot: slotArb,
          kind: kindArb,
          durationMs: fc.integer({ min: 0, max: 2_000 }),
          causeCode: causeArb,
        }),
        { minLength: 1, maxLength: 12 },
      ),
      async (items) => {
        const folder = testFolder("hyperflow-retention-prop-");
        try {
          const byDay = new Map<string, string[]>();
          const expectedTimes: number[] = [];
          for (const item of items) {
            const timeMs = nowMs - item.ageMs;
            const epoch = epochMillisecondsFrom(timeMs);
            const duration = millisecondsFrom(item.durationMs);
            if (!epoch.ok || !duration.ok)
              throw new Error("Invalid generated timestamp.");
            const iso = new Date(timeMs).toISOString();
            const day = iso.slice(0, 10);
            const line = pressUsageLineFrom({
              kind: item.kind,
              time: iso,
              timeMilliseconds: epoch.value,
              slot: item.slot,
              durationMilliseconds: duration.value,
              causeCode: item.causeCode,
            });
            const lines = byDay.get(day) ?? [];
            lines.push(line);
            byDay.set(day, lines);
            if (timeMs >= cutoffMs) expectedTimes.push(timeMs);
          }
          for (const [day, lines] of byDay) {
            writeFileSync(
              join(folder, `${day}.jsonl`),
              `${lines.join("\n")}\n`,
              {
                mode: 0o600,
              },
            );
          }
          chmodSync(folder, 0o500);
          const read = await readPressUsage(folder, nowEpoch.value);
          expect(read.ok).toBe(true);
          if (!read.ok) throw new Error(read.reason);
          const actualTimes = read.value
            .map((rec) => rec.timeMilliseconds.value)
            .sort((a, b) => a - b);
          expect(actualTimes).toEqual(expectedTimes.sort((a, b) => a - b));
        } finally {
          chmodSync(folder, 0o700);
          rmSync(folder, { recursive: true, force: true });
        }
      },
    ),
    { numRuns: 20 },
  );
});
