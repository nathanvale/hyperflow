import type { ChromeWindow } from "../profile-cycle/rules.ts";
import { chromeWindowsFromResult } from "./chrome-controller.ts";
import { windowNumberFrom } from "./rules.ts";
import type { ReadResult, WindowNumber } from "./rules.ts";

type FrontmostSnapshot = {
  readonly name: string;
  readonly window: string | null;
  readonly windowSubrole: string | null;
  readonly windowNumber: WindowNumber | null;
  readonly windowBounds: string | null;
  readonly modifiers: readonly string[];
};

export type ChromeWindowsSnapshot = {
  readonly state: "running";
  readonly version: string | null;
  readonly profiles: readonly string[] | null;
  readonly windows: readonly ChromeWindow[];
  readonly showing: number;
  readonly minimised: number;
};

type ChromeSnapshot =
  | { readonly state: "omitted" }
  | { readonly state: "not-running" }
  | ChromeWindowsSnapshot;

export type PressSnapshot = {
  readonly frontmost: FrontmostSnapshot;
  readonly chrome: ChromeSnapshot;
};

export type PressSnapshotInput = {
  readonly includeChrome: boolean;
};

export type PressSnapshotResult = ReadResult<PressSnapshot>;

function isPlainObject(value: unknown): boolean {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? Reflect.get(value, key)
    : undefined;
}

function parseModifiers(value: unknown): ReadResult<readonly string[]> {
  if (!Array.isArray(value))
    return {
      ok: false,
      reason: "Press snapshot modifiers must be a string list.",
    };
  const found: string[] = [];
  for (const item of value) {
    if (typeof item !== "string")
      return {
        ok: false,
        reason: "Press snapshot modifiers must be a string list.",
      };
    found.push(item);
  }
  return { ok: true, value: found };
}

function parseOptionalTitle(value: unknown): ReadResult<string | null> {
  if (value === null || value === undefined) return { ok: true, value: null };
  if (typeof value === "string") return { ok: true, value };
  return { ok: false, reason: "Press snapshot window title must be a string." };
}

function parseOptionalBounds(value: unknown): ReadResult<string | null> {
  if (value === null || value === undefined) return { ok: true, value: null };
  if (!Array.isArray(value) || value.length !== 4)
    return {
      ok: false,
      reason: "Press snapshot window bounds must be four numbers.",
    };
  const numbers: number[] = [];
  for (const item of value) {
    if (typeof item !== "number" || !Number.isFinite(item))
      return {
        ok: false,
        reason: "Press snapshot window bounds must be four numbers.",
      };
    numbers.push(item);
  }
  return { ok: true, value: numbers.map(String).join(",") };
}

function parseOptionalWindowNumber(
  value: unknown,
): ReadResult<WindowNumber | null> {
  if (value === null || value === undefined) return { ok: true, value: null };
  return windowNumberFrom(value);
}

function parseFrontmost(raw: unknown): ReadResult<FrontmostSnapshot> {
  if (!isPlainObject(raw))
    return { ok: false, reason: "Press snapshot frontmost must be an object." };
  const name = field(raw, "name");
  if (typeof name !== "string" || name.length === 0)
    return { ok: false, reason: "Press snapshot named no frontmost app." };
  const window = parseOptionalTitle(field(raw, "window"));
  if (!window.ok) return window;
  const subrole = parseOptionalTitle(field(raw, "subrole"));
  if (!subrole.ok) return subrole;
  const windowNumber = parseOptionalWindowNumber(field(raw, "number"));
  if (!windowNumber.ok) return windowNumber;
  const windowBounds = parseOptionalBounds(field(raw, "bounds"));
  if (!windowBounds.ok) return windowBounds;
  const modifiers = parseModifiers(field(raw, "modifiers"));
  if (!modifiers.ok) return modifiers;
  return {
    ok: true,
    value: {
      name,
      window: window.value,
      windowSubrole: subrole.value,
      windowNumber: windowNumber.value,
      windowBounds: windowBounds.value,
      modifiers: modifiers.value,
    },
  };
}

function parseProfiles(value: unknown): ReadResult<readonly string[] | null> {
  if (value === null || value === undefined) return { ok: true, value: null };
  if (!Array.isArray(value))
    return {
      ok: false,
      reason: "Press snapshot Chrome profiles must be a string list.",
    };
  const found: string[] = [];
  for (const item of value) {
    if (typeof item !== "string")
      return {
        ok: false,
        reason: "Press snapshot Chrome profiles must be a string list.",
      };
    found.push(item);
  }
  return { ok: true, value: found };
}

function validateChromeWindows(
  windowsField: readonly unknown[],
): ReadResult<true> {
  for (const item of windowsField) {
    if (!isPlainObject(item))
      return {
        ok: false,
        reason: "Press snapshot Chrome window must be an object.",
      };
    const id = field(item, "id");
    if (typeof id !== "string" || id.length === 0)
      return {
        ok: false,
        reason: "Press snapshot Chrome window is missing a string id.",
      };
    if (typeof field(item, "title") !== "string")
      return {
        ok: false,
        reason: "Press snapshot Chrome window title must be a string.",
      };
    if (typeof field(item, "minimised") !== "boolean")
      return {
        ok: false,
        reason:
          "Press snapshot Chrome window minimised flag must be a boolean.",
      };
    const bounds = parseOptionalBounds(field(item, "bounds"));
    if (!bounds.ok)
      return {
        ok: false,
        reason: "Press snapshot Chrome window bounds must be four numbers.",
      };
  }
  return { ok: true, value: true };
}

function parseChromeSnapshot(
  raw: unknown,
  includeChrome: boolean,
): ReadResult<ChromeSnapshot> {
  if (!includeChrome) return { ok: true, value: { state: "omitted" } };
  if (!isPlainObject(raw))
    return {
      ok: false,
      reason: "Press snapshot is missing Chrome running state.",
    };
  const running = field(raw, "running");
  if (typeof running !== "boolean")
    return {
      ok: false,
      reason: "Press snapshot is missing Chrome running state.",
    };
  if (!running) return { ok: true, value: { state: "not-running" } };
  const windowsField = field(raw, "windows");
  if (!Array.isArray(windowsField))
    return { ok: false, reason: "Press snapshot is missing Chrome windows." };
  const validWindows = validateChromeWindows(windowsField);
  if (!validWindows.ok) return validWindows;
  const versionField = field(raw, "version");
  if (
    versionField !== null &&
    versionField !== undefined &&
    typeof versionField !== "string"
  )
    return {
      ok: false,
      reason: "Press snapshot Chrome version must be a string.",
    };
  const profiles = parseProfiles(field(raw, "profiles"));
  if (!profiles.ok) return profiles;
  const windows = chromeWindowsFromResult(windowsField, field(raw, "seen"));
  const minimised = windows.filter((entry) => entry.minimised).length;
  return {
    ok: true,
    value: {
      state: "running",
      version: typeof versionField === "string" ? versionField : null,
      profiles: profiles.value,
      windows,
      showing: windows.length - minimised,
      minimised,
    },
  };
}

export function pressSnapshotFrom(
  raw: unknown,
  options: PressSnapshotInput,
): PressSnapshotResult {
  if (!isPlainObject(raw))
    return { ok: false, reason: "Press snapshot must be an object." };
  const frontmost = parseFrontmost(field(raw, "frontmost"));
  if (!frontmost.ok) return frontmost;
  const chrome = parseChromeSnapshot(
    field(raw, "chrome"),
    options.includeChrome,
  );
  if (!chrome.ok) return chrome;
  return {
    ok: true,
    value: {
      frontmost: frontmost.value,
      chrome: chrome.value,
    },
  };
}

export function chromeSnapshotWithFrontmostWindow(
  chrome: ChromeWindowsSnapshot,
  windowId: string,
  unminimise: boolean,
): ChromeWindowsSnapshot {
  const found = chrome.windows.find((entry) => entry.id === windowId);
  if (found === undefined) return chrome;
  const updated = unminimise ? { ...found, minimised: false } : found;
  const windows = [
    updated,
    ...chrome.windows.filter((entry) => entry.id !== windowId),
  ];
  const minimised = windows.filter((entry) => entry.minimised).length;
  return {
    ...chrome,
    windows,
    showing: windows.length - minimised,
    minimised,
  };
}

export function readPressSnapshot(
  text: string,
  options: PressSnapshotInput,
): PressSnapshotResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError)
      return { ok: false, reason: "Press snapshot is not valid JSON." };
    throw error;
  }
  return pressSnapshotFrom(raw, options);
}
