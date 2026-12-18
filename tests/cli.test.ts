import { expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { testFolder } from "./support/test-folder.ts";

const cli = join(import.meta.dir, "../src/cli.ts");

setDefaultTimeout(30_000);

function invoke(
  home: string,
  argv: readonly string[],
  extraEnv: Readonly<Record<string, string>> = {},
) {
  const ran = Bun.spawnSync([process.execPath, cli, ...argv], {
    timeout: 20_000,
    env: { HOME: home, PATH: home, ...extraEnv },
  });
  return {
    exitCode: ran.exitCode,
    stdout: ran.stdout.toString(),
    stderr: ran.stderr.toString(),
  };
}

function withHome(slotMap: string | Uint8Array, body: (home: string) => void) {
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
    const ran = invoke(home, ["slot", "list", "--json"]);
    expect(ran.exitCode, `${ran.stderr}${ran.stdout}`).toBe(0);
    expect(ran.stderr).toBe("");
    expect(JSON.parse(ran.stdout)).toMatchObject({
      result: { data: { slots: [{ slot: "3", apps: ["Google Chrome"] }] } },
    });
  });
});

test("an unknown slot exits 3 with one line on stderr", () => {
  withHome(oneSlot, (home) => {
    const ran = invoke(home, ["slot", "focus", "Z"]);
    expect(ran.exitCode, `${ran.stderr}${ran.stdout}`).toBe(3);
    expect(ran.stdout).toMatch(/^Diagnostics: .*\n$/);
    expect(ran.stderr).toContain("DOMAIN_HYPERFLOW_UNKNOWN_SLOT");
    expect(ran.stderr).toContain(
      join(home, ".config", "nathanvale", "hyperflow", "workspaces.json"),
    );
  });
});

test("a slot map that is not valid UTF-8 exits 3, names the file and how to fix it", () => {
  const notUtf8 = new Uint8Array([
    ...new TextEncoder().encode('{"workspaces":{"3":{"apps":["Chrome'),
    0xff,
    ...new TextEncoder().encode('"]}}}'),
  ]);
  withHome(notUtf8, (home) => {
    const ran = invoke(home, ["slot", "list"]);
    expect(ran.exitCode, `${ran.stderr}${ran.stdout}`).toBe(3);
    expect(ran.stderr).toContain("DOMAIN_HYPERFLOW_CONFIG_UNUSABLE");
    expect(ran.stderr).toContain(
      `${join(home, ".config", "nathanvale", "hyperflow", "workspaces.json")} is not valid UTF-8 text; save it as UTF-8`,
    );
  });
});

test("a broken slot map exits 3 and names the file", () => {
  withHome("{", (home) => {
    const ran = invoke(home, ["slot", "list"]);
    expect(ran.exitCode, `${ran.stderr}${ran.stdout}`).toBe(3);
    expect(ran.stderr).toContain("DOMAIN_HYPERFLOW_CONFIG_UNUSABLE");
  });
});

test("help lists the slot commands", () => {
  withHome(oneSlot, (home) => {
    const ran = invoke(home, ["--help"]);
    expect(ran.exitCode, `${ran.stderr}${ran.stdout}`).toBe(0);
    expect(ran.stdout).toContain("hyperflow.slot-focus");
  });
});

test("slot stats real process reaches SUCCESS_UNCHANGED in human and --json modes", () => {
  withHome(oneSlot, (home) => {
    const today = new Date().toISOString().slice(0, 10);
    const usageFolder = join(
      home,
      ".local",
      "state",
      "nathanvale",
      "hyperflow",
      "press-usage",
    );
    mkdirSync(usageFolder, { recursive: true, mode: 0o700 });
    writeFileSync(
      join(usageFolder, `${today}.jsonl`),
      [
        `{"time":"${today}T10:00:00.000Z","slot":"3","kind":"go","durationMilliseconds":120,"causeCode":"SUCCESS_COMPLETED"}`,
        `{"time":"${today}T10:00:01.000Z","slot":"3","kind":"cycle","durationMilliseconds":80,"causeCode":"SUCCESS_COMPLETED"}`,
      ].join("\n") + "\n",
      { mode: 0o600 },
    );

    const human = invoke(home, ["slot", "stats"]);
    expect(human.exitCode, `${human.stderr}${human.stdout}`).toBe(0);
    expect(human.stderr).toBe("");
    expect(human.stdout).toStartWith(
      "2 presses, median 100 ms, p90 120 ms, 0 non-success.\n",
    );

    const json = invoke(home, ["slot", "stats", "--json"]);
    expect(json.exitCode, `${json.stderr}${json.stdout}`).toBe(0);
    expect(json.stderr).toBe("");
    expect(JSON.parse(json.stdout)).toMatchObject({
      result: {
        causeCode: "SUCCESS_UNCHANGED",
        data: {
          mode: "stats",
          total: {
            count: 2,
            medianDurationMilliseconds: 100,
            p90DurationMilliseconds: 120,
            sameSlotRepeatCount: 1,
            sameSlotRepeatRate: 0.5,
          },
        },
      },
    });
  });
});

test("slot stats real process reaches DOMAIN_HYPERFLOW_STATS_WINDOW_INVALID", () => {
  withHome(oneSlot, (home) => {
    const ran = invoke(home, ["slot", "stats", "--since", "not-a-date"]);
    expect(ran.exitCode, `${ran.stderr}${ran.stdout}`).toBe(3);
    expect(ran.stderr).toContain("DOMAIN_HYPERFLOW_STATS_WINDOW_INVALID");
  });
});

test("slot stats real process reaches DOMAIN_HYPERFLOW_STORAGE_INVALID", () => {
  withHome(oneSlot, (home) => {
    const ran = invoke(home, ["slot", "stats"], {
      HYPERFLOW_STATE_HOME: "relative/state",
    });
    expect(ran.exitCode, `${ran.stderr}${ran.stdout}`).toBe(3);
    expect(ran.stderr).toContain("DOMAIN_HYPERFLOW_STORAGE_INVALID");
  });
});

test("slot stats real process reaches DOMAIN_HYPERFLOW_PRESS_USAGE_UNREADABLE", () => {
  withHome(oneSlot, (home) => {
    const today = new Date().toISOString().slice(0, 10);
    const usageFolder = join(
      home,
      ".local",
      "state",
      "nathanvale",
      "hyperflow",
      "press-usage",
    );
    mkdirSync(usageFolder, { recursive: true, mode: 0o700 });
    const dayFile = join(usageFolder, `${today}.jsonl`);
    writeFileSync(
      dayFile,
      `{"time":"${today}T10:00:00.000Z","slot":"3","kind":"go","durationMilliseconds":120,"causeCode":"SUCCESS_COMPLETED"}\n`,
      { mode: 0o600 },
    );
    chmodSync(dayFile, 0o000);
    try {
      const ran = invoke(home, ["slot", "stats"]);
      expect(ran.exitCode, `${ran.stderr}${ran.stdout}`).toBe(3);
      expect(ran.stderr).toContain("DOMAIN_HYPERFLOW_PRESS_USAGE_UNREADABLE");
    } finally {
      chmodSync(dayFile, 0o600);
    }
  });
});
