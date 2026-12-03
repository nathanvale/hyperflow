import { afterAll, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { makeSlotFixture } from "./support/slot-fixture.ts";
import type { SlotFixture } from "./support/slot-fixture.ts";

const fixtures: SlotFixture[] = [];

afterAll(() => {
  for (const fixture of fixtures) fixture.dispose();
});

function fixtureWith(options: Parameters<typeof makeSlotFixture>[0] = {}) {
  const fixture = makeSlotFixture({
    slots: { "3": ["Google Chrome"], "4": ["Claude"] },
    frontmost: "Ghostty",
    clock: () => Date.parse("2026-12-03T12:00:00.000Z"),
    ...options,
  });
  fixtures.push(fixture);
  return fixture;
}

type RawSummary = {
  readonly time: string;
  readonly slot: string;
  readonly kind: string;
  readonly durationMilliseconds: number;
  readonly causeCode: string;
};

function seedUsage(
  fixture: SlotFixture,
  day: string,
  rows: readonly RawSummary[],
): void {
  const folder = join(
    fixture.stateHome,
    "nathanvale",
    "hyperflow",
    "press-usage",
  );
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const text = `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`;
  writeFileSync(join(folder, `${day}.jsonl`), text, { mode: 0o600 });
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

test("slot stats excludes records older than 30 days when day-file deletion fails, honours the 30-day boundary, keeps --before/--after inside the window, and records a prune diagnostic", async () => {
  const fixture = fixtureWith({
    clock: () => Date.parse("2026-12-03T12:00:00.000Z"),
  });
  seedUsage(fixture, "2026-11-02", [
    {
      time: "2026-11-02T23:59:59.999Z",
      slot: "1",
      kind: "go",
      durationMilliseconds: 900,
      causeCode: "SUCCESS_COMPLETED",
    },
  ]);
  seedUsage(fixture, "2026-11-03", [
    {
      time: "2026-11-03T11:59:59.999Z",
      slot: "2",
      kind: "go",
      durationMilliseconds: 800,
      causeCode: "SUCCESS_COMPLETED",
    },
    {
      time: "2026-11-03T12:00:00.000Z",
      slot: "3",
      kind: "go",
      durationMilliseconds: 200,
      causeCode: "SUCCESS_COMPLETED",
    },
  ]);
  seedUsage(fixture, "2026-12-03", [
    {
      time: "2026-12-03T11:00:00.000Z",
      slot: "4",
      kind: "go",
      durationMilliseconds: 100,
      causeCode: "SUCCESS_COMPLETED",
    },
  ]);

  const usageFolder = join(
    fixture.stateHome,
    "nathanvale",
    "hyperflow",
    "press-usage",
  );
  const expiredDayFile = join(usageFolder, "2026-11-02.jsonl");
  chmodSync(usageFolder, 0o500);
  try {
    const result = await fixture.run(["slot", "stats"]);
    expect(result.exitCode).toBe(0);
    expect(result.causeCode).toBe("SUCCESS_UNCHANGED");
    expect(existsSync(expiredDayFile)).toBe(true);
    expect(result.data).toMatchObject({
      mode: "stats",
      since: null,
      total: {
        count: 2,
        medianDurationMilliseconds: 150,
        p90DurationMilliseconds: 200,
      },
    });
    const bySlot: unknown =
      typeof result.data === "object" && result.data !== null
        ? Reflect.get(result.data, "bySlot")
        : undefined;
    expect(
      typeof bySlot === "object" && bySlot !== null
        ? Object.keys(bySlot).sort()
        : [],
    ).toEqual(["3", "4"]);

    const events = diagnosticEventsIn(fixture);
    const pruneFailed = events.find(
      (item) =>
        typeof item === "object" &&
        item !== null &&
        Reflect.get(item, "event") === "press.usage-prune-failed",
    );
    expect(pruneFailed).toBeDefined();

    const compared = await fixture.run([
      "slot",
      "stats",
      "--before",
      "2026-12-01T00:00:00.000Z",
      "--after",
      "2026-12-01T00:00:00.000Z",
    ]);
    expect(compared.exitCode).toBe(0);
    expect(compared.causeCode).toBe("SUCCESS_UNCHANGED");
    expect(compared.data).toMatchObject({
      mode: "compare",
      before: {
        total: {
          count: 1,
          medianDurationMilliseconds: 200,
        },
      },
      after: {
        total: {
          count: 1,
          medianDurationMilliseconds: 100,
        },
      },
    });
  } finally {
    chmodSync(usageFolder, 0o700);
  }
});

test("slot stats clamps --since older than 30 days to the retention window while preserving narrower --since", async () => {
  const fixture = fixtureWith({
    clock: () => Date.parse("2026-12-03T12:00:00.000Z"),
  });
  seedUsage(fixture, "2026-11-02", [
    {
      time: "2026-11-02T12:00:00.000Z",
      slot: "1",
      kind: "go",
      durationMilliseconds: 900,
      causeCode: "SUCCESS_COMPLETED",
    },
  ]);
  seedUsage(fixture, "2026-11-03", [
    {
      time: "2026-11-03T11:59:59.999Z",
      slot: "2",
      kind: "go",
      durationMilliseconds: 800,
      causeCode: "SUCCESS_COMPLETED",
    },
    {
      time: "2026-11-03T12:00:00.000Z",
      slot: "3",
      kind: "go",
      durationMilliseconds: 200,
      causeCode: "SUCCESS_COMPLETED",
    },
  ]);
  seedUsage(fixture, "2026-12-02", [
    {
      time: "2026-12-02T00:00:00.000Z",
      slot: "4",
      kind: "go",
      durationMilliseconds: 100,
      causeCode: "SUCCESS_COMPLETED",
    },
  ]);

  const usageFolder = join(
    fixture.stateHome,
    "nathanvale",
    "hyperflow",
    "press-usage",
  );
  chmodSync(usageFolder, 0o500);
  try {
    const clamped = await fixture.run([
      "slot",
      "stats",
      "--since",
      "2026-01-01",
    ]);
    expect(clamped.exitCode).toBe(0);
    expect(clamped.causeCode).toBe("SUCCESS_UNCHANGED");
    expect(clamped.data).toMatchObject({
      mode: "stats",
      since: "2026-11-03T12:00:00.000Z",
      total: {
        count: 2,
        medianDurationMilliseconds: 150,
      },
    });

    const narrowed = await fixture.run([
      "slot",
      "stats",
      "--since",
      "2026-12-02",
    ]);
    expect(narrowed.exitCode).toBe(0);
    expect(narrowed.causeCode).toBe("SUCCESS_UNCHANGED");
    expect(narrowed.data).toMatchObject({
      mode: "stats",
      since: "2026-12-02T00:00:00.000Z",
      total: {
        count: 1,
        medianDurationMilliseconds: 100,
      },
    });
  } finally {
    chmodSync(usageFolder, 0o700);
  }
});
