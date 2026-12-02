import { appController } from "./app-controller.ts";
import { runProgramWith } from "./program-runner.ts";
import type { ProgramSetup, StartProgram } from "./program-runner.ts";
import { planFocus } from "./rules.ts";
import type { FocusStep, Slot, SlotMap } from "./rules.ts";
import { readSlotMap } from "./slot-map-file.ts";
import type { SlotMapFolders } from "./slot-map-file.ts";

export type SlotFound =
  | {
      readonly ok: true;
      readonly slot: Slot;
      readonly map: SlotMap;
      readonly source: string;
    }
  | {
      readonly ok: false;
      readonly causeCode:
        | "DOMAIN_HYPERFLOW_CONFIG_UNUSABLE"
        | "DOMAIN_HYPERFLOW_UNKNOWN_SLOT";
      readonly message: string;
    };

export async function readSlot(
  folders: SlotMapFolders,
  id: string,
): Promise<SlotFound> {
  const loaded = await readSlotMap(folders);
  if (!loaded.ok)
    return {
      ok: false,
      causeCode: "DOMAIN_HYPERFLOW_CONFIG_UNUSABLE",
      message: `${loaded.problem} (${loaded.source})`,
    };
  const slot = loaded.map.slots.get(id);
  if (slot === undefined)
    return {
      ok: false,
      causeCode: "DOMAIN_HYPERFLOW_UNKNOWN_SLOT",
      message: `No slot named ${id} in ${loaded.source}.`,
    };
  return { ok: true, slot, map: loaded.map, source: loaded.source };
}

export type SlotPlan =
  | {
      readonly ok: true;
      readonly slot: Slot;
      readonly frontmost: string;
      readonly steps: readonly FocusStep[];
    }
  | {
      readonly ok: false;
      readonly causeCode: "DOMAIN_HYPERFLOW_FRONTMOST_UNREADABLE";
      readonly message: string;
    };

export async function planSlot(
  found: Extract<SlotFound, { readonly ok: true }>,
  inspect: StartProgram,
  setup: () => ProgramSetup,
  stopped: () => boolean,
): Promise<SlotPlan> {
  const frontmost = await appController(
    runProgramWith(inspect, setup(), stopped),
  ).frontmostProcess();
  if (frontmost === undefined)
    return {
      ok: false,
      causeCode: "DOMAIN_HYPERFLOW_FRONTMOST_UNREADABLE",
      message:
        "The frontmost app could not be read. Allow Automation for System Events.",
    };
  return {
    ok: true,
    slot: found.slot,
    frontmost,
    steps: planFocus(found.slot.apps, frontmost, found.map.processNames),
  };
}
