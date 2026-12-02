import { join } from "node:path";
import { parseSlotMap, workProfileSlug } from "./rules.ts";
import type { SlotMap } from "./rules.ts";

export type SlotConfigPlace = {
  readonly configHome: string;
  readonly home: string;
};

export type LoadedSlotMap =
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

export async function loadSlotMap(
  place: SlotConfigPlace,
): Promise<LoadedSlotMap> {
  const folder = join(place.configHome, "hyperflow");
  const selector = await textOf(
    join(place.home, ".dotfiles_state", "work-profile"),
  );
  const slug = selector === undefined ? undefined : workProfileSlug(selector);
  const overlay =
    slug === undefined ? undefined : join(folder, `workspaces.${slug}.json`);
  const overlayText = overlay === undefined ? undefined : await textOf(overlay);
  const source =
    overlay !== undefined && overlayText !== undefined
      ? overlay
      : join(folder, "workspaces.json");
  const text = overlayText ?? (await textOf(source));
  if (text === undefined)
    return { ok: false, source, problem: "The slot map file is missing." };
  const parsed = parseSlotMap(text);
  return parsed.ok
    ? { ok: true, map: parsed.map, source }
    : { ok: false, source, problem: parsed.problem };
}
