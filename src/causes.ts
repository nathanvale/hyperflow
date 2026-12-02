import { commonCauses } from "agent-cli-kernel";
import type { CauseTable } from "agent-cli-kernel";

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
  DOMAIN_HYPERFLOW_FRONTMOST_UNREADABLE: refusedWithNext,
  DOMAIN_HYPERFLOW_SLOT_HELD: refusedWithHandoff,
  DOMAIN_HYPERFLOW_SLOT_UNRESOLVED: refusedWithHandoff,
  DOMAIN_HYPERFLOW_SLOT_UNAVAILABLE: refusedWithHandoff,
  DOMAIN_HYPERFLOW_SLOT_NOT_FOCUSED: {
    ...refusedWithHandoff,
    outcome: "failed",
    transactionState: "completed",
  },
  DOMAIN_HYPERFLOW_CHROME_PROFILES_UNREADABLE: {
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
