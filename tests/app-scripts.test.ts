import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { delimiter, join } from "node:path";
import { testFolder } from "./support/test-folder.ts";

const app = join(import.meta.dir, "..", "app");

async function run(
  command: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
) {
  const child = Bun.spawn([...command], {
    env,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { output: stdout + stderr, exitCode };
}

describe("app/build-app.sh", () => {
  let root: string;
  let marker: string;
  let path: string;
  beforeAll(() => {
    root = testFolder("hfb-");
    marker = join(root, "mise-ran");
    const bin = join(root, "bin");
    mkdirSync(bin);
    writeFileSync(join(bin, "mise"), `#!/bin/sh\ntouch "${marker}"\nexit 1\n`);
    chmodSync(join(bin, "mise"), 0o700);
    path = `${bin}${delimiter}${process.env.PATH ?? ""}`;
  });
  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  test("an explicitly empty HYPERFLOW_SIGNING_IDENTITY stops before the build, naming the setting", async () => {
    const built = await run(["sh", join(app, "build-app.sh")], {
      PATH: path,
      HOME: process.env.HOME,
      HYPERFLOW_SIGNING_IDENTITY: "",
    });
    expect(built.exitCode, built.output).not.toBe(0);
    expect(built.output).toContain("HYPERFLOW_SIGNING_IDENTITY is empty");
    expect(existsSync(marker)).toBe(false);
  });

  test("an unset HYPERFLOW_SIGNING_IDENTITY goes on to the build", async () => {
    rmSync(marker, { force: true });
    const built = await run(["sh", join(app, "build-app.sh")], {
      PATH: path,
      HOME: process.env.HOME,
    });
    expect(built.exitCode, built.output).not.toBe(0);
    expect(existsSync(marker)).toBe(true);
  });
});

const plantedCalls = [
  [
    "Process.run(",
    "try Process.run(URL(fileURLWithPath: path), arguments: [])",
  ],
  ["NSTask", "let task = NSTask()"],
  ["system(", "_ = system(command)"],
  ["popen(", "_ = popen(command, mode)"],
  ["Darwin.system(", "_ = Darwin.system(command)"],
  ["Darwin.popen(", "_ = Darwin.popen(command, mode)"],
  ["execv", "_ = execv(path, arguments)"],
  ["NSAppleScript", "_ = NSAppleScript(source: text)"],
  [
    "Darwin.system( on the line of an enum case system(",
    'enum Source { case system(Int); static func launch() { _ = Darwin.system("true") } }',
  ],
] as const;

describe("app/check-app-sources.sh", () => {
  let root: string;
  beforeAll(() => {
    root = testFolder("hfg-");
  });
  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  function copyApp(folder: string): string {
    const copy = join(root, folder, "app");
    mkdirSync(copy, { recursive: true });
    cpSync(join(app, "Sources"), join(copy, "Sources"), { recursive: true });
    cpSync(join(app, "AppShell"), join(copy, "AppShell"), { recursive: true });
    cpSync(
      join(app, "check-app-sources.sh"),
      join(copy, "check-app-sources.sh"),
    );
    return copy;
  }

  const gate = (copy: string) =>
    run(["sh", join(copy, "check-app-sources.sh")], process.env);

  test("passes the app's own sources in a checkout path with spaces", async () => {
    const checked = await gate(copyApp("with spaces"));
    expect(checked).toEqual({
      output: "Every guarded call is where it belongs.\n",
      exitCode: 0,
    });
  });

  test.each(plantedCalls)("refuses a planted %s", async (call, line) => {
    const copy = copyApp(`planted-${call.replace(/\W/g, "")}`);
    writeFileSync(
      join(copy, "Sources", "HyperFlowApp", "Planted.swift"),
      `func planted() {\n  ${line}\n}\n`,
    );
    const checked = await gate(copy);
    expect(checked.exitCode, checked.output).toBe(1);
    expect(checked.output).toContain("Planted.swift");
    expect(checked.output).toContain(
      "Repair: move each call to the folder named above, or remove it.",
    );
  });

  test("passes an enum case written .system( or .popen(, which starts no process", async () => {
    const copy = copyApp("enum-cases");
    writeFileSync(
      join(copy, "Sources", "HyperFlowApp", "Planted.swift"),
      "enum Source { case system(Int)\n  case popen(Int) }\nlet first: Source = .system(1)\nlet second: [Source] = [.popen(2), .system(3)]\n",
    );
    expect(await gate(copy)).toEqual({
      output: "Every guarded call is where it belongs.\n",
      exitCode: 0,
    });
  });

  test("fails when grep cannot read a source file", async () => {
    const copy = copyApp("unreadable");
    const hidden = join(copy, "Sources", "HyperFlowApp", "Hidden.swift");
    writeFileSync(hidden, "let hidden = 1\n");
    chmodSync(hidden, 0o000);
    const checked = await gate(copy);
    chmodSync(hidden, 0o600);
    expect(checked.exitCode, checked.output).toBe(2);
    expect(checked.output).toContain("grep failed with status 2");
    expect(checked.output).toContain(
      "Repair: make every file under app/Sources and app/AppShell readable, then run bun run check:swift again.",
    );
  });

  test.each(["Sources", "AppShell"])(
    "stops with exit 2 and a repair when the %s folder is missing",
    async (folder) => {
      const copy = copyApp(`missing-${folder}`);
      rmSync(join(copy, folder), { recursive: true, force: true });
      const checked = await gate(copy);
      expect(checked).toEqual({
        output: `No readable Swift sources in ${join(copy, folder)}, so the gate cannot check them.\nRepair: run the gate from a checkout that holds app/Sources and app/AppShell with their Swift files, then run bun run check:swift again.\n`,
        exitCode: 2,
      });
    },
  );
});
