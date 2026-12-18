import { afterAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import fc from "fast-check";
import { runInProcess } from "agent-cli-kernel";
import type { ProgramRequest, ProgramResult } from "agent-cli-kernel";
import { programsAddon } from "agent-cli-kernel/addons/programs";
import { hyperflowCli } from "../src/commands.ts";
import { readPressSnapshot } from "../src/window-system/press-snapshot.ts";
import { runProgramWith } from "../src/window-system/program-runner.ts";
import { realWindowSystem } from "../src/window-system/window-system.ts";
import {
  millisecondsFrom,
  problemWith,
  windowNumberFrom,
} from "../src/window-system/rules.ts";
import type { PressRecord } from "../src/shared/press-record.ts";
import { okProgramOutcome } from "./support/fake-window-system.ts";
import { homeSlotMap } from "./support/slot-fixture.ts";

const roots: string[] = [];

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

test("runProgramWith ignores stderr truncation when stdout is complete", async () => {
  const timeout = millisecondsFrom(3_000);
  if (!timeout.ok) throw new Error(timeout.reason);
  const { root, home, configHome, stateHome } = homeSlotMap(
    "hyperflow-stderr-trunc-",
    JSON.stringify({
      workspaces: { "5": { apps: ["TextEdit"], description: "TextEdit" } },
    }),
  );
  roots.push(root);
  const { contract } = hyperflowCli({
    home,
    configHome,
    stateHome,
    osascript: undefined,
    open: undefined,
    programTimeoutMilliseconds: 3_000,
    environment: { HOME: home },
  });
  const shellPath = contract.boundary.path("/bin/sh");
  const record: PressRecord = {
    event: () => undefined,
    start: () => undefined,
    result: () => undefined,
    program: () => undefined,
  };
  const attached = programsAddon().attach({
    runId: "test-stderr-trunc",
    commandIdentity: "hyperflow.slot-focus",
    summary: "",
    signal: new AbortController().signal,
  });
  const run = runProgramWith(
    (request) => attached.capability.inspect(request),
    {
      paths: { osascript: shellPath, open: shellPath },
      timeoutMilliseconds: timeout.value,
    },
    () => false,
    record,
  );
  const outcome = await run("osascript", [
    "-c",
    'head -c 70000 /dev/zero | tr "\\0" x >&2; printf \'{"ok":true}\'',
  ]);
  await attached.settle();
  expect(outcome.exitCode, `${outcome.stderr}${outcome.stdout}`).toBe(0);
  expect(outcome.observed).toBe(true);
  expect(outcome.stdout).toBe('{"ok":true}');
  expect(outcome.truncated).toBe(false);
  expect(problemWith(outcome)).toBeUndefined();
});

test("readPressSnapshot rejects malformed Chrome window entries instead of dropping them", () => {
  const baseFront = { name: "Finder", modifiers: [] };
  expect(
    readPressSnapshot(
      JSON.stringify({
        frontmost: baseFront,
        chrome: {
          running: true,
          windows: [
            { id: 123, title: "Inbox", minimised: false, bounds: [0, 0, 8, 8] },
          ],
        },
      }),
      { includeChrome: true },
    ).ok,
  ).toBe(false);
  expect(
    readPressSnapshot(
      JSON.stringify({
        frontmost: baseFront,
        chrome: {
          running: true,
          windows: [
            { id: "", title: "Inbox", minimised: false, bounds: [0, 0, 8, 8] },
          ],
        },
      }),
      { includeChrome: true },
    ).ok,
  ).toBe(false);
  expect(
    readPressSnapshot(
      JSON.stringify({
        frontmost: baseFront,
        chrome: {
          running: true,
          windows: [
            { id: "1", title: 99, minimised: false, bounds: [0, 0, 8, 8] },
          ],
        },
      }),
      { includeChrome: true },
    ).ok,
  ).toBe(false);
  expect(
    readPressSnapshot(
      JSON.stringify({
        frontmost: baseFront,
        chrome: {
          running: true,
          windows: [
            { id: "1", title: "Inbox", minimised: "no", bounds: [0, 0, 8, 8] },
          ],
        },
      }),
      { includeChrome: true },
    ).ok,
  ).toBe(false);
  expect(
    readPressSnapshot(
      JSON.stringify({
        frontmost: baseFront,
        chrome: {
          running: true,
          windows: [
            { id: "1", title: "Inbox", minimised: false, bounds: [0, 0] },
          ],
        },
      }),
      { includeChrome: true },
    ).ok,
  ).toBe(false);
});

test("a capped snapshot output returns a failure instead of parsing partial data", async () => {
  const system = realWindowSystem(() =>
    Promise.resolve(
      okProgramOutcome(
        JSON.stringify({
          frontmost: {
            name: "Google Chrome",
            window: "Inbox",
            subrole: "AXStandardWindow",
            number: "1001",
            bounds: [0, 0, 800, 600],
            modifiers: [],
          },
          chrome: { running: false },
        }),
        true,
      ),
    ),
  );
  const reading = await system.snapshot({ includeChrome: true });
  expect(reading).toEqual({
    ok: false,
    reason: "System Events: the program output exceeded the byte cap",
  });
});

test("runProgramWith uses the injected clock, 64 KB output cap, single time limit, and truncated flag", async () => {
  const requests: ProgramRequest[] = [];
  const timestamps = [1_000, 1_250];
  let tick = 0;
  const clock = () => {
    const value = timestamps[tick] ?? 1_250;
    tick += 1;
    return value;
  };
  const timeout = millisecondsFrom(3_000);
  if (!timeout.ok) throw new Error(timeout.reason);
  const { root, home, configHome, stateHome } = homeSlotMap(
    "hyperflow-program-runner-",
    JSON.stringify({
      workspaces: { "5": { apps: ["TextEdit"], description: "TextEdit" } },
    }),
  );
  roots.push(root);
  const { contract } = hyperflowCli({
    home,
    configHome,
    stateHome,
    osascript: undefined,
    open: undefined,
    programTimeoutMilliseconds: 3_000,
    environment: { HOME: home },
  });
  const fakePath = contract.boundary.path(join(root, "osascript"));
  const record: PressRecord = {
    event: () => undefined,
    start: () => undefined,
    result: () => undefined,
    program: () => undefined,
  };
  const run = runProgramWith(
    (request) => {
      requests.push(request);
      const result: ProgramResult = {
        exitCode: 0,
        terminationConfirmed: true,
        stdout: '{"frontmost":{"name":"Finder","modifiers":[]}}',
        stderr: "",
        outputTruncated: true,
      };
      return Promise.resolve(result);
    },
    {
      paths: { osascript: fakePath, open: fakePath },
      timeoutMilliseconds: timeout.value,
    },
    () => false,
    record,
    clock,
  );

  const outcome = await run("osascript", ["-l", "JavaScript", "-e", "1"]);
  expect(requests).toHaveLength(1);
  expect(requests[0]?.outputLimitBytes).toBe(65_536);
  expect(requests[0]?.timeoutMilliseconds).toBe(3_000);
  expect(outcome.durationMilliseconds).toBe(250);
  expect(outcome.truncated).toBe(true);
});

test("snapshot parse failures are returned as values at the trust boundary and through slot focus", async () => {
  expect(readPressSnapshot("{not-json", { includeChrome: false })).toEqual({
    ok: false,
    reason: "Press snapshot is not valid JSON.",
  });
  expect(
    readPressSnapshot(
      JSON.stringify({ frontmost: { name: "", modifiers: [] } }),
      { includeChrome: false },
    ),
  ).toEqual({ ok: false, reason: "Press snapshot named no frontmost app." });
  expect(
    readPressSnapshot(
      JSON.stringify({ frontmost: { name: "Finder", modifiers: [] } }),
      { includeChrome: true },
    ),
  ).toEqual({
    ok: false,
    reason: "Press snapshot is missing Chrome running state.",
  });
  expect(
    readPressSnapshot(
      JSON.stringify({
        frontmost: { name: "Finder", modifiers: [] },
        chrome: { running: true },
      }),
      { includeChrome: true },
    ),
  ).toEqual({ ok: false, reason: "Press snapshot is missing Chrome windows." });
  expect(
    readPressSnapshot(
      JSON.stringify({
        frontmost: { name: "Finder", number: "", modifiers: [] },
      }),
      { includeChrome: false },
    ),
  ).toEqual({ ok: false, reason: "Invalid window number." });

  const { root, home, configHome, stateHome } = homeSlotMap(
    "hyperflow-parse-fail-",
    JSON.stringify({
      workspaces: { "5": { apps: ["TextEdit"], description: "TextEdit" } },
    }),
  );
  roots.push(root);
  const cli = hyperflowCli(
    {
      home,
      configHome,
      stateHome,
      osascript: undefined,
      open: undefined,
      programTimeoutMilliseconds: 3_000,
      environment: { HOME: home },
    },
    () => realWindowSystem(() => Promise.resolve(okProgramOutcome("{broken"))),
  );
  const ran = await runInProcess(
    cli.contract,
    cli.setup,
  )(["slot", "focus", "5"]);
  if (ran.kind !== "envelope")
    throw new Error(`Expected envelope, got ${ran.kind}.`);
  expect(ran.envelope.result.causeCode).toBe(
    "DOMAIN_HYPERFLOW_FRONTMOST_UNREADABLE",
  );
  expect(ran.envelope.message).toContain("Press snapshot is not valid JSON.");
});

test("brand constructors reject invalid milliseconds and window numbers", () => {
  expect(millisecondsFrom(-1).ok).toBe(false);
  expect(millisecondsFrom(1.5).ok).toBe(false);
  expect(millisecondsFrom(Number.NaN).ok).toBe(false);
  expect(millisecondsFrom(0)).toEqual({
    ok: true,
    value: { kind: "milliseconds", value: 0 },
  });
  expect(windowNumberFrom("").ok).toBe(false);
  expect(windowNumberFrom(123).ok).toBe(false);
  expect(windowNumberFrom("42")).toEqual({
    ok: true,
    value: { kind: "window-number", value: "42" },
  });
});

const snapshotText = fc.oneof(
  fc.string(),
  fc.jsonValue().map((value) => JSON.stringify(value)),
);

test("property: arbitrary snapshot text never throws and valid snapshots round-trip", () => {
  fc.assert(
    fc.property(snapshotText, fc.boolean(), (text, includeChrome) => {
      const parsed = readPressSnapshot(text, { includeChrome });
      expect(typeof parsed.ok).toBe("boolean");
      if (!parsed.ok) expect(parsed.reason.length).toBeGreaterThan(0);
    }),
    { numRuns: 200 },
  );

  const validSnapshot = fc.record({
    name: fc.string({ minLength: 1, maxLength: 30 }),
    window: fc.option(fc.string({ maxLength: 40 }), { nil: null }),
    subrole: fc.option(fc.constantFrom("AXStandardWindow", "AXUnknown"), {
      nil: null,
    }),
    number: fc.option(fc.integer({ min: 1, max: 99_999 }).map(String), {
      nil: null,
    }),
    bounds: fc.option(
      fc.tuple(
        fc.integer({ min: -2000, max: 2000 }),
        fc.integer({ min: -2000, max: 2000 }),
        fc.integer({ min: 1, max: 4000 }),
        fc.integer({ min: 1, max: 4000 }),
      ),
      { nil: null },
    ),
    modifiers: fc.array(
      fc.constantFrom("shift", "control", "option", "command"),
      { maxLength: 4 },
    ),
    chromeMode: fc.constantFrom("omitted", "not-running", "running"),
    chromeWindows: fc.array(
      fc.record({
        id: fc.integer({ min: 1, max: 99_999 }).map(String),
        title: fc.string({ maxLength: 30 }),
        minimised: fc.boolean(),
      }),
      { maxLength: 5 },
    ),
  });

  fc.assert(
    fc.property(validSnapshot, (sample) => {
      const includeChrome = sample.chromeMode !== "omitted";
      const payload = {
        frontmost: {
          name: sample.name,
          window: sample.window,
          subrole: sample.subrole,
          number: sample.number,
          bounds: sample.bounds,
          modifiers: sample.modifiers,
        },
        ...(sample.chromeMode === "not-running"
          ? { chrome: { running: false } }
          : sample.chromeMode === "running"
            ? {
                chrome: {
                  running: true,
                  version: "158.0",
                  profiles: ["Work", "Home"],
                  windows: sample.chromeWindows.map((item, index) => ({
                    id: item.id,
                    order: index + 1,
                    title: item.title,
                    minimised: item.minimised,
                    bounds: [index * 10, 0, 800, 600],
                  })),
                  seen: [],
                },
              }
            : {}),
      };
      const parsed = readPressSnapshot(JSON.stringify(payload), {
        includeChrome,
      });
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) return;
      expect(parsed.value.frontmost.name).toBe(sample.name);
      expect(parsed.value.frontmost.windowNumber?.value ?? null).toBe(
        sample.number,
      );
      expect(parsed.value.chrome.state).toBe(sample.chromeMode);
      if (parsed.value.chrome.state === "running") {
        expect(
          parsed.value.chrome.showing + parsed.value.chrome.minimised,
        ).toBe(sample.chromeWindows.length);
      }
    }),
    { numRuns: 100 },
  );
});
