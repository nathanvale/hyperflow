import { join } from "node:path";
import { slotMapFromText, workProfileName } from "./rules.ts";
import type { SlotMap } from "./rules.ts";

export type SlotMapFolders = {
  readonly configHome: string;
  readonly home: string | undefined;
  readonly groupingProviders?: ReadonlyMap<string, string>;
};

export type SlotMapRead =
  | { readonly ok: true; readonly map: SlotMap; readonly source: string }
  | { readonly ok: false; readonly source: string; readonly problem: string };

async function textOf(path: string): Promise<string | undefined> {
  const file = Bun.file(path);
  if (!(await file.exists())) return undefined;
  try {
    return await file.text();
  } catch {
    return undefined;
  }
}

export async function readSlotMap(
  folders: SlotMapFolders,
): Promise<SlotMapRead> {
  const folder = join(folders.configHome, "hyperflow");
  const selector =
    folders.home === undefined
      ? undefined
      : await textOf(join(folders.home, ".dotfiles_state", "work-profile"));
  const name = selector === undefined ? undefined : workProfileName(selector);
  const overlay =
    name === undefined ? undefined : join(folder, `workspaces.${name}.json`);
  const overlayText = overlay === undefined ? undefined : await textOf(overlay);
  const source =
    overlay !== undefined && overlayText !== undefined
      ? overlay
      : join(folder, "workspaces.json");
  const text = overlayText ?? (await textOf(source));
  if (text === undefined)
    return { ok: false, source, problem: "The slot map file is missing." };
  const parsed = slotMapFromText(text, folders.groupingProviders);
  return parsed.ok
    ? { ok: true, map: parsed.value, source }
    : {
        ok: false,
        source,
        problem:
          parsed.path.length > 0
            ? `${parsed.path}: ${parsed.reason}`
            : parsed.reason,
      };
}
