import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { decodeStrict } from "../../scripts/strict-text.ts";
import type { LegacyPathRecord, StoragePath } from "../storage/rules.ts";

export type CycleMemoryPath = string | StoragePath;

export function cycleMemoryWindow(
  number: string | null | undefined,
  title: string | null | undefined,
): string | undefined {
  if (typeof number === "string" && number.length > 0)
    return `number:${number}`;
  if (typeof title !== "string" || title.length === 0) return undefined;
  return `title:${createHash("sha256").update(title).digest("hex").slice(0, 16)}`;
}

function currentFolderOf(location: CycleMemoryPath): string {
  return typeof location === "string" ? location : location.current;
}

function legacyFolderOf(location: CycleMemoryPath): string | undefined {
  return typeof location === "string" ? undefined : location.legacy;
}

function fileOf(folder: string, slot: string): string {
  return join(folder, `${slot}.json`);
}

function isMissingError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    Object.hasOwn(error, "code") &&
    Reflect.get(error, "code") === "ENOENT"
  );
}

function objectFromJson(text: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed)
      ? Object.fromEntries(Object.entries(parsed))
      : undefined;
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}

function memoryFrom(bytes: Uint8Array): Record<string, unknown> | undefined {
  const decoded = decodeStrict(bytes);
  return decoded.kind === "ok" ? objectFromJson(decoded.text) : undefined;
}

type MemoryFileRead =
  | { readonly kind: "read"; readonly bytes: Uint8Array }
  | { readonly kind: "missing" }
  | { readonly kind: "unreadable" };

async function memoryFileRead(file: string): Promise<MemoryFileRead> {
  try {
    return { kind: "read", bytes: await readFile(file) };
  } catch (error) {
    return isMissingError(error) ? { kind: "missing" } : { kind: "unreadable" };
  }
}

export async function readSlotMemory(
  location: CycleMemoryPath,
  slot: string,
  onLegacy?: LegacyPathRecord,
): Promise<Record<string, unknown> | undefined> {
  const currentFile = fileOf(currentFolderOf(location), slot);
  const current = await memoryFileRead(currentFile);
  if (current.kind === "read") return memoryFrom(current.bytes);
  if (current.kind === "unreadable") return undefined;
  const legacyFolder = legacyFolderOf(location);
  if (legacyFolder === undefined) return undefined;
  const legacyFile = fileOf(legacyFolder, slot);
  const legacy = await memoryFileRead(legacyFile);
  if (legacy.kind !== "read") return undefined;
  onLegacy?.(currentFile, legacyFile);
  return memoryFrom(legacy.bytes);
}

export async function readCycleMemory(
  location: CycleMemoryPath,
  slot: string,
  onLegacy?: LegacyPathRecord,
): Promise<string | undefined> {
  const parsed = await readSlotMemory(location, slot, onLegacy);
  const window: unknown =
    parsed === undefined ? undefined : Reflect.get(parsed, "window");
  return typeof window === "string" ? window : undefined;
}

export async function recordSlotFile(
  location: CycleMemoryPath,
  slot: string,
  text: string,
): Promise<void> {
  const folder = currentFolderOf(location);
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const file = fileOf(folder, slot);
  const pending = `${file}.${String(process.pid)}.${crypto.randomUUID()}.pending`;
  try {
    await writeFile(pending, text, { mode: 0o600 });
    await rename(pending, file);
  } catch (error) {
    await rm(pending, { force: true });
    throw error;
  }
}

export async function recordCycleMemory(
  location: CycleMemoryPath,
  slot: string,
  window: string,
  onLegacy?: LegacyPathRecord,
): Promise<void> {
  const earlier = (await readSlotMemory(location, slot, onLegacy)) ?? {};
  await recordSlotFile(
    location,
    slot,
    JSON.stringify({ ...earlier, window, at: Date.now() }),
  );
}
