import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ProgramOutcome } from "../../src/app-controller.ts";
import { realWindowSystem } from "../../src/window-system.ts";
import type { ParityWindows } from "./parity-suite.ts";
import { chromeApp, textEdit } from "./parity-suite.ts";

const programs = {
  osascript: Bun.which("osascript") ?? "osascript",
  open: Bun.which("open") ?? "open",
};
const waitMilliseconds = 8_000;

type Probe = {
  readonly front: string;
  readonly running: boolean;
  readonly visible: boolean;
  readonly windows: readonly {
    readonly id: string;
    readonly minimised: boolean;
  }[];
  readonly axFullScreen: readonly boolean[];
};

const probeScript = `function run(argv) {
  const se = Application("System Events");
  const app = Application(argv[0]);
  const front = se.processes.whose({ frontmost: true })[0].name();
  const running = app.running();
  if (!running) return JSON.stringify({ front, running, visible: false, windows: [], axFullScreen: [] });
  const process = se.processes.byName(argv[0]);
  const minimisedKey = argv[0] === "TextEdit" ? "miniaturized" : "minimized";
  const windows = app.windows().map((w) => ({ id: String(w.id()), minimised: w[minimisedKey]() }));
  let axFullScreen = [];
  try { axFullScreen = process.windows.attributes.byName("AXFullScreen").value(); } catch (error) {}
  return JSON.stringify({ front, running, visible: process.visible(), windows, axFullScreen });
}`;

async function probe(app: string): Promise<Probe> {
  const parsed: unknown = JSON.parse(await jxa(probeScript, app));
  const read = (key: string): unknown => Reflect.get(Object(parsed), key);
  const listed = (key: string): unknown[] => {
    const value = read(key);
    return Array.isArray(value) ? value : [];
  };
  return {
    front: String(read("front")),
    running: read("running") === true,
    visible: read("visible") === true,
    windows: listed("windows").map((item) => ({
      id: String(Reflect.get(Object(item), "id")),
      minimised: Reflect.get(Object(item), "minimised") === true,
    })),
    axFullScreen: listed("axFullScreen").map((item) => item === true),
  };
}

async function waitUntil(
  app: string,
  reached: (seen: Probe) => boolean,
): Promise<void> {
  const deadline = Date.now() + waitMilliseconds;
  for (;;) {
    const seen = await probe(app);
    if (reached(seen)) return;
    if (Date.now() > deadline)
      throw new Error(`${app} did not settle: ${JSON.stringify(seen)}`);
  }
}

async function runProgram(
  tool: "osascript" | "open",
  args: readonly string[],
): Promise<ProgramOutcome> {
  const began = Date.now();
  const child = Bun.spawn([programs[tool], ...args], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const exitCode = await child.exited;
  return {
    observed: true,
    exitCode,
    stdout: await new Response(child.stdout).text(),
    stderr: await new Response(child.stderr).text(),
    timedOut: false,
    durationMilliseconds: Date.now() - began,
  };
}

async function jxa(script: string, ...args: string[]): Promise<string> {
  const outcome = await runProgram("osascript", [
    "-l",
    "JavaScript",
    "-e",
    script,
    ...args,
  ]);
  if (outcome.exitCode !== 0)
    throw new Error(`osascript failed: ${outcome.stderr.trim()}`);
  return outcome.stdout.trim();
}

const openTextEdit = `function run() {
  const t = Application("TextEdit");
  if (!t.running()) { t.launch(); delay(1); }
  t.activate();
  t.Document().make();
  delay(0.4);
  const w = t.windows[0];
  return JSON.stringify({ id: String(w.id()), title: w.name() });
}`;

const appWindow = `function windowOf(app, id) {
  return Application(app).windows.byId(Number(id));
}`;

const raiseThenFullScreen = `${appWindow}
function run(argv) {
  const app = Application(argv[0]);
  windowOf(argv[0], argv[1]).index = 1;
  app.activate();
  delay(0.5);
  const process = Application("System Events").processes.byName(argv[0]);
  process.windows[0].attributes.byName("AXFullScreen").value = true;
  return "ok";
}`;

const minimiseWindow = `${appWindow}
function run(argv) {
  const window = windowOf(argv[0], argv[1]);
  if (argv[0] === "TextEdit") window.miniaturized = true;
  else window.minimized = true;
  return "ok";
}`;

const closeWindow = `${appWindow}
function run(argv) {
  try { windowOf(argv[0], argv[1]).close(); } catch (error) {}
  return "ok";
}`;

const hideApp = `function run(argv) {
  Application("System Events").processes.byName(argv[0]).visible = false;
  return "ok";
}`;

const showApp = `function run(argv) {
  const process = Application("System Events").processes.byName(argv[0]);
  if (process.exists()) process.visible = true;
  return "ok";
}`;

const quitTextEdit = `function run() {
  const t = Application("TextEdit");
  if (!t.running()) return "ok";
  t.documents().forEach((d) => { try { d.close({ saving: "no" }); } catch (error) {} });
  t.quit({ saving: "no" });
  return "ok";
}`;

const activateApp = `function run(argv) {
  Application(argv[0]).activate();
  return "ok";
}`;

function profileFolders(): ReadonlyMap<string, string> {
  const home = process.env.HOME ?? "";
  const localState = join(
    home,
    "Library",
    "Application Support",
    "Google",
    "Chrome",
    "Local State",
  );
  const parsed: unknown = JSON.parse(readFileSync(localState, "utf8"));
  const cache: unknown = Reflect.get(
    Object(Reflect.get(Object(parsed), "profile")),
    "info_cache",
  );
  const entries: [string, unknown][] =
    typeof cache === "object" && cache !== null ? Object.entries(cache) : [];
  return new Map(
    entries.map(([folder, info]) => [
      String(Reflect.get(Object(info), "name")),
      folder,
    ]),
  );
}

export type RealParityWindows = ParityWindows & {
  readonly cleanUp: () => Promise<void>;
};

export async function realParityWindows(): Promise<RealParityWindows> {
  const system = realWindowSystem(runProgram);
  await jxa(quitTextEdit);
  await waitUntil(textEdit, (seen) => !seen.running);
  await jxa(activateApp, "Finder");
  await waitUntil("Finder", (seen) => seen.front === "Finder");
  const chrome = await system.chrome.readWindows();
  const realProfiles = chrome.readable ? (chrome.profiles ?? []) : [];
  const profileOf = (label: string) =>
    realProfiles[label === "P2" ? 1 : 0] ?? "";
  const folders = profileFolders();
  const folderOf = (menuName: string) =>
    [...folders].find(([name]) => menuName.endsWith(`(${name})`))?.[1] ??
    "Default";
  const ids = new Map<string, { app: string; id: string }>();
  const titles = new Map<string, string>();
  const windowOf = (label: string) => ids.get(label) ?? { app: "", id: "" };
  const redact = (text: string) =>
    realProfiles.reduce(
      (redacted, profile, at) =>
        redacted.split(profile).join(`P${String(at + 1)}`),
      text,
    );
  return {
    system,
    open: async (app, label, profile) => {
      if (app === chromeApp) {
        const before = (await probe(app)).windows.map((w) => w.id);
        await runProgram("open", [
          "-na",
          chromeApp,
          "--args",
          `--profile-directory=${folderOf(profileOf(profile ?? "P1"))}`,
          "--new-window",
        ]);
        await waitUntil(app, (seen) =>
          seen.windows.some((w) => !before.includes(w.id)),
        );
        const made = (await probe(app)).windows.find(
          (w) => !before.includes(w.id),
        );
        ids.set(label, { app, id: made?.id ?? "" });
        await waitUntil(app, (seen) => seen.front === app);
      } else {
        const made: unknown = JSON.parse(await jxa(openTextEdit));
        ids.set(label, {
          app,
          id: String(Reflect.get(Object(made), "id")),
        });
        titles.set(String(Reflect.get(Object(made), "title")), label);
        await waitUntil(app, (seen) => seen.front === app);
      }
    },
    close: async (label) => {
      const { app, id } = windowOf(label);
      await jxa(closeWindow, app, id);
      await waitUntil(app, (seen) => !seen.windows.some((w) => w.id === id));
    },
    minimise: async (label) => {
      const { app, id } = windowOf(label);
      await jxa(minimiseWindow, app, id);
      await waitUntil(app, (seen) =>
        seen.windows.some((w) => w.id === id && w.minimised),
      );
    },
    fullScreen: async (label) => {
      const { app, id } = windowOf(label);
      await jxa(raiseThenFullScreen, app, id);
      await waitUntil(
        app,
        (seen) =>
          seen.front === app &&
          seen.axFullScreen.includes(true) &&
          seen.windows[0]?.id === id,
      );
    },
    hide: async (app) => {
      await jxa(hideApp, app);
      await waitUntil(app, (seen) => !seen.visible && seen.front !== app);
    },
    switchAway: async () => {
      await jxa(activateApp, "Finder");
      await waitUntil("Finder", (seen) => seen.front === "Finder");
    },
    quit: async (app) => {
      if (app === textEdit) await jxa(quitTextEdit);
      await waitUntil(app, (seen) => !seen.running);
    },
    idOf: (label) => windowOf(label).id,
    labelOf: (text) =>
      text === null
        ? null
        : (titles.get(text) ??
          redact(text.replace(/^Untitled \d+$/, "Untitled"))),
    cleanUp: async () => {
      const opened = [...ids.values()].filter(
        ({ app, id }) => app === chromeApp && id !== "",
      );
      for (const { app, id } of opened) await jxa(closeWindow, app, id);
      await jxa(quitTextEdit);
      await jxa(showApp, chromeApp);
      await waitUntil(
        chromeApp,
        (seen) =>
          !seen.windows.some((w) => opened.some((mine) => mine.id === w.id)),
      );
      await waitUntil(textEdit, (seen) => !seen.running);
      ids.clear();
      titles.clear();
    },
  };
}
