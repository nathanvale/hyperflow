export type ProgramName = "osascript" | "open";

export type ProgramOutcome = {
  readonly observed: boolean;
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
  readonly durationMilliseconds: number;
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
  if (outcome.exitCode === 0) return undefined;
  const detail = outcome.stderr.trim().slice(0, reasonBytes);
  return detail.length > 0
    ? `exit ${String(outcome.exitCode)}: ${detail}`
    : `exit ${String(outcome.exitCode)}`;
}
