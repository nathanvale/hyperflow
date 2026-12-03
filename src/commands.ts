import { join } from "node:path";
import { contractFor } from "agent-cli-kernel";
import { diagnosticsAddon } from "agent-cli-kernel/addons/diagnostics";
import { programsAddon } from "agent-cli-kernel/addons/programs";
import { stateAddon } from "agent-cli-kernel/addons/state";
import { causes } from "./commands/causes.ts";
import type { ProgramSetup } from "./window-system/program-runner.ts";
import type { SlotMapFolders } from "./slot/slot-map-file.ts";
import { realPressWindowSystem } from "./window-system/window-system.ts";
import type { PressWindowSystem } from "./window-system/window-system.ts";
import { slotFocus } from "./commands/slot-focus.ts";
import { slotList } from "./commands/slot-list.ts";
import { slotPending } from "./commands/slot-pending.ts";
import { pressList } from "./commands/press-list.ts";
import { slotPlan } from "./commands/slot-plan.ts";

export type HyperflowFolders = SlotMapFolders & {
  readonly stateHome: string;
  readonly osascript: string | undefined;
  readonly open: string | undefined;
  readonly programTimeoutMilliseconds: number;
  readonly environment: Readonly<Record<string, string | undefined>>;
};

export function hyperflowCli(
  folders: HyperflowFolders,
  windowSystemFor?: PressWindowSystem,
) {
  const state = stateAddon({
    root: join(folders.stateHome, "hyperflow"),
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
        folders,
        windowSystem,
        state,
        join(folders.stateHome, "hyperflow", "profile-cycle"),
        join(folders.stateHome, "hyperflow", "cycle-memory"),
      ),
      slotPlan(
        folders,
        windowSystem,
        join(folders.stateHome, "hyperflow", "cycle-memory"),
      ),
      slotList(folders),
      slotPending(state),
      pressList(folders.stateHome),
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
