import { expect, setDefaultTimeout, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { makeFakePrograms } from "./support/slot-fixture.ts";
import { testFolder } from "./support/test-folder.ts";

const cli = join(import.meta.dir, "../src/cli.ts");

setDefaultTimeout(30_000);

function runSetupSlotMapStep(root: string): {
  readonly hyperflowConfig: string;
  readonly slotStep: Record<string, unknown> | undefined;
} {
  const hyperflowConfig = join(root, "hf-config");
  const hyperflowState = join(root, "hf-state");
  const { bin } = makeFakePrograms(join(root, "bin"), { accessibility: true });
  const ran = Bun.spawnSync([process.execPath, cli, "setup", "--json"], {
    cwd: root,
    timeout: 20_000,
    env: {
      HOME: join(root, "home"),
      XDG_CONFIG_HOME: join(root, "xdg-config"),
      XDG_STATE_HOME: join(root, "xdg-state"),
      HYPERFLOW_CONFIG_HOME: hyperflowConfig,
      HYPERFLOW_STATE_HOME: hyperflowState,
      PATH: bin,
    },
  });
  expect(ran.exitCode, `${ran.stderr.toString()}${ran.stdout.toString()}`).toBe(
    0,
  );
  const parsed: unknown = JSON.parse(ran.stdout.toString());
  const result: unknown =
    typeof parsed === "object" && parsed !== null
      ? Reflect.get(parsed, "result")
      : undefined;
  const data: unknown =
    typeof result === "object" && result !== null
      ? Reflect.get(result, "data")
      : undefined;
  const steps: unknown =
    typeof data === "object" && data !== null
      ? Reflect.get(data, "steps")
      : undefined;
  if (!Array.isArray(steps)) return { hyperflowConfig, slotStep: undefined };
  const items: unknown[] = steps;
  for (const item of items) {
    if (
      typeof item === "object" &&
      item !== null &&
      !Array.isArray(item) &&
      Reflect.get(item, "name") === "slot-map"
    )
      return {
        hyperflowConfig,
        slotStep: Object.fromEntries(Object.entries(item)),
      };
  }
  return { hyperflowConfig, slotStep: undefined };
}

test("setup preserves an invalid existing slot map and reports needs-you with its parse problem", () => {
  const root = testFolder("hyperflow-setup-slot-map-");
  try {
    const configDir = join(root, "hf-config", "nathanvale", "hyperflow");
    mkdirSync(configDir, { recursive: true, mode: 0o700 });
    const slotMapFile = join(configDir, "workspaces.json");
    const broken = "{not valid json\n";
    writeFileSync(slotMapFile, broken, { mode: 0o600 });

    const { slotStep } = runSetupSlotMapStep(root);
    expect(slotStep?.status).toBe("needs-you");
    expect(slotStep?.path).toBe(slotMapFile);
    expect(typeof slotStep?.problem).toBe("string");
    expect(String(slotStep?.problem).length).toBeGreaterThan(0);
    expect(slotStep?.chromeGrouping).toBeUndefined();
    expect(readFileSync(slotMapFile, "utf8")).toBe(broken);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("setup creates no starter slot map and reports needs-you when the legacy config folder cannot be searched", () => {
  const root = testFolder("hyperflow-setup-slot-map-");
  const legacyDir = join(root, "hf-config", "hyperflow");
  try {
    mkdirSync(legacyDir, { recursive: true, mode: 0o700 });
    const legacyFile = join(legacyDir, "workspaces.json");
    writeFileSync(
      legacyFile,
      `${JSON.stringify({ workspaces: { "7": { apps: ["Mail"] } } })}\n`,
    );
    chmodSync(legacyDir, 0o000);

    const { hyperflowConfig, slotStep } = runSetupSlotMapStep(root);
    expect(slotStep?.status).toBe("needs-you");
    expect(slotStep?.path).toBe(legacyFile);
    expect(typeof slotStep?.problem).toBe("string");
    expect(String(slotStep?.problem).length).toBeGreaterThan(0);
    expect(slotStep?.chromeGrouping).toBeUndefined();
    expect(
      existsSync(
        join(hyperflowConfig, "nathanvale", "hyperflow", "workspaces.json"),
      ),
    ).toBe(false);
  } finally {
    chmodSync(legacyDir, 0o700);
    rmSync(root, { recursive: true, force: true });
  }
});
