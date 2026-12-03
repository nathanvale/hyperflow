import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { command, station } from "agent-cli-kernel";
import {
  causes,
  noInput,
  nothingChanged,
  stationWords,
  storageSettingResult,
  storageSettingStation,
  succeededUnchanged,
} from "./causes.ts";
import { pressSummary } from "../press/press-summary.ts";
import type { PressSummary } from "../press/press-summary.ts";
import type { StorageSettingOutcome } from "../storage/rules.ts";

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

export function pressList(
  pressRecords: string,
  storageProblem?: StorageSettingOutcome,
) {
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
    capabilities: {},
    stations: [
      station(causes, {
        ...stationWords,
        commandIdentity: identity,
        causeCode: succeededUnchanged,
        trigger: "Press records were read.",
        repairAction: null,
        guidance: { next: { kind: "done" } },
        independentObservable: "hyperflow.slot-presses:listed",
      }),
      storageSettingStation(identity),
    ],
    run: async (input, context) => {
      if (storageProblem !== undefined)
        return context.result(
          ...storageSettingResult(identity, storageProblem),
        );
      const limit = input["--last"] ?? 10;
      const presses = (await pressesIn(pressRecords)).slice(0, limit);
      return context.result(
        { commandIdentity: identity, causeCode: succeededUnchanged },
        {
          message: `${String(presses.length)} presses in ${pressRecords}.`,
          data: { folder: pressRecords, presses: [...presses] },
          effects: nothingChanged,
        },
      );
    },
  });
}
