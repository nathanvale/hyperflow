import { join } from "node:path";
import { contractFor } from "agent-cli-kernel";
import { programsAddon } from "agent-cli-kernel/addons/programs";
import { stateAddon } from "agent-cli-kernel/addons/state";
import { causes } from "./causes.ts";
import type { ProgramSetup } from "./program-runner.ts";
import type { SlotConfigPlace } from "./slot-config-store.ts";
import { slotFocus } from "./slot-focus.ts";
import { slotList } from "./slot-list.ts";
import { slotPending } from "./slot-pending.ts";
import { slotPlan } from "./slot-plan.ts";

export type HyperflowPlace = SlotConfigPlace & {
  readonly stateHome: string;
  readonly osascript: string;
  readonly open: string;
  readonly programTimeoutMilliseconds: number;
};

export function hyperflowCli(place: HyperflowPlace) {
  const state = stateAddon({
    root: join(place.stateHome, "hyperflow"),
    report: "hyperflow.slot-pending",
  });
  const programs = (): ProgramSetup => programSetup;
  const contract = contractFor({
    cli: "hyperflow",
    commands: [
      slotFocus(place, programs, state),
      slotPlan(place, programs),
      slotList(place),
      slotPending(state),
    ],
    causes,
    state: state.descriptor,
    installedAddons: ["state", "programs"],
  });
  const programSetup: ProgramSetup = {
    paths: {
      osascript: contract.boundary.path(place.osascript),
      open: contract.boundary.path(place.open),
    },
    timeoutMilliseconds: place.programTimeoutMilliseconds,
  };
  return {
    contract,
    setup: {
      addons: { programs: programsAddon() },
      emergencyRecord: state.emergencyRecord,
    },
  };
}
