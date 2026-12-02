import { join } from "node:path";
import { contractFor } from "agent-cli-kernel";
import { diagnosticsAddon } from "agent-cli-kernel/addons/diagnostics";
import { programsAddon } from "agent-cli-kernel/addons/programs";
import { stateAddon } from "agent-cli-kernel/addons/state";
import { causes } from "./causes.ts";
import type { ProgramSetup } from "./program-runner.ts";
import type { SlotMapFolders } from "./slot-map-file.ts";
import { slotFocus } from "./slot-focus.ts";
import { slotList } from "./slot-list.ts";
import { slotPending } from "./slot-pending.ts";
import { pressList } from "./press-list.ts";
import { slotPlan } from "./slot-plan.ts";

export type HyperflowFolders = SlotMapFolders & {
  readonly stateHome: string;
  readonly osascript: string | undefined;
  readonly open: string | undefined;
  readonly programTimeoutMilliseconds: number;
  readonly environment: Readonly<Record<string, string | undefined>>;
};

export function hyperflowCli(folders: HyperflowFolders) {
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
  const contract = contractFor({
    cli: "hyperflow",
    commands: [
      slotFocus(
        folders,
        programs,
        state,
        join(folders.stateHome, "hyperflow", "profile-cycle"),
      ),
      slotPlan(folders, programs),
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
