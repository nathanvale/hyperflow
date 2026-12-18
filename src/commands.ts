import { resolve } from "node:path";
import { contractFor } from "agent-cli-kernel";
import { diagnosticsAddon } from "agent-cli-kernel/addons/diagnostics";
import { programsAddon } from "agent-cli-kernel/addons/programs";
import { stateAddon } from "agent-cli-kernel/addons/state";
import { causes } from "./commands/causes.ts";
import { pressList } from "./commands/press-list.ts";
import { setupCommand } from "./commands/setup.ts";
import { slotFocus } from "./commands/slot-focus.ts";
import { slotList } from "./commands/slot-list.ts";
import { slotPending } from "./commands/slot-pending.ts";
import { slotPlan } from "./commands/slot-plan.ts";
import { slotStats } from "./commands/slot-stats.ts";
import { readStorage } from "./commands/storage.ts";
import type { SlotMapFolders } from "./slot/slot-map-file.ts";
import { storagePathsFrom } from "./storage/rules.ts";
import type { StorageSettingOutcome } from "./storage/rules.ts";
import { runProgramWith } from "./window-system/program-runner.ts";
import type { ProgramSetup } from "./window-system/program-runner.ts";
import { millisecondsFrom } from "./window-system/rules.ts";
import type { Clock } from "./window-system/rules.ts";
import { realWindowSystem } from "./window-system/window-system.ts";
import type { PressWindowSystem } from "./window-system/window-system.ts";

const defaultRaycastScripts = resolve(import.meta.dir, "../raycast");

type HyperflowFolders = {
  readonly configHome: string;
  readonly stateHome: string;
  readonly home: string | undefined;
  readonly groupingProviders?: ReadonlyMap<string, string>;
  readonly osascript: string | undefined;
  readonly open: string | undefined;
  readonly programTimeoutMilliseconds: number;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly raycastScripts?: string;
  readonly storageProblem?: StorageSettingOutcome;
  readonly clock?: Clock;
};

export function hyperflowCli(
  folders: HyperflowFolders,
  windowSystemFor?: PressWindowSystem,
) {
  const storage = storagePathsFrom(folders);
  const slotMapFolders: SlotMapFolders = {
    config: storage.config,
    workProfileSelector: storage.workProfileSelector,
    ...(folders.groupingProviders === undefined
      ? {}
      : { groupingProviders: folders.groupingProviders }),
  };
  const state = stateAddon({
    root: storage.state.current,
    report: "hyperflow.slot-pending",
  });
  const programs = (): ProgramSetup => {
    if (folders.osascript === undefined || folders.open === undefined)
      throw new Error("osascript and open must be on PATH.");
    const timeout = millisecondsFrom(folders.programTimeoutMilliseconds);
    if (!timeout.ok) throw new Error(timeout.reason);
    return {
      paths: {
        osascript: contract.boundary.path(folders.osascript),
        open: contract.boundary.path(folders.open),
      },
      timeoutMilliseconds: timeout.value,
    };
  };
  const windowSystem: PressWindowSystem =
    windowSystemFor ??
    ((start, stopped, record) =>
      realWindowSystem(runProgramWith(start, programs(), stopped, record)));
  const diagnosticsEnvironment = {
    ...folders.environment,
    XDG_STATE_HOME: storage.stateHome,
  };
  const contract = contractFor({
    cli: "hyperflow",
    commands: [
      setupCommand(
        storage,
        slotMapFolders,
        windowSystem,
        state,
        folders.raycastScripts ?? defaultRaycastScripts,
        folders.storageProblem,
      ),
      slotFocus(
        slotMapFolders,
        windowSystem,
        state,
        storage.profileCycle,
        storage.cycleMemory,
        storage.pressUsage,
        folders.clock ?? Date.now,
        folders.storageProblem,
      ),
      slotPlan(
        slotMapFolders,
        windowSystem,
        storage.cycleMemory,
        folders.storageProblem,
      ),
      slotList(slotMapFolders, folders.storageProblem),
      slotPending(state, folders.storageProblem),
      slotStats(
        storage.pressUsage,
        folders.clock ?? Date.now,
        folders.storageProblem,
      ),
      pressList(storage.pressRecords, folders.storageProblem),
      readStorage(storage, folders.storageProblem),
    ],
    causes,
    state: state.descriptor,
    installedAddons: ["state", "programs", "diagnostics"],
  });
  return {
    contract,
    setup: {
      addons: {
        programs: programsAddon(),
        diagnostics: diagnosticsAddon({
          cli: "hyperflow",
          environment: diagnosticsEnvironment,
        }),
      },
      emergencyRecord: state.emergencyRecord,
    },
  };
}
