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
    return { profile, presses, at };
  } catch {
    return undefined;
  }
}

export async function recordProfileCycleState(
  folder: string,
  slot: string,
  memory: ProfileCycleState,
): Promise<void> {
  await mkdir(folder, { recursive: true, mode: 0o700 });
  await writeFile(fileOf(folder, slot), JSON.stringify(memory), {
    mode: 0o600,
  });
}
