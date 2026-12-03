import { programDetails } from "agent-cli-kernel/addons/programs";
import type {
  ParsedPath,
  ProgramRequest,
  ProgramResult,
} from "agent-cli-kernel";
import type { ProgramRun } from "./real-app-windows.ts";
import type { ProgramName, ProgramOutcome } from "./rules.ts";
import type { PressRecord } from "../shared/press-record.ts";

export type ProgramSetup = {
  readonly paths: Readonly<Record<ProgramName, ParsedPath>>;
  readonly timeoutMilliseconds: number;
};

export type StartProgram = (request: ProgramRequest) => Promise<ProgramResult>;

const outputLimitBytes = 4_096;
const shutdownMilliseconds = 500;

export function runProgramWith(
  start: StartProgram,
  setup: ProgramSetup,
  stopped: () => boolean,
  record: PressRecord,
): ProgramRun {
  return async (tool, args) => {
    const began = Date.now();
    const result = await start({
      executable: setup.paths[tool],
      args,
      timeoutMilliseconds: setup.timeoutMilliseconds,
      outputLimitBytes,
      shutdownMilliseconds,
    });
    const details = programDetails(result);
    const timedOut = details?.timedOut === true;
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
      durationMilliseconds: Date.now() - began,
    };
    record.program(tool, args, outcome);
    return outcome;
  };
}
