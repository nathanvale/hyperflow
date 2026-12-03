import { command, station } from "agent-cli-kernel";
import type { StoragePaths, StorageSettingOutcome } from "../storage/rules.ts";
import {
  causes,
  noInput,
  nothingChanged,
  stationWords,
  storageSettingResult,
  storageSettingStation,
  succeededUnchanged,
} from "./causes.ts";
import { storageList } from "./storage-list.ts";

const identity = "hyperflow.storage-show" as const;

export function readStorage(
  storage: StoragePaths,
  storageProblem?: StorageSettingOutcome,
) {
  return command({
    identity,
    route: ["storage", "show"],
    summary:
      "Show HyperFlow's config and state folders and whether each exists.",
    input: noInput,
    capabilities: {},
    stations: [
      station(causes, {
        ...stationWords,
        commandIdentity: identity,
        causeCode: succeededUnchanged,
        trigger: "Storage folders were inspected.",
        repairAction: null,
        guidance: { next: { kind: "done" } },
        independentObservable: "hyperflow.storage-show:listed",
      }),
      storageSettingStation(identity),
    ],
    run: async (_input, context) => {
      if (storageProblem !== undefined)
        return context.result(
          ...storageSettingResult(identity, storageProblem),
        );
      const folders = await storageList(storage);
      return context.result(
        { commandIdentity: identity, causeCode: succeededUnchanged },
        {
          message: `${String(folders.length)} storage folders.`,
          data: { folders },
          effects: nothingChanged,
        },
      );
    },
  });
}
