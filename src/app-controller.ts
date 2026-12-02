import type { FocusStep } from "./rules.ts";

export type ProgramName = "osascript" | "open";

export type ProgramOutcome = {
  readonly observed: boolean;
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
  readonly durationMilliseconds: number;
};

export type AppWindow = {
  readonly name: string;
  readonly window: string | null;
};

export type WindowCycleOutcome = {
  readonly modifiersAtStart: readonly string[];
  readonly waitedMilliseconds: number | null;
  readonly modifiersAtSend: readonly string[];
  readonly after: AppWindow | null;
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
      readonly modifiers: readonly string[];
    }
  | { readonly readable: false; readonly reason: string };

export type ProgramRun = (
  tool: ProgramName,
  args: readonly string[],
) => Promise<ProgramOutcome>;

export type AppController = {
  readonly frontmostProcess: () => Promise<FrontmostApp>;
  readonly perform: (step: FocusStep) => Promise<FocusStepResult>;
};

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
function frontWindow() {
  const front = Application("System Events").processes.whose({ frontmost: true })[0];
  let window = null;
  try { window = front.windows[0].name(); } catch (error) {}
  return { name: front.name(), window: window };
}
`;

const frontmostScript = `ObjC.import("AppKit");${modifierNames}
const front = frontWindow();
JSON.stringify({ name: front.name, window: front.window, modifiers: modifierNames() });`;

const cycleWindowsScript = `ObjC.import("AppKit");
ObjC.import("Foundation");${modifierNames}
const modifiersAtStart = modifierNames();
const began = Date.now();
while (modifierNames().length > 0 && Date.now() - began < 1500)
  $.NSThread.sleepForTimeInterval(0.02);
const waitedMilliseconds = Date.now() - began;
const modifiersAtSend = modifierNames();
Application("System Events").keystroke("n", { using: "option down" });
$.NSThread.sleepForTimeInterval(0.35);
JSON.stringify({ modifiersAtStart, waitedMilliseconds, modifiersAtSend, after: frontWindow() });`;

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

function cycleReading(text: string): WindowCycleOutcome | undefined {
  const parsed = json(text);
  if (parsed === undefined) return undefined;
  const waited = field(parsed, "waitedMilliseconds");
  return {
    modifiersAtStart: names(field(parsed, "modifiersAtStart")),
    waitedMilliseconds: typeof waited === "number" ? waited : null,
    modifiersAtSend: names(field(parsed, "modifiersAtSend")),
    after: readingOf(field(parsed, "after")),
  };
}

export function appController(run: ProgramRun): AppController {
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
            modifiers: names(field(parsed, "modifiers")),
          };
    },
    async perform(step) {
      const outcome =
        step.kind === "activate"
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
      return {
        observed: outcome.observed,
        succeeded: failure === undefined,
        failure,
        cycle:
          step.kind === "cycle-windows" && failure === undefined
            ? cycleReading(outcome.stdout.trim())
            : undefined,
      };
    },
  };
}
