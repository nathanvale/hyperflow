import { expect, setDefaultTimeout, test } from "bun:test";
import fc from "fast-check";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, normalize } from "node:path";
import { readStorageSetting } from "../src/storage/rules.ts";
import { makeFakePrograms, makeSlotFixture } from "./support/slot-fixture.ts";
import { testFolder } from "./support/test-folder.ts";

const cli = join(import.meta.dir, "../src/cli.ts");

setDefaultTimeout(30_000);

function invoke(env: Record<string, string>, cwd: string, ...argv: string[]) {
  const ran = Bun.spawnSync([process.execPath, cli, ...argv], {
    cwd,
    timeout: 20_000,
    env,
  });
  return {
    exitCode: ran.exitCode,
    stdout: ran.stdout.toString(),
    stderr: ran.stderr.toString(),
  };
}

function inFolder(body: (root: string) => void) {
  const root = testFolder("hyperflow-storage-");
  try {
    body(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function xdgEnv(root: string, extra: Record<string, string> = {}) {
  const configHome = join(root, "xdg-config");
  const stateHome = join(root, "xdg-state");
  return {
    configHome,
    stateHome,
    env: {
      HOME: join(root, "home"),
      XDG_CONFIG_HOME: configHome,
      XDG_STATE_HOME: stateHome,
      ...extra,
    },
  };
}

function modeOf(path: string): number {
  return statSync(path).mode & 0o777;
}

function legacyDiagnosticsIn(stateHome: string): readonly unknown[] {
  const folder = join(stateHome, "my-agent-dojo", "hyperflow", "diagnostics");
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .filter((name) => name.endsWith(".jsonl"))
    .sort()
    .flatMap((name) =>
      readFileSync(join(folder, name), "utf8")
        .split("\n")
        .filter((line) => line.length > 0)
        .map((line): unknown => JSON.parse(line)),
    )
    .filter(
      (item) =>
        typeof item === "object" &&
        item !== null &&
        Reflect.get(item, "event") === "storage.legacy-path",
    );
}

function pressRecordLines(slot: string, app: string): string {
  return `${[
    JSON.stringify({
      time: "2026-12-03T00:00:00.000Z",
      event: "press.start",
      facts: { command: "hyperflow.slot-focus", slot },
    }),
    JSON.stringify({
      time: "2026-12-03T00:00:01.000Z",
      event: "press.result",
      facts: {
        causeCode: "SUCCESS_COMPLETED",
        message: `Slot ${slot}: ${app}`,
        durationMilliseconds: 50,
      },
    }),
  ].join("\n")}\n`;
}

const segment = fc.stringMatching(/^[a-z0-9][a-z0-9_-]{0,12}$/u);
const absolutePath = fc
  .array(segment, { minLength: 1, maxLength: 3 })
  .map((parts) => `/${parts.join("/")}`);
const relativeOrEmptyPath = fc.oneof(
  fc.constant(""),
  fc
    .array(segment, { minLength: 1, maxLength: 3 })
    .map((parts) => parts.join("/")),
);

test("property: absolute XDG variables resolve under nathanvale/hyperflow and relative or empty values fall back to HOME", () => {
  fc.assert(
    fc.property(
      absolutePath,
      fc.oneof(absolutePath, relativeOrEmptyPath, fc.constant(undefined)),
      fc.oneof(absolutePath, relativeOrEmptyPath, fc.constant(undefined)),
      (home, rawConfig, rawState) => {
        const setting = readStorageSetting({
          HOME: home,
          ...(rawConfig === undefined ? {} : { XDG_CONFIG_HOME: rawConfig }),
          ...(rawState === undefined ? {} : { XDG_STATE_HOME: rawState }),
        });
        expect(setting.ok).toBe(true);
        if (!setting.ok) return;
        const resolved = setting.paths;
        const configBase =
          rawConfig !== undefined && rawConfig.startsWith("/")
            ? normalize(rawConfig)
            : join(normalize(home), ".config");
        const stateBase =
          rawState !== undefined && rawState.startsWith("/")
            ? normalize(rawState)
            : join(normalize(home), ".local", "state");
        const nextState = join(stateBase, "nathanvale", "hyperflow");
        const oldState = join(stateBase, "hyperflow");
        expect(resolved.config).toEqual({
          current: join(configBase, "nathanvale", "hyperflow"),
          legacy: join(configBase, "hyperflow"),
        });
        expect(resolved.state).toEqual({
          current: nextState,
          legacy: oldState,
        });
        expect(resolved.profileCycle).toEqual({
          current: join(nextState, "profile-cycle"),
          legacy: join(oldState, "profile-cycle"),
        });
        expect(resolved.cycleMemory).toEqual({
          current: join(nextState, "cycle-memory"),
          legacy: join(oldState, "cycle-memory"),
        });
        expect(resolved.pressRecords).toBe(
          join(stateBase, "my-agent-dojo", "hyperflow", "diagnostics"),
        );
      },
    ),
  );
});

test("storage show lists every folder with new and old paths and whether each exists without creating folders", () => {
  inFolder((root) => {
    const { configHome, stateHome, env } = xdgEnv(root);
    const nextState = join(stateHome, "nathanvale", "hyperflow");
    const oldState = join(stateHome, "hyperflow");
    mkdirSync(join(configHome, "hyperflow"), { recursive: true });
    mkdirSync(join(nextState, "cycle-memory"), { recursive: true });
    expectData(invoke(env, root, "storage", "show", "--json"), {
      folders: [
        {
          name: "config",
          newPath: join(configHome, "nathanvale", "hyperflow"),
          oldPath: join(configHome, "hyperflow"),
          newExists: false,
          oldExists: true,
        },
        {
          name: "state",
          newPath: nextState,
          oldPath: oldState,
          newExists: true,
          oldExists: false,
        },
        {
          name: "profile-cycle",
          newPath: join(nextState, "profile-cycle"),
          oldPath: join(oldState, "profile-cycle"),
          newExists: false,
          oldExists: false,
        },
        {
          name: "cycle-memory",
          newPath: join(nextState, "cycle-memory"),
          oldPath: join(oldState, "cycle-memory"),
          newExists: true,
          oldExists: false,
        },
        {
          name: "press-records",
          path: join(stateHome, "my-agent-dojo", "hyperflow", "diagnostics"),
          exists: false,
          note: "Fixed by the kernel diagnostics add-on.",
        },
      ],
    });
    expect(existsSync(join(stateHome, "my-agent-dojo"))).toBe(false);
  });
});

function writeSlotMapFile(
  folder: string,
  fileName: string,
  workspaces: Record<string, unknown>,
): string {
  mkdirSync(folder, { recursive: true });
  const filePath = join(folder, fileName);
  writeFileSync(filePath, JSON.stringify({ workspaces }));
  return filePath;
}

function expectData(
  ran: ReturnType<typeof invoke>,
  data: Record<string, unknown>,
) {
  expect(ran.exitCode, `${ran.stderr}${ran.stdout}`).toBe(0);
  expect(JSON.parse(ran.stdout)).toMatchObject({ result: { data } });
}

function expectLegacyDiagnostic(
  stateHome: string,
  newPath: string,
  oldPath: string,
) {
  expect(legacyDiagnosticsIn(stateHome)).toContainEqual(
    expect.objectContaining({
      event: "storage.legacy-path",
      facts: { newPath, oldPath },
    }),
  );
}

function expectConfigUnusable(
  ran: ReturnType<typeof invoke>,
  fragments: readonly string[],
) {
  expect(ran.exitCode, `${ran.stderr}${ran.stdout}`).toBe(3);
  const body: unknown = JSON.parse(ran.stdout);
  expect(body).toMatchObject({
    result: { causeCode: "DOMAIN_HYPERFLOW_CONFIG_UNUSABLE" },
  });
  const message = String(Reflect.get(Object(body), "message"));
  for (const fragment of fragments) expect(message).toContain(fragment);
}

test("slot map falls back to the old path without moving it and records storage.legacy-path", () => {
  inFolder((root) => {
    const { configHome, stateHome, env } = xdgEnv(root);
    const oldFile = writeSlotMapFile(
      join(configHome, "hyperflow"),
      "workspaces.json",
      { "3": { apps: ["Legacy App"] } },
    );
    const newFile = join(
      configHome,
      "nathanvale",
      "hyperflow",
      "workspaces.json",
    );
    expectData(invoke(env, root, "slot", "list", "--json"), {
      source: oldFile,
      slots: [{ slot: "3", apps: ["Legacy App"] }],
    });
    expect(existsSync(oldFile)).toBe(true);
    expect(existsSync(newFile)).toBe(false);
    expectLegacyDiagnostic(stateHome, newFile, oldFile);
  });
});

test("slot map at the new path wins over the old path without a legacy diagnostic", () => {
  inFolder((root) => {
    const { configHome, stateHome, env } = xdgEnv(root);
    writeSlotMapFile(join(configHome, "hyperflow"), "workspaces.json", {
      "3": { apps: ["Old App"] },
    });
    const newFile = writeSlotMapFile(
      join(configHome, "nathanvale", "hyperflow"),
      "workspaces.json",
      { "3": { apps: ["New App"] } },
    );
    expectData(invoke(env, root, "slot", "list", "--json"), {
      source: newFile,
      slots: [{ slot: "3", apps: ["New App"] }],
    });
    expect(legacyDiagnosticsIn(stateHome)).toEqual([]);
  });
});

test("cycle memory reads from the old path with a diagnostic and writes only to the new path with 0700 folders and 0600 files", () => {
  inFolder((root) => {
    const { configHome, stateHome, env } = xdgEnv(root, {
      PATH: makeFakePrograms(join(root, "bin"), {
        frontmost: "Claude",
        windowBefore: "Window A",
      }).bin,
    });
    mkdirSync(stateHome, { mode: 0o755, recursive: true });
    chmodSync(stateHome, 0o755);
    mkdirSync(join(configHome, "nathanvale", "hyperflow"), { recursive: true });
    writeFileSync(
      join(configHome, "nathanvale", "hyperflow", "workspaces.json"),
      JSON.stringify({ workspaces: { "4": { apps: ["Claude"] } } }),
    );
    const oldMemory = join(stateHome, "hyperflow", "cycle-memory", "4.json");
    const newDir = join(stateHome, "nathanvale", "hyperflow", "cycle-memory");
    const newMemory = join(newDir, "4.json");
    mkdirSync(join(stateHome, "hyperflow", "cycle-memory"), {
      recursive: true,
    });
    const oldContent = JSON.stringify({ window: "title:deadbeef", at: 1 });
    writeFileSync(oldMemory, oldContent);
    const ran = invoke(env, root, "slot", "focus", "4", "--json");
    expect(ran.exitCode, `${ran.stderr}${ran.stdout}`).toBe(0);
    expect(readFileSync(oldMemory, "utf8")).toBe(oldContent);
    expect(existsSync(newMemory)).toBe(true);
    expect(modeOf(stateHome)).toBe(0o755);
    expect(modeOf(join(stateHome, "nathanvale"))).toBe(0o700);
    expect(modeOf(join(stateHome, "nathanvale", "hyperflow"))).toBe(0o700);
    expect(modeOf(newDir)).toBe(0o700);
    expect(modeOf(newMemory)).toBe(0o600);
    expectLegacyDiagnostic(stateHome, newMemory, oldMemory);
  });
});

test("profile cycle state falls back to the old path with a diagnostic and writes only to the new path with 0700 folders and 0600 files", async () => {
  const fixture = makeSlotFixture({
    config: JSON.stringify({
      workspaces: {
        "3": { apps: ["Google Chrome"], grouping: "chrome-profiles" },
      },
    }),
    frontmost: "Google Chrome",
    chrome: {
      version: "136",
      profiles: ["Personal", "Work"],
      titles: [
        "Inbox - Google Chrome – Personal",
        "Docs - Google Chrome – Work",
      ],
    },
  });
  try {
    const oldDir = join(fixture.stateHome, "hyperflow", "profile-cycle");
    const oldFile = join(oldDir, "3.json");
    const newDir = join(
      fixture.stateHome,
      "nathanvale",
      "hyperflow",
      "profile-cycle",
    );
    const newFile = join(newDir, "3.json");
    mkdirSync(oldDir, { recursive: true });
    const oldContent = JSON.stringify({
      profile: "Personal",
      presses: 1,
      at: 1,
      visited: ["1001"],
      landed: "1001",
      windowProfiles: { "1001": "Personal", "1002": "Work" },
    });
    writeFileSync(oldFile, oldContent);
    const focused = await fixture.run(["slot", "focus", "3"]);
    expect(focused.exitCode, focused.message).toBe(0);
    expect(readFileSync(oldFile, "utf8")).toBe(oldContent);
    expect(existsSync(newFile)).toBe(true);
    expect(modeOf(newDir)).toBe(0o700);
    expect(modeOf(newFile)).toBe(0o600);
    expectLegacyDiagnostic(fixture.stateHome, newFile, oldFile);
  } finally {
    fixture.dispose();
  }
});

test("slot map does not fall back to legacy when the new slot map is unreadable or invalid", () => {
  inFolder((root) => {
    const { configHome, stateHome, env } = xdgEnv(root);
    const newDir = join(configHome, "nathanvale", "hyperflow");
    writeSlotMapFile(join(configHome, "hyperflow"), "workspaces.json", {
      "3": { apps: ["Legacy App"] },
    });
    const newFile = writeSlotMapFile(newDir, "workspaces.json", {
      "3": { apps: [] },
    });
    expectConfigUnusable(invoke(env, root, "slot", "list", "--json"), [
      "workspaces.3.apps",
      newFile,
    ]);
    expect(legacyDiagnosticsIn(stateHome)).toEqual([]);

    writeSlotMapFile(newDir, "workspaces.json", {
      "3": { apps: ["New App"] },
    });
    chmodSync(newFile, 0o000);
    try {
      expectConfigUnusable(invoke(env, root, "slot", "list", "--json"), [
        newFile,
      ]);
      expect(legacyDiagnosticsIn(stateHome)).toEqual([]);
    } finally {
      chmodSync(newFile, 0o600);
    }
  });
});

test("slot map falls back to the legacy folder only when the new folder has neither the base map nor the selected overlay", () => {
  inFolder((root) => {
    const { configHome, stateHome, env } = xdgEnv(root);
    const home = env.HOME ?? join(root, "home");
    mkdirSync(join(home, ".dotfiles_state"), { recursive: true });
    writeFileSync(join(home, ".dotfiles_state", "work-profile"), "acme\n");
    const newDir = join(configHome, "nathanvale", "hyperflow");
    const oldOverlay = writeSlotMapFile(
      join(configHome, "hyperflow"),
      "workspaces.acme.json",
      { "3": { apps: ["Legacy Work"] } },
    );
    const newOverlay = join(newDir, "workspaces.acme.json");

    expectData(invoke(env, root, "slot", "list", "--json"), {
      source: oldOverlay,
      slots: [{ slot: "3", apps: ["Legacy Work"] }],
    });
    expectLegacyDiagnostic(stateHome, newOverlay, oldOverlay);

    const beforeDiagnostics = legacyDiagnosticsIn(stateHome).length;
    const newBase = writeSlotMapFile(newDir, "workspaces.json", {
      "3": { apps: ["New Base"] },
    });
    expectData(invoke(env, root, "slot", "list", "--json"), {
      source: newBase,
      slots: [{ slot: "3", apps: ["New Base"] }],
    });
    expect(legacyDiagnosticsIn(stateHome)).toHaveLength(beforeDiagnostics);

    writeSlotMapFile(newDir, "workspaces.acme.json", {
      "3": { apps: ["New Work"] },
    });
    chmodSync(newOverlay, 0o000);
    try {
      expectConfigUnusable(invoke(env, root, "slot", "list", "--json"), [
        newOverlay,
      ]);
      expect(legacyDiagnosticsIn(stateHome)).toHaveLength(beforeDiagnostics);
    } finally {
      chmodSync(newOverlay, 0o600);
    }
  });
});

test("slot presses reads only the kernel diagnostics folder and writes no press record or legacy diagnostic", () => {
  inFolder((root) => {
    const { stateHome, env } = xdgEnv(root);
    const kernelDir = join(
      stateHome,
      "my-agent-dojo",
      "hyperflow",
      "diagnostics",
    );
    const ignoredDir = join(
      stateHome,
      "nathanvale",
      "hyperflow",
      "diagnostics",
    );
    expectData(invoke(env, root, "slot", "presses", "--json"), {
      folder: kernelDir,
      presses: [],
    });
    expect(existsSync(kernelDir)).toBe(false);

    mkdirSync(kernelDir, { recursive: true, mode: 0o700 });
    writeFileSync(
      join(kernelDir, "run-1.jsonl"),
      pressRecordLines("3", "Google Chrome"),
    );
    mkdirSync(ignoredDir, { recursive: true, mode: 0o700 });
    writeFileSync(
      join(ignoredDir, "run-new.jsonl"),
      pressRecordLines("5", "TextEdit"),
    );
    expectData(invoke(env, root, "slot", "presses", "--json"), {
      folder: kernelDir,
      presses: [{ slot: "3", causeCode: "SUCCESS_COMPLETED" }],
    });
    expect(readdirSync(kernelDir)).toEqual(["run-1.jsonl"]);
    expect(legacyDiagnosticsIn(stateHome)).toEqual([]);
  });
});
