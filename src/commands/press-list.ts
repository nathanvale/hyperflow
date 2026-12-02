import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { command } from "agent-cli-kernel";
import {
  noInput,
  nothingChanged,
  succeededUnchanged,
} from "../shared/causes.ts";
import { pressSummary } from "../press/press-summary.ts";
import type { PressSummary } from "../press/press-summary.ts";

const identity = "hyperflow.slot-presses" as const;
const recordBytes = 1_000_000;

function pressRecordFolder(stateHome: string): string {
  return join(stateHome, "my-agent-dojo", "hyperflow", "diagnostics");
}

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

export function pressList(stateHome: string) {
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
    run: async (input, context) => {
      const folder = pressRecordFolder(stateHome);
      const presses = (await pressesIn(folder)).slice(0, input["--last"] ?? 10);
      return context.result(
        { commandIdentity: identity, causeCode: succeededUnchanged },
        {
          message: `${String(presses.length)} presses in ${folder}.`,
          data: { folder, presses: [...presses] },
          effects: nothingChanged,
        },
      );
    },
  });
}
