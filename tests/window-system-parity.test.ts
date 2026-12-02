import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fakeParityWindows } from "./support/fake-parity-windows.ts";
import { parityCases } from "./support/parity-suite.ts";
import { realParityWindows } from "./support/real-parity-windows.ts";

const snapshots = join(import.meta.dir, "window-snapshots");
const snapshotOf = (name: string) => join(snapshots, `${name}.json`);
const onTheMac = process.env.HYPERFLOW_REAL_WINDOWS === "1";
const capturing = process.env.HYPERFLOW_CAPTURE === "1";

setDefaultTimeout(120_000);

test("every parity case has a window snapshot captured on a Mac", () => {
  expect(
    parityCases.filter((found) => !existsSync(snapshotOf(found.name))),
  ).toEqual([]);
});

for (const parity of parityCases)
  test.skipIf(!existsSync(snapshotOf(parity.name)))(
    `the fake window system answers ${parity.name} as the Mac did`,
    async () => {
      const recorded: unknown = JSON.parse(
        readFileSync(snapshotOf(parity.name), "utf8"),
      );
      expect(await parity.run(fakeParityWindows())).toEqual(recorded);
    },
  );

describe.skipIf(!onTheMac)("the real window system on this Mac", () => {
  for (const parity of parityCases)
    test(`answers ${parity.name} as the fake does`, async () => {
      const real = await realParityWindows();
      try {
        const seen = await parity.run(real);
        if (capturing)
          writeFileSync(
            snapshotOf(parity.name),
            `${JSON.stringify(seen, null, 2)}\n`,
          );
        expect(seen).toEqual(await parity.run(fakeParityWindows()));
      } finally {
        await real.cleanUp();
      }
    });
});
