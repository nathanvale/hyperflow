import { stat } from "node:fs/promises";
import type { StoragePath, StoragePaths } from "../storage/rules.ts";

type FolderCheck =
  | { readonly exists: boolean }
  | { readonly exists: "unknown"; readonly problem: string };

async function checkFolder(path: string): Promise<FolderCheck> {
  try {
    return { exists: (await stat(path)).isDirectory() };
  } catch (error) {
    const code: unknown =
      typeof error === "object" && error !== null
        ? Reflect.get(error, "code")
        : undefined;
    if (code === "ENOENT" || code === "ENOTDIR") return { exists: false };
    const detail = error instanceof Error ? error.message : String(error);
    return {
      exists: "unknown",
      problem: `Cannot inspect folder: ${detail}`,
    };
  }
}

async function folderStatus(name: string, pair: StoragePath) {
  const [nextCheck, oldCheck] = await Promise.all([
    checkFolder(pair.current),
    checkFolder(pair.legacy),
  ]);
  return {
    name,
    newPath: pair.current,
    oldPath: pair.legacy,
    newExists: nextCheck.exists,
    ...(nextCheck.exists === "unknown"
      ? { newProblem: nextCheck.problem }
      : {}),
    oldExists: oldCheck.exists,
    ...(oldCheck.exists === "unknown" ? { oldProblem: oldCheck.problem } : {}),
  };
}

async function fixedFolderStatus(name: string, path: string, note: string) {
  const checked = await checkFolder(path);
  return {
    name,
    path,
    exists: checked.exists,
    ...(checked.exists === "unknown" ? { problem: checked.problem } : {}),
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
