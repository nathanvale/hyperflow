import {
  appendFile,
  chmod,
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
} from "node:fs/promises";
import { join } from "node:path";
import { decodeStrict } from "../../scripts/strict-text.ts";
import type { FocusStep } from "../slot/rules.ts";
import type { Milliseconds, ReadResult } from "../window-system/rules.ts";
import {
  epochMillisecondsFrom,
  planKindFrom,
  pressUsageFrom,
  pressUsageLineFrom,
  readPressUsageLine,
} from "./rules.ts";
import type { EpochMilliseconds, PressUsage } from "./rules.ts";

const dayFilePattern = /^(\d{4}-\d{2}-\d{2})\.jsonl$/u;
const retentionMilliseconds = 30 * 24 * 60 * 60 * 1000;

function utcDateFrom(at: EpochMilliseconds): string {
  return new Date(at.value).toISOString().slice(0, 10);
}

function isExpiredDayFile(name: string, cutoffDate: string): boolean {
  return name.slice(0, 10) < cutoffDate;
}

function isMissingError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    Object.hasOwn(error, "code") &&
    Reflect.get(error, "code") === "ENOENT"
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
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

export function pressUsageWindowFrom(
  nowAt: EpochMilliseconds,
): EpochMilliseconds | undefined {
  const cutoff = epochMillisecondsFrom(
    Math.max(0, nowAt.value - retentionMilliseconds),
  );
  return cutoff.ok ? cutoff.value : undefined;
}

async function pruneExpiredDayFiles(
  folder: string,
  cutoff: EpochMilliseconds,
  onPruneFailure?: (path: string, reason: string) => void,
): Promise<void> {
  const cutoffDate = utcDateFrom(cutoff);
  let files: readonly string[];
  try {
    files = await listDayFiles(folder);
  } catch (error) {
    onPruneFailure?.(folder, errorMessage(error));
    return;
  }
  for (const name of files) {
    if (isExpiredDayFile(name, cutoffDate)) {
      const target = join(folder, name);
      try {
        await rm(target, { force: true });
      } catch (error) {
        onPruneFailure?.(target, errorMessage(error));
      }
    }
  }
}

async function readDayText(path: string): Promise<ReadResult<string>> {
  let bytes: Uint8Array;
  try {
    bytes = await readFile(path);
  } catch (error) {
    if (isMissingError(error)) return { ok: true, value: "" };
    return {
      ok: false,
      reason: `Could not read press usage file ${path}: ${errorMessage(error)}`,
    };
  }
  const decoded = decodeStrict(bytes);
  if (decoded.kind === "not-utf8")
    return {
      ok: false,
      reason: `Press usage file ${path} is not valid UTF-8 text; delete it, then run this command again.`,
    };
  return { ok: true, value: decoded.text };
}

async function readDayFile(
  path: string,
  records: PressUsage[],
  cutoff?: EpochMilliseconds,
): Promise<ReadResult<null>> {
  const read = await readDayText(path);
  if (!read.ok) return read;
  for (const line of read.value.split(/\r\n|\r|\n/u)) {
    if (line.length === 0) continue;
    const parsed = readPressUsageLine(line);
    if (
      parsed.ok &&
      (cutoff === undefined ||
        parsed.value.timeMilliseconds.value >= cutoff.value)
    )
      records.push(parsed.value);
  }
  return { ok: true, value: null };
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
    const folderMode = (await stat(input.folder)).mode & 0o777;
    if ((folderMode & 0o077) !== 0)
      await chmod(input.folder, folderMode & 0o700);
    const summary = pressUsageFrom(planKindFrom(input.steps), {
      time: new Date(input.startedAt.value).toISOString(),
      timeMilliseconds: input.startedAt,
      slot: input.slot,
      durationMilliseconds: input.durationMilliseconds,
      causeCode: input.causeCode,
    });
    const dayFile = join(input.folder, `${utcDateFrom(input.startedAt)}.jsonl`);
    await appendFile(dayFile, `${pressUsageLineFrom(summary)}\n`, {
      mode: 0o600,
    });
    const fileMode = (await stat(dayFile)).mode & 0o777;
    if ((fileMode & 0o177) !== 0) await chmod(dayFile, fileMode & 0o600);
  } catch (error) {
    input.onFailure(errorMessage(error));
  }
}

export async function readPressUsage(
  folder: string,
  nowAt?: EpochMilliseconds,
  onPruneFailure?: (path: string, reason: string) => void,
): Promise<ReadResult<readonly PressUsage[]>> {
  const cutoff = nowAt === undefined ? undefined : pressUsageWindowFrom(nowAt);
  if (cutoff !== undefined)
    await pruneExpiredDayFiles(folder, cutoff, onPruneFailure);
  let files: readonly string[];
  try {
    files = await listDayFiles(folder);
  } catch (error) {
    return {
      ok: false,
      reason: `Could not read press usage folder ${folder}: ${errorMessage(error)}`,
    };
  }
  const cutoffDate = cutoff === undefined ? undefined : utcDateFrom(cutoff);
  const records: PressUsage[] = [];
  for (const name of files) {
    if (cutoffDate !== undefined && isExpiredDayFile(name, cutoffDate))
      continue;
    const read = await readDayFile(join(folder, name), records, cutoff);
    if (!read.ok) return read;
  }
  return { ok: true, value: records };
}
