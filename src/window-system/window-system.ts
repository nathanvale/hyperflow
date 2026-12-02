import { realAppWindows } from "./real-app-windows.ts";
import type {
  FocusStepResult,
  FrontmostApp,
  ProgramRun,
} from "./real-app-windows.ts";
import { chromeController } from "./chrome-controller.ts";
import type { ChromeController } from "./chrome-controller.ts";
import { runProgramWith } from "./program-runner.ts";
import type { ProgramSetup, StartProgram } from "./program-runner.ts";
import type { PressRecord } from "../shared/press-record.ts";
import type { WindowSystemStep } from "../slot/rules.ts";

export type WindowSystem = {
  readonly frontmost: () => Promise<FrontmostApp>;
  readonly perform: (step: WindowSystemStep) => Promise<FocusStepResult>;
  readonly chrome: ChromeController;
};

export type PressWindowSystem = (
  start: StartProgram,
  stopped: () => boolean,
  record: PressRecord,
) => WindowSystem;

export function realWindowSystem(run: ProgramRun): WindowSystem {
  const app = realAppWindows(run);
  return {
    frontmost: () => app.frontmostProcess(),
    perform: (step) => app.perform(step),
    chrome: chromeController(run),
  };
}

export function realPressWindowSystem(
  programs: () => ProgramSetup,
): PressWindowSystem {
  return (start, stopped, record) =>
    realWindowSystem(runProgramWith(start, programs(), stopped, record));
}
