import { macAppController } from "./app-controller.ts";
import { runnerThrough } from "./program-runner.ts";
import type { ProgramSetup, StartProgram } from "./program-runner.ts";
import { planFocus } from "./rules.ts";
import type { FocusStep, Slot, SlotMap } from "./rules.ts";
import { loadSlotMap } from "./slot-config-store.ts";
import type { SlotConfigPlace } from "./slot-config-store.ts";

export type SlotLookup =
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

async function lookUpSlot(
  place: SlotConfigPlace,
  id: string,
): Promise<SlotLookup> {
  const loaded = await loadSlotMap(place);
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
      readonly frontmost: string | undefined;
      readonly steps: readonly FocusStep[];
    }
  | Extract<SlotLookup, { readonly ok: false }>;

export async function planSlot(
  place: SlotConfigPlace,
  id: string,
  inspect: StartProgram,
  setup: ProgramSetup,
  stopped: () => boolean,
): Promise<SlotPlan> {
  const found = await lookUpSlot(place, id);
  if (!found.ok) return found;
  const frontmost = await macAppController(
    runnerThrough(inspect, setup, stopped),
  ).frontmostProcess();
  return {
    ok: true,
    slot: found.slot,
    frontmost,
    steps: planFocus(found.slot.apps, frontmost, found.map.processNames),
  };
}
