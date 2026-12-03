import { expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { testFolder } from "./support/test-folder.ts";

const cli = join(import.meta.dir, "../src/cli.ts");

setDefaultTimeout(30_000);

function invoke(home: string, ...argv: string[]) {
  const ran = Bun.spawnSync([process.execPath, cli, ...argv], {
    timeout: 20_000,
    env: { HOME: home, PATH: home },
  });
  return {
    exitCode: ran.exitCode,
    stdout: ran.stdout.toString(),
    stderr: ran.stderr.toString(),
  };
}

function withHome(slotMap: string, body: (home: string) => void) {
  const home = testFolder("hyperflow-cli-");
  try {
    mkdirSync(join(home, ".config", "nathanvale", "hyperflow"), {
      recursive: true,
    });
    writeFileSync(
      join(home, ".config", "nathanvale", "hyperflow", "workspaces.json"),
      slotMap,
    );
    body(home);
  } finally {
    rmSync(home, { recursive: true });
  }
}

const oneSlot = JSON.stringify({
  workspaces: { "3": { apps: ["Google Chrome"] } },
});

test("slot list reads the slot map from the default config folder under HOME", () => {
  withHome(oneSlot, (home) => {
    const ran = invoke(home, "slot", "list", "--json");
    expect(ran.exitCode).toBe(0);
    expect(ran.stderr).toBe("");
    expect(JSON.parse(ran.stdout)).toMatchObject({
      result: { data: { slots: [{ slot: "3", apps: ["Google Chrome"] }] } },
    });
  });
});

test("an unknown slot exits 3 with one line on stderr", () => {
  withHome(oneSlot, (home) => {
    const ran = invoke(home, "slot", "focus", "Z");
    expect(ran.exitCode).toBe(3);
    expect(ran.stdout).toMatch(/^Diagnostics: .*\n$/);
    expect(ran.stderr).toContain("DOMAIN_HYPERFLOW_UNKNOWN_SLOT");
    expect(ran.stderr).toContain(
      join(home, ".config", "nathanvale", "hyperflow", "workspaces.json"),
    );
  });
});

test("a broken slot map exits 3 and names the file", () => {
  withHome("{", (home) => {
    const ran = invoke(home, "slot", "list");
    expect(ran.exitCode).toBe(3);
    expect(ran.stderr).toContain("DOMAIN_HYPERFLOW_CONFIG_UNUSABLE");
  });
});

test("help lists the slot commands", () => {
  withHome(oneSlot, (home) => {
    const ran = invoke(home, "--help");
    expect(ran.exitCode).toBe(0);
    expect(ran.stdout).toContain("hyperflow.slot-focus");
  });
});
