import { expect, test } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parityCases } from "./support/parity-suite.ts";
import { testFolder } from "./support/test-folder.ts";

test("capturing a new parity case is not stopped by its missing window snapshot", () => {
  const folder = testFolder("hyperflow-capture-");
  try {
    const recorded: unknown = JSON.parse(
      readFileSync(join(import.meta.dir, "window-snapshots.json"), "utf8"),
    );
    const [newCase] = parityCases;
    const withoutNewCase = Object.fromEntries(
      Object.entries(
        typeof recorded === "object" && recorded !== null ? recorded : {},
      ).filter(([name]) => name !== newCase?.name),
    );
    const snapshots = join(folder, "window-snapshots.json");
    writeFileSync(snapshots, JSON.stringify(withoutNewCase));
    const ran = Bun.spawnSync(
      [process.execPath, "test", "tests/window-system-parity.test.ts"],
      {
        cwd: join(import.meta.dir, ".."),
        env: {
          ...process.env,
          HYPERFLOW_CAPTURE: "1",
          HYPERFLOW_REAL_WINDOWS: "",
          HYPERFLOW_WINDOW_SNAPSHOTS: snapshots,
        },
        timeout: 60_000,
      },
    );
    expect(ran.stderr.toString()).toContain(" 0 fail");
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
