import { readSlotMemory, recordSlotFile } from "../shared/cycle-memory.ts";
import type { LastChromeWindow, ProfileCycleState } from "./rules.ts";

function textOrNull(value: unknown): string | null | undefined {
  return typeof value === "string" || value === null ? value : undefined;
}

function lastChromeWindowOf(value: unknown): LastChromeWindow | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const number = textOrNull(Reflect.get(value, "number"));
  const bounds = textOrNull(Reflect.get(value, "bounds"));
  const title = textOrNull(Reflect.get(value, "title"));
  return number === undefined || bounds === undefined || title === undefined
    ? undefined
    : { number, bounds, title };
}

function stringMapOf(value: unknown): Record<string, string> {
  const result: Record<string, string> = {};
  const entries: [string, unknown][] =
    typeof value === "object" && value !== null ? Object.entries(value) : [];
  for (const [key, item] of entries)
    if (typeof item === "string") result[key] = item;
  return result;
}

export async function readProfileCycleState(
  folder: string,
  slot: string,
): Promise<ProfileCycleState | undefined> {
  const parsed = await readSlotMemory(folder, slot);
  if (parsed === undefined) return undefined;
  const profile: unknown = Reflect.get(parsed, "profile");
  const presses: unknown = Reflect.get(parsed, "presses");
  const at: unknown = Reflect.get(parsed, "at");
  if (
    (typeof profile !== "string" && profile !== null) ||
    typeof presses !== "number" ||
    typeof at !== "number"
  )
    return undefined;
  const windowProfiles = stringMapOf(Reflect.get(parsed, "windowProfiles"));
  const listed: unknown = Reflect.get(parsed, "visited");
  const visited = Array.isArray(listed)
    ? listed.flatMap((id: unknown) => (typeof id === "string" ? [id] : []))
    : [];
  const landed: unknown = Reflect.get(parsed, "landed");
  return {
    profile,
    presses,
    at,
    visited,
    windowProfiles,
    ...(typeof landed === "string" ? { landed } : {}),
  };
}

export async function readLastChromeWindow(
  folder: string,
  slot: string,
): Promise<LastChromeWindow | undefined> {
  const parsed = await readSlotMemory(folder, slot);
  return parsed === undefined
    ? undefined
    : lastChromeWindowOf(Reflect.get(parsed, "lastWindow"));
}

export async function recordLastChromeWindow(
  folder: string,
  slot: string,
  lastWindow: LastChromeWindow,
): Promise<void> {
  const earlier = (await readSlotMemory(folder, slot)) ?? {};
  await recordSlotFile(
    folder,
    slot,
    JSON.stringify({ ...earlier, lastWindow }),
  );
}

export async function recordProfileCycleState(
  folder: string,
  slot: string,
  memory: ProfileCycleState,
): Promise<void> {
  const earlier = await readProfileCycleState(folder, slot);
  const kept = {
    ...memory,
    windowProfiles: memory.windowProfiles ?? earlier?.windowProfiles ?? {},
  };
  await recordSlotFile(folder, slot, JSON.stringify(kept));
}
