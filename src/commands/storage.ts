import { access } from "node:fs/promises";
import { command, station } from "agent-cli-kernel";
import type {
  StoragePath,
  StoragePaths,
  StorageSettingOutcome,
} from "../storage/rules.ts";
import {
  causes,
  noInput,
  nothingChanged,
  stationWords,
  storageSettingResult,
  storageSettingStation,
  succeededUnchanged,
} from "./causes.ts";

const identity = "hyperflow.storage-show" as const;

async function pathExists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  );
}

async function folderStatus(name: string, pair: StoragePath) {
  const [newExists, oldExists] = await Promise.all([
    pathExists(pair.current),
    pathExists(pair.legacy),
  ]);
  return {
    name,
    newPath: pair.current,
    oldPath: pair.legacy,
    newExists,
    oldExists,
  };
}

async function fixedFolderStatus(name: string, path: string, note: string) {
  return {
    name,
    path,
    exists: await pathExists(path),
    note,
  };
}

export async function storageList(storage: StoragePaths) {
  return Promise.all([
    folderStatus("config", storage.config),
    folderStatus("state", storage.state),
    folderStatus("profile-cycle", storage.profileCycle),
    folderStatus("cycle-memory", storage.cycleMemory),
    fixedFolderStatus(
      "press-records",
      storage.pressRecords,
      "Fixed by the kernel diagnostics add-on.",
    ),
  ]);
}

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
