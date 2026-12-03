import { contractFor } from "agent-cli-kernel";
import { diagnosticsAddon } from "agent-cli-kernel/addons/diagnostics";
import { programsAddon } from "agent-cli-kernel/addons/programs";
import { stateAddon } from "agent-cli-kernel/addons/state";
import { causes } from "./commands/causes.ts";
import { pressList } from "./commands/press-list.ts";
import { slotFocus } from "./commands/slot-focus.ts";
import { slotList } from "./commands/slot-list.ts";
import { slotPending } from "./commands/slot-pending.ts";
import { slotPlan } from "./commands/slot-plan.ts";
import { readStorage } from "./commands/storage.ts";
import type { SlotMapFolders } from "./slot/slot-map-file.ts";
import { storagePathsFrom } from "./storage/rules.ts";
import type { ProgramSetup } from "./window-system/program-runner.ts";
import { realPressWindowSystem } from "./window-system/window-system.ts";
import type { PressWindowSystem } from "./window-system/window-system.ts";

export type HyperflowFolders = {
  readonly configHome: string;
  readonly stateHome: string;
  readonly home: string | undefined;
  readonly groupingProviders?: ReadonlyMap<string, string>;
  readonly osascript: string | undefined;
  readonly open: string | undefined;
  readonly programTimeoutMilliseconds: number;
  readonly environment: Readonly<Record<string, string | undefined>>;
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
    return {
      paths: {
        osascript: contract.boundary.path(folders.osascript),
        open: contract.boundary.path(folders.open),
      },
      timeoutMilliseconds: folders.programTimeoutMilliseconds,
    };
  };
  const windowSystem = windowSystemFor ?? realPressWindowSystem(programs);
  const contract = contractFor({
    cli: "hyperflow",
    commands: [
      slotFocus(
        slotMapFolders,
        windowSystem,
        state,
        storage.profileCycle,
        storage.cycleMemory,
      ),
      slotPlan(slotMapFolders, windowSystem, storage.cycleMemory),
      slotList(slotMapFolders),
      slotPending(state),
      pressList(storage.pressRecords),
      readStorage(storage),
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
          environment: folders.environment,
        }),
      },
      emergencyRecord: state.emergencyRecord,
    },
  };
}
