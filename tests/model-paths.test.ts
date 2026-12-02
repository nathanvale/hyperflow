import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { modelPaths, replayPath } from "./support/model-paths.ts";
import type { Divergence } from "./support/model-paths.ts";

const pathsFile = process.env.HYPERFLOW_MODEL_PATHS;

test.skipIf(pathsFile === undefined)(
  "every press model path matches HyperFlow or diverges in a named way",
  async () => {
    const paths = modelPaths(readFileSync(pathsFile ?? "", "utf8"));
    const diverged: Divergence[] = [];
    for (const path of paths) {
      const found = await replayPath(path);
      if (found !== undefined) diverged.push(found);
    }
    const groups: Record<string, number> = {};
    for (const found of diverged)
      groups[found.group] = (groups[found.group] ?? 0) + 1;
    process.stdout.write(
      `${String(paths.length - diverged.length)} of ${String(paths.length)} model paths match; ${JSON.stringify(groups)}\n`,
    );
    expect(diverged.filter((found) => found.group === "unexplained")).toEqual(
      [],
    );
  },
  600_000,
);
