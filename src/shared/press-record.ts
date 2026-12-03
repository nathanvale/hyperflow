import type { DiagnosticsCapability, JsonValue } from "agent-cli-kernel";
import type { LegacyPathRecord } from "../storage/rules.ts";
import { problemWith } from "../window-system/rules.ts";
import type { ProgramName, ProgramOutcome } from "../window-system/rules.ts";

export function legacyPathRecord(
  diagnostics: DiagnosticsCapability,
): LegacyPathRecord {
  const seen = new Set<string>();
  return (newPath, oldPath) => {
    const key = `${newPath}\0${oldPath}`;
    if (seen.has(key)) return;
    seen.add(key);
    diagnostics.record("storage.legacy-path", { newPath, oldPath }, "warning");
  };
}

export type PressRecord = {
  readonly event: (name: string, facts: JsonValue) => void;
  readonly start: (command: string, slot: string) => void;
  readonly result: (causeCode: string, message: string) => void;
  readonly program: (
    tool: ProgramName,
    args: readonly string[],
    outcome: ProgramOutcome,
  ) => void;
};

const argumentCharacters = 120;
const stderrCharacters = 1_000;
const stdoutCharacters = 600;

export function pressRecord(diagnostics: DiagnosticsCapability): PressRecord {
  const began = Date.now();
  return {
    event: (name, facts) => diagnostics.record(name, facts),
    start: (command, slot) =>
      diagnostics.record("press.start", { command, slot }),
    result: (causeCode, message) =>
      diagnostics.record("press.result", {
        causeCode,
        message,
        durationMilliseconds: Date.now() - began,
      }),
    program: (tool, args, outcome) => {
      const failure = problemWith(outcome);
      diagnostics.record(
        "press.program",
        {
          program: tool,
          arguments: args.map((item) => item.slice(0, argumentCharacters)),
          exitCode: outcome.exitCode,
          timedOut: outcome.timedOut,
          observed: outcome.observed,
          durationMilliseconds: outcome.durationMilliseconds,
          stdout: outcome.stdout.trim().slice(0, stdoutCharacters),
          stderr: outcome.stderr.trim().slice(0, stderrCharacters),
          failure: failure ?? null,
        },
        failure === undefined ? "info" : "warning",
      );
    },
  };
}
