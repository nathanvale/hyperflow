import { access } from "node:fs/promises";
import { command } from "agent-cli-kernel";
import type { StoragePath, StoragePaths } from "../storage/rules.ts";
import { noInput, nothingChanged, succeededUnchanged } from "./causes.ts";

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

export function readStorage(storage: StoragePaths) {
  return command({
    identity,
    route: ["storage", "show"],
    summary:
      "Show HyperFlow's config and state folders and whether each exists.",
    input: noInput,
    capabilities: {},
    run: async (_input, context) => {
      const folders = await Promise.all([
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
