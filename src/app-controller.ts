import type { WindowSystemStep } from "./rules.ts";

export type ProgramName = "osascript" | "open";

export type ProgramOutcome = {
  readonly observed: boolean;
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
  readonly durationMilliseconds: number;
};

type AppWindow = {
  readonly name: string;
  readonly window: string | null;
};

export type WindowCycleOutcome = {
  readonly app: string | null;
  readonly windows: number;
  readonly raised: string | null;
  readonly before: string | null;
  readonly after: string | null;
  readonly landedNumber?: string | null;
  readonly modifiers: readonly string[];
};

export type FocusStepResult = {
  readonly observed: boolean;
  readonly succeeded: boolean;
  readonly failure: string | undefined;
  readonly cycle: WindowCycleOutcome | undefined;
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
) => Promise<ProgramOutcome>;

export type RealAppWindows = {
  readonly frontmostProcess: () => Promise<FrontmostApp>;
  readonly perform: (step: WindowSystemStep) => Promise<FocusStepResult>;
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
${windowNumberAt.toString()}
function windowIdentity(process, index) {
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
  if (positions === null || sizes === null) return { number: null, bounds: bounds };
  try {
    const frames = positions.map((at, at_index) => minimised[at_index] === true ? null : [at[0], at[1], sizes[at_index][0], sizes[at_index][1]]);
    const listed = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements, 0)));
    return { number: windowNumberAt(listed, process.unixId(), frames, index), bounds: bounds };
  } catch (error) { return { number: null, bounds: bounds }; }
}
function windowNumber(process, index) {
  return windowIdentity(process, index).number;
}
function frontWindow() {
  const front = Application("System Events").processes.whose({ frontmost: true })[0];
  let window = null;
  let subrole = null;
  try { window = front.windows[0].name(); } catch (error) {}
  try { subrole = front.windows[0].subrole(); } catch (error) {}
  const identity = windowIdentity(front, 0);
  return { name: front.name(), window: window, subrole: subrole, number: identity.number, bounds: identity.bounds };
}
`;

const frontmostScript = `ObjC.import("AppKit");ObjC.import("CoreGraphics");${modifierNames}
const front = frontWindow();
JSON.stringify({ name: front.name, window: front.window, subrole: front.subrole, number: front.number, bounds: front.bounds, modifiers: modifierNames() });`;

const cycleWindowsScript = `ObjC.import("AppKit");ObjC.import("CoreGraphics");${modifierNames}
const front = Application("System Events").processes.whose({ frontmost: true })[0];
function listOf(read) {
  try { return read(); } catch (error) { return []; }
}
const subroles = listOf(() => front.windows.subrole());
const minimised = listOf(() => front.windows.attributes.byName("AXMinimized").value());
const titles = listOf(() => front.windows.name());
const standard = [];
subroles.forEach((subrole, index) => {
  if (subrole === "AXStandardWindow" && minimised[index] === false) standard.push(index);
});
const before = titles.length > 0 ? titles[0] : null;
let raised = null;
let landed = standard.length > 0 ? standard[0] : null;
if (standard.length > 1) {
  const rearmost = standard[standard.length - 1];
  raised = titles[rearmost] === undefined ? null : titles[rearmost];
  landed = rearmost;
}
const landedNumber = landed === null ? null : windowNumber(front, landed);
if (standard.length > 1) front.windows[landed].actions.byName("AXRaise").perform();
JSON.stringify({
  app: front.name(),
  windows: standard.length,
  raised: raised,
  before: before,
  after: standard.length > 1 ? raised : before,
  landedNumber: landedNumber,
  modifiers: modifierNames(),
});`;

const restoreFinderScript = `tell application "Finder"
  if (count of Finder windows) is 0 then
    make new Finder window to home
  end if
  set collapsed of Finder window 1 to false
  set index of Finder window 1 to 1
  activate
end tell`;

const reasonBytes = 240;

export function problemWith(outcome: ProgramOutcome): string | undefined {
  if (outcome.timedOut)
    return `no answer within ${String(outcome.durationMilliseconds)} ms; a permission prompt may be waiting`;
  if (!outcome.observed) return "the program was not seen to stop";
  if (outcome.exitCode === 0) return undefined;
  const detail = outcome.stderr.trim().slice(0, reasonBytes);
  return detail.length > 0
    ? `exit ${String(outcome.exitCode)}: ${detail}`
    : `exit ${String(outcome.exitCode)}`;
}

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
  } catch {
    return undefined;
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

export function realAppWindows(run: ProgramRun): RealAppWindows {
  return {
    async frontmostProcess() {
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
    },
    async perform(step) {
      const outcome =
        step.kind === "activate" || step.kind === "reopen"
          ? await run("open", ["-a", step.app])
          : step.kind === "cycle-windows"
            ? await run("osascript", [
                "-l",
                "JavaScript",
                "-e",
                cycleWindowsScript,
              ])
            : await run("osascript", ["-e", restoreFinderScript]);
      const failure = problemWith(outcome);
      const cycle =
        step.kind === "cycle-windows" && failure === undefined
          ? cycleReading(outcome.stdout.trim())
          : undefined;
      const noWindows =
        cycle?.windows === 0
          ? "the app has no standard window to cycle"
          : undefined;
      return {
        observed: outcome.observed,
        succeeded: failure === undefined && noWindows === undefined,
        failure: failure ?? noWindows,
        cycle,
      };
    },
  };
}
