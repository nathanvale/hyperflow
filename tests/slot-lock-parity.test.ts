import { afterAll, describe, expect, test } from "bun:test";
import {
  closeSync,
  constants,
  existsSync,
  openSync,
  readFileSync,
} from "node:fs";
import { join } from "node:path";
import { makeSlotFixture } from "./support/slot-fixture.ts";
import type { SlotFixture } from "./support/slot-fixture.ts";

type SlotLockCase = { readonly slot: string; readonly file: string };

const darwinExclusiveLock = 0x20;

function fieldsOf(value: unknown): ReadonlyMap<string, unknown> {
  return new Map(
    typeof value === "object" && value !== null && !Array.isArray(value)
      ? Object.entries(value)
      : [],
  );
}

const parsed: unknown = JSON.parse(
  readFileSync(join(import.meta.dir, "slot-lock-parity.json"), "utf8"),
);
const listed = fieldsOf(parsed).get("locks");
const slotLocks: readonly SlotLockCase[] = (
  Array.isArray(listed) ? listed : []
).map((item: unknown) => {
  const fields = fieldsOf(item);
  return { slot: String(fields.get("slot")), file: String(fields.get("file")) };
});

const fixtures: SlotFixture[] = [];
afterAll(() => {
  for (const fixture of fixtures) fixture.dispose();
});

async function whilePressHeld(
  slot: string,
  look: (stateFolder: string) => void,
): Promise<void> {
  const fixture = makeSlotFixture({
    slots: { [slot]: ["Google Chrome"] },
    frontmost: "Ghostty",
    gated: true,
  });
  fixtures.push(fixture);
  const first = fixture.run(["slot", "focus", slot]);
  await Bun.spawn(["cat", fixture.readyFifo], { stdout: "ignore" }).exited;
  try {
    look(join(fixture.stateHome, "nathanvale", "hyperflow"));
  } finally {
    await Bun.spawn(["sh", "-c", `echo go > '${fixture.releaseFifo}'`]).exited;
  }
  expect(await first).toMatchObject({ causeCode: "SUCCESS_COMPLETED" });
}

function lockAttempt(path: string): string {
  try {
    closeSync(
      openSync(
        path,
        constants.O_RDWR | constants.O_NONBLOCK | darwinExclusiveLock,
      ),
    );
    return "free";
  } catch (error) {
    const code: unknown =
      typeof error === "object" && error !== null
        ? Reflect.get(error, "code")
        : undefined;
    return String(code);
  }
}

describe("slot lock parity with the HyperFlow app", () => {
  test("the shared slot lock cases loaded", () => {
    expect(slotLocks.length).toBeGreaterThan(2);
  });

  test.each(slotLocks.map((item) => [item.slot, item.file] as const))(
    "a CLI press of slot %p holds the lock file %s under the state folder",
    async (slot, file) => {
      await whilePressHeld(slot, (stateFolder) => {
        expect(existsSync(join(stateFolder, file))).toBe(true);
      });
    },
  );

  test
    .if(process.platform === "darwin")
    .each(slotLocks.map((item) => [item.slot, item.file] as const))(
    "a CLI press of slot %p holds %s exclusively, as the app's O_EXLOCK sees it (Darwin's open lock flag)",
    async (slot, file) => {
      await whilePressHeld(slot, (stateFolder) => {
        expect(lockAttempt(join(stateFolder, file))).toBe("EAGAIN");
      });
    },
  );
});
