import { programDetails } from "agent-cli-kernel/addons/programs";
import type {
  ParsedPath,
  ProgramRequest,
  ProgramResult,
} from "agent-cli-kernel";
import type { ProgramRun } from "./real-app-windows.ts";
import { millisecondsFrom } from "./rules.ts";
import type {
  Clock,
  Milliseconds,
  ProgramName,
  ProgramOutcome,
} from "./rules.ts";
import type { PressRecord } from "../shared/press-record.ts";

export type { Clock } from "./rules.ts";

export type ProgramSetup = {
  readonly paths: Readonly<Record<ProgramName, ParsedPath>>;
  readonly timeoutMilliseconds: Milliseconds;
};

export type StartProgram = (request: ProgramRequest) => Promise<ProgramResult>;

const outputLimitBytes = 65_536;
const shutdownMilliseconds = 500;

export function runProgramWith(
  start: StartProgram,
  setup: ProgramSetup,
  stopped: () => boolean,
  record: PressRecord,
  clock: Clock = Date.now,
): ProgramRun {
  return async (
    tool,
    args,
    timeoutMilliseconds = setup.timeoutMilliseconds,
  ) => {
    const began = clock();
    const result = await start({
      executable: setup.paths[tool],
      args,
      timeoutMilliseconds: timeoutMilliseconds.value,
      outputLimitBytes,
      shutdownMilliseconds,
    });
    const details = programDetails(result);
    const timedOut = details?.timedOut === true;
    const truncated =
      details !== undefined ? details.stdoutTruncated : result.outputTruncated;
    const elapsed = millisecondsFrom(Math.max(0, Math.round(clock() - began)));
    const outcome: ProgramOutcome = {
      observed:
        !stopped() &&
        result.exitCode !== null &&
        result.terminationConfirmed &&
        details !== undefined &&
        !timedOut,
      exitCode: result.exitCode,
      stdout: result.stdout,
      stderr: result.stderr,
      timedOut,
      truncated,
      durationMilliseconds: elapsed.ok ? elapsed.value.value : 0,
    };
    record.program(tool, args, outcome);
    return outcome;
  };
}
