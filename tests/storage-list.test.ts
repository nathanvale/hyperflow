import { expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { testFolder } from "./support/test-folder.ts";

const cli = join(import.meta.dir, "../src/cli.ts");

setDefaultTimeout(30_000);

function storageShowRow(
  env: Record<string, string>,
  cwd: string,
  name: string,
): Record<string, unknown> | undefined {
  const ran = Bun.spawnSync(
    [process.execPath, cli, "storage", "show", "--json"],
    { cwd, timeout: 20_000, env },
  );
  expect(ran.exitCode, `${ran.stderr.toString()}${ran.stdout.toString()}`).toBe(
    0,
  );
  const parsed: unknown = JSON.parse(ran.stdout.toString());
  if (typeof parsed !== "object" || parsed === null) return undefined;
  const result: unknown = Reflect.get(parsed, "result");
  if (typeof result !== "object" || result === null) return undefined;
  const data: unknown = Reflect.get(result, "data");
  if (typeof data !== "object" || data === null) return undefined;
  const folders: unknown = Reflect.get(data, "folders");
  if (!Array.isArray(folders)) return undefined;
  const items: unknown[] = folders;
  for (const item of items) {
    if (
      typeof item === "object" &&
      item !== null &&
      !Array.isArray(item) &&
      Reflect.get(item, "name") === name
    )
      return Object.fromEntries(Object.entries(item));
  }
  return undefined;
}

test("storage show reports a regular file at a storage path as not an existing folder", () => {
  const root = testFolder("hyperflow-storage-show-");
  try {
    const configHome = join(root, "xdg-config");
    const stateHome = join(root, "xdg-state");
    mkdirSync(configHome, { recursive: true });
    writeFileSync(join(configHome, "hyperflow"), "not a directory\n");
    const row = storageShowRow(
      {
        HOME: join(root, "home"),
        XDG_CONFIG_HOME: configHome,
        XDG_STATE_HOME: stateHome,
      },
      root,
      "config",
    );
    expect(row?.oldPath).toBe(join(configHome, "hyperflow"));
    expect(row?.oldExists).toBe(false);
    expect(row?.oldProblem).toBeUndefined();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("storage show distinguishes an inaccessible folder from a missing folder", () => {
  const root = testFolder("hyperflow-storage-show-");
  const stateHome = join(root, "xdg-state");
  const oldState = join(stateHome, "hyperflow");
  try {
    mkdirSync(join(oldState, "profile-cycle"), { recursive: true });
    chmodSync(oldState, 0o000);
    const row = storageShowRow(
      {
        HOME: join(root, "home"),
        XDG_CONFIG_HOME: join(root, "xdg-config"),
        XDG_STATE_HOME: stateHome,
      },
      root,
      "profile-cycle",
    );
    expect(row?.oldPath).toBe(join(oldState, "profile-cycle"));
    expect(row?.oldExists).toBe("unknown");
    expect(typeof row?.oldProblem).toBe("string");
    expect(String(row?.oldProblem).length).toBeGreaterThan(0);
    expect(row?.newExists).toBe(false);
    expect(row?.newProblem).toBeUndefined();
  } finally {
    chmodSync(oldState, 0o700);
    rmSync(root, { recursive: true, force: true });
  }
});
