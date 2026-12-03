import {
  appendFile,
  mkdir,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import type { FocusStep } from "../slot/rules.ts";
import type { Milliseconds } from "../window-system/rules.ts";
import {
  epochMillisecondsFrom,
  planKindFrom,
  pressUsageFrom,
  pressUsageLineFrom,
  readPressUsageLine,
} from "./rules.ts";
import type { EpochMilliseconds, PressUsage } from "./rules.ts";

const dayFilePattern = /^(\d{4}-\d{2}-\d{2})\.jsonl$/u;
const maxDayFileBytes = 8 * 1024 * 1024;
const tailReadBytes = 8_192;
const retentionMilliseconds = 30 * 24 * 60 * 60 * 1000;

function utcDateFrom(at: EpochMilliseconds): string {
  return new Date(at.value).toISOString().slice(0, 10);
}

function isWithinRetention(
  recordAt: EpochMilliseconds,
  nowAt: EpochMilliseconds,
): boolean {
  return recordAt.value >= nowAt.value - retentionMilliseconds;
}

function isMissingError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    Object.hasOwn(error, "code") &&
    Reflect.get(error, "code") === "ENOENT"
  );
}

async function listDayFiles(folder: string): Promise<readonly string[]> {
  try {
    const names = await readdir(folder);
    return names
      .filter((name) => dayFilePattern.test(name))
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  } catch (error) {
    if (isMissingError(error)) return [];
    throw error;
  }
}

async function readTailText(path: string): Promise<string> {
  const info = await stat(path);
  const start = Math.max(0, info.size - tailReadBytes);
  return await Bun.file(path).slice(start, info.size).text();
}

async function readLatestPress(
  folder: string,
): Promise<PressUsage | undefined> {
  const files = await listDayFiles(folder);
  for (let index = files.length - 1; index >= 0; index -= 1) {
    const name = files[index];
    if (name === undefined) continue;
    const text = await readTailText(join(folder, name));
    const lines = text.split("\n");
    for (let lineIndex = lines.length - 1; lineIndex >= 0; lineIndex -= 1) {
      const line = lines[lineIndex];
      if (line === undefined || line.length === 0) continue;
      const parsed = readPressUsageLine(line);
      if (parsed.ok) return parsed.value;
    }
  }
  return undefined;
}

async function writeFileAtomic(path: string, content: string): Promise<void> {
  const pending = `${path}.${String(process.pid)}.${crypto.randomUUID()}.pending`;
  try {
    await writeFile(pending, content, { mode: 0o600 });
    await rename(pending, path);
  } catch (error) {
    await rm(pending, { force: true });
    throw error;
  }
}

async function pruneBoundaryFile(
  path: string,
  nowAt: EpochMilliseconds,
): Promise<void> {
  const text = await Bun.file(path).slice(0, maxDayFileBytes).text();
  const rawLines = text.split("\n").filter((line) => line.length > 0);
  const kept: string[] = [];
  let dropped = false;
  for (const line of rawLines) {
    const parsed = readPressUsageLine(line);
    if (parsed.ok && isWithinRetention(parsed.value.timeMilliseconds, nowAt)) {
      kept.push(line);
    } else {
      dropped = true;
    }
  }
  if (!dropped) return;
  if (kept.length === 0) {
    await rm(path, { force: true });
    return;
  }
  await writeFileAtomic(path, `${kept.join("\n")}\n`);
}

async function pruneExpiredFiles(
  folder: string,
  nowAt: EpochMilliseconds,
): Promise<void> {
  const cutoff = epochMillisecondsFrom(
    Math.max(0, nowAt.value - retentionMilliseconds),
  );
  if (!cutoff.ok) return;
  const cutoffDate = utcDateFrom(cutoff.value);
  const files = await listDayFiles(folder);
  for (const name of files) {
    const fileDate = name.slice(0, 10);
    const path = join(folder, name);
    if (fileDate < cutoffDate) {
      await rm(path, { force: true });
    } else if (fileDate === cutoffDate) {
      await pruneBoundaryFile(path, nowAt);
    }
  }
}

type PressUsageInput = {
  readonly folder: string;
  readonly startedAt: EpochMilliseconds;
  readonly slot: string;
  readonly steps: readonly FocusStep[];
  readonly durationMilliseconds: Milliseconds;
  readonly causeCode: string;
  readonly onFailure: (reason: string) => void;
};

export async function recordPressUsage(input: PressUsageInput): Promise<void> {
  try {
    await mkdir(input.folder, { recursive: true, mode: 0o700 });
    const latest = await readLatestPress(input.folder);
    const summary = pressUsageFrom(planKindFrom(input.steps), {
      time: new Date(input.startedAt.value).toISOString(),
      timeMilliseconds: input.startedAt,
      slot: input.slot,
      durationMilliseconds: input.durationMilliseconds,
      causeCode: input.causeCode,
      latest,
    });
    const dayFile = join(input.folder, `${utcDateFrom(input.startedAt)}.jsonl`);
    await appendFile(dayFile, `${pressUsageLineFrom(summary)}\n`, {
      mode: 0o600,
    });
    await pruneExpiredFiles(input.folder, input.startedAt);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    input.onFailure(detail);
  }
}

export async function readPressUsage(
  folder: string,
): Promise<readonly PressUsage[]> {
  const files = await listDayFiles(folder);
  const records: PressUsage[] = [];
  for (const name of files) {
    const text = await Bun.file(join(folder, name))
      .slice(0, maxDayFileBytes)
      .text()
      .catch(() => "");
    for (const line of text.split("\n")) {
      if (line.length === 0) continue;
      const parsed = readPressUsageLine(line);
      if (parsed.ok) records.push(parsed.value);
    }
  }
  return records;
}
