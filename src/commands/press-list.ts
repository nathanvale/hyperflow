import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { command, station } from "agent-cli-kernel";
import { decodeStrict } from "../../scripts/strict-text.ts";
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
import type { ReadResult } from "../window-system/rules.ts";

const identity = "hyperflow.slot-presses" as const;
const recordBytes = 1_000_000;

const unreadableCause = "DOMAIN_HYPERFLOW_PRESS_RECORDS_UNREADABLE" as const;

function isMissingError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    Reflect.get(error, "code") === "ENOENT"
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function recordNames(
  folder: string,
): Promise<ReadResult<readonly string[]>> {
  try {
    return { ok: true, value: await readdir(folder) };
  } catch (error) {
    if (isMissingError(error)) return { ok: true, value: [] };
    return {
      ok: false,
      reason: `Could not read press records folder ${folder}: ${errorMessage(error)}`,
    };
  }
}

function decodedRecord(bytes: Uint8Array) {
  const whole = decodeStrict(bytes);
  if (whole.kind === "ok" || bytes.length < recordBytes) return whole;
  return decodeStrict(bytes.subarray(0, bytes.lastIndexOf(0x0a) + 1));
}

async function recordText(path: string): Promise<ReadResult<string>> {
  let bytes: Uint8Array;
  try {
    bytes = await Bun.file(path).slice(0, recordBytes).bytes();
  } catch (error) {
    if (isMissingError(error)) return { ok: true, value: "" };
    return {
      ok: false,
      reason: `Could not read press record ${path}: ${errorMessage(error)}`,
    };
  }
  const decoded = decodedRecord(bytes);
  if (decoded.kind === "not-utf8")
    return {
      ok: false,
      reason: `Press record ${path} is not valid UTF-8 text; delete it, then run this command again.`,
    };
  return { ok: true, value: decoded.text };
}

async function pressesIn(
  folder: string,
): Promise<ReadResult<readonly PressSummary[]>> {
  const names = await recordNames(folder);
  if (!names.ok) return names;
  const paths = names.value
    .filter((name) => name.endsWith(".jsonl"))
    .map((name) => join(folder, name));
  const summaries: PressSummary[] = [];
  for (const [path, read] of await Promise.all(
    paths.map(async (path) => [path, await recordText(path)] as const),
  )) {
    if (!read.ok) return read;
    const summary = pressSummary(path, read.value);
    if (summary !== undefined) summaries.push(summary);
  }
  return {
    ok: true,
    value: summaries.sort((a, b) =>
      a.time < b.time ? 1 : a.time > b.time ? -1 : 0,
    ),
  };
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
      station(causes, {
        ...stationWords,
        commandIdentity: identity,
        causeCode: unreadableCause,
        trigger:
          "The press records folder or one of its record files cannot be read as UTF-8 text.",
        repairAction:
          "Repair permissions on the press records folder or record named in the message, or delete a record that is not valid UTF-8, then run this command again.",
        guidance: {
          next: {
            kind: "instruction",
            text: "Follow the repair in the message for the folder or record it names, then run this command again.",
          },
        },
        independentObservable: "hyperflow.slot-presses:records-unreadable",
      }),
      storageSettingStation(identity),
    ],
    run: async (input, context) => {
      if (storageProblem !== undefined)
        return context.result(
          ...storageSettingResult(identity, storageProblem),
        );
      const limit = input["--last"] ?? 10;
      const read = await pressesIn(pressRecords);
      if (!read.ok)
        return context.result(
          { commandIdentity: identity, causeCode: unreadableCause },
          { message: read.reason, data: null, effects: nothingChanged },
        );
      const presses = read.value.slice(0, limit);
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
