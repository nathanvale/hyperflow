import { problemWith } from "./app-controller.ts";
import type { ProgramOutcome, ProgramRun } from "./app-controller.ts";
import type { ChromeWindows } from "./profile-cycle.ts";

const chromeWindows = `
function chromeProcess() {
  return Application("System Events").processes.byName("Google Chrome");
}
function listOf(read) {
  try { return read(); } catch (error) { return []; }
}
function minimisedWindows(process) {
  const subroles = listOf(() => process.windows.subrole());
  const minimised = listOf(() => process.windows.attributes.byName("AXMinimized").value());
  const titles = listOf(() => process.windows.name());
  const found = [];
  subroles.forEach((subrole, index) => {
    if (minimised[index] === true)
      found.push({ index: index, title: titles[index] === undefined ? "" : titles[index] });
  });
  return found;
}
function standardWindows(process) {
  const subroles = listOf(() => process.windows.subrole());
  const minimised = listOf(() => process.windows.attributes.byName("AXMinimized").value());
  const titles = listOf(() => process.windows.name());
  const found = [];
  subroles.forEach((subrole, index) => {
    if (subrole === "AXStandardWindow" && minimised[index] === false)
      found.push({ index: index, title: titles[index] === undefined ? "" : titles[index] });
  });
  return found;
}
`;

const readScript = `${chromeWindows}
function run() {
  const purpose = "hyperflow-chrome-read";
  const titles = standardWindows(chromeProcess()).map((window) => window.title);
  const minimised = minimisedWindows(chromeProcess()).map((window) => window.title);
  let profiles = null;
  try {
    const items = chromeProcess().menuBars[0].menuBarItems.byName("Profiles").menus[0].menuItems.name();
    profiles = [];
    for (const item of items) {
      if (item === null || item === "") break;
      profiles.push(item);
    }
  } catch (error) {}
  let version = null;
  try { version = Application("Google Chrome").version(); } catch (error) {}
  return JSON.stringify({ purpose, version, titles, minimised, profiles });
}`;

const runningScript = `
function run() {
  const purpose = "hyperflow-chrome-running";
  return JSON.stringify({ purpose, running: Application("Google Chrome").running() });
}`;

const restoreScript = `${chromeWindows}
function run(argv) {
  const purpose = "hyperflow-chrome-restore";
  const process = chromeProcess();
  const windows = minimisedWindows(process);
  const wanted = windows[Number(argv[1])];
  let target = wanted !== undefined && wanted.title === argv[0] ? wanted : null;
  if (target === null)
    for (const window of windows) if (window.title === argv[0]) target = window;
  if (target === null) return JSON.stringify({ purpose, done: false });
  const window = process.windows[target.index];
  window.attributes.byName("AXMinimized").value = false;
  window.actions.byName("AXRaise").perform();
  return JSON.stringify({ purpose, done: true, after: target.title });
}`;

const openProfileScript = `ObjC.import("Foundation");${chromeWindows}
function run(argv) {
  const purpose = "hyperflow-chrome-open-profile";
  const process = chromeProcess();
  const before = standardWindows(process).length;
  process.menuBars[0].menuBarItems.byName("Profiles").menus[0].menuItems.byName(argv[0]).click();
  const began = Date.now();
  let windows = standardWindows(process);
  while (windows.length <= before && Date.now() - began < 1500) {
    $.NSThread.sleepForTimeInterval(0.1);
    windows = standardWindows(process);
  }
  if (windows.length <= before) return JSON.stringify({ purpose, done: false });
  return JSON.stringify({ purpose, done: true, after: windows[0].title });
}`;

const raiseScript = `${chromeWindows}
function run(argv) {
  const purpose = "hyperflow-chrome-raise";
  const process = chromeProcess();
  const windows = standardWindows(process);
  const wanted = windows[Number(argv[1])];
  let target = wanted !== undefined && wanted.title === argv[0] ? wanted : null;
  if (target === null)
    for (const window of windows) if (window.title === argv[0]) target = window;
  if (target === null) return JSON.stringify({ purpose, done: false });
  process.windows[target.index].actions.byName("AXRaise").perform();
  return JSON.stringify({ purpose, done: true, after: target.title });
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
      readonly vanished: boolean;
      readonly failure: string;
    };

export type ChromeController = {
  readonly readWindows: () => Promise<ChromeWindowsRead>;
  readonly raiseWindow: (title: string, index: number) => Promise<ChromeStep>;
  readonly openProfile: (profile: string) => Promise<ChromeStep>;
  readonly isRunning: () => Promise<boolean | undefined>;
  readonly restoreWindow: (title: string, index: number) => Promise<ChromeStep>;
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
    return {
      observed: outcome.observed,
      done: false,
      vanished: false,
      failure,
    };
  const value = parsed(outcome);
  const after = field(value, "after");
  return field(value, "done") === true
    ? {
        observed: true,
        done: true,
        after: typeof after === "string" ? after : null,
      }
    : {
        observed: true,
        done: false,
        vanished: true,
        failure: `Chrome could not ${action}`,
      };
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
        titles: texts(field(value, "titles")) ?? [],
        minimised: texts(field(value, "minimised")) ?? [],
        profiles: texts(field(value, "profiles")),
      };
    },
    async openProfile(profile) {
      return stepOf(
        await script(openProfileScript, [profile]),
        "open a window for that profile",
      );
    },
    async isRunning() {
      const outcome = await script(runningScript, []);
      if (problemWith(outcome) !== undefined) return undefined;
      const running = field(parsed(outcome), "running");
      return typeof running === "boolean" ? running : undefined;
    },
    async restoreWindow(title, index) {
      return stepOf(
        await script(restoreScript, [title, String(index)]),
        "restore that window",
      );
    },
    async raiseWindow(title, index) {
      return stepOf(
        await script(raiseScript, [title, String(index)]),
        "raise that window",
      );
    },
  };
}
