import type { commonCauses } from "agent-cli-kernel";
import type { FocusStep } from "../slot/rules.ts";
import { millisecondsFrom } from "../window-system/rules.ts";
import type { Milliseconds, ReadResult } from "../window-system/rules.ts";

export type EpochMilliseconds = {
  readonly kind: "epoch-milliseconds";
  readonly value: number;
};

export function epochMillisecondsFrom(
  value: number,
): ReadResult<EpochMilliseconds> {
  if (!Number.isInteger(value) || value < 0)
    return { ok: false, reason: "Invalid epoch milliseconds." };
  return { ok: true, value: { kind: "epoch-milliseconds", value } };
}

type PlanKind = "go" | "cycle" | "keep" | "profile";

type PressUsageKind = PlanKind | "unplanned";

type PreviousPress =
  | { readonly kind: "none" }
  | {
      readonly kind: "previous";
      readonly slot: string;
      readonly gapMilliseconds: Milliseconds;
    };

type PressUsageBase = {
  readonly time: string;
  readonly timeMilliseconds: EpochMilliseconds;
  readonly slot: string;
  readonly durationMilliseconds: Milliseconds;
  readonly causeCode: string;
  readonly previous: PreviousPress;
};

export type PressUsage =
  | (PressUsageBase & { readonly kind: "go" })
  | (PressUsageBase & { readonly kind: "cycle" })
  | (PressUsageBase & { readonly kind: "keep" })
  | (PressUsageBase & { readonly kind: "profile" })
  | (PressUsageBase & { readonly kind: "unplanned" });

type StatsBucket = {
  readonly count: number;
  readonly medianDurationMilliseconds: number | null;
  readonly p90DurationMilliseconds: number | null;
  readonly sameSlotRepeatCount: number;
  readonly sameSlotRepeatRate: number;
  readonly leaveSlotCount: number;
  readonly leaveSlotRate: number;
  readonly nonSuccessCount: number;
  readonly nonSuccessByCause: Readonly<Record<string, number>>;
};

type PeriodStats = {
  readonly total: StatsBucket;
  readonly bySlot: Readonly<Record<string, StatsBucket>>;
  readonly byKind: Readonly<Record<string, StatsBucket>>;
};

type CompareDelta = {
  readonly count: number;
  readonly medianDurationMilliseconds: number | null;
  readonly p90DurationMilliseconds: number | null;
  readonly sameSlotRepeatRate: number;
  readonly leaveSlotRate: number;
  readonly nonSuccessCount: number;
};

const sameSlotRepeatWindowMilliseconds = 3_000;
const leaveSlotWindowMilliseconds = 2_000;
const successCauseCode =
  "SUCCESS_COMPLETED" satisfies keyof typeof commonCauses;

const dateOnlyPattern = /^(\d{4})-(\d{2})-(\d{2})$/u;
const isoTimestampPattern =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(?:Z|([+-])(\d{2}):(\d{2}))$/u;

export function planKindFrom(steps: readonly FocusStep[]): PressUsageKind {
  if (steps.length === 0) return "unplanned";
  if (steps.some((step) => step.kind === "cycle-profiles")) return "profile";
  if (steps.some((step) => step.kind === "cycle-windows")) return "cycle";
  if (steps.some((step) => step.kind === "keep-window")) return "keep";
  return "go";
}

export function pressUsageLineFrom(summary: PressUsage): string {
  const previousGapMilliseconds =
    summary.previous.kind === "previous"
      ? summary.previous.gapMilliseconds.value
      : null;
  const previousSlot =
    summary.previous.kind === "previous" ? summary.previous.slot : null;
  return JSON.stringify({
    time: summary.time,
    slot: summary.slot,
    kind: summary.kind,
    durationMilliseconds: summary.durationMilliseconds.value,
    causeCode: summary.causeCode,
    previousGapMilliseconds,
    previousSlot,
  });
}

function fieldOf(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? Reflect.get(value, key)
    : undefined;
}

function parseKind(value: unknown): PressUsageKind | undefined {
  if (
    value === "go" ||
    value === "cycle" ||
    value === "keep" ||
    value === "profile" ||
    value === "unplanned"
  )
    return value;
  return undefined;
}

function parsePrevious(raw: unknown): ReadResult<PreviousPress> {
  const rawGap = fieldOf(raw, "previousGapMilliseconds");
  const rawSlot = fieldOf(raw, "previousSlot");
  if (rawGap === null && rawSlot === null)
    return { ok: true, value: { kind: "none" } };
  if (
    typeof rawGap !== "number" ||
    typeof rawSlot !== "string" ||
    rawSlot.length === 0
  )
    return { ok: false, reason: "Invalid previous press fields." };
  const gap = millisecondsFrom(rawGap);
  if (!gap.ok) return gap;
  return {
    ok: true,
    value: { kind: "previous", slot: rawSlot, gapMilliseconds: gap.value },
  };
}

function previousFrom(
  latest: PressUsage | undefined,
  startedAt: EpochMilliseconds,
): PreviousPress {
  if (latest === undefined) return { kind: "none" };
  const gap = millisecondsFrom(startedAt.value - latest.timeMilliseconds.value);
  if (!gap.ok) return { kind: "none" };
  return {
    kind: "previous",
    slot: latest.slot,
    gapMilliseconds: gap.value,
  };
}

function usageWithKind(kind: PressUsageKind, base: PressUsageBase): PressUsage {
  switch (kind) {
    case "go":
      return { ...base, kind: "go" };
    case "cycle":
      return { ...base, kind: "cycle" };
    case "keep":
      return { ...base, kind: "keep" };
    case "profile":
      return { ...base, kind: "profile" };
    case "unplanned":
      return { ...base, kind: "unplanned" };
  }
}

export function pressUsageFrom(
  kind: PressUsageKind,
  input: {
    readonly time: string;
    readonly timeMilliseconds: EpochMilliseconds;
    readonly slot: string;
    readonly durationMilliseconds: Milliseconds;
    readonly causeCode: string;
    readonly latest: PressUsage | undefined;
  },
): PressUsage {
  return usageWithKind(kind, {
    time: input.time,
    timeMilliseconds: input.timeMilliseconds,
    slot: input.slot,
    durationMilliseconds: input.durationMilliseconds,
    causeCode: input.causeCode,
    previous: previousFrom(input.latest, input.timeMilliseconds),
  });
}

export function readPressUsageLine(line: string): ReadResult<PressUsage> {
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return { ok: false, reason: "Line is not valid JSON." };
  }
  const time = fieldOf(raw, "time");
  const slot = fieldOf(raw, "slot");
  const kind = parseKind(fieldOf(raw, "kind"));
  const rawDuration = fieldOf(raw, "durationMilliseconds");
  const causeCode = fieldOf(raw, "causeCode");
  if (typeof time !== "string" || time.length === 0)
    return { ok: false, reason: "Missing press time." };
  const parsedTime = epochMillisecondsFrom(Date.parse(time));
  if (!parsedTime.ok) return parsedTime;
  if (typeof slot !== "string" || slot.length === 0)
    return { ok: false, reason: "Missing press slot." };
  if (kind === undefined) return { ok: false, reason: "Unknown plan kind." };
  if (typeof rawDuration !== "number")
    return { ok: false, reason: "Missing press duration." };
  const duration = millisecondsFrom(rawDuration);
  if (!duration.ok) return duration;
  if (typeof causeCode !== "string" || causeCode.length === 0)
    return { ok: false, reason: "Missing cause code." };
  const previous = parsePrevious(raw);
  if (!previous.ok) return previous;
  return {
    ok: true,
    value: usageWithKind(kind, {
      time,
      timeMilliseconds: parsedTime.value,
      slot,
      durationMilliseconds: duration.value,
      causeCode,
      previous: previous.value,
    }),
  };
}

function validCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

export function readEpochMilliseconds(
  raw: string,
): ReadResult<EpochMilliseconds> {
  const dateOnly = dateOnlyPattern.exec(raw);
  if (dateOnly !== null) {
    const year = Number(dateOnly[1]);
    const month = Number(dateOnly[2]);
    const day = Number(dateOnly[3]);
    if (!validCalendarDate(year, month, day))
      return { ok: false, reason: `Invalid calendar date "${raw}".` };
    return epochMillisecondsFrom(Date.UTC(year, month - 1, day));
  }
  const iso = isoTimestampPattern.exec(raw);
  if (iso === null)
    return {
      ok: false,
      reason: `Expected an ISO date (YYYY-MM-DD) or timestamp with timezone, got "${raw}".`,
    };
  const year = Number(iso[1]);
  const month = Number(iso[2]);
  const day = Number(iso[3]);
  const hour = Number(iso[4]);
  const minute = Number(iso[5]);
  const second = Number(iso[6]);
  if (
    !validCalendarDate(year, month, day) ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  )
    return { ok: false, reason: `Invalid ISO timestamp "${raw}".` };
  return epochMillisecondsFrom(Date.parse(raw));
}

type AnnotatedPress = {
  readonly press: PressUsage;
  readonly sameSlotRepeat: boolean;
  readonly leftForOtherSlot: boolean;
};

function annotatePresses(
  records: readonly PressUsage[],
): readonly AnnotatedPress[] {
  const ordered = [...records].sort(
    (a, b) => a.timeMilliseconds.value - b.timeMilliseconds.value,
  );
  return ordered.map((press, index) => {
    const sameSlotRepeat =
      press.previous.kind === "previous" &&
      press.previous.slot === press.slot &&
      press.previous.gapMilliseconds.value <= sameSlotRepeatWindowMilliseconds;
    const next = ordered[index + 1];
    const leaveGap =
      next === undefined
        ? undefined
        : next.timeMilliseconds.value - press.timeMilliseconds.value;
    const leftForOtherSlot =
      next !== undefined &&
      next.slot !== press.slot &&
      leaveGap !== undefined &&
      leaveGap >= 0 &&
      leaveGap <= leaveSlotWindowMilliseconds;
    return { press, sameSlotRepeat, leftForOtherSlot };
  });
}

function medianOf(sorted: readonly number[]): number | null {
  if (sorted.length === 0) return null;
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle] ?? null;
  const low = sorted[middle - 1];
  const high = sorted[middle];
  return low === undefined || high === undefined ? null : (low + high) / 2;
}

function p90Of(sorted: readonly number[]): number | null {
  if (sorted.length === 0) return null;
  const index = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil(0.9 * sorted.length) - 1),
  );
  return sorted[index] ?? null;
}

function sortedCauseCounts(
  entries: ReadonlyMap<string, number>,
): Readonly<Record<string, number>> {
  const keys = [...entries.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return Object.fromEntries(keys.map((key) => [key, entries.get(key) ?? 0]));
}

function bucketOf(items: readonly AnnotatedPress[]): StatsBucket {
  const count = items.length;
  const durations = items
    .map((item) => item.press.durationMilliseconds.value)
    .sort((a, b) => a - b);
  let sameSlotRepeatCount = 0;
  let leaveSlotCount = 0;
  let nonSuccessCount = 0;
  const nonSuccess = new Map<string, number>();
  for (const item of items) {
    if (item.sameSlotRepeat) sameSlotRepeatCount += 1;
    if (item.leftForOtherSlot) leaveSlotCount += 1;
    if (item.press.causeCode !== successCauseCode) {
      nonSuccessCount += 1;
      nonSuccess.set(
        item.press.causeCode,
        (nonSuccess.get(item.press.causeCode) ?? 0) + 1,
      );
    }
  }
  return {
    count,
    medianDurationMilliseconds: medianOf(durations),
    p90DurationMilliseconds: p90Of(durations),
    sameSlotRepeatCount,
    sameSlotRepeatRate: count === 0 ? 0 : sameSlotRepeatCount / count,
    leaveSlotCount,
    leaveSlotRate: count === 0 ? 0 : leaveSlotCount / count,
    nonSuccessCount,
    nonSuccessByCause: sortedCauseCounts(nonSuccess),
  };
}

function groupBuckets(
  items: readonly AnnotatedPress[],
  keyOf: (press: PressUsage) => string,
): Readonly<Record<string, StatsBucket>> {
  const groups = new Map<string, AnnotatedPress[]>();
  for (const item of items) {
    const key = keyOf(item.press);
    const list = groups.get(key) ?? [];
    list.push(item);
    groups.set(key, list);
  }
  const keys = [...groups.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return Object.fromEntries(
    keys.map((key) => [key, bucketOf(groups.get(key) ?? [])]),
  );
}

export function slotStatsFrom(records: readonly PressUsage[]): PeriodStats {
  const annotated = annotatePresses(records);
  return {
    total: bucketOf(annotated),
    bySlot: groupBuckets(annotated, (press) => press.slot),
    byKind: groupBuckets(annotated, (press) => press.kind),
  };
}

function nullableDelta(
  before: number | null,
  after: number | null,
): number | null {
  return before === null || after === null ? null : after - before;
}

function comparePressUsage(
  beforeRecords: readonly PressUsage[],
  afterRecords: readonly PressUsage[],
): {
  readonly before: PeriodStats;
  readonly after: PeriodStats;
  readonly delta: CompareDelta;
} {
  const before = slotStatsFrom(beforeRecords);
  const after = slotStatsFrom(afterRecords);
  return {
    before,
    after,
    delta: {
      count: after.total.count - before.total.count,
      medianDurationMilliseconds: nullableDelta(
        before.total.medianDurationMilliseconds,
        after.total.medianDurationMilliseconds,
      ),
      p90DurationMilliseconds: nullableDelta(
        before.total.p90DurationMilliseconds,
        after.total.p90DurationMilliseconds,
      ),
      sameSlotRepeatRate:
        after.total.sameSlotRepeatRate - before.total.sameSlotRepeatRate,
      leaveSlotRate: after.total.leaveSlotRate - before.total.leaveSlotRate,
      nonSuccessCount:
        after.total.nonSuccessCount - before.total.nonSuccessCount,
    },
  };
}

function formatDurationText(value: number | null): string {
  return value === null ? "none" : `${String(value)} ms`;
}

function statsLine(stats: PeriodStats, sinceIso: string | null): string {
  if (stats.total.count === 0)
    return sinceIso === null
      ? "0 presses recorded."
      : `0 presses recorded since ${sinceIso}.`;
  return `${String(stats.total.count)} presses, median ${formatDurationText(stats.total.medianDurationMilliseconds)}, p90 ${formatDurationText(stats.total.p90DurationMilliseconds)}, ${String(stats.total.nonSuccessCount)} non-success.`;
}

function compareStatsLine(before: PeriodStats, after: PeriodStats): string {
  return `Before: ${String(before.total.count)} presses (median ${formatDurationText(before.total.medianDurationMilliseconds)}); after: ${String(after.total.count)} presses (median ${formatDurationText(after.total.medianDurationMilliseconds)}).`;
}

export function slotStatsResult(
  input:
    | {
        readonly kind: "stats";
        readonly records: readonly PressUsage[];
        readonly since: string | null;
      }
    | {
        readonly kind: "compare";
        readonly beforeTime: string;
        readonly afterTime: string;
        readonly beforeRecords: readonly PressUsage[];
        readonly afterRecords: readonly PressUsage[];
      },
) {
  if (input.kind === "compare") {
    const compared = comparePressUsage(input.beforeRecords, input.afterRecords);
    return {
      message: compareStatsLine(compared.before, compared.after),
      data: {
        mode: "compare" as const,
        beforeTime: input.beforeTime,
        afterTime: input.afterTime,
        before: compared.before,
        after: compared.after,
        delta: compared.delta,
      },
    };
  }
  const stats = slotStatsFrom(input.records);
  return {
    message: statsLine(stats, input.since),
    data: {
      mode: "stats" as const,
      since: input.since,
      total: stats.total,
      bySlot: stats.bySlot,
      byKind: stats.byKind,
    },
  };
}
