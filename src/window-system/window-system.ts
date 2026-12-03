import { realAppWindows } from "./real-app-windows.ts";
import type {
  AccessibilityPermission,
  FocusStepInput,
  FocusStepResult,
  FrontmostApp,
  ProgramRun,
} from "./real-app-windows.ts";
import { chromeController } from "./chrome-controller.ts";
import type { ChromeController } from "./chrome-controller.ts";
import { chromeGroupingProvider } from "./chrome-grouping-provider.ts";
import type {
  PressSnapshotInput,
  PressSnapshotResult,
} from "./press-snapshot.ts";
import { runProgramWith } from "./program-runner.ts";
import type { Clock, ProgramSetup, StartProgram } from "./program-runner.ts";
import { chromeGroupingProviderName } from "../grouping-provider/rules.ts";
import type { GroupingProvider } from "../grouping-provider/rules.ts";
import type { PressRecord } from "../shared/press-record.ts";
import type { WindowSystemStep } from "../slot/rules.ts";

export type WindowSystem = {
  readonly frontmost: () => Promise<FrontmostApp>;
  readonly snapshot: (
    options: PressSnapshotInput,
  ) => Promise<PressSnapshotResult>;
  readonly perform: (
    step: WindowSystemStep,
    options?: FocusStepInput,
  ) => Promise<FocusStepResult>;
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
    snapshot: (options) => app.snapshot(options),
    perform: (step, options) => app.perform(step, options),
    accessibility: () => app.accessibility(),
    chrome,
    groupingProviders: new Map([
      [chromeGroupingProviderName, chromeGroupingProvider(chrome)],
    ]),
  };
}

export function realPressWindowSystem(
  programs: () => ProgramSetup,
  clock?: Clock,
): PressWindowSystem {
  return (start, stopped, record) =>
    realWindowSystem(runProgramWith(start, programs(), stopped, record, clock));
}
