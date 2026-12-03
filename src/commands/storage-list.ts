import { access } from "node:fs/promises";
import type { StoragePath, StoragePaths } from "../storage/rules.ts";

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
