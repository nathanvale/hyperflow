import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { groupOf, modelPaths, replayPath } from "./support/model-paths.ts";
import type { Divergence, ModelState } from "./support/model-paths.ts";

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

const chromeWithNoWindow: ModelState = {
  running: true,
  hidden: false,
  open: [],
  mini: [],
  front: "none",
  lastProf: "A",
};
const history = { pressProfile: "A", focusLost: false };

test("a failed press after Chrome's last window closed stays unexplained", () => {
  expect(groupOf(history, chromeWithNoWindow, "a1", { kind: "failed" })).toBe(
    "unexplained",
  );
});

test("a press that opens the wrong number of windows is not put down to Chrome's own last profile", () => {
  expect(
    groupOf(history, chromeWithNoWindow, "a1", { kind: "window count" }),
  ).toBe("unexplained");
});

test("a press that reopens Chrome in another profile is put down to Chrome's own last profile", () => {
  expect(
    groupOf(history, chromeWithNoWindow, "a1", {
      kind: "landed",
      profile: "B",
    }),
  ).toBe("Chrome reopens in its own last profile");
});

test("a press that reopens Chrome in the expected profile on another window is not put down to Chrome's own last profile", () => {
  expect(
    groupOf(history, chromeWithNoWindow, "a1", {
      kind: "landed",
      profile: "A",
    }),
  ).toBe("unexplained");
});
