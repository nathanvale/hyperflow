import { commonCauses, station } from "agent-cli-kernel";
import type { CauseTable } from "agent-cli-kernel";
import type { StorageSettingOutcome } from "../storage/rules.ts";

export const succeededUnchanged =
  "SUCCESS_UNCHANGED" satisfies keyof typeof commonCauses;

export const succeededCompleted =
  "SUCCESS_COMPLETED" satisfies keyof typeof commonCauses;

const refusedWithNext = {
  outcome: "refused",
  transactionState: "unchanged",
  failureClass: "domain",
  exitCode: 3,
  retryable: false,
  guidance: "next",
} as const;

const refusedWithHandoff = { ...refusedWithNext, guidance: "handoff" } as const;

export const causes = {
  ...commonCauses,
  DOMAIN_HYPERFLOW_UNKNOWN_SLOT: refusedWithNext,
  DOMAIN_HYPERFLOW_CONFIG_UNUSABLE: refusedWithNext,
  DOMAIN_HYPERFLOW_STORAGE_INVALID: refusedWithNext,
  DOMAIN_HYPERFLOW_STATS_WINDOW_INVALID: refusedWithNext,
  DOMAIN_HYPERFLOW_PRESS_USAGE_UNREADABLE: refusedWithNext,
  DOMAIN_HYPERFLOW_PRESS_RECORDS_UNREADABLE: refusedWithNext,
  DOMAIN_HYPERFLOW_FRONTMOST_UNREADABLE: refusedWithNext,
  DOMAIN_HYPERFLOW_SETUP_HELD: refusedWithHandoff,
  DOMAIN_HYPERFLOW_SETUP_UNRESOLVED: refusedWithHandoff,
  DOMAIN_HYPERFLOW_SETUP_UNAVAILABLE: refusedWithHandoff,
  DOMAIN_HYPERFLOW_SETUP_UNCONFIRMED: {
    ...refusedWithHandoff,
    outcome: "failed",
    transactionState: "unknown",
  },
  DOMAIN_HYPERFLOW_SETUP_PARTIAL: {
    ...refusedWithHandoff,
    outcome: "failed",
    transactionState: "partially-completed",
  },
  DOMAIN_HYPERFLOW_SLOT_HELD: refusedWithHandoff,
  DOMAIN_HYPERFLOW_SLOT_UNRESOLVED: refusedWithHandoff,
  DOMAIN_HYPERFLOW_SLOT_UNAVAILABLE: refusedWithHandoff,
  DOMAIN_HYPERFLOW_SLOT_NOT_FOCUSED: {
    ...refusedWithHandoff,
    outcome: "failed",
    transactionState: "completed",
  },
  DOMAIN_HYPERFLOW_PROFILE_LAUNCH_MISSED: {
    ...refusedWithHandoff,
    outcome: "failed",
    transactionState: "completed",
  },
  DOMAIN_HYPERFLOW_APP_NO_WINDOWS: {
    ...refusedWithHandoff,
    outcome: "failed",
    transactionState: "completed",
  },
  DOMAIN_HYPERFLOW_SLOT_UNCONFIRMED: {
    ...refusedWithHandoff,
    outcome: "failed",
    transactionState: "unknown",
  },
  DOMAIN_HYPERFLOW_SLOT_PARTIAL: {
    ...refusedWithHandoff,
    outcome: "failed",
    transactionState: "partially-completed",
  },
} as const satisfies CauseTable;

export const noInput = {
  arguments: [],
  options: [],
  constraints: [],
  deadlineSupported: false,
  additionalArguments: false,
  additionalOptions: false,
} as const;

export const slotArgument = {
  name: "slot",
  summary: "A slot name from the slot map, such as 3 or H3.",
  required: true,
  value: {
    kind: "string",
    minLength: 1,
    maxLength: 16,
    choices: null,
    pattern: "[A-Za-z0-9]+",
  },
} as const;

export const stationWords = {
  retryDelayPolicy: { kind: "none" },
  reachability: "required",
  unreachableRationale: null,
} as const;

export const nothingChanged = {
  completed: [],
  remaining: [],
  uncertain: [],
  inventoryComplete: true,
} as const;

export function storageSettingStation<const Identity extends string>(
  commandIdentity: Identity,
) {
  return station(causes, {
    ...stationWords,
    commandIdentity,
    causeCode: "DOMAIN_HYPERFLOW_STORAGE_INVALID",
    trigger:
      "HYPERFLOW_CONFIG_HOME or HYPERFLOW_STATE_HOME is empty or relative.",
    repairAction:
      "Set HYPERFLOW_CONFIG_HOME and HYPERFLOW_STATE_HOME to absolute paths or unset them, then run this command again.",
    guidance: {
      next: {
        kind: "instruction",
        text: "Set HYPERFLOW_CONFIG_HOME and HYPERFLOW_STATE_HOME to absolute paths or unset them, then run this command again.",
      },
    },
    independentObservable: `${commandIdentity}:storage-invalid`,
  });
}

export function storageSettingResult<const Identity extends string>(
  commandIdentity: Identity,
  problem: StorageSettingOutcome,
) {
  return [
    {
      commandIdentity,
      causeCode: "DOMAIN_HYPERFLOW_STORAGE_INVALID" as const,
    },
    { message: problem.reason, data: null, effects: nothingChanged },
  ] as const;
}
