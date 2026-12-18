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
import { runInProcess } from "agent-cli-kernel";
import { hyperflowCli } from "../src/commands.ts";
import { slotMapFromText } from "../src/slot/rules.ts";
import { readStorageSetting } from "../src/storage/rules.ts";
import { fakeWindowSystem, fakeWorld } from "./support/fake-window-system.ts";
import { makeFakePrograms } from "./support/slot-fixture.ts";
import { testFolder } from "./support/test-folder.ts";

const cli = join(import.meta.dir, "../src/cli.ts");
const repoRaycast = join(import.meta.dir, "../raycast");

setDefaultTimeout(30_000);

type Run = {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
};

function invoke(
  env: Record<string, string>,
  cwd: string,
  ...argv: string[]
): Run {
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

function inFolder(body: (root: string) => void | Promise<void>) {
  const root = testFolder("hyperflow-setup-");
  return Promise.resolve()
    .then(() => body(root))
    .finally(() => {
      rmSync(root, { recursive: true, force: true });
    });
}

function modeOf(path: string): number {
  return statSync(path).mode & 0o777;
}

function setupEnv(
  root: string,
  extra: Record<string, string> = {},
  accessibility = true,
) {
  const home = join(root, "home");
  const xdgConfig = join(root, "xdg-config");
  const xdgState = join(root, "xdg-state");
  const hyperflowConfig = join(root, "hf-config");
  const hyperflowState = join(root, "hf-state");
  const { bin } = makeFakePrograms(join(root, "bin"), { accessibility });
  return {
    home,
    xdgConfig,
    xdgState,
    hyperflowConfig,
    hyperflowState,
    env: {
      HOME: home,
      XDG_CONFIG_HOME: xdgConfig,
      XDG_STATE_HOME: xdgState,
      HYPERFLOW_CONFIG_HOME: hyperflowConfig,
      HYPERFLOW_STATE_HOME: hyperflowState,
      PATH: bin,
      ...extra,
    },
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : null;
}

function envelopeOf(ran: Run): {
  readonly message: string;
  readonly result: {
    readonly causeCode: string;
    readonly data: Record<string, unknown> | null;
  };
} {
  const parsed: unknown = JSON.parse(ran.stdout);
  const envelope = asRecord(parsed);
  const message = typeof envelope?.message === "string" ? envelope.message : "";
  const result = asRecord(envelope?.result);
  const causeCode =
    typeof result?.causeCode === "string" ? result.causeCode : "";
  const data = asRecord(result?.data);
  return { message, result: { causeCode, data } };
}

function stepsFrom(
  data: Record<string, unknown> | null,
): readonly Record<string, unknown>[] {
  const raw = data === null ? undefined : data.steps;
  if (!Array.isArray(raw)) return [];
  const items: unknown[] = raw;
  return items.flatMap((item) => {
    const record = asRecord(item);
    return record === null ? [] : [record];
  });
}

function stepNamed(
  steps: readonly Record<string, unknown>[],
  name: string,
): Record<string, unknown> | undefined {
  return steps.find((step) => step.name === name);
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

function assertStorageResolution(
  home: string,
  xdgConfig: string,
  xdgState: string,
  hfConfig: string | undefined,
  hfState: string | undefined,
) {
  const env: Record<string, string | undefined> = {
    HOME: home,
    XDG_CONFIG_HOME: xdgConfig,
    XDG_STATE_HOME: xdgState,
    ...(hfConfig === undefined ? {} : { HYPERFLOW_CONFIG_HOME: hfConfig }),
    ...(hfState === undefined ? {} : { HYPERFLOW_STATE_HOME: hfState }),
  };
  const resolved = readStorageSetting(env);
  const invalidVariable =
    hfConfig !== undefined && !hfConfig.startsWith("/")
      ? "HYPERFLOW_CONFIG_HOME"
      : hfState !== undefined && !hfState.startsWith("/")
        ? "HYPERFLOW_STATE_HOME"
        : undefined;
  if (invalidVariable !== undefined) {
    expect(resolved).toMatchObject({
      ok: false,
      kind: "invalid-setting",
      problem: { variable: invalidVariable },
    });
    return;
  }
  expect(resolved.ok).toBe(true);
  if (!resolved.ok) return;
  expect(resolved.paths.config.current).toBe(
    join(normalize(hfConfig ?? xdgConfig), "nathanvale", "hyperflow"),
  );
  expect(resolved.paths.state.current).toBe(
    join(normalize(hfState ?? xdgState), "nathanvale", "hyperflow"),
  );
}

test("property: absolute HYPERFLOW storage variables override XDG and HOME while relative or empty values are refused", () => {
  fc.assert(
    fc.property(
      absolutePath,
      absolutePath,
      absolutePath,
      fc.oneof(absolutePath, relativeOrEmptyPath, fc.constant(undefined)),
      fc.oneof(absolutePath, relativeOrEmptyPath, fc.constant(undefined)),
      assertStorageResolution,
    ),
  );
});

test("fresh setup run creates 0700 folders, valid starter slot map, Raycast guidance, and matches storage show", async () => {
  await inFolder((root) => {
    const { hyperflowConfig, hyperflowState, xdgConfig, env } = setupEnv(root);
    const ran = invoke(env, root, "setup", "--json");
    expect(ran.exitCode, `${ran.stderr}${ran.stdout}`).toBe(0);
    expect(ran.stderr).toBe("");

    const body = envelopeOf(ran);
    expect(body.result.causeCode).toBe("SUCCESS_COMPLETED");
    const steps = stepsFrom(body.result.data);
    expect(stepNamed(steps, "storage")?.status).toBe("kept");
    expect(stepNamed(steps, "folders")?.status).toBe("created");
    expect(stepNamed(steps, "slot-map")?.status).toBe("created");
    expect(stepNamed(steps, "accessibility")?.status).toBe("kept");
    expect(stepNamed(steps, "raycast")?.status).toBe("needs-you");
    expect(stepNamed(steps, "raycast")?.scriptsFolder).toBe(repoRaycast);
    const raycastSteps = stepNamed(steps, "raycast")?.steps;
    expect(Array.isArray(raycastSteps)).toBe(true);
    expect(raycastSteps).toContainEqual(
      expect.stringMatching(/^(?=.*skip)(?=.*already bound)/iu),
    );
    expect(String(stepNamed(steps, "slot-map")?.chromeGrouping)).toContain(
      '"grouping": "chrome-profiles"',
    );

    const configDir = join(hyperflowConfig, "nathanvale", "hyperflow");
    const stateDir = join(hyperflowState, "nathanvale", "hyperflow");
    const profileDir = join(stateDir, "profile-cycle");
    const cycleDir = join(stateDir, "cycle-memory");
    const slotMapFile = join(configDir, "workspaces.json");

    for (const dir of [configDir, stateDir, profileDir, cycleDir]) {
      expect(existsSync(dir)).toBe(true);
      expect(modeOf(dir)).toBe(0o700);
    }
    expect(existsSync(join(xdgConfig, "nathanvale"))).toBe(false);
    expect(existsSync(slotMapFile)).toBe(true);
    expect(modeOf(slotMapFile)).toBe(0o600);
    expect(readdirSync(configDir)).toEqual(["workspaces.json"]);

    const parsed = slotMapFromText(readFileSync(slotMapFile, "utf8"));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      const chromeSlot = [...parsed.value.slots.values()].find(
        (slot) => slot.apps.length === 1 && slot.apps[0] === "Google Chrome",
      );
      expect(chromeSlot).toBeDefined();
      expect(chromeSlot?.grouping).toBeUndefined();
    }

    const expectedFolders = [
      {
        name: "config",
        newPath: configDir,
        oldPath: join(hyperflowConfig, "hyperflow"),
        newExists: true,
        oldExists: false,
      },
      {
        name: "state",
        newPath: stateDir,
        oldPath: join(hyperflowState, "hyperflow"),
        newExists: true,
        oldExists: false,
      },
      {
        name: "profile-cycle",
        newPath: profileDir,
        oldPath: join(hyperflowState, "hyperflow", "profile-cycle"),
        newExists: true,
        oldExists: false,
      },
      {
        name: "cycle-memory",
        newPath: cycleDir,
        oldPath: join(hyperflowState, "hyperflow", "cycle-memory"),
        newExists: true,
        oldExists: false,
      },
      {
        name: "press-records",
        path: join(hyperflowState, "my-agent-dojo", "hyperflow", "diagnostics"),
        exists: true,
        note: "Fixed by the kernel diagnostics add-on.",
      },
    ];
    expect(body.result.data?.folders).toEqual(expectedFolders);

    const storageShow = invoke(env, root, "storage", "show", "--json");
    expect(
      storageShow.exitCode,
      `${storageShow.stderr}${storageShow.stdout}`,
    ).toBe(0);
    expect(envelopeOf(storageShow).result.data?.folders).toEqual(
      expectedFolders,
    );
  });
});

test("second setup run changes nothing in file contents or modes", async () => {
  await inFolder((root) => {
    const { hyperflowConfig, hyperflowState, env } = setupEnv(root);
    const first = invoke(env, root, "setup", "--json");
    expect(first.exitCode, `${first.stderr}${first.stdout}`).toBe(0);

    const configDir = join(hyperflowConfig, "nathanvale", "hyperflow");
    const stateDir = join(hyperflowState, "nathanvale", "hyperflow");
    const profileDir = join(stateDir, "profile-cycle");
    const cycleDir = join(stateDir, "cycle-memory");
    const slotMapFile = join(configDir, "workspaces.json");

    const beforeContent = readFileSync(slotMapFile, "utf8");
    const beforeModes = [
      configDir,
      stateDir,
      profileDir,
      cycleDir,
      slotMapFile,
    ].map(modeOf);

    const second = invoke(env, root, "setup", "--json");
    expect(second.exitCode, `${second.stderr}${second.stdout}`).toBe(0);
    const body = envelopeOf(second);
    expect(body.result.causeCode).toBe("SUCCESS_COMPLETED");
    const steps = stepsFrom(body.result.data);
    expect(stepNamed(steps, "folders")?.status).toBe("kept");
    expect(stepNamed(steps, "slot-map")?.status).toBe("kept");

    expect(readFileSync(slotMapFile, "utf8")).toBe(beforeContent);
    expect(
      [configDir, stateDir, profileDir, cycleDir, slotMapFile].map(modeOf),
    ).toEqual(beforeModes);
  });
});

test("setup keeps an existing slot map at the new path unchanged", async () => {
  await inFolder((root) => {
    const { hyperflowConfig, env } = setupEnv(root);
    const configDir = join(hyperflowConfig, "nathanvale", "hyperflow");
    mkdirSync(configDir, { recursive: true, mode: 0o700 });
    const slotMapFile = join(configDir, "workspaces.json");
    const existing = `${JSON.stringify({ workspaces: { "9": { apps: ["Safari"] } } })}\n`;
    writeFileSync(slotMapFile, existing, { mode: 0o600 });
    chmodSync(slotMapFile, 0o640);

    const ran = invoke(env, root, "setup", "--json");
    expect(ran.exitCode, `${ran.stderr}${ran.stdout}`).toBe(0);
    const steps = stepsFrom(envelopeOf(ran).result.data);
    expect(stepNamed(steps, "slot-map")?.status).toBe("kept");
    expect(stepNamed(steps, "slot-map")?.path).toBe(slotMapFile);
    expect(readFileSync(slotMapFile, "utf8")).toBe(existing);
    expect(modeOf(slotMapFile)).toBe(0o640);
  });
});

test("setup keeps an existing slot map at the legacy path and writes none at the new path", async () => {
  await inFolder((root) => {
    const { hyperflowConfig, env } = setupEnv(root);
    const legacyDir = join(hyperflowConfig, "hyperflow");
    mkdirSync(legacyDir, { recursive: true });
    const legacyFile = join(legacyDir, "workspaces.json");
    const existing = `${JSON.stringify({ workspaces: { "7": { apps: ["Mail"] } } })}\n`;
    writeFileSync(legacyFile, existing);

    const ran = invoke(env, root, "setup", "--json");
    expect(ran.exitCode, `${ran.stderr}${ran.stdout}`).toBe(0);
    const steps = stepsFrom(envelopeOf(ran).result.data);
    expect(stepNamed(steps, "slot-map")?.status).toBe("kept");
    expect(stepNamed(steps, "slot-map")?.path).toBe(legacyFile);
    expect(readFileSync(legacyFile, "utf8")).toBe(existing);
    expect(
      existsSync(
        join(hyperflowConfig, "nathanvale", "hyperflow", "workspaces.json"),
      ),
    ).toBe(false);
  });
});

test.each([
  ["profiles: true", { apps: ["Google Chrome"], profiles: true }],
  [
    'grouping: "chrome-profiles"',
    { apps: ["Google Chrome"], grouping: "chrome-profiles" },
  ],
])(
  "setup omits the Chrome grouping hint when a Chrome slot already has %s",
  async (_label, chromeSlot) => {
    await inFolder((root) => {
      const { hyperflowConfig, env } = setupEnv(root);
      const configDir = join(hyperflowConfig, "nathanvale", "hyperflow");
      mkdirSync(configDir, { recursive: true, mode: 0o700 });
      writeFileSync(
        join(configDir, "workspaces.json"),
        `${JSON.stringify({ workspaces: { "3": chromeSlot } }, null, 2)}\n`,
      );
      const ran = invoke(env, root, "setup", "--json");
      expect(ran.exitCode, `${ran.stderr}${ran.stdout}`).toBe(0);
      const steps = stepsFrom(envelopeOf(ran).result.data);
      expect(stepNamed(steps, "slot-map")?.chromeGrouping).toBeUndefined();
    });
  },
);

test("setup shows the Chrome grouping hint when an existing Chrome slot has neither profiles nor grouping", async () => {
  await inFolder((root) => {
    const { hyperflowConfig, env } = setupEnv(root);
    const configDir = join(hyperflowConfig, "nathanvale", "hyperflow");
    mkdirSync(configDir, { recursive: true, mode: 0o700 });
    writeFileSync(
      join(configDir, "workspaces.json"),
      `${JSON.stringify({ workspaces: { "3": { apps: ["Google Chrome"] } } }, null, 2)}\n`,
    );
    const ran = invoke(env, root, "setup", "--json");
    expect(ran.exitCode, `${ran.stderr}${ran.stdout}`).toBe(0);
    const steps = stepsFrom(envelopeOf(ran).result.data);
    expect(String(stepNamed(steps, "slot-map")?.chromeGrouping)).toContain(
      '"grouping": "chrome-profiles"',
    );
  });
});

test("permission check reports both granted and missing Accessibility through the fake window system", async () => {
  await inFolder(async (root) => {
    for (const granted of [true, false]) {
      const sub = join(root, granted ? "granted" : "missing");
      const home = join(sub, "home");
      const configHome = join(sub, "config");
      const stateHome = join(sub, "state");
      const world = fakeWorld({ accessibility: granted });
      const cliInstance = hyperflowCli(
        {
          home,
          configHome,
          stateHome,
          osascript: undefined,
          open: undefined,
          programTimeoutMilliseconds: 5_000,
          environment: { HOME: home },
        },
        () => fakeWindowSystem(world),
      );
      const ran = await runInProcess(
        cliInstance.contract,
        cliInstance.setup,
      )(["setup"]);
      expect(ran.kind).toBe("envelope");
      if (ran.kind !== "envelope") continue;
      expect(ran.envelope.result.exitCode, ran.envelope.message).toBe(0);
      const step = stepNamed(
        stepsFrom(asRecord(ran.envelope.result.data)),
        "accessibility",
      );
      if (granted) {
        expect(step?.status).toBe("kept");
        expect(step?.granted).toBe(true);
        expect(String(step?.detail)).toContain("current process");
        expect(String(step?.detail)).toContain("Raycast");
        expect(step?.settingsPage).toBe(
          "System Settings > Privacy & Security > Accessibility",
        );
      } else {
        expect(step?.status).toBe("needs-you");
        expect(step?.granted).toBe(false);
        expect(String(step?.detail)).toContain("Privacy & Security");
        expect(String(step?.detail)).toContain("Accessibility");
        expect(String(step?.detail)).toContain("Raycast");
      }
    }
  });
});
