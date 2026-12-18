import { access, readFile } from "node:fs/promises";
import { join } from "node:path";
import { decodeStrict } from "../../scripts/strict-text.ts";
import type { LegacyPathRecord, StoragePath } from "../storage/rules.ts";
import { slotMapFromText, workProfileName } from "./rules.ts";
import type { SlotMap } from "./rules.ts";

export type SlotMapFolders = {
  readonly config: StoragePath;
  readonly workProfileSelector: string | undefined;
  readonly groupingProviders?: ReadonlyMap<string, string>;
};

type SlotMapRead =
  | { readonly ok: true; readonly map: SlotMap; readonly source: string }
  | { readonly ok: false; readonly source: string; readonly problem: string };

type FileRead =
  | { readonly kind: "ok"; readonly text: string }
  | { readonly kind: "missing" }
  | { readonly kind: "unreadable"; readonly problem: string };

type PickedSlotMap =
  | {
      readonly kind: "ok";
      readonly fileName: string;
      readonly path: string;
      readonly text: string;
    }
  | {
      readonly kind: "unreadable";
      readonly path: string;
      readonly problem: string;
    };

function readProblem(error: unknown, action: string): string | undefined {
  if (
    typeof error === "object" &&
    error !== null &&
    Reflect.get(error, "code") === "ENOENT"
  )
    return undefined;
  const detail = error instanceof Error ? error.message : String(error);
  return `The slot map file cannot be ${action}: ${detail}`;
}

async function readText(path: string): Promise<FileRead> {
  let bytes: Uint8Array;
  try {
    bytes = await readFile(path);
  } catch (error) {
    const problem = readProblem(error, "read");
    return problem === undefined
      ? { kind: "missing" }
      : { kind: "unreadable", problem };
  }
  const decoded = decodeStrict(bytes);
  return decoded.kind === "ok"
    ? { kind: "ok", text: decoded.text }
    : {
        kind: "unreadable",
        problem: `${path} is not valid UTF-8 text; save it as UTF-8, then run this command again.`,
      };
}

async function pickSlotMapIn(
  folder: string,
  name: string | undefined,
): Promise<PickedSlotMap | undefined> {
  if (name !== undefined) {
    const fileName = `workspaces.${name}.json`;
    const overlayPath = join(folder, fileName);
    const overlay = await readText(overlayPath);
    if (overlay.kind === "ok")
      return { kind: "ok", fileName, path: overlayPath, text: overlay.text };
    if (overlay.kind === "unreadable")
      return {
        kind: "unreadable",
        path: overlayPath,
        problem: overlay.problem,
      };
  }
  const basePath = join(folder, "workspaces.json");
  const base = await readText(basePath);
  if (base.kind === "ok")
    return {
      kind: "ok",
      fileName: "workspaces.json",
      path: basePath,
      text: base.text,
    };
  if (base.kind === "unreadable")
    return { kind: "unreadable", path: basePath, problem: base.problem };
  return undefined;
}

export type SlotMapPathRead =
  | { readonly kind: "found"; readonly path: string }
  | { readonly kind: "missing" }
  | {
      readonly kind: "unreadable";
      readonly path: string;
      readonly problem: string;
    };

type PathAccess =
  | { readonly kind: "found" }
  | { readonly kind: "missing" }
  | { readonly kind: "unreadable"; readonly problem: string };

async function inspectPath(path: string): Promise<PathAccess> {
  try {
    await access(path);
    return { kind: "found" };
  } catch (error) {
    const problem = readProblem(error, "inspected");
    return problem === undefined
      ? { kind: "missing" }
      : { kind: "unreadable", problem };
  }
}

async function selectedWorkProfile(
  folders: SlotMapFolders,
): Promise<string | undefined> {
  const selector =
    folders.workProfileSelector === undefined
      ? undefined
      : await readText(folders.workProfileSelector);
  return selector?.kind === "ok" ? workProfileName(selector.text) : undefined;
}

export async function readSlotMapPath(
  folders: SlotMapFolders,
): Promise<SlotMapPathRead> {
  const name = await selectedWorkProfile(folders);
  const fileNames =
    name === undefined
      ? ["workspaces.json"]
      : [`workspaces.${name}.json`, "workspaces.json"];
  for (const folder of [folders.config.current, folders.config.legacy]) {
    for (const fileName of fileNames) {
      const candidate = join(folder, fileName);
      const checked = await inspectPath(candidate);
      if (checked.kind === "found") return { kind: "found", path: candidate };
      if (checked.kind === "unreadable")
        return {
          kind: "unreadable",
          path: candidate,
          problem: checked.problem,
        };
    }
  }
  return { kind: "missing" };
}

export async function readSlotMap(
  folders: SlotMapFolders,
  onLegacy?: LegacyPathRecord,
): Promise<SlotMapRead> {
  const name = await selectedWorkProfile(folders);
  const current = await pickSlotMapIn(folders.config.current, name);
  const picked = current ?? (await pickSlotMapIn(folders.config.legacy, name));
  if (picked === undefined)
    return {
      ok: false,
      source: join(folders.config.current, "workspaces.json"),
      problem: "The slot map file is missing.",
    };
  if (picked.kind === "unreadable")
    return {
      ok: false,
      source: picked.path,
      problem: picked.problem,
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
