export type Clock = () => number;

export type Milliseconds = {
  readonly kind: "milliseconds";
  readonly value: number;
};

export type WindowNumber = {
  readonly kind: "window-number";
  readonly value: string;
};

export type ReadResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: string };

export function millisecondsFrom(value: number): ReadResult<Milliseconds> {
  if (!Number.isInteger(value) || value < 0)
    return { ok: false, reason: "Invalid milliseconds." };
  return { ok: true, value: { kind: "milliseconds", value } };
}

export function windowNumberFrom(value: unknown): ReadResult<WindowNumber> {
  if (typeof value !== "string" || value.length === 0)
    return { ok: false, reason: "Invalid window number." };
  return { ok: true, value: { kind: "window-number", value } };
}

export type ProgramName = "osascript" | "open";

export type ProgramOutcome = {
  readonly observed: boolean;
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
  readonly truncated?: boolean;
  readonly durationMilliseconds: number;
};

export type FrontmostWindow = {
  readonly name: string;
  readonly window: string | null;
  readonly number?: string | null;
};

export type WindowCycleOutcome = {
  readonly app: string | null;
  readonly windows: number;
  readonly raised: string | null;
  readonly before: string | null;
  readonly after: string | null;
  readonly landedNumber?: string | null;
  readonly modifiers: readonly string[];
};

const reasonBytes = 240;

export function problemWith(outcome: ProgramOutcome): string | undefined {
  if (outcome.timedOut)
    return `no answer within ${String(outcome.durationMilliseconds)} ms; a permission prompt may be waiting`;
  if (!outcome.observed) return "the program was not seen to stop";
  if (outcome.truncated === true)
    return "the program output exceeded the byte cap";
  if (outcome.exitCode === 0) return undefined;
  const detail = outcome.stderr.trim().slice(0, reasonBytes);
  return detail.length > 0
    ? `exit ${String(outcome.exitCode)}: ${detail}`
    : `exit ${String(outcome.exitCode)}`;
}
