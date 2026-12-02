import { programDetails } from "agent-cli-kernel/addons/programs";
import type {
  ParsedPath,
  ProgramRequest,
  ProgramResult,
} from "agent-cli-kernel";
import type { ProgramRun, ProgramName } from "./app-controller.ts";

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
): ProgramRun {
  return async (tool, args) => {
    const result = await start({
      executable: setup.paths[tool],
      args,
      timeoutMilliseconds: setup.timeoutMilliseconds,
      outputLimitBytes,
      shutdownMilliseconds,
    });
    const details = programDetails(result);
    return {
      observed:
        !stopped() &&
        result.exitCode !== null &&
        result.terminationConfirmed &&
        details !== undefined &&
        !details.timedOut,
      exitCode: result.exitCode,
      stdout: result.stdout,
    };
  };
}
