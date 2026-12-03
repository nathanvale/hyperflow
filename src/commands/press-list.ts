import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { command } from "agent-cli-kernel";
import { legacyPathRecord } from "../shared/press-record.ts";
import type { StoragePath } from "../storage/rules.ts";
import { noInput, nothingChanged, succeededUnchanged } from "./causes.ts";
import { pressSummary } from "../press/press-summary.ts";
import type { PressSummary } from "../press/press-summary.ts";

const identity = "hyperflow.slot-presses" as const;
const recordBytes = 1_000_000;

async function pressesIn(folder: string): Promise<readonly PressSummary[]> {
  const names = await readdir(folder).catch(() => []);
  const summaries = await Promise.all(
    names
      .filter((name) => name.endsWith(".jsonl"))
      .map(async (name) => {
        const path = join(folder, name);
        const content = await Bun.file(path)
          .slice(0, recordBytes)
          .text()
          .catch(() => "");
        return pressSummary(path, content);
      }),
  );
  return summaries
    .filter((summary) => summary !== undefined)
    .sort((a, b) => (a.time < b.time ? 1 : a.time > b.time ? -1 : 0));
}

export function pressList(pressRecords: StoragePath) {
  return command({
    identity,
    route: ["slot", "presses"],
    summary:
      "Show the last presses with each program's exit code, stderr and timing.",
    input: {
      ...noInput,
      options: [
        {
          name: "--last",
          aliases: [],
          summary: "How many of the latest press records to show.",
          required: false,
          repeatable: false,
          value: { kind: "integer", minimum: 1, maximum: 50 },
        },
      ],
    },
    capabilities: { diagnostics: true },
    run: async (input, context) => {
      const limit = input["--last"] ?? 10;
      const currentPresses = await pressesIn(pressRecords.current);
      if (currentPresses.length > 0) {
        const presses = currentPresses.slice(0, limit);
        return context.result(
          { commandIdentity: identity, causeCode: succeededUnchanged },
          {
            message: `${String(presses.length)} presses in ${pressRecords.current}.`,
            data: { folder: pressRecords.current, presses: [...presses] },
            effects: nothingChanged,
          },
        );
      }
      const legacyPresses = await pressesIn(pressRecords.legacy);
      if (legacyPresses.length > 0)
        legacyPathRecord(context.diagnostics)(
          pressRecords.current,
          pressRecords.legacy,
        );
      const presses = legacyPresses.slice(0, limit);
      return context.result(
        { commandIdentity: identity, causeCode: succeededUnchanged },
        {
          message: `${String(presses.length)} presses in ${pressRecords.legacy}.`,
          data: { folder: pressRecords.legacy, presses: [...presses] },
          effects: nothingChanged,
        },
      );
    },
  });
}
