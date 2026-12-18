import type { ProgramRun } from "./real-app-windows.ts";
import { problemWith } from "./rules.ts";
import type { FrontmostWindow, ProgramOutcome } from "./rules.ts";
import type { ChromeWindow } from "../profile-cycle/rules.ts";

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
  const process = chromeProcess();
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
  const chrome = Application("Google Chrome");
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
  return JSON.stringify({ purpose, version, profiles, windows, seen });
}`;

const runningScript = `
function run() {
  const purpose = "hyperflow-chrome-running";
  const chrome = Application("Google Chrome");
  const running = chrome.running();
  let showing = null;
  let minimised = null;
  if (running) {
    try {
      const flags = chrome.windows.minimized();
      minimised = flags.filter((flag) => flag === true).length;
      showing = flags.length - minimised;
    } catch (error) {}
  }
  return JSON.stringify({ purpose, running, showing, minimised });
}`;

const restoreScript = `
function run(argv) {
  const purpose = "hyperflow-chrome-restore";
  const chrome = Application("Google Chrome");
  const window = chrome.windows.byId(Number(argv[0]));
  try { window.minimized = false; window.index = 1; } catch (error) {
    return JSON.stringify({ purpose, done: false });
  }
  chrome.activate();
  return JSON.stringify({ purpose, done: true, after: argv[1] });
}`;

const openProfileScript = `ObjC.import("Foundation");${chromeWindows}
function windowIds() {
  try { return Application("Google Chrome").windows.id().map(String); } catch (error) { return null; }
}
function run(argv) {
  const purpose = "hyperflow-chrome-open-profile";
  const process = chromeProcess();
  const shown = standardWindows(process).length;
  const before = windowIds();
  process.menuBars[0].menuBarItems.byName("Profiles").menus[0].menuItems.byName(argv[0]).click();
  const began = Date.now();
  let windows = standardWindows(process);
  let now = windowIds();
  const grew = () => windows.length > shown && (before === null || now === null || now.length > before.length);
  while (!grew() && Date.now() - began < 1500) {
    $.NSThread.sleepForTimeInterval(0.1);
    windows = standardWindows(process);
    now = windowIds();
  }
  if (windows.length <= shown) return JSON.stringify({ purpose, done: false });
  return JSON.stringify({ purpose, done: true, after: windows[0].title, before, now });
}`;

const raiseScript = `
function run(argv) {
  const purpose = "hyperflow-chrome-raise";
  const chrome = Application("Google Chrome");
  const window = chrome.windows.byId(Number(argv[0]));
  try { window.index = 1; } catch (error) {
    return JSON.stringify({ purpose, done: false });
  }
  chrome.activate();
  return JSON.stringify({ purpose, done: true, after: argv[1] });
}`;

type ChromeWindowsRead =
  | {
      readonly readable: true;
      readonly version: string | null;
      readonly profiles: readonly string[] | null;
      readonly windows: readonly ChromeWindow[];
    }
  | { readonly readable: false; readonly reason: string };

export type ChromeStep =
  | {
      readonly observed: boolean;
      readonly done: true;
      readonly after: string | null;
      readonly front?: FrontmostWindow | undefined;
      readonly opened?: string;
      readonly unrecorded?: string;
    }
  | {
      readonly observed: boolean;
      readonly done: false;
      readonly vanished: boolean;
      readonly failure: string;
    };

type ShowingWindows = {
  readonly running: boolean;
  readonly showing: number | null;
  readonly minimised: number | null;
};

export type ChromeController = {
  readonly readWindows: () => Promise<ChromeWindowsRead>;
  readonly raiseWindow: (id: string, title: string) => Promise<ChromeStep>;
  readonly openProfile: (profile: string) => Promise<ChromeStep>;
  readonly showing: () => Promise<ShowingWindows | undefined>;
  readonly restoreWindow: (id: string, title: string) => Promise<ChromeStep>;
};

function parsed(outcome: ProgramOutcome): unknown {
  try {
    const value: unknown = JSON.parse(outcome.stdout.trim());
    return value;
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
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

function boundsOf(value: unknown): string {
  return Array.isArray(value) ? value.map(String).join(",") : "";
}

function listed(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function chromeWindowsFromResult(
  windowsValue: unknown,
  seenValue: unknown,
): readonly ChromeWindow[] {
  const seen = listed(seenValue).map((item) => ({
    title:
      typeof field(item, "title") === "string"
        ? String(field(item, "title"))
        : "",
    bounds: boundsOf(field(item, "bounds")),
  }));
  const windows = listed(windowsValue).flatMap((item) => {
    const id = field(item, "id");
    const title = field(item, "title");
    return typeof id === "string"
      ? [
          {
            id,
            title: typeof title === "string" ? title : "",
            minimised: field(item, "minimised") === true,
            bounds: boundsOf(field(item, "bounds")),
          },
        ]
      : [];
  });
  return windows.map((window) => {
    const candidates = seen.filter((item) => item.bounds === window.bounds);
    const twins = windows.filter((other) => other.bounds === window.bounds);
    const byTab = candidates.filter((item) =>
      item.title.startsWith(`${window.title} - Google Chrome`),
    );
    const single =
      candidates.length === 1 && twins.length === 1
        ? candidates[0]
        : byTab.length === 1
          ? byTab[0]
          : undefined;
    return {
      id: window.id,
      title: window.title,
      minimised: window.minimised,
      seenTitle: single?.title ?? null,
      ambiguous: single === undefined && candidates.length > 0,
      bounds: window.bounds,
    };
  });
}

export function chromeWindowsRead(value: unknown): ChromeWindowsRead {
  const version = field(value, "version");
  return {
    readable: true,
    version: typeof version === "string" ? version : null,
    profiles: texts(field(value, "profiles")),
    windows: chromeWindowsFromResult(
      field(value, "windows"),
      field(value, "seen"),
    ),
  };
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
  const windowTitle = typeof after === "string" ? after : null;
  return field(value, "done") === true
    ? {
        observed: true,
        done: true,
        after: windowTitle,
        front: { name: "Google Chrome", window: windowTitle },
      }
    : {
        observed: true,
        done: false,
        vanished: true,
        failure: `Chrome could not ${action}`,
      };
}

function openedWindow(
  value: unknown,
): { readonly opened: string } | { readonly unrecorded: string } {
  const before = texts(field(value, "before"));
  const now = texts(field(value, "now"));
  if (before === null || now === null)
    return { unrecorded: "Chrome's window ids could not be read" };
  const created = now.filter((id) => !before.includes(id));
  const [only] = created;
  return created.length === 1 && only !== undefined
    ? { opened: only }
    : {
        unrecorded: `${String(created.length)} new windows appeared after the profile click`,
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
      return chromeWindowsRead(parsed(outcome));
    },
    async openProfile(profile) {
      const outcome = await script(openProfileScript, [profile]);
      const step = stepOf(outcome, "open a window for that profile");
      return step.done ? { ...step, ...openedWindow(parsed(outcome)) } : step;
    },
    async showing() {
      const outcome = await script(runningScript, []);
      if (problemWith(outcome) !== undefined) return undefined;
      const value = parsed(outcome);
      const running = field(value, "running");
      const count = (key: string) => {
        const found = field(value, key);
        return typeof found === "number" ? found : null;
      };
      return typeof running === "boolean"
        ? { running, showing: count("showing"), minimised: count("minimised") }
        : undefined;
    },
    async restoreWindow(id, title) {
      return stepOf(
        await script(restoreScript, [id, title]),
        "restore that window",
      );
    },
    async raiseWindow(id, title) {
      return stepOf(
        await script(raiseScript, [id, title]),
        "raise that window",
      );
    },
  };
}
