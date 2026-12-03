import { readCycleMemory } from "../shared/cycle-memory.ts";
import type { CycleMemoryPath } from "../shared/cycle-memory.ts";
import { command, station } from "agent-cli-kernel";
import {
  causes,
  noInput,
  nothingChanged,
  slotArgument,
  stationWords,
  storageSettingResult,
  storageSettingStation,
  succeededUnchanged,
} from "./causes.ts";
import type { StorageSettingOutcome } from "../storage/rules.ts";
import type { PressWindowSystem } from "../window-system/window-system.ts";
import type { SlotMapFolders } from "../slot/slot-map-file.ts";
import { openPress, planSlot } from "./plan-slot.ts";

const identity = "hyperflow.slot-plan" as const;

export function slotPlan(
  folders: SlotMapFolders,
  windowSystem: PressWindowSystem,
  memoryFolder: CycleMemoryPath,
  storageProblem?: StorageSettingOutcome,
) {
  return command({
    identity,
    route: ["slot", "plan"],
    summary: "Show what pressing a slot would do now, without doing it.",
    input: { ...noInput, arguments: [slotArgument] },
    capabilities: { programs: true, diagnostics: true },
    stations: [
      station(causes, {
        ...stationWords,
        commandIdentity: identity,
        causeCode: succeededUnchanged,
        trigger: "The slot is in the slot map and the plan was worked out.",
        repairAction: null,
        guidance: { next: { kind: "done" } },
        independentObservable: "hyperflow.slot-plan:planned",
      }),
      station(causes, {
        ...stationWords,
        commandIdentity: identity,
        causeCode: "DOMAIN_HYPERFLOW_UNKNOWN_SLOT",
        trigger: "The slot map has no slot with that name.",
        repairAction: "Use a slot that slot list returns.",
        guidance: {
          next: { kind: "command", command: "hyperflow.slot-list", args: [] },
        },
        independentObservable: "hyperflow.slot-plan:unknown-slot",
      }),
      station(causes, {
        ...stationWords,
        commandIdentity: identity,
        causeCode: "DOMAIN_HYPERFLOW_CONFIG_UNUSABLE",
        trigger: "The slot map file is missing or does not parse.",
        repairAction:
          "Create or repair workspaces.json under the hyperflow config folder.",
        guidance: {
          next: {
            kind: "instruction",
            text: "Repair the slot map file named in the message, then run this command again.",
          },
        },
        independentObservable: "hyperflow.slot-plan:config-unusable",
      }),
      station(causes, {
        ...stationWords,
        commandIdentity: identity,
        causeCode: "DOMAIN_HYPERFLOW_FRONTMOST_UNREADABLE",
        trigger: "System Events did not name the frontmost app.",
        repairAction:
          "Allow Automation for System Events to the app that runs HyperFlow, then run this command again.",
        guidance: {
          next: {
            kind: "instruction",
            text: "Allow Automation for System Events, then run this command again.",
          },
        },
        independentObservable: "hyperflow.slot-plan:frontmost-unreadable",
      }),
      storageSettingStation(identity),
    ],
    run: async (input, context) => {
      if (storageProblem !== undefined)
        return context.result(
          ...storageSettingResult(identity, storageProblem),
        );
      const { record, onLegacy, found } = await openPress(
        folders,
        input.slot,
        context.diagnostics,
        identity,
      );
      const planned = await planSlot(
        found,
        windowSystem(
          (request) => context.programs.inspect(request),
          () => context.signal.aborted,
          record,
        ),
        await readCycleMemory(memoryFolder, input.slot, onLegacy),
      );
      if (!planned.ok) {
        record.result(planned.causeCode, planned.message);
        return context.result(
          { commandIdentity: identity, causeCode: planned.causeCode },
          { message: planned.message, data: null, effects: nothingChanged },
        );
      }
      const message = `Slot ${input.slot} would run ${String(planned.steps.length)} steps.`;
      record.result(succeededUnchanged, message);
      return context.result(
        { commandIdentity: identity, causeCode: succeededUnchanged },
        {
          message,
          data: {
            slot: input.slot,
            apps: [...planned.slot.apps],
            frontmost: planned.frontmost,
            steps: planned.steps.map((step) =>
              step.kind === "activate" || step.kind === "reopen"
                ? `${step.kind} ${step.app}`
                : step.kind,
            ),
          },
          effects: nothingChanged,
        },
      );
    },
  });
}
