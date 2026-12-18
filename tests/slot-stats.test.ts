import { afterAll, expect, test } from "bun:test";
import { appendFileSync, chmodSync, rmSync } from "node:fs";
import { join } from "node:path";
import { runInProcess } from "agent-cli-kernel";
import { hyperflowCli } from "../src/commands.ts";
import { readStorageSetting } from "../src/storage/rules.ts";
import {
  makePressUsageFixtures,
  seedUsage,
  usageFolderOf,
} from "./support/press-usage.ts";
import { testFolder } from "./support/test-folder.ts";

const { fixtureWith, dispose } = makePressUsageFixtures();

afterAll(() => {
  dispose();
});

test("slot stats matches a hand-counted fixture oracle for every stat per slot, per kind, and across exact 3 s and 2 s boundaries", async () => {
  const fixture = fixtureWith();
  seedUsage(fixture, "2026-12-03", [
    {
      time: "2026-12-03T10:00:00.000Z",
      slot: "3",
      kind: "go",
      durationMilliseconds: 100,
      causeCode: "SUCCESS_COMPLETED",
    },
    {
      time: "2026-12-03T10:00:03.000Z",
      slot: "3",
      kind: "cycle",
      durationMilliseconds: 200,
      causeCode: "SUCCESS_COMPLETED",
    },
    {
      time: "2026-12-03T10:00:06.001Z",
      slot: "3",
      kind: "cycle",
      durationMilliseconds: 300,
      causeCode: "SUCCESS_COMPLETED",
    },
    {
      time: "2026-12-03T10:00:08.001Z",
      slot: "4",
      kind: "go",
      durationMilliseconds: 400,
      causeCode: "SUCCESS_COMPLETED",
    },
    {
      time: "2026-12-03T10:00:10.002Z",
      slot: "3",
      kind: "go",
      durationMilliseconds: 500,
      causeCode: "DOMAIN_HYPERFLOW_SLOT_NOT_FOCUSED",
    },
    {
      time: "2026-12-03T10:00:11.002Z",
      slot: "3",
      kind: "unplanned",
      durationMilliseconds: 50,
      causeCode: "DOMAIN_HYPERFLOW_SLOT_HELD",
    },
  ]);

  const result = await fixture.run(["slot", "stats"]);
  expect(result.exitCode, result.message).toBe(0);
  expect(result.causeCode).toBe("SUCCESS_UNCHANGED");
  expect(result.message).toBe(
    "6 presses, median 250 ms, p90 500 ms, 2 non-success.",
  );
  expect(result.data).toEqual({
    mode: "stats",
    since: null,
    total: {
      count: 6,
      medianDurationMilliseconds: 250,
      p90DurationMilliseconds: 500,
      sameSlotRepeatCount: 2,
      sameSlotRepeatRate: 2 / 6,
      leaveSlotCount: 1,
      leaveSlotRate: 1 / 6,
      nonSuccessCount: 2,
      nonSuccessByCause: {
        DOMAIN_HYPERFLOW_SLOT_HELD: 1,
        DOMAIN_HYPERFLOW_SLOT_NOT_FOCUSED: 1,
      },
    },
    bySlot: {
      "3": {
        count: 5,
        medianDurationMilliseconds: 200,
        p90DurationMilliseconds: 500,
        sameSlotRepeatCount: 2,
        sameSlotRepeatRate: 2 / 5,
        leaveSlotCount: 1,
        leaveSlotRate: 1 / 5,
        nonSuccessCount: 2,
        nonSuccessByCause: {
          DOMAIN_HYPERFLOW_SLOT_HELD: 1,
          DOMAIN_HYPERFLOW_SLOT_NOT_FOCUSED: 1,
        },
      },
      "4": {
        count: 1,
        medianDurationMilliseconds: 400,
        p90DurationMilliseconds: 400,
        sameSlotRepeatCount: 0,
        sameSlotRepeatRate: 0,
        leaveSlotCount: 0,
        leaveSlotRate: 0,
        nonSuccessCount: 0,
        nonSuccessByCause: {},
      },
    },
    byKind: {
      cycle: {
        count: 2,
        medianDurationMilliseconds: 250,
        p90DurationMilliseconds: 300,
        sameSlotRepeatCount: 1,
        sameSlotRepeatRate: 0.5,
        leaveSlotCount: 1,
        leaveSlotRate: 0.5,
        nonSuccessCount: 0,
        nonSuccessByCause: {},
      },
      go: {
        count: 3,
        medianDurationMilliseconds: 400,
        p90DurationMilliseconds: 500,
        sameSlotRepeatCount: 0,
        sameSlotRepeatRate: 0,
        leaveSlotCount: 0,
        leaveSlotRate: 0,
        nonSuccessCount: 1,
        nonSuccessByCause: {
          DOMAIN_HYPERFLOW_SLOT_NOT_FOCUSED: 1,
        },
      },
      unplanned: {
        count: 1,
        medianDurationMilliseconds: 50,
        p90DurationMilliseconds: 50,
        sameSlotRepeatCount: 1,
        sameSlotRepeatRate: 1,
        leaveSlotCount: 0,
        leaveSlotRate: 0,
        nonSuccessCount: 1,
        nonSuccessByCause: {
          DOMAIN_HYPERFLOW_SLOT_HELD: 1,
        },
      },
    },
  });
});

test("slot stats --since filters inclusively from the given date or timestamp", async () => {
  const fixture = fixtureWith();
  seedUsage(fixture, "2026-12-01", [
    {
      time: "2026-12-01T23:59:59.999Z",
      slot: "3",
      kind: "go",
      durationMilliseconds: 900,
      causeCode: "SUCCESS_COMPLETED",
    },
  ]);
  seedUsage(fixture, "2026-12-02", [
    {
      time: "2026-12-02T00:00:00.000Z",
      slot: "3",
      kind: "go",
      durationMilliseconds: 200,
      causeCode: "SUCCESS_COMPLETED",
    },
  ]);

  const result = await fixture.run(["slot", "stats", "--since", "2026-12-02"]);
  expect(result.exitCode, result.message).toBe(0);
  expect(result.causeCode).toBe("SUCCESS_UNCHANGED");
  expect(result.data).toMatchObject({
    mode: "stats",
    since: "2026-12-02T00:00:00.000Z",
    total: {
      count: 1,
      medianDurationMilliseconds: 200,
      p90DurationMilliseconds: 200,
    },
  });
});

test("slot stats --before and --after compares two periods and reports deltas", async () => {
  const fixture = fixtureWith();
  seedUsage(fixture, "2026-12-03", [
    {
      time: "2026-12-03T09:00:00.000Z",
      slot: "3",
      kind: "go",
      durationMilliseconds: 900,
      causeCode: "SUCCESS_COMPLETED",
    },
    {
      time: "2026-12-03T09:00:02.000Z",
      slot: "3",
      kind: "go",
      durationMilliseconds: 1100,
      causeCode: "SUCCESS_COMPLETED",
    },
    {
      time: "2026-12-03T10:00:00.000Z",
      slot: "3",
      kind: "go",
      durationMilliseconds: 300,
      causeCode: "SUCCESS_COMPLETED",
    },
  ]);

  const result = await fixture.run([
    "slot",
    "stats",
    "--before",
    "2026-12-03T10:00:00.000Z",
    "--after",
    "2026-12-03T10:00:00.000Z",
  ]);
  expect(result.exitCode, result.message).toBe(0);
  expect(result.causeCode).toBe("SUCCESS_UNCHANGED");
  expect(result.message).toBe(
    "Before: 2 presses (median 1000 ms); after: 1 presses (median 300 ms).",
  );
  expect(result.data).toMatchObject({
    mode: "compare",
    beforeTime: "2026-12-03T10:00:00.000Z",
    afterTime: "2026-12-03T10:00:00.000Z",
    before: {
      total: {
        count: 2,
        medianDurationMilliseconds: 1000,
        p90DurationMilliseconds: 1100,
      },
    },
    after: {
      total: {
        count: 1,
        medianDurationMilliseconds: 300,
        p90DurationMilliseconds: 300,
      },
    },
    delta: {
      count: -1,
      medianDurationMilliseconds: -700,
      p90DurationMilliseconds: -800,
      nonSuccessCount: 0,
    },
  });
});

test("slot stats refuses an invalid date or inverted before/after window with DOMAIN_HYPERFLOW_STATS_WINDOW_INVALID", async () => {
  const fixture = fixtureWith();
  const badDate = await fixture.run(["slot", "stats", "--since", "not-a-date"]);
  expect(badDate.exitCode, badDate.message).toBe(3);
  expect(badDate.causeCode).toBe("DOMAIN_HYPERFLOW_STATS_WINDOW_INVALID");

  const rolloverDate = await fixture.run([
    "slot",
    "stats",
    "--since",
    "2026-02-30",
  ]);
  expect(rolloverDate.exitCode, rolloverDate.message).toBe(3);
  expect(rolloverDate.causeCode).toBe("DOMAIN_HYPERFLOW_STATS_WINDOW_INVALID");

  const inverted = await fixture.run([
    "slot",
    "stats",
    "--before",
    "2026-12-03T12:00:00Z",
    "--after",
    "2026-12-03T10:00:00Z",
  ]);
  expect(inverted.exitCode, inverted.message).toBe(3);
  expect(inverted.causeCode).toBe("DOMAIN_HYPERFLOW_STATS_WINDOW_INVALID");
});

test("slot stats refuses invalid storage setting with DOMAIN_HYPERFLOW_STORAGE_INVALID", async () => {
  const home = testFolder("hyperflow-stats-invalid-");
  try {
    const resolved = readStorageSetting({
      HOME: home,
      HYPERFLOW_STATE_HOME: "relative/path",
    });
    expect(resolved.ok).toBe(false);
    if (resolved.ok || resolved.kind !== "invalid-setting")
      throw new Error("Expected invalid-setting.");
    const { contract, setup } = hyperflowCli({
      home,
      configHome: join(home, ".config"),
      stateHome: join(home, ".local", "state"),
      osascript: undefined,
      open: undefined,
      programTimeoutMilliseconds: 3_000,
      environment: { HYPERFLOW_STATE_HOME: "relative/path" },
      storageProblem: resolved.problem,
    });
    const ran = await runInProcess(contract, setup)(["slot", "stats"]);
    expect(ran.kind).toBe("envelope");
    if (ran.kind !== "envelope") throw new Error("Expected envelope.");
    expect(ran.envelope.result.exitCode, ran.envelope.message).toBe(3);
    expect(ran.envelope.result.causeCode).toBe(
      "DOMAIN_HYPERFLOW_STORAGE_INVALID",
    );
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("slot stats --before and --after annotates leave and repeat across the comparison boundary", async () => {
  const fixture = fixtureWith();
  seedUsage(fixture, "2026-12-03", [
    {
      time: "2026-12-03T09:59:59.000Z",
      slot: "3",
      kind: "go",
      durationMilliseconds: 200,
      causeCode: "SUCCESS_COMPLETED",
    },
    {
      time: "2026-12-03T10:00:00.500Z",
      slot: "4",
      kind: "go",
      durationMilliseconds: 150,
      causeCode: "SUCCESS_COMPLETED",
    },
  ]);

  const result = await fixture.run([
    "slot",
    "stats",
    "--before",
    "2026-12-03T10:00:00.000Z",
    "--after",
    "2026-12-03T10:00:00.000Z",
  ]);
  expect(result.exitCode, result.message).toBe(0);
  expect(result.data).toMatchObject({
    mode: "compare",
    before: {
      total: {
        count: 1,
        leaveSlotCount: 1,
        leaveSlotRate: 1,
      },
    },
    after: {
      total: {
        count: 1,
        leaveSlotCount: 0,
        leaveSlotRate: 0,
      },
    },
  });
});

test("slot stats treats a missing press-usage folder as empty data and refuses an unreadable day file", async () => {
  const missingFixture = fixtureWith();
  const empty = await missingFixture.run(["slot", "stats"]);
  expect(empty.exitCode, empty.message).toBe(0);
  expect(empty.causeCode).toBe("SUCCESS_UNCHANGED");
  expect(empty.data).toMatchObject({
    mode: "stats",
    total: { count: 0 },
  });

  const unreadableFixture = fixtureWith();
  seedUsage(unreadableFixture, "2026-12-03", [
    {
      time: "2026-12-03T10:00:00.000Z",
      slot: "3",
      kind: "go",
      durationMilliseconds: 100,
      causeCode: "SUCCESS_COMPLETED",
    },
  ]);
  const dayFile = join(usageFolderOf(unreadableFixture), "2026-12-03.jsonl");
  chmodSync(dayFile, 0o000);
  try {
    const failed = await unreadableFixture.run(["slot", "stats"]);
    expect(failed.exitCode, failed.message).toBe(3);
    expect(failed.causeCode).toBe("DOMAIN_HYPERFLOW_PRESS_USAGE_UNREADABLE");
  } finally {
    chmodSync(dayFile, 0o600);
  }
});

test("slot stats refuses a day file that is not valid UTF-8 and names it", async () => {
  const fixture = fixtureWith();
  seedUsage(fixture, "2026-12-03", [
    {
      time: "2026-12-03T10:00:00.000Z",
      slot: "3",
      kind: "go",
      durationMilliseconds: 100,
      causeCode: "SUCCESS_COMPLETED",
    },
  ]);
  const valid = await fixture.run(["slot", "stats"]);
  const dayFile = join(usageFolderOf(fixture), "2026-12-03.jsonl");
  appendFileSync(dayFile, new Uint8Array([0x7b, 0xff, 0x7d, 0x0a]));
  const failed = await fixture.run(["slot", "stats"]);
  expect({ valid: valid.data, ...failed }).toMatchObject({
    valid: { total: { count: 1 } },
    exitCode: 3,
    causeCode: "DOMAIN_HYPERFLOW_PRESS_USAGE_UNREADABLE",
    message: `Press usage file ${dayFile} is not valid UTF-8 text; delete it, then run this command again.`,
  });
});
