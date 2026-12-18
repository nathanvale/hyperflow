import { command, station } from "agent-cli-kernel";
import { pressUsageWindowFrom, readPressUsage } from "../press/press-usage.ts";
import {
  epochMillisecondsFrom,
  readEpochMilliseconds,
  slotStatsResult,
} from "../press/rules.ts";
import type { EpochMilliseconds } from "../press/rules.ts";
import type { StorageSettingOutcome } from "../storage/rules.ts";
import type { Clock } from "../window-system/rules.ts";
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

type StatsWindow =
  | { readonly kind: "invalid"; readonly reason: string }
  | {
      readonly kind: "compare";
      readonly beforeAt: EpochMilliseconds;
      readonly afterAt: EpochMilliseconds;
    }
  | {
      readonly kind: "stats";
      readonly sinceAt: EpochMilliseconds | null;
    };

function parseStatsWindow(input: {
  readonly "--since"?: string | undefined;
  readonly "--before"?: string | undefined;
  readonly "--after"?: string | undefined;
}): StatsWindow {
  const rawBefore = input["--before"];
  const rawAfter = input["--after"];
  if (rawBefore !== undefined && rawAfter !== undefined) {
    const beforeAt = readEpochMilliseconds(rawBefore);
    if (!beforeAt.ok) return { kind: "invalid", reason: beforeAt.reason };
    const afterAt = readEpochMilliseconds(rawAfter);
    if (!afterAt.ok) return { kind: "invalid", reason: afterAt.reason };
    if (afterAt.value.value < beforeAt.value.value)
      return {
        kind: "invalid",
        reason: "--after must be at or after --before for a period comparison.",
      };
    return {
      kind: "compare",
      beforeAt: beforeAt.value,
      afterAt: afterAt.value,
    };
  }
  const rawSince = input["--since"];
  if (rawSince === undefined) return { kind: "stats", sinceAt: null };
  const sinceAt = readEpochMilliseconds(rawSince);
  if (!sinceAt.ok) return { kind: "invalid", reason: sinceAt.reason };
  return { kind: "stats", sinceAt: sinceAt.value };
}

export function slotStats(
  usageFolder: string,
  clock: Clock,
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
    capabilities: { diagnostics: true },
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
      station(causes, {
        ...stationWords,
        commandIdentity: identity,
        causeCode: "DOMAIN_HYPERFLOW_PRESS_USAGE_UNREADABLE",
        trigger:
          "The press usage folder or one of its day files cannot be read as UTF-8 text.",
        repairAction:
          "Check permissions on the press-usage folder and its day files under the hyperflow state folder, or delete a day file that is not valid UTF-8, then run this command again.",
        guidance: {
          next: {
            kind: "instruction",
            text: "Repair permissions on the press-usage folder or file named in the message, then run this command again.",
          },
        },
        independentObservable: "hyperflow.slot-stats:press-usage-unreadable",
      }),
      storageSettingStation(identity),
    ],
    run: async (input, context) => {
      if (storageProblem !== undefined)
        return context.result(
          ...storageSettingResult(identity, storageProblem),
        );
      const window = parseStatsWindow(input);
      if (window.kind === "invalid")
        return context.result(
          {
            commandIdentity: identity,
            causeCode: "DOMAIN_HYPERFLOW_STATS_WINDOW_INVALID",
          },
          { message: window.reason, data: null, effects: nothingChanged },
        );
      const nowParsed = epochMillisecondsFrom(Math.max(0, Math.round(clock())));
      const nowAt = nowParsed.ok ? nowParsed.value : undefined;
      const retentionCutoff =
        nowAt === undefined ? undefined : pressUsageWindowFrom(nowAt);
      const read = await readPressUsage(usageFolder, nowAt, (path, reason) =>
        context.diagnostics.record(
          "press.usage-prune-failed",
          { path, reason },
          "warning",
        ),
      );
      if (!read.ok)
        return context.result(
          {
            commandIdentity: identity,
            causeCode: "DOMAIN_HYPERFLOW_PRESS_USAGE_UNREADABLE",
          },
          { message: read.reason, data: null, effects: nothingChanged },
        );
      const effectiveSince =
        window.kind === "stats" &&
        window.sinceAt !== null &&
        retentionCutoff !== undefined &&
        window.sinceAt.value < retentionCutoff.value
          ? retentionCutoff
          : window.kind === "stats"
            ? window.sinceAt
            : null;
      const result =
        window.kind === "compare"
          ? slotStatsResult({
              kind: "compare",
              records: read.value,
              beforeTime: new Date(window.beforeAt.value).toISOString(),
              afterTime: new Date(window.afterAt.value).toISOString(),
              beforeMilliseconds: window.beforeAt,
              afterMilliseconds: window.afterAt,
            })
          : slotStatsResult({
              kind: "stats",
              records: read.value,
              since:
                effectiveSince === null
                  ? null
                  : new Date(effectiveSince.value).toISOString(),
              sinceMilliseconds: effectiveSince,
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
