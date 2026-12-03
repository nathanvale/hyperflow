import { realAppWindows } from "./real-app-windows.ts";
import type {
  AccessibilityPermission,
  FocusStepResult,
  FrontmostApp,
  ProgramRun,
} from "./real-app-windows.ts";
import { chromeController } from "./chrome-controller.ts";
import type { ChromeController } from "./chrome-controller.ts";
import { chromeGroupingProvider } from "./chrome-grouping-provider.ts";
import { runProgramWith } from "./program-runner.ts";
import type { ProgramSetup, StartProgram } from "./program-runner.ts";
import { chromeGroupingProviderName } from "../grouping-provider/rules.ts";
import type { GroupingProvider } from "../grouping-provider/rules.ts";
import type { PressRecord } from "../shared/press-record.ts";
import type { WindowSystemStep } from "../slot/rules.ts";

export type WindowSystem = {
  readonly frontmost: () => Promise<FrontmostApp>;
  readonly perform: (step: WindowSystemStep) => Promise<FocusStepResult>;
  readonly accessibility: () => Promise<AccessibilityPermission>;
  readonly chrome: ChromeController;
  readonly groupingProviders: ReadonlyMap<string, GroupingProvider>;
};

export type PressWindowSystem = (
  start: StartProgram,
  stopped: () => boolean,
  record: PressRecord,
) => WindowSystem;

export function realWindowSystem(run: ProgramRun): WindowSystem {
  const app = realAppWindows(run);
  const chrome = chromeController(run);
  return {
    frontmost: () => app.frontmostProcess(),
    perform: (step) => app.perform(step),
    accessibility: () => app.accessibility(),
    chrome,
    groupingProviders: new Map([
      [chromeGroupingProviderName, chromeGroupingProvider(chrome)],
    ]),
  };
}

export function realPressWindowSystem(
  programs: () => ProgramSetup,
): PressWindowSystem {
  return (start, stopped, record) =>
    realWindowSystem(runProgramWith(start, programs(), stopped, record));
}
