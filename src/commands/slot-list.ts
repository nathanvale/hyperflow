import { command, station } from "agent-cli-kernel";
import {
  causes,
  noInput,
  nothingChanged,
  stationWords,
  storageSettingResult,
  storageSettingStation,
  succeededUnchanged,
} from "./causes.ts";
import type { StorageSettingOutcome } from "../storage/rules.ts";
import { legacyPathRecord } from "../shared/press-record.ts";
import { readSlotMap } from "../slot/slot-map-file.ts";
import type { SlotMapFolders } from "../slot/slot-map-file.ts";

const identity = "hyperflow.slot-list" as const;

export function slotList(
  folders: SlotMapFolders,
  storageProblem?: StorageSettingOutcome,
) {
  return command({
    identity,
    route: ["slot", "list"],
    summary: "List the slots in the slot map that this machine uses.",
    input: noInput,
    capabilities: { diagnostics: true },
    stations: [
      station(causes, {
        ...stationWords,
        commandIdentity: identity,
        causeCode: succeededUnchanged,
        trigger: "The slot map was read.",
        repairAction: null,
        guidance: { next: { kind: "done" } },
        independentObservable: "hyperflow.slot-list:listed",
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
        independentObservable: "hyperflow.slot-list:config-unusable",
      }),
      storageSettingStation(identity),
    ],
    run: async (_input, context) => {
      if (storageProblem !== undefined)
        return context.result(
          ...storageSettingResult(identity, storageProblem),
        );
      const loaded = await readSlotMap(
        folders,
        legacyPathRecord(context.diagnostics),
      );
      if (!loaded.ok)
        return context.result(
          {
            commandIdentity: identity,
            causeCode: "DOMAIN_HYPERFLOW_CONFIG_UNUSABLE",
          },
          {
            message: `${loaded.problem} (${loaded.source})`,
            data: null,
            effects: nothingChanged,
          },
        );
      const slots = [...loaded.map.slots].map(([slot, entry]) => ({
        slot,
        apps: [...entry.apps],
        description: entry.description,
      }));
      return context.result(
        { commandIdentity: identity, causeCode: succeededUnchanged },
        {
          message: `${String(slots.length)} slots in ${loaded.source}.`,
          data: { source: loaded.source, slots },
          effects: nothingChanged,
        },
      );
    },
  });
}
