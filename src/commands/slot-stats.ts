import { command, station } from "agent-cli-kernel";
import { readPressUsage } from "../press/press-usage.ts";
import { readEpochMilliseconds, slotStatsResult } from "../press/rules.ts";
import type { StorageSettingOutcome } from "../storage/rules.ts";
import {
  causes,
  noInput,
  nothingChanged,
  stationWords,
  storageSettingResult,
  storageSettingStation,
  succeededUnchanged,
} from "./causes.ts";

const identity = "hyperflow.slot-stats" as const;

const timestampValue = {
  kind: "string",
  minLength: 1,
  maxLength: 64,
  choices: null,
  pattern: null,
} as const;

export function slotStats(
  usageFolder: string,
  storageProblem?: StorageSettingOutcome,
) {
  return command({
    identity,
    route: ["slot", "stats"],
    summary:
      "Summarise press counts, durations, repeats and quick switches from recorded press usage.",
    input: {
      ...noInput,
      options: [
        {
          name: "--since",
          aliases: [],
          summary:
            "Include presses at or after this ISO date or timestamp (for example 2026-12-01).",
          required: false,
          repeatable: false,
          value: timestampValue,
        },
        {
          name: "--before",
          aliases: [],
          summary:
            "End of the first comparison period (exclusive), as an ISO date or timestamp.",
          required: false,
          repeatable: false,
          value: timestampValue,
        },
        {
          name: "--after",
          aliases: [],
          summary:
            "Start of the second comparison period (inclusive), as an ISO date or timestamp.",
          required: false,
          repeatable: false,
          value: timestampValue,
        },
      ],
      constraints: [
        { kind: "requires", ifPresent: "--before", thenPresent: "--after" },
        { kind: "requires", ifPresent: "--after", thenPresent: "--before" },
        { kind: "exclusive", members: ["--since", "--before"] },
        { kind: "exclusive", members: ["--since", "--after"] },
      ],
    },
    capabilities: {},
    stations: [
      station(causes, {
        ...stationWords,
        commandIdentity: identity,
        causeCode: succeededUnchanged,
        trigger: "Press usage statistics were computed.",
        repairAction: null,
        guidance: { next: { kind: "done" } },
        independentObservable: "hyperflow.slot-stats:summarised",
      }),
      station(causes, {
        ...stationWords,
        commandIdentity: identity,
        causeCode: "DOMAIN_HYPERFLOW_STATS_WINDOW_INVALID",
        trigger:
          "A date or timestamp option is not a valid ISO value, or --after is earlier than --before.",
        repairAction:
          "Pass valid ISO dates or timestamps (for example 2026-12-01 or 2026-12-01T10:00:00Z) with --after at or after --before.",
        guidance: {
          next: {
            kind: "instruction",
            text: "Fix the --since, --before or --after value to a valid ISO date or timestamp, then run this command again.",
          },
        },
        independentObservable: "hyperflow.slot-stats:window-invalid",
      }),
      storageSettingStation(identity),
    ],
    run: async (input, context) => {
      if (storageProblem !== undefined)
        return context.result(
          ...storageSettingResult(identity, storageProblem),
        );
      const invalidWindow = (message: string) =>
        context.result(
          {
            commandIdentity: identity,
            causeCode: "DOMAIN_HYPERFLOW_STATS_WINDOW_INVALID",
          },
          { message, data: null, effects: nothingChanged },
        );

      const rawBefore = input["--before"];
      const rawAfter = input["--after"];
      if (rawBefore !== undefined && rawAfter !== undefined) {
        const beforeAt = readEpochMilliseconds(rawBefore);
        if (!beforeAt.ok) return invalidWindow(beforeAt.reason);
        const afterAt = readEpochMilliseconds(rawAfter);
        if (!afterAt.ok) return invalidWindow(afterAt.reason);
        if (afterAt.value.value < beforeAt.value.value)
          return invalidWindow(
            "--after must be at or after --before for a period comparison.",
          );
        const records = await readPressUsage(usageFolder);
        const beforeRecords = records.filter(
          (item) => item.timeMilliseconds.value < beforeAt.value.value,
        );
        const afterRecords = records.filter(
          (item) => item.timeMilliseconds.value >= afterAt.value.value,
        );
        const result = slotStatsResult({
          kind: "compare",
          beforeTime: new Date(beforeAt.value.value).toISOString(),
          afterTime: new Date(afterAt.value.value).toISOString(),
          beforeRecords,
          afterRecords,
        });
        return context.result(
          { commandIdentity: identity, causeCode: succeededUnchanged },
          {
            message: result.message,
            data: result.data,
            effects: nothingChanged,
          },
        );
      }

      const rawSince = input["--since"];
      const sinceAt =
        rawSince === undefined ? undefined : readEpochMilliseconds(rawSince);
      if (sinceAt !== undefined && !sinceAt.ok)
        return invalidWindow(sinceAt.reason);
      const records = await readPressUsage(usageFolder);
      const filtered =
        sinceAt === undefined
          ? records
          : records.filter(
              (item) => item.timeMilliseconds.value >= sinceAt.value.value,
            );
      const result = slotStatsResult({
        kind: "stats",
        records: filtered,
        since:
          sinceAt === undefined
            ? null
            : new Date(sinceAt.value.value).toISOString(),
      });
      return context.result(
        { commandIdentity: identity, causeCode: succeededUnchanged },
        {
          message: result.message,
          data: result.data,
          effects: nothingChanged,
        },
      );
    },
  });
}
