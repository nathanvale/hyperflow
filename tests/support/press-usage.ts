import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { makeSlotFixture } from "./slot-fixture.ts";
import type { SlotFixture, WorldOptions } from "./slot-fixture.ts";

type RawSummary = {
  readonly time: string;
  readonly slot: string;
  readonly kind: string;
  readonly durationMilliseconds: number;
  readonly causeCode: string;
};

export function makePressUsageFixtures(): {
  readonly fixtureWith: (options?: WorldOptions) => SlotFixture;
  readonly dispose: () => void;
} {
  const fixtures: SlotFixture[] = [];
  return {
    fixtureWith(options: WorldOptions = {}): SlotFixture {
      const fixture = makeSlotFixture({
        slots: { "3": ["Google Chrome"], "4": ["Claude"] },
        frontmost: "Ghostty",
        clock: () => Date.parse("2026-12-03T12:00:00.000Z"),
        ...options,
      });
      fixtures.push(fixture);
      return fixture;
    },
    dispose(): void {
      for (const fixture of fixtures) fixture.dispose();
    },
  };
}

export function usageFolderOf(fixture: SlotFixture): string {
  return join(fixture.stateHome, "nathanvale", "hyperflow", "press-usage");
}

export function seedUsage(
  fixture: SlotFixture,
  day: string,
  rows: readonly RawSummary[],
): void {
  const folder = usageFolderOf(fixture);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const text = `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`;
  writeFileSync(join(folder, `${day}.jsonl`), text, { mode: 0o600 });
}

export function diagnosticEventsIn(fixture: SlotFixture): readonly unknown[] {
  const folder = join(
    fixture.stateHome,
    "my-agent-dojo",
    "hyperflow",
    "diagnostics",
  );
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .filter((name) => name.endsWith(".jsonl"))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .flatMap((name) =>
      readFileSync(join(folder, name), "utf8")
        .split("\n")
        .filter((line) => line.length > 0)
        .map((line): unknown => JSON.parse(line)),
    );
}
