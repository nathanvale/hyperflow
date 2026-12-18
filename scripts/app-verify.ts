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
import { type Finished, startChild } from "./process-runner.ts";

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

type Ran = { readonly finished: Finished } & (
  | { readonly interrupted: false }
  | { readonly interrupted: true; readonly signal: StopSignal }
);

async function ran(
  argv: readonly string[],
  limitMilliseconds: number,
): Promise<Ran> {
  const child = startChild(argv, { limitMilliseconds });
  const received: StopSignal[] = [];
  const stops = stopSignals.map(
    (signal) =>
      [
        signal,
        () => {
          received.push(signal);
          child.stop();
        },
      ] as const,
  );
  for (const [signal, stop] of stops) process.on(signal, stop);
  try {
    const finished = await child.finished;
    const [signal] = received;
    return signal === undefined
      ? { finished, interrupted: false }
      : { finished, interrupted: true, signal };
  } finally {
    for (const [signal, stop] of stops) process.off(signal, stop);
  }
}

async function program(
  argv: readonly string[],
  limitMilliseconds: number,
): Promise<Finished> {
  return (await ran(argv, limitMilliseconds)).finished;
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
): Promise<{ ok: true; value: unknown } | { ok: false; reason: string }> {
  const file = join(mkdtempSync(join(scratch, "build-")), "entitlements.plist");
  const written = await program(
    ["codesign", "-d", "--entitlements", file, "--xml", app],
    readLimitMilliseconds,
  );
  if (!answered(written)) return { ok: false, reason: refusal(written) };
  if (!existsSync(file)) return { ok: true, value: {} };
  const converted = await program(
    ["plutil", "-convert", "json", "-o", "-", file],
    readLimitMilliseconds,
  );
  if (!answered(converted)) return { ok: false, reason: refusal(converted) };
  const parsed = parsedJson(converted.stdout);
  return parsed.ok
    ? parsed
    : { ok: false, reason: "plutil printed text that is not JSON" };
}

async function readUsage(app: string): Promise<BuildReading["usage"]> {
  const extracted = await program(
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

async function readBuild(app: string, scratch: string): Promise<Read> {
  const signature = await program(
    ["codesign", "-dvvv", app],
    readLimitMilliseconds,
  );
  if (!answered(signature))
    return {
      ok: false,
      finding: `${app}: codesign could not read the signature: ${refusal(signature)}. Repair: delete ${dirname(app)}, ${again}`,
    };
  const [strict, requirement, entitlements, usageRead] = await Promise.all([
    program(["codesign", "--verify", "--strict", app], readLimitMilliseconds),
    program(["codesign", "-d", "-r-", app], readLimitMilliseconds),
    readEntitlements(app, scratch),
    readUsage(app),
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

export async function verifyBuilds(apps: Apps): Promise<readonly string[]> {
  const scratch = mkdtempSync(join(tmpdir(), "hyperflow-app-verify-"));
  try {
    if (apps.scope === "build-only") {
      const only = await readBuild(apps.only, scratch);
      return only.ok
        ? findingsFor({ scope: "build-only", only: only.reading })
        : [only.finding];
    }
    const [first, second] = await Promise.all([
      readBuild(apps.first, scratch),
      readBuild(apps.second, scratch),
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
  const run = await ran(
    ["sh", join(appFolder, "build-app.sh"), folder],
    buildLimitMilliseconds,
  );
  if (run.interrupted) return { kind: "interrupted", signal: run.signal };
  const built = run.finished;
  if (answered(built)) return { kind: "built" };
  mkdirSync(folder, { recursive: true });
  const log = join(folder, "build.log");
  writeFileSync(log, built.stdout + built.stderr);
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
          `app:verify was interrupted by ${build.signal} while building ${folder}, so it stopped the build and checked nothing. Repair: run bun run app:verify again and let it finish.`,
        );
        return 128 + constants.signals[build.signal];
      default: {
        const unhandled: never = build;
        return unhandled;
      }
    }
  }
  const app = (folder: string) => join(folder, "HyperFlow.app");
  const findings = await verifyBuilds(
    scope === "full"
      ? { scope, first: app(first), second: app(second) }
      : { scope, only: app(first) },
  );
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
