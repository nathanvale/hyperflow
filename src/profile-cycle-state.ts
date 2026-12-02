import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ProfileCycleState } from "./profile-cycle.ts";

function fileOf(folder: string, slot: string): string {
  return join(folder, `${slot}.json`);
}

export async function readProfileCycleState(
  folder: string,
  slot: string,
): Promise<ProfileCycleState | undefined> {
  try {
    const parsed: unknown = JSON.parse(
      await readFile(fileOf(folder, slot), "utf8"),
    );
    if (typeof parsed !== "object" || parsed === null) return undefined;
    const profile: unknown = Reflect.get(parsed, "profile");
    const presses: unknown = Reflect.get(parsed, "presses");
    const at: unknown = Reflect.get(parsed, "at");
    if (
      (typeof profile !== "string" && profile !== null) ||
      typeof presses !== "number" ||
      typeof at !== "number"
    )
      return undefined;
    const windowProfiles: Record<string, string> = {};
    const stored: unknown = Reflect.get(parsed, "windowProfiles");
    const entries: [string, unknown][] =
      typeof stored === "object" && stored !== null
        ? Object.entries(stored)
        : [];
    for (const [id, owner] of entries)
      if (typeof owner === "string") windowProfiles[id] = owner;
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
  } catch {
    return undefined;
  }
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
  await mkdir(folder, { recursive: true, mode: 0o700 });
  await writeFile(fileOf(folder, slot), JSON.stringify(kept), {
    mode: 0o600,
  });
}
