import type { DiagnosticsCapability } from "agent-cli-kernel";
import { legacyPathRecord, pressRecord } from "../shared/press-record.ts";
import { cycleMemoryWindow } from "../shared/cycle-memory.ts";
import type { LegacyPathRecord } from "../storage/rules.ts";
import { cycleMemoryChanged, planFocus } from "../slot/rules.ts";
import type { FocusStep, Slot, SlotMap } from "../slot/rules.ts";
import { readSlotMap } from "../slot/slot-map-file.ts";
import type { SlotMapFolders } from "../slot/slot-map-file.ts";
import type { PressSnapshot } from "../window-system/press-snapshot.ts";
import type { WindowSystem } from "../window-system/window-system.ts";

const chromeApp = "Google Chrome";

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

async function readSlot(
  folders: SlotMapFolders,
  id: string,
  onLegacy: LegacyPathRecord,
): Promise<SlotFound> {
  const loaded = await readSlotMap(folders, onLegacy);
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

export async function openPress(
  folders: SlotMapFolders,
  id: string,
  diagnostics: DiagnosticsCapability,
  identity: string,
) {
  const record = pressRecord(diagnostics);
  const onLegacy = legacyPathRecord(diagnostics);
  record.start(identity, id);
  return { record, onLegacy, found: await readSlot(folders, id, onLegacy) };
}

export type SlotPlan =
  | {
      readonly ok: true;
      readonly slot: Slot;
      readonly frontmost: string;
      readonly window: string | null;
      readonly windowNumber: string | null;
      readonly windowBounds: string | null;
      readonly modifiers: readonly string[];
      readonly steps: readonly FocusStep[];
      readonly snapshot: PressSnapshot;
    }
  | {
      readonly ok: false;
      readonly causeCode:
        | "DOMAIN_HYPERFLOW_CONFIG_UNUSABLE"
        | "DOMAIN_HYPERFLOW_UNKNOWN_SLOT"
        | "DOMAIN_HYPERFLOW_FRONTMOST_UNREADABLE";
      readonly message: string;
    };

export async function planSlot(
  found: SlotFound,
  windows: WindowSystem,
  landed?: string,
): Promise<SlotPlan> {
  if (!found.ok) return found;
  const reading = await windows.snapshot({
    includeChrome: found.slot.apps.includes(chromeApp),
  });
  if (!reading.ok)
    return {
      ok: false,
      causeCode: "DOMAIN_HYPERFLOW_FRONTMOST_UNREADABLE",
      message: `The frontmost app could not be read (${reading.reason}). Allow Automation for System Events to the app that runs HyperFlow.`,
    };
  const { frontmost } = reading.value;
  const windowNumber = frontmost.windowNumber?.value ?? null;
  return {
    ok: true,
    slot: found.slot,
    frontmost: frontmost.name,
    window: frontmost.window,
    windowNumber,
    windowBounds: frontmost.windowBounds,
    modifiers: frontmost.modifiers,
    snapshot: reading.value,
    steps: planFocus(
      found.slot.apps,
      frontmost.name,
      found.map.processNames,
      found.slot.grouping !== undefined,
      frontmost.window !== null &&
        frontmost.windowSubrole === "AXStandardWindow",
      cycleMemoryChanged(
        landed,
        cycleMemoryWindow(windowNumber, frontmost.window),
      ),
    ),
  };
}
