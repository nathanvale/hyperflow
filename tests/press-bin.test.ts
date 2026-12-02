import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, setDefaultTimeout, test } from "bun:test";
import { testFolder } from "./support/test-folder.ts";

const launcher = join(import.meta.dir, "../bin/hyperflow");

setDefaultTimeout(30_000);

function runWithFakeBun(
  stdout: string,
  stderr: string,
  exitCode: number,
  argv: readonly string[],
) {
  const root = testFolder("hyperflow-launcher-");
  try {
    const bin = join(root, "bin");
    mkdirSync(bin);
    writeFileSync(
      join(bin, "bun"),
      `#!/bin/sh\nprintf '%s' '${stdout}'\nprintf '%s' '${stderr}' >&2\nexit ${String(exitCode)}\n`,
    );
    chmodSync(join(bin, "bun"), 0o755);
    const ran = Bun.spawnSync([launcher, ...argv], {
      env: { HOME: root, PATH: bin },
      timeout: 20_000,
    });
    return {
      exitCode: ran.exitCode,
      stdout: ran.stdout.toString(),
      stderr: ran.stderr.toString(),
    };
  } finally {
    rmSync(root, { recursive: true });
  }
}

const success =
  'Slot 3: cycle-windows (Google Chrome).\n{\n  "slot": "3"\n}\nDiagnostics: /x.jsonl\n';

test("a successful press prints only its human line", () => {
  expect(runWithFakeBun(success, "", 0, ["slot", "focus", "3"])).toEqual({
    exitCode: 0,
    stdout: "Slot 3: cycle-windows (Google Chrome).\n",
    stderr: "",
  });
});

test("a failed press prints the record line, then its cause line last, and keeps the exit code", () => {
  const ran = runWithFakeBun(
    "Diagnostics: /x.jsonl\n",
    "hyperflow: boom [DOMAIN_X]\n",
    3,
    ["slot", "focus", "3"],
  );
  expect(ran).toEqual({
    exitCode: 3,
    stdout: "",
    stderr: "Diagnostics: /x.jsonl\nhyperflow: boom [DOMAIN_X]\n",
  });
});

test("--json and other commands keep the full output", () => {
  expect(
    runWithFakeBun(success, "", 0, ["slot", "focus", "3", "--json"]).stdout,
  ).toBe(success);
  expect(runWithFakeBun(success, "", 0, ["slot", "list"]).stdout).toBe(success);
});
