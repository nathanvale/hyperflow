import type { WindowSystemStep } from "../slot/rules.ts";
import { readPressSnapshot } from "./press-snapshot.ts";
import type {
  PressSnapshotInput,
  PressSnapshotResult,
} from "./press-snapshot.ts";
import { problemWith } from "./rules.ts";
import type {
  FrontmostWindow,
  Milliseconds,
  ProgramName,
  ProgramOutcome,
  WindowCycleOutcome,
} from "./rules.ts";

type AppWindow = {
  readonly name: string;
  readonly window: string | null;
};

export type FocusStepInput = {
  readonly readFrontAfter?: boolean;
};

export type FocusStepResult = {
  readonly observed: boolean;
  readonly succeeded: boolean;
  readonly failure: string | undefined;
  readonly cycle: WindowCycleOutcome | undefined;
  readonly front?: FrontmostWindow | undefined;
};

export type FrontmostApp =
  | {
      readonly readable: true;
      readonly name: string;
      readonly window: string | null;
      readonly windowSubrole: string | null;
      readonly windowNumber?: string | null;
      readonly windowBounds?: string | null;
      readonly modifiers: readonly string[];
    }
  | { readonly readable: false; readonly reason: string };

export type ProgramRun = (
  tool: ProgramName,
  args: readonly string[],
  timeoutMilliseconds?: Milliseconds,
) => Promise<ProgramOutcome>;

export type AccessibilityPermission =
  | { readonly granted: true }
  | { readonly granted: false; readonly reason: string };

type RealAppWindows = {
  readonly frontmostProcess: () => Promise<FrontmostApp>;
  readonly snapshot: (
    options: PressSnapshotInput,
  ) => Promise<PressSnapshotResult>;
  readonly perform: (
    step: WindowSystemStep,
    options?: FocusStepInput,
  ) => Promise<FocusStepResult>;
  readonly accessibility: () => Promise<AccessibilityPermission>;
};

export type SystemWindow = {
  readonly kCGWindowNumber: number;
  readonly kCGWindowOwnerPID: number;
  readonly kCGWindowLayer: number;
  readonly kCGWindowBounds: {
    readonly X: number;
    readonly Y: number;
    readonly Width: number;
    readonly Height: number;
  };
};

export function windowNumberAt(
  listed: readonly SystemWindow[],
  pid: number,
  frames: readonly (readonly number[] | null)[],
  index: number,
): string | null {
  const frame = frames[index];
  if (frame === undefined || frame === null) return null;
  const sameFrame = (other: readonly number[] | null) =>
    other !== null &&
    other[0] === frame[0] &&
    other[1] === frame[1] &&
    other[2] === frame[2] &&
    other[3] === frame[3];
  const rank = frames.slice(0, index).filter(sameFrame).length;
  const twins = frames.filter(sameFrame).length;
  const matches = listed.filter(
    (item) =>
      item.kCGWindowOwnerPID === pid &&
      item.kCGWindowLayer === 0 &&
      sameFrame([
        item.kCGWindowBounds.X,
        item.kCGWindowBounds.Y,
        item.kCGWindowBounds.Width,
        item.kCGWindowBounds.Height,
      ]),
  );
  const match = matches[rank];
  return matches.length === twins && match !== undefined
    ? String(match.kCGWindowNumber)
    : null;
}

const modifierNames = `
function modifierNames() {
  const flags = Number($.NSEvent.modifierFlags);
  const found = [];
  if (flags & 0x20000) found.push("shift");
  if (flags & 0x40000) found.push("control");
  if (flags & 0x80000) found.push("option");
  if (flags & 0x100000) found.push("command");
  return found;
}
function listOf(read) {
  try { return read(); } catch (error) { return []; }
}
${windowNumberAt.toString()}
function frontmostProcessInfo() {
  const workspace = $.NSWorkspace && $.NSWorkspace.sharedWorkspace;
  const active = workspace ? workspace.frontmostApplication : null;
  if (active) {
    const pid = Number(active.processIdentifier);
    const front = Application("System Events").processes.whose({ unixId: pid })[0];
    let name = null;
    try {
      const processName = front.name();
      if (typeof processName === "string" && processName.length > 0) name = processName;
    } catch (error) {}
    if (name === null) {
      const localized = active.localizedName;
      const unwrapped = localized !== null && localized !== undefined
        ? (ObjC.unwrap ? ObjC.unwrap(localized) : localized)
        : null;
      if (typeof unwrapped === "string" && unwrapped.length > 0) name = unwrapped;
    }
    if (name !== null) return { name: name, pid: pid, front: front };
  }
  const front = Application("System Events").processes.whose({ frontmost: true })[0];
  return { name: front.name(), pid: front.unixId(), front: front };
}
function windowIdentity(process, pid, index) {
  let positions = null;
  let sizes = null;
  let bounds = null;
  try {
    positions = process.windows.position();
    sizes = process.windows.size();
    const at = positions[index];
    const size = sizes[index];
    if (at !== undefined && size !== undefined) bounds = [at[0], at[1], size[0], size[1]];
  } catch (error) {}
  let minimised = [];
  try {
    minimised = process.windows.attributes.byName("AXMinimized").value();
  } catch (error) {}
  if (minimised[index] === true) bounds = null;
  if (positions === null || sizes === null || minimised[index] === true) return { number: null, bounds: bounds };
  try {
    ObjC.import("CoreGraphics");
    const frames = positions.map((at, at_index) => minimised[at_index] === true ? null : [at[0], at[1], sizes[at_index][0], sizes[at_index][1]]);
    const listed = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements, 0)));
    return { number: windowNumberAt(listed, pid, frames, index), bounds: bounds };
  } catch (error) { return { number: null, bounds: bounds }; }
}
function windowNumber(process, pid, index) {
  return windowIdentity(process, pid, index).number;
}
function frontWindow() {
  const info = frontmostProcessInfo();
  const front = info.front;
  let window = null;
  let subrole = null;
  try { window = front.windows[0].name(); } catch (error) {}
  try { subrole = front.windows[0].subrole(); } catch (error) {}
  const identity =
    window === null && subrole === null
      ? { number: null, bounds: null }
      : windowIdentity(front, info.pid, 0);
  return {
    name: info.name,
    window: window,
    subrole: subrole,
    number: identity.number,
    bounds: identity.bounds,
    process: front,
  };
}
`;

const frontmostScript = `ObjC.import("AppKit");${modifierNames}
const front = frontWindow();
JSON.stringify({ name: front.name, window: front.window, subrole: front.subrole, number: front.number, bounds: front.bounds, modifiers: modifierNames() });`;

const pressSnapshotScript = `ObjC.import("AppKit");${modifierNames}
function chromeSnapshot(frontProcess, frontName) {
  const chrome = Application("Google Chrome");
  const running = frontName === "Google Chrome" || chrome.running();
  if (!running) return { running: false };
  const process =
    frontName === "Google Chrome"
      ? frontProcess
      : Application("System Events").processes.byName("Google Chrome");
  const titles = listOf(() => process.windows.name());
  const positions = listOf(() => process.windows.position());
  const sizes = listOf(() => process.windows.size());
  const seen = [];
  titles.forEach((title, at) => {
    const position = positions[at];
    const size = sizes[at];
    if (Array.isArray(position) && Array.isArray(size) && position.length >= 2 && size.length >= 2)
      seen.push({ title: title, bounds: [position[0], position[1], size[0], size[1]] });
  });
  const windows = listOf(() => chrome.windows()).map((window) => {
    const bounds = window.bounds();
    return {
      id: String(window.id()),
      order: window.index(),
      title: window.name(),
      minimised: window.minimized(),
      bounds: [bounds.x, bounds.y, bounds.width, bounds.height],
    };
  }).sort((one, two) => one.order - two.order);
  let profiles = null;
  try {
    const items = process.menuBars[0].menuBarItems.byName("Profiles").menus[0].menuItems.name();
    profiles = [];
    for (const item of items) {
      if (item === null || item === "") break;
      profiles.push(item);
    }
  } catch (error) {}
  let version = null;
  try { version = chrome.version(); } catch (error) {}
  return { running: true, version: version, profiles: profiles, windows: windows, seen: seen };
}
function run(argv) {
  const purpose = "hyperflow-press-snapshot";
  const front = frontWindow();
  const payload = {
    purpose: purpose,
    frontmost: {
      name: front.name,
      window: front.window,
      subrole: front.subrole,
      number: front.number,
      bounds: front.bounds,
      modifiers: modifierNames(),
    },
  };
  if (argv[0] === "1") payload.chrome = chromeSnapshot(front.process, front.name);
  return JSON.stringify(payload);
}`;

const cycleWindowsScript = `ObjC.import("AppKit");${modifierNames}
const info = frontmostProcessInfo();
const front = info.front;
const subroles = listOf(() => front.windows.subrole());
const minimised = listOf(() => front.windows.attributes.byName("AXMinimized").value());
const titles = listOf(() => front.windows.name());
const standard = [];
subroles.forEach((subrole, index) => {
  if (subrole === "AXStandardWindow" && minimised[index] === false) standard.push(index);
});
const before = titles.length > 0 ? titles[0] : null;
let raised = null;
let landed = standard.length > 0 ? 0 : null;
if (standard.length > 1) {
  const rearmost = standard[standard.length - 1];
  raised = titles[rearmost] === undefined ? null : titles[rearmost];
  landed = rearmost;
}
const landedNumber = landed === null ? null : windowNumber(front, info.pid, landed);
if (standard.length > 1) front.windows[landed].actions.byName("AXRaise").perform();
JSON.stringify({
  app: info.name,
  windows: standard.length,
  raised: raised,
  before: before,
  after: standard.length > 1 ? raised : before,
  landedNumber: landedNumber,
  modifiers: modifierNames(),
});`;

const accessibilityScript = `ObjC.import("ApplicationServices");
JSON.stringify({ trusted: Boolean($.AXIsProcessTrusted()) });`;

const restoreFinderScript = `tell application "Finder"
  if (count of Finder windows) is 0 then
    make new Finder window to home
  end if
  set collapsed of Finder window 1 to false
  set index of Finder window 1 to 1
  activate
end tell`;

function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? Reflect.get(value, key)
    : undefined;
}

function names(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return [];
  const items: unknown[] = value;
  const found: string[] = [];
  for (const item of items) if (typeof item === "string") found.push(item);
  return found;
}

function readingOf(value: unknown): AppWindow | null {
  const name = field(value, "name");
  if (typeof name !== "string" || name.length === 0) return null;
  const window = field(value, "window");
  return { name, window: typeof window === "string" ? window : null };
}

function json(text: string): unknown {
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed;
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}

function titleOf(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function boundsText(value: unknown): string | null {
  if (!Array.isArray(value) || value.length !== 4) return null;
  const items: unknown[] = value;
  return items.every((item) => typeof item === "number")
    ? items.map(String).join(",")
    : null;
}

function cycleReading(text: string): WindowCycleOutcome | undefined {
  const parsed = json(text);
  const windows = field(parsed, "windows");
  if (typeof windows !== "number") return undefined;
  return {
    app: titleOf(field(parsed, "app")),
    windows,
    raised: titleOf(field(parsed, "raised")),
    before: titleOf(field(parsed, "before")),
    after: titleOf(field(parsed, "after")),
    landedNumber: titleOf(field(parsed, "landedNumber")),
    modifiers: names(field(parsed, "modifiers")),
  };
}

function landedFromFrontmost(
  reading: FrontmostApp,
): FrontmostWindow | undefined {
  return reading.readable
    ? {
        name: reading.name,
        window: reading.window,
        number: reading.windowNumber ?? null,
      }
    : undefined;
}

function runStepProgram(
  run: ProgramRun,
  step: WindowSystemStep,
): Promise<ProgramOutcome> {
  if (step.kind === "activate" || step.kind === "reopen")
    return run("open", ["-a", step.app]);
  if (step.kind === "cycle-windows")
    return run("osascript", ["-l", "JavaScript", "-e", cycleWindowsScript]);
  return run("osascript", ["-e", restoreFinderScript]);
}

async function frontAfterStep(
  step: WindowSystemStep,
  cycle: WindowCycleOutcome | undefined,
  options: FocusStepInput | undefined,
  readFrontmost: () => Promise<FrontmostApp>,
): Promise<FrontmostWindow | undefined> {
  if (cycle !== undefined && cycle.app !== null)
    return {
      name: cycle.app,
      window: cycle.after,
      number: cycle.landedNumber ?? null,
    };
  if (step.kind === "activate" && options?.readFrontAfter !== false)
    return landedFromFrontmost(await readFrontmost());
  return undefined;
}

export function realAppWindows(run: ProgramRun): RealAppWindows {
  async function frontmostProcess(): Promise<FrontmostApp> {
    const outcome = await run("osascript", [
      "-l",
      "JavaScript",
      "-e",
      frontmostScript,
    ]);
    const failure = problemWith(outcome);
    if (failure !== undefined)
      return { readable: false, reason: `System Events: ${failure}` };
    const parsed = json(outcome.stdout.trim());
    const reading = readingOf(parsed);
    return reading === null
      ? { readable: false, reason: "System Events named no app" }
      : {
          readable: true,
          name: reading.name,
          window: reading.window,
          windowSubrole:
            typeof field(parsed, "subrole") === "string"
              ? String(field(parsed, "subrole"))
              : null,
          windowNumber: titleOf(field(parsed, "number")),
          windowBounds: boundsText(field(parsed, "bounds")),
          modifiers: names(field(parsed, "modifiers")),
        };
  }
  return {
    frontmostProcess,
    async snapshot(options) {
      const outcome = await run("osascript", [
        "-l",
        "JavaScript",
        "-e",
        pressSnapshotScript,
        options.includeChrome ? "1" : "0",
      ]);
      const failure = problemWith(outcome);
      if (failure !== undefined)
        return { ok: false, reason: `System Events: ${failure}` };
      return readPressSnapshot(outcome.stdout.trim(), options);
    },
    async perform(step, options) {
      const outcome = await runStepProgram(run, step);
      const failure = problemWith(outcome);
      const cycle =
        step.kind === "cycle-windows" && failure === undefined
          ? cycleReading(outcome.stdout.trim())
          : undefined;
      const noWindows =
        cycle?.windows === 0
          ? "the app has no standard window to cycle"
          : undefined;
      const succeeded = failure === undefined && noWindows === undefined;
      const front = succeeded
        ? await frontAfterStep(step, cycle, options, frontmostProcess)
        : undefined;
      return {
        observed: outcome.observed,
        succeeded,
        failure: failure ?? noWindows,
        cycle,
        front,
      };
    },
    async accessibility() {
      const outcome = await run("osascript", [
        "-l",
        "JavaScript",
        "-e",
        accessibilityScript,
      ]);
      const failure = problemWith(outcome);
      if (failure !== undefined)
        return { granted: false, reason: `Accessibility check: ${failure}` };
      const parsed = json(outcome.stdout.trim());
      return field(parsed, "trusted") === true
        ? { granted: true }
        : {
            granted: false,
            reason: "Accessibility permission is not granted.",
          };
    },
  };
}
