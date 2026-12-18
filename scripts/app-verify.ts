import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { constants, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type BuildReading, findingsFor } from "./app-verify-rules.ts";
import { type Child, type Finished, startChild } from "./process-runner.ts";

const appFolder = join(import.meta.dir, "..", "app");
const readLimitMilliseconds = 60_000;
const buildLimitMilliseconds = 20 * 60_000;
const again = "then run bun run app:verify again.";
const usage = "Usage: bun run app:verify [--build-only]";

type Apps =
  | { readonly scope: "full"; readonly first: string; readonly second: string }
  | { readonly scope: "build-only"; readonly only: string };

type Read =
  | { readonly ok: true; readonly reading: BuildReading }
  | { readonly ok: false; readonly finding: string };

const stopSignals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

type StopSignal = (typeof stopSignals)[number];

export type Run = (
  argv: readonly string[],
  limitMilliseconds: number,
) => Promise<Finished>;

const runUnwatched: Run = (argv, limitMilliseconds) =>
  startChild(argv, { limitMilliseconds }).finished;

type Staged<T> =
  | { readonly interrupted: false; readonly value: T }
  | { readonly interrupted: true; readonly signal: StopSignal };

async function underStops<T>(
  work: (run: Run) => Promise<T>,
): Promise<Staged<T>> {
  const live = new Set<Child>();
  let received: StopSignal | undefined;
  const receivedSignal = () => received;
  const refuseOnceStopped = () => {
    const signal = receivedSignal();
    if (signal !== undefined)
      throw new Error(`app:verify was interrupted by ${signal}`);
  };
  const run: Run = async (argv, limitMilliseconds) => {
    refuseOnceStopped();
    const child = startChild(argv, { limitMilliseconds });
    live.add(child);
    try {
      const finished = await child.finished;
      refuseOnceStopped();
      return finished;
    } finally {
      live.delete(child);
    }
  };
  const stops = stopSignals.map(
    (signal) =>
      [
        signal,
        () => {
          received ??= signal;
          for (const child of live) child.stop();
        },
      ] as const,
  );
  for (const [signal, stop] of stops) process.on(signal, stop);
  try {
    const value = await work(run);
    const signal = receivedSignal();
    return signal === undefined
      ? { interrupted: false, value }
      : { interrupted: true, signal };
  } catch (error) {
    const signal = receivedSignal();
    if (signal === undefined) throw error;
    return { interrupted: true, signal };
  } finally {
    await Promise.allSettled([...live].map((child) => child.finished));
    for (const [signal, stop] of stops) process.off(signal, stop);
  }
}

class CommandFailure extends Error {}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function attempt<T>(what: string, repair: string, work: () => T): T {
  try {
    return work();
  } catch (error) {
    throw new CommandFailure(
      `app:verify could not ${what}: ${messageOf(error)}. Repair: ${repair}`,
      { cause: error },
    );
  }
}

function writableFolder(folder: string): string {
  return `make ${folder} a writable folder, ${again}`;
}

function ending(finished: Finished): string {
  return finished.signalCode === null
    ? `exit ${finished.exitCode}`
    : `stopped by ${finished.signalCode}`;
}

function answered(finished: Finished): boolean {
  return !finished.timedOut && finished.exitCode === 0;
}

function refusal(finished: Finished): string {
  return finished.timedOut
    ? `no answer within ${readLimitMilliseconds / 1000} s`
    : finished.stderr.trim() || ending(finished);
}

function parsedJson(
  text: string,
): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

async function readEntitlements(
  app: string,
  scratch: string,
  run: Run,
): Promise<{ ok: true; value: unknown } | { ok: false; reason: string }> {
  const folder = attempt(
    `create a folder in its scratch folder ${scratch}`,
    writableFolder(scratch),
    () => mkdtempSync(join(scratch, "build-")),
  );
  const file = join(folder, "entitlements.plist");
  const written = await run(
    ["codesign", "-d", "--entitlements", file, "--xml", app],
    readLimitMilliseconds,
  );
  if (!answered(written)) return { ok: false, reason: refusal(written) };
  if (!existsSync(file)) return { ok: true, value: {} };
  const converted = await run(
    ["plutil", "-convert", "json", "-o", "-", file],
    readLimitMilliseconds,
  );
  if (!answered(converted)) return { ok: false, reason: refusal(converted) };
  const parsed = parsedJson(converted.stdout);
  return parsed.ok
    ? parsed
    : { ok: false, reason: "plutil printed text that is not JSON" };
}

async function readUsage(
  app: string,
  run: Run,
): Promise<BuildReading["usage"]> {
  const extracted = await run(
    [
      "plutil",
      "-extract",
      "NSAppleEventsUsageDescription",
      "raw",
      "-expect",
      "string",
      "-o",
      "-",
      join(app, "Contents", "Info.plist"),
    ],
    readLimitMilliseconds,
  );
  return answered(extracted)
    ? { read: true, text: extracted.stdout }
    : { read: false, reason: refusal(extracted) };
}

async function readBuild(
  app: string,
  scratch: string,
  run: Run,
): Promise<Read> {
  const signature = await run(
    ["codesign", "-dvvv", app],
    readLimitMilliseconds,
  );
  if (!answered(signature))
    return {
      ok: false,
      finding: `${app}: codesign could not read the signature: ${refusal(signature)}. Repair: delete ${dirname(app)}, ${again}`,
    };
  const [strict, requirement, entitlements, usageRead] = await Promise.all([
    run(["codesign", "--verify", "--strict", app], readLimitMilliseconds),
    run(["codesign", "-d", "-r-", app], readLimitMilliseconds),
    readEntitlements(app, scratch, run),
    readUsage(app, run),
  ]);
  if (!answered(requirement))
    return {
      ok: false,
      finding: `${app}: codesign could not print the designated requirement: ${refusal(requirement)}. Repair: delete ${dirname(app)}, ${again}`,
    };
  if (!entitlements.ok)
    return {
      ok: false,
      finding: `${app}: the signed entitlements could not be read: ${entitlements.reason}. Repair: delete ${dirname(app)}, ${again}`,
    };
  return {
    ok: true,
    reading: {
      app,
      strict: answered(strict)
        ? { passed: true }
        : { passed: false, output: refusal(strict) },
      signature: signature.stderr,
      requirement: requirement.stdout,
      entitlements: entitlements.value,
      usage: usageRead,
    },
  };
}

export async function verifyBuilds(
  apps: Apps,
  run: Run = runUnwatched,
): Promise<readonly string[]> {
  const scratch = attempt(
    `create its scratch folder in ${tmpdir()}`,
    writableFolder(tmpdir()),
    () => mkdtempSync(join(tmpdir(), "hyperflow-app-verify-")),
  );
  try {
    if (apps.scope === "build-only") {
      const only = await readBuild(apps.only, scratch, run);
      return only.ok
        ? findingsFor({ scope: "build-only", only: only.reading })
        : [only.finding];
    }
    const [first, second] = await Promise.all([
      readBuild(apps.first, scratch, run),
      readBuild(apps.second, scratch, run),
    ]);
    if (first.ok && second.ok)
      return findingsFor({
        scope: "full",
        first: first.reading,
        second: second.reading,
      });
    return [first, second].flatMap((read) => (read.ok ? [] : [read.finding]));
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

type Build =
  | { readonly kind: "built" }
  | { readonly kind: "failed"; readonly finding: string }
  | { readonly kind: "interrupted"; readonly signal: StopSignal };

async function buildInto(folder: string): Promise<Build> {
  const staged = await underStops((run) =>
    run(
      ["sh", join(appFolder, "build-app.sh"), folder],
      buildLimitMilliseconds,
    ),
  );
  if (staged.interrupted) return { kind: "interrupted", signal: staged.signal };
  const built = staged.value;
  if (answered(built)) return { kind: "built" };
  const log = join(folder, "build.log");
  attempt(`write the build log ${log}`, writableFolder(folder), () => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(log, built.stdout + built.stderr);
  });
  const cause = built.timedOut
    ? `did not finish within ${buildLimitMilliseconds / 60_000} minutes`
    : built.signalCode === null
      ? `failed with exit ${built.exitCode}`
      : `stopped by ${built.signalCode}`;
  return {
    kind: "failed",
    finding: `app/build-app.sh ${cause} for ${folder}; its output is in ${log}. Repair: fix the build error that log names, ${again}`,
  };
}

function scopeOf(argv: readonly string[]): Apps["scope"] | undefined {
  if (argv.length === 0) return "full";
  if (argv.length === 1 && argv[0] === "--build-only") return "build-only";
  return undefined;
}

function writeLine(stream: NodeJS.WriteStream, line: string): void {
  stream.write(`${line}\n`);
}

async function main(argv: readonly string[]): Promise<number> {
  if (process.platform !== "darwin") {
    writeLine(
      process.stderr,
      `app:verify reads a macOS app signature, so it runs only on macOS. Repair: run bun run app:verify on a Mac.`,
    );
    return 2;
  }
  const scope = scopeOf(argv);
  if (scope === undefined) {
    writeLine(
      process.stderr,
      `app:verify does not take ${argv.join(" ")}. ${usage}. Repair: run it with no arguments, or with --build-only for the checks an ad hoc build can pass.`,
    );
    return 2;
  }
  try {
    return await checked(scope);
  } catch (error) {
    writeLine(
      process.stderr,
      error instanceof CommandFailure
        ? error.message
        : `app:verify stopped on an error it did not expect: ${messageOf(error)}. Repair: fix the cause that message names, ${again}`,
    );
    return 2;
  }
}

function interruptedLine(
  signal: StopSignal,
  during: string,
  stopped: string,
): string {
  return `app:verify was interrupted by ${signal} while ${during}, so it stopped ${stopped} and checked nothing. Repair: run bun run app:verify again and let it finish.`;
}

async function checked(scope: Apps["scope"]): Promise<number> {
  const first = join(appFolder, "build", "first");
  const second = join(appFolder, "build", "second");
  for (const folder of scope === "full" ? [first, second] : [first]) {
    const build = await buildInto(folder);
    switch (build.kind) {
      case "built":
        continue;
      case "failed":
        writeLine(process.stderr, build.finding);
        return 2;
      case "interrupted":
        writeLine(
          process.stderr,
          interruptedLine(build.signal, `building ${folder}`, "the build"),
        );
        return 128 + constants.signals[build.signal];
      default: {
        const unhandled: never = build;
        return unhandled;
      }
    }
  }
  const app = (folder: string) => join(folder, "HyperFlow.app");
  const apps: Apps =
    scope === "full"
      ? { scope, first: app(first), second: app(second) }
      : { scope, only: app(first) };
  const staged = await underStops((run) => verifyBuilds(apps, run));
  if (staged.interrupted) {
    const reading =
      apps.scope === "full" ? `${apps.first} and ${apps.second}` : apps.only;
    writeLine(
      process.stderr,
      interruptedLine(staged.signal, `reading ${reading}`, "the reads"),
    );
    return 128 + constants.signals[staged.signal];
  }
  const findings = staged.value;
  for (const finding of findings) writeLine(process.stderr, finding);
  if (findings.length > 0) {
    writeLine(
      process.stderr,
      "The checks are AC-02 of https://github.com/nathanvale/hyperflow/issues/30.",
    );
    return 1;
  }
  writeLine(
    process.stdout,
    scope === "full"
      ? "Both builds pass AC-02: strict, hardened runtime, timestamp, entitlements, usage string, one designated requirement."
      : "The build passes the build-only part of AC-02: strict, hardened runtime, entitlements, usage string.",
  );
  return 0;
}

if (import.meta.main) process.exitCode = await main(Bun.argv.slice(2));
