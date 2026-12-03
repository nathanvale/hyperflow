import { join } from "node:path";
import type { LegacyPathRecord, StoragePath } from "../storage/rules.ts";
import { slotMapFromText, workProfileName } from "./rules.ts";
import type { SlotMap } from "./rules.ts";

export type SlotMapFolders = {
  readonly config: StoragePath;
  readonly workProfileSelector: string | undefined;
  readonly groupingProviders?: ReadonlyMap<string, string>;
};

export type SlotMapRead =
  | { readonly ok: true; readonly map: SlotMap; readonly source: string }
  | { readonly ok: false; readonly source: string; readonly problem: string };

type PickedSlotMap = {
  readonly fileName: string;
  readonly path: string;
  readonly text: string;
};

async function textOf(path: string): Promise<string | undefined> {
  const file = Bun.file(path);
  if (!(await file.exists())) return undefined;
  try {
    return await file.text();
  } catch {
    return undefined;
  }
}

async function pickSlotMapIn(
  folder: string,
  name: string | undefined,
): Promise<PickedSlotMap | undefined> {
  if (name !== undefined) {
    const fileName = `workspaces.${name}.json`;
    const overlayPath = join(folder, fileName);
    const overlayText = await textOf(overlayPath);
    if (overlayText !== undefined)
      return { fileName, path: overlayPath, text: overlayText };
  }
  const basePath = join(folder, "workspaces.json");
  const baseText = await textOf(basePath);
  return baseText === undefined
    ? undefined
    : { fileName: "workspaces.json", path: basePath, text: baseText };
}

export async function readSlotMap(
  folders: SlotMapFolders,
  onLegacy?: LegacyPathRecord,
): Promise<SlotMapRead> {
  const selector =
    folders.workProfileSelector === undefined
      ? undefined
      : await textOf(folders.workProfileSelector);
  const name = selector === undefined ? undefined : workProfileName(selector);
  const current = await pickSlotMapIn(folders.config.current, name);
  const picked = current ?? (await pickSlotMapIn(folders.config.legacy, name));
  if (picked === undefined)
    return {
      ok: false,
      source: join(folders.config.current, "workspaces.json"),
      problem: "The slot map file is missing.",
    };
  if (current === undefined)
    onLegacy?.(join(folders.config.current, picked.fileName), picked.path);
  const parsed = slotMapFromText(picked.text, folders.groupingProviders);
  return parsed.ok
    ? { ok: true, map: parsed.value, source: picked.path }
    : {
        ok: false,
        source: picked.path,
        problem:
          parsed.path.length > 0
            ? `${parsed.path}: ${parsed.reason}`
            : parsed.reason,
      };
}
