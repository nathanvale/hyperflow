import { afterAll, expect, test } from "bun:test";
import { chmodSync, existsSync } from "node:fs";
import { join } from "node:path";
import {
  diagnosticEventsIn,
  makePressUsageFixtures,
  seedUsage,
  usageFolderOf,
} from "./support/press-usage.ts";

const { fixtureWith, dispose } = makePressUsageFixtures();

afterAll(() => {
  dispose();
});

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

  const usageFolder = usageFolderOf(fixture);
  const expiredDayFile = join(usageFolder, "2026-11-02.jsonl");
  chmodSync(usageFolder, 0o500);
  try {
    const result = await fixture.run(["slot", "stats"]);
    expect(result.exitCode, result.message).toBe(0);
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
    expect(compared.exitCode, compared.message).toBe(0);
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

  const usageFolder = usageFolderOf(fixture);
  chmodSync(usageFolder, 0o500);
  try {
    const clamped = await fixture.run([
      "slot",
      "stats",
      "--since",
      "2026-01-01",
    ]);
    expect(clamped.exitCode, clamped.message).toBe(0);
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
    expect(narrowed.exitCode, narrowed.message).toBe(0);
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

test("slot stats succeeds when an expired day file is both undeletable and unreadable", async () => {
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
  seedUsage(fixture, "2026-12-03", [
    {
      time: "2026-12-03T11:00:00.000Z",
      slot: "4",
      kind: "go",
      durationMilliseconds: 100,
      causeCode: "SUCCESS_COMPLETED",
    },
  ]);

  const usageFolder = usageFolderOf(fixture);
  const expiredDayFile = join(usageFolder, "2026-11-02.jsonl");
  chmodSync(expiredDayFile, 0o000);
  chmodSync(usageFolder, 0o500);
  try {
    const result = await fixture.run(["slot", "stats"]);
    expect(result.exitCode, result.message).toBe(0);
    expect(result.causeCode).toBe("SUCCESS_UNCHANGED");
    expect(existsSync(expiredDayFile)).toBe(true);
    expect(result.data).toMatchObject({
      mode: "stats",
      since: null,
      total: {
        count: 1,
        medianDurationMilliseconds: 100,
        p90DurationMilliseconds: 100,
      },
    });
    const events = diagnosticEventsIn(fixture);
    const pruneFailed = events.find(
      (item) =>
        typeof item === "object" &&
        item !== null &&
        Reflect.get(item, "event") === "press.usage-prune-failed",
    );
    expect(pruneFailed).toBeDefined();
  } finally {
    chmodSync(usageFolder, 0o700);
    chmodSync(expiredDayFile, 0o600);
  }
});
