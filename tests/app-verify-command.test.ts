import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  watch,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { bundleFileText, trueProgramPath } from "./support/app-bundle.ts";
import { testFolder } from "./support/test-folder.ts";

const appleEvents = "com.apple.security.automation.apple-events";
const onMac = process.platform === "darwin";
const buildStartLimitMilliseconds = 10_000;
const processRunnerStopGraceMilliseconds = 2_000;
const loadedMacStartAndExitMilliseconds = 8_000;
const commandTestLimitMilliseconds =
  buildStartLimitMilliseconds +
  processRunnerStopGraceMilliseconds +
  loadedMacStartAndExitMilliseconds;

describe.skipIf(!onMac)("bun run app:verify, the command", () => {
  const checkout = join(import.meta.dir, "..");
  let root: string;
  beforeAll(() => {
    root = testFolder("hae-");
  });
  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  function copyCheckout(
    name: string,
    fakeMise: string,
    fakeXcodebuild?: {
      readonly entitlements: readonly string[];
      readonly signatureRead?: string;
    },
  ) {
    const copy = join(root, name);
    mkdirSync(join(copy, "scripts"), { recursive: true });
    mkdirSync(join(copy, "app"), { recursive: true });
    mkdirSync(join(copy, "bin"), { recursive: true });
    for (const file of [
      "scripts/app-verify.ts",
      "scripts/app-verify-rules.ts",
      "scripts/process-runner.ts",
      "app/build-app.sh",
    ])
      copyFileSync(join(checkout, file), join(copy, file));
    writeFileSync(join(copy, "bin", "mise"), `#!/bin/sh\n${fakeMise}\n`);
    chmodSync(join(copy, "bin", "mise"), 0o700);
    if (fakeXcodebuild !== undefined) {
      const trueProgram = trueProgramPath();
      mkdirSync(join(copy, "app", "AppShell"));
      writeFileSync(
        join(copy, "app", "AppShell", "HyperFlow.entitlements"),
        bundleFileText(
          fakeXcodebuild.entitlements
            .map((key) => `<key>${key}</key><true/>`)
            .join(""),
        ),
      );
      writeFileSync(
        join(copy, "Info.plist"),
        bundleFileText(
          "<key>CFBundleExecutable</key><string>HyperFlow</string><key>CFBundleIdentifier</key><string>com.example.fake</string><key>NSAppleEventsUsageDescription</key><string>Fake sends Apple Events.</string>",
        ),
      );
      writeFileSync(
        join(copy, "bin", "xcodebuild"),
        `#!/bin/sh\nwhile [ $# -gt 0 ]; do [ "$1" = -derivedDataPath ] && derived=$2; shift; done\napp="$derived/Build/Products/Release/HyperFlow.app"\nmkdir -p "$app/Contents/MacOS"\ncp "${trueProgram}" "$app/Contents/MacOS/HyperFlow"\ncp "${join(copy, "Info.plist")}" "$app/Contents/Info.plist"\n`,
      );
      chmodSync(join(copy, "bin", "xcodebuild"), 0o700);
      if (fakeXcodebuild.signatureRead !== undefined) {
        writeFileSync(
          join(copy, "bin", "codesign"),
          `#!/bin/sh\nif [ "$1" = -dvvv ]; then\n${fakeXcodebuild.signatureRead}\nfi\nexec "${Bun.which("codesign")}" "$@"\n`,
        );
        chmodSync(join(copy, "bin", "codesign"), 0o700);
      }
    }
    return {
      copy,
      start: (
        argv: readonly string[],
        env: Readonly<Record<string, string>> = {},
      ) =>
        Bun.spawn(
          [process.execPath, join(copy, "scripts", "app-verify.ts"), ...argv],
          {
            env: {
              ...process.env,
              PATH: `${join(copy, "bin")}:${process.env.PATH ?? ""}`,
              ...env,
            },
            stdout: "pipe",
            stderr: "pipe",
          },
        ),
    };
  }

  async function finished(child: {
    readonly stdout: ReadableStream<Uint8Array>;
    readonly stderr: ReadableStream<Uint8Array>;
    readonly exited: Promise<number>;
  }) {
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    return { stdout, stderr, exitCode };
  }

  const passingMise =
    'while [ "$1" != -- ]; do shift; done; shift; [ "$1" = xcbeautify ] && cat >/dev/null; exit 0';

  test(
    "a signed build with exactly Apple Events passes --build-only with exit 0 and one line",
    async () => {
      const { start } = copyCheckout("passing", passingMise, {
        entitlements: [appleEvents],
      });
      expect(await finished(start(["--build-only"]))).toEqual({
        stdout:
          "The build passes the build-only part of AC-02: strict, hardened runtime, entitlements, usage string.\n",
        stderr: "",
        exitCode: 0,
      });
    },
    commandTestLimitMilliseconds,
  );

  test(
    "a signed App Sandbox entitlement makes the command exit 1, naming it",
    async () => {
      const { copy, start } = copyCheckout("sandboxed", passingMise, {
        entitlements: [appleEvents, "com.apple.security.app-sandbox"],
      });
      const folder = join(copy, "app", "build", "first");
      expect(await finished(start(["--build-only"]))).toEqual({
        stdout: "",
        stderr: `${join(folder, "HyperFlow.app")}: the entitlement com.apple.security.app-sandbox is signed in, but the app may hold only ${appleEvents}. Repair: remove com.apple.security.app-sandbox from app/AppShell/HyperFlow.entitlements, then run bun run app:verify again.\nThe checks are AC-02 of https://github.com/nathanvale/hyperflow/issues/30.\n`,
        exitCode: 1,
      });
    },
    commandTestLimitMilliseconds,
  );

  test(
    "an unknown argument is refused with exit 2 before any build",
    async () => {
      const { copy, start } = copyCheckout(
        "unknown",
        `touch "${join(root, "unknown-mise-ran")}"`,
      );
      expect(await finished(start(["--bogus"]))).toEqual({
        stdout: "",
        stderr:
          "app:verify does not take --bogus. Usage: bun run app:verify [--build-only]. Repair: run it with no arguments, or with --build-only for the checks an ad hoc build can pass.\n",
        exitCode: 2,
      });
      expect(existsSync(join(copy, "app", "build"))).toBe(false);
      expect(existsSync(join(root, "unknown-mise-ran"))).toBe(false);
    },
    commandTestLimitMilliseconds,
  );

  test(
    "a failed build stops with exit 2 and keeps the build output in build.log",
    async () => {
      const { copy, start } = copyCheckout(
        "failed",
        "echo planted build failure >&2\nexit 1",
      );
      const folder = join(copy, "app", "build", "first");
      expect(await finished(start(["--build-only"]))).toEqual({
        stdout: "",
        stderr: `app/build-app.sh failed with exit 1 for ${folder}; its output is in ${join(folder, "build.log")}. Repair: fix the build error that log names, then run bun run app:verify again.\n`,
        exitCode: 2,
      });
      expect(await Bun.file(join(folder, "build.log")).text()).toContain(
        "planted build failure",
      );
    },
    commandTestLimitMilliseconds,
  );

  function alive(pid: number): boolean {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  }

  async function appeared(path: string, limitMilliseconds: number) {
    const { promise, resolve, reject } = Promise.withResolvers<string>();
    const settleIfThere = () => {
      if (existsSync(path)) resolve(readFileSync(path, "utf8"));
    };
    const watcher = watch(dirname(path), settleIfThere);
    const limit = setTimeout(
      () =>
        reject(
          new Error(
            `${path} did not appear within ${limitMilliseconds} ms, so the fake build never started. Repair: run bun test tests/app-verify-command.test.ts again and read the build output.`,
          ),
        ),
      limitMilliseconds,
    );
    settleIfThere();
    try {
      return await promise;
    } finally {
      watcher.close();
      clearTimeout(limit);
    }
  }

  test(
    "an interrupt during the build is reported as an interrupt, exits 130 and stops the build's whole process group",
    async () => {
      const pidFile = join(root, "interrupted", "build.pid");
      mkdirSync(dirname(pidFile), { recursive: true });
      const { start } = copyCheckout(
        "interrupted",
        `echo $$ > "${pidFile}.part" && mv "${pidFile}.part" "${pidFile}"\nexec sleep 30`,
      );
      const child = start(["--build-only"]);
      let buildPid: number | undefined;
      try {
        buildPid = Number(
          (await appeared(pidFile, buildStartLimitMilliseconds)).trim(),
        );
        child.kill("SIGINT");
        const result = await finished(child);
        expect(result).toEqual({
          stdout: "",
          stderr: `app:verify was interrupted by SIGINT while building ${join(root, "interrupted", "app", "build", "first")}, so it stopped the build and checked nothing. Repair: run bun run app:verify again and let it finish.\n`,
          exitCode: 130,
        });
        expect(alive(buildPid)).toBe(false);
      } finally {
        child.kill("SIGKILL");
        if (buildPid !== undefined && alive(buildPid))
          process.kill(buildPid, "SIGKILL");
      }
    },
    commandTestLimitMilliseconds,
  );

  test(
    "an interrupt while reading the signature is reported as an interrupt, exits 130 and stops the read's whole process group",
    async () => {
      const pidFile = join(root, "read-interrupted", "read.pid");
      mkdirSync(dirname(pidFile), { recursive: true });
      const { copy, start } = copyCheckout("read-interrupted", passingMise, {
        entitlements: [appleEvents],
        signatureRead: `echo $$ > "${pidFile}.part" && mv "${pidFile}.part" "${pidFile}"\nexec sleep 30`,
      });
      const child = start(["--build-only"]);
      let readPid: number | undefined;
      try {
        readPid = Number(
          (await appeared(pidFile, buildStartLimitMilliseconds)).trim(),
        );
        child.kill("SIGINT");
        expect(await finished(child)).toEqual({
          stdout: "",
          stderr: `app:verify was interrupted by SIGINT while reading ${join(copy, "app", "build", "first", "HyperFlow.app")}, so it stopped the reads and checked nothing. Repair: run bun run app:verify again and let it finish.\n`,
          exitCode: 130,
        });
        expect(alive(readPid)).toBe(false);
      } finally {
        child.kill("SIGKILL");
        if (readPid !== undefined && alive(readPid))
          process.kill(readPid, "SIGKILL");
      }
    },
    commandTestLimitMilliseconds,
  );

  test(
    "a scratch folder that cannot be made stops the command with exit 2, naming the cause and a repair",
    async () => {
      const { start } = copyCheckout("no-scratch", passingMise, {
        entitlements: [appleEvents],
      });
      const missing = join(root, "no-scratch", "missing-temporary-folder");
      const result = await finished(
        start(["--build-only"], { TMPDIR: missing }),
      );
      expect(result.stdout).toBe("");
      expect(result.stderr).toStartWith(
        `app:verify could not create its scratch folder in ${missing}: ENOENT`,
      );
      expect(result.stderr).toEndWith(
        `. Repair: make ${missing} a writable folder, then run bun run app:verify again.\n`,
      );
      expect(result.exitCode).toBe(2);
    },
    commandTestLimitMilliseconds,
  );

  test(
    "a build log that cannot be written stops the command with exit 2, naming the cause and a repair",
    async () => {
      const { copy, start } = copyCheckout("no-log", "exit 1");
      const build = join(copy, "app", "build");
      writeFileSync(build, "a file where the build folder belongs\n");
      const folder = join(build, "first");
      const result = await finished(start(["--build-only"]));
      expect(result.stdout).toBe("");
      expect(result.stderr).toStartWith(
        `app:verify could not write the build log ${join(folder, "build.log")}: ENOTDIR`,
      );
      expect(result.stderr).toEndWith(
        `. Repair: make ${folder} a writable folder, then run bun run app:verify again.\n`,
      );
      expect(result.exitCode).toBe(2);
    },
    commandTestLimitMilliseconds,
  );
});
