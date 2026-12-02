import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

export function cycleMemoryWindow(
  number: string | null | undefined,
  title: string | null | undefined,
): string | undefined {
  if (typeof number === "string" && number.length > 0)
    return `number:${number}`;
  if (typeof title !== "string" || title.length === 0) return undefined;
  return `title:${createHash("sha256").update(title).digest("hex").slice(0, 16)}`;
}

function fileOf(folder: string, slot: string): string {
  return join(folder, `${slot}.json`);
}

export async function readSlotMemory(
  folder: string,
  slot: string,
): Promise<Record<string, unknown> | undefined> {
  try {
    const parsed: unknown = JSON.parse(
      await readFile(fileOf(folder, slot), "utf8"),
    );
    return typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed)
      ? Object.fromEntries(Object.entries(parsed))
      : undefined;
  } catch {
    return undefined;
  }
}

export async function readCycleMemory(
  folder: string,
  slot: string,
): Promise<string | undefined> {
  const parsed = await readSlotMemory(folder, slot);
  const window: unknown =
    parsed === undefined ? undefined : Reflect.get(parsed, "window");
  return typeof window === "string" ? window : undefined;
}

export async function recordSlotFile(
  folder: string,
  slot: string,
  text: string,
): Promise<void> {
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
  folder: string,
  slot: string,
  window: string,
): Promise<void> {
  const earlier = (await readSlotMemory(folder, slot)) ?? {};
  await recordSlotFile(
    folder,
    slot,
    JSON.stringify({ ...earlier, window, at: Date.now() }),
  );
}
