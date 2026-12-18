import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fakeParityWindows } from "./support/fake-parity-windows.ts";
import { parityCases } from "./support/parity-suite.ts";
import { realParityWindows } from "./support/real-parity-windows.ts";

const snapshotsFile =
  process.env.HYPERFLOW_WINDOW_SNAPSHOTS ??
  join(import.meta.dir, "window-snapshots.json");
const parsed: unknown = JSON.parse(readFileSync(snapshotsFile, "utf8"));
const snapshots: Record<string, unknown> =
  typeof parsed === "object" && parsed !== null ? { ...parsed } : {};
const onTheMac = process.env.HYPERFLOW_REAL_WINDOWS === "1";
const capturing = process.env.HYPERFLOW_CAPTURE === "1";

setDefaultTimeout(120_000);

test.skipIf(capturing)(
  "every parity case has a window snapshot captured on a Mac [skip: HYPERFLOW_CAPTURE=1 is capturing snapshots]",
  () => {
    expect(
      parityCases
        .map((found) => found.name)
        .filter((name) => !Object.hasOwn(snapshots, name)),
    ).toEqual([]);
  },
);

function snapshotWithoutSource(snapshot: unknown): unknown {
  if (
    typeof snapshot !== "object" ||
    snapshot === null ||
    Array.isArray(snapshot)
  )
    return snapshot;
  return Object.fromEntries(
    Object.entries(snapshot).filter(([key]) => key !== "_source"),
  );
}

for (const parity of parityCases)
  test.skipIf(capturing)(
    `the fake window system answers ${parity.name} as the Mac did [skip: HYPERFLOW_CAPTURE=1 is capturing snapshots]`,
    async () => {
      expect(await parity.run(fakeParityWindows())).toEqual(
        snapshotWithoutSource(snapshots[parity.name]),
      );
    },
  );

describe.skipIf(!onTheMac)(
  "the real window system on this Mac [skip: needs HYPERFLOW_REAL_WINDOWS=1 on a Mac]",
  () => {
    for (const parity of parityCases)
      test(`answers ${parity.name} as the fake does`, async () => {
        const real = await realParityWindows();
        try {
          const seen = await parity.run(real);
          if (capturing) {
            snapshots[parity.name] = seen;
            writeFileSync(
              snapshotsFile,
              `${JSON.stringify(snapshots, null, 2)}\n`,
            );
          }
          expect(seen).toEqual(await parity.run(fakeParityWindows()));
        } finally {
          await real.cleanUp();
        }
      });
  },
);
