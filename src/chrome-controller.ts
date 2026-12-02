import { problemWith } from "./app-controller.ts";
import type { ProgramOutcome, ProgramRun } from "./app-controller.ts";
import type { ChromeWindows } from "./profile-cycle.ts";

const standardWindows = `
function chromeProcess() {
  return Application("System Events").processes.byName("Google Chrome");
}
function standardWindows(process) {
  const found = [];
  for (const candidate of process.windows()) {
    try {
      if (
        candidate.subrole() === "AXStandardWindow" &&
        candidate.attributes.byName("AXMinimized").value() === false
      )
        found.push(candidate);
    } catch (error) {}
  }
  return found;
}
function frontTitle(process) {
  try { return process.windows[0].name(); } catch (error) { return null; }
}
`;

const readScript = `${standardWindows}
function run() {
  const purpose = "hyperflow-chrome-read";
  const process = chromeProcess();
  const titles = standardWindows(process).map((window) => {
    try { return window.name(); } catch (error) { return ""; }
  });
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
  try { version = Application("Google Chrome").version(); } catch (error) {}
  return JSON.stringify({ purpose, version, profiles, titles });
}`;

const raiseScript = `ObjC.import("Foundation");${standardWindows}
function run(argv) {
  const purpose = "hyperflow-chrome-raise";
  const process = chromeProcess();
  const windows = standardWindows(process);
  const index = Number(argv[1]);
  let target = null;
  try { if (windows[index].name() === argv[0]) target = windows[index]; } catch (error) {}
  if (target === null)
    for (const window of windows) {
      try { if (window.name() === argv[0]) target = window; } catch (error) {}
    }
  if (target === null) return JSON.stringify({ purpose, done: false, after: frontTitle(process) });
  target.actions.byName("AXRaise").perform();
  $.NSThread.sleepForTimeInterval(0.35);
  return JSON.stringify({ purpose, done: true, after: frontTitle(process) });
}`;

const openProfileScript = `ObjC.import("Foundation");${standardWindows}
function run(argv) {
  const purpose = "hyperflow-chrome-open-profile";
  const process = chromeProcess();
  process.menuBars[0].menuBarItems.byName("Profiles").menus[0].menuItems.byName(argv[0]).click();
  $.NSThread.sleepForTimeInterval(1.0);
  return JSON.stringify({ purpose, done: true, after: frontTitle(process) });
}`;

export type ChromeWindowsRead =
  | ({ readonly readable: true } & ChromeWindows)
  | { readonly readable: false; readonly reason: string };

export type ChromeStep =
  | {
      readonly observed: boolean;
      readonly done: true;
      readonly after: string | null;
    }
  | {
      readonly observed: boolean;
      readonly done: false;
      readonly failure: string;
    };

export type ChromeController = {
  readonly readWindows: () => Promise<ChromeWindowsRead>;
  readonly raiseWindow: (title: string, index: number) => Promise<ChromeStep>;
  readonly openProfile: (profile: string) => Promise<ChromeStep>;
};

function parsed(outcome: ProgramOutcome): unknown {
  try {
    const value: unknown = JSON.parse(outcome.stdout.trim());
    return value;
  } catch {
    return undefined;
  }
}

function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? Reflect.get(value, key)
    : undefined;
}

function texts(value: unknown): readonly string[] | null {
  if (!Array.isArray(value)) return null;
  const items: unknown[] = value;
  return items.map((item) => (typeof item === "string" ? item : ""));
}

function stepOf(outcome: ProgramOutcome, action: string): ChromeStep {
  const failure = problemWith(outcome);
  if (failure !== undefined)
    return { observed: outcome.observed, done: false, failure };
  const value = parsed(outcome);
  const after = field(value, "after");
  return field(value, "done") === true
    ? {
        observed: true,
        done: true,
        after: typeof after === "string" ? after : null,
      }
    : { observed: true, done: false, failure: `Chrome could not ${action}` };
}

export function chromeController(run: ProgramRun): ChromeController {
  const script = (text: string, args: readonly string[]) =>
    run("osascript", ["-l", "JavaScript", "-e", text, ...args]);
  return {
    async readWindows() {
      const outcome = await script(readScript, []);
      const failure = problemWith(outcome);
      if (failure !== undefined)
        return { readable: false, reason: `System Events: ${failure}` };
      const value = parsed(outcome);
      const version = field(value, "version");
      return {
        readable: true,
        version: typeof version === "string" ? version : null,
        profiles: texts(field(value, "profiles")),
        titles: texts(field(value, "titles")) ?? [],
      };
    },
    async raiseWindow(title, index) {
      return stepOf(
        await script(raiseScript, [title, String(index)]),
        "raise that window",
      );
    },
    async openProfile(profile) {
      return stepOf(
        await script(openProfileScript, [profile]),
        "open that profile",
      );
    },
  };
}
