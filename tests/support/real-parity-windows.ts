import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ProgramRun } from "../../src/window-system/real-app-windows.ts";
import type { ProgramOutcome } from "../../src/window-system/rules.ts";
import { realWindowSystem } from "../../src/window-system/window-system.ts";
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
  const purpose = "parity-probe";
  const se = Application("System Events");
  const app = Application(argv[0]);
  const front = se.processes.whose({ frontmost: true })[0].name();
  const running = app.running();
  if (!running) return JSON.stringify({ front, running, visible: false, windows: [], axFullScreen: [] });
  const process = se.processes.byName(argv[0]);
  const minimisedKey = { TextEdit: "miniaturized", Finder: "collapsed" }[argv[0]] ?? "minimized";
  const windows = app.windows().map((w) => ({ id: String(w.id()), minimised: w[minimisedKey]() }));
  let axFullScreen = [];
  try { axFullScreen = process.windows.attributes.byName("AXFullScreen").value(); } catch (error) {}
  return JSON.stringify({ front, running, visible: process.visible(), windows, axFullScreen });
}`;

async function probe(run: ProgramRun, app: string): Promise<Probe> {
  const parsed: unknown = JSON.parse(await jxa(run, probeScript, app));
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
  run: ProgramRun,
  app: string,
  reached: (seen: Probe) => boolean,
): Promise<void> {
  const deadline = Date.now() + waitMilliseconds;
  for (;;) {
    const seen = await probe(run, app);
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

async function jxa(
  run: ProgramRun,
  script: string,
  ...args: string[]
): Promise<string> {
  const outcome = await run("osascript", [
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
  const purpose = "parity-open-textedit";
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
  const purpose = "parity-full-screen";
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
  const purpose = "parity-minimise";
  const window = windowOf(argv[0], argv[1]);
  if (argv[0] === "TextEdit") window.miniaturized = true;
  else window.minimized = true;
  return "ok";
}`;

const closeWindow = `${appWindow}
function run(argv) {
  const purpose = "parity-close-window";
  try { windowOf(argv[0], argv[1]).close(); } catch (error) {}
  return "ok";
}`;

const hideApp = `function run(argv) {
  const purpose = "parity-hide";
  Application("System Events").processes.byName(argv[0]).visible = false;
  return "ok";
}`;

const showApp = `function run(argv) {
  const purpose = "parity-show";
  const process = Application("System Events").processes.byName(argv[0]);
  if (process.exists()) process.visible = true;
  return "ok";
}`;

const textEditDocumentsScript = `function run() {
  const purpose = "parity-textedit-documents";
  const t = Application("TextEdit");
  if (!t.running()) return JSON.stringify({ running: false, documents: [] });
  const documents = [];
  t.windows().forEach((w) => {
    let d = null;
    try { d = w.document(); } catch (error) {}
    if (d === null || d === undefined) return;
    let file = null;
    try { file = d.path(); } catch (error) {}
    documents.push({ window: String(w.id()), modified: d.modified(), file: typeof file === "string" && file !== "" });
  });
  const count = t.documents().length;
  for (let extra = documents.length; extra < count; extra += 1)
    documents.push({ window: "", modified: true, file: true });
  return JSON.stringify({ running: true, documents });
}`;

const closeTextEditDocuments = `function run(argv) {
  const purpose = "parity-close-documents";
  const t = Application("TextEdit");
  argv.forEach((id) => { try { t.windows.byId(Number(id)).document().close({ saving: "no" }); } catch (error) {} });
  return "ok";
}`;

const quitTextEdit = `function run() {
  const purpose = "parity-quit-textedit";
  const t = Application("TextEdit");
  if (t.running() && t.documents().length === 0) t.quit();
  return "ok";
}`;

const activateApp = `function run(argv) {
  const purpose = "parity-activate";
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
  if (!existsSync(localState)) return new Map();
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

type TextEditDocument = {
  readonly window: string;
  readonly modified: boolean;
  readonly file: boolean;
};

async function textEditDocuments(
  run: ProgramRun,
): Promise<readonly TextEditDocument[]> {
  const parsed: unknown = JSON.parse(await jxa(run, textEditDocumentsScript));
  const listed: unknown = Reflect.get(Object(parsed), "documents");
  return (Array.isArray(listed) ? listed : []).map((item: unknown) => ({
    window: String(Reflect.get(Object(item), "window")),
    modified: Reflect.get(Object(item), "modified") !== false,
    file: Reflect.get(Object(item), "file") !== false,
  }));
}

async function quitTextEditWithoutDocuments(run: ProgramRun): Promise<void> {
  const documents = await textEditDocuments(run);
  if (documents.length > 0)
    throw new Error(
      `TextEdit has ${String(documents.length)} open document(s). Save and close them, then run the parity suite again; it will not close a document it did not open.`,
    );
  await jxa(run, quitTextEdit);
  await waitUntil(run, textEdit, (seen) => !seen.running);
}

async function closeOwnTextEditDocuments(
  run: ProgramRun,
  opened: ReadonlySet<string>,
): Promise<void> {
  const nothingToLose = (document: TextEditDocument) =>
    opened.has(document.window) || (!document.modified && !document.file);
  const ours = (await textEditDocuments(run)).filter(nothingToLose);
  await jxa(run, closeTextEditDocuments, ...ours.map((item) => item.window));
  const left = await textEditDocuments(run);
  if (left.length > 0)
    throw new Error(
      `TextEdit has ${String(left.length)} document(s) the parity run did not open; they are left open and TextEdit keeps running.`,
    );
  await jxa(run, quitTextEdit);
  await waitUntil(run, textEdit, (seen) => !seen.running);
}

const settleMilliseconds = 500;

async function newWindowsOnceSettled(
  run: ProgramRun,
  known: readonly string[],
): Promise<readonly { readonly id: string }[]> {
  const settled = Date.now() + settleMilliseconds;
  for (;;) {
    const made = (await probe(run, chromeApp)).windows.filter(
      (w) => !known.includes(w.id),
    );
    if (made.length > 1 || Date.now() >= settled) return made;
  }
}

async function openOwnChromeWindow(
  run: ProgramRun,
  profileDirectory: string,
): Promise<string> {
  const before = await probe(run, chromeApp);
  if (!before.running)
    throw new Error(
      "Chrome is not running. Start Chrome first, so the parity run can tell the window it opens from windows Chrome restores.",
    );
  const known = before.windows.map((w) => w.id);
  await run("open", [
    "-na",
    chromeApp,
    "--args",
    `--profile-directory=${profileDirectory}`,
    "--new-window",
  ]);
  await waitUntil(run, chromeApp, (seen) =>
    seen.windows.some((w) => !known.includes(w.id)),
  );
  const made = await newWindowsOnceSettled(run, known);
  const [only] = made;
  if (made.length !== 1 || only === undefined)
    throw new Error(
      `${String(made.length)} new windows appeared in Chrome, so the parity run cannot tell which one it opened; it will not close any of them.`,
    );
  await waitUntil(run, chromeApp, (seen) => seen.front === chromeApp);
  return only.id;
}

export type RealParityWindows = ParityWindows & {
  readonly cleanUp: () => Promise<void>;
};

export async function realParityWindows(
  run: ProgramRun = runProgram,
): Promise<RealParityWindows> {
  const system = realWindowSystem(run);
  await quitTextEditWithoutDocuments(run);
  await jxa(run, activateApp, "Finder");
  await waitUntil(run, "Finder", (seen) => seen.front === "Finder");
  const chrome = await system.chrome.readWindows();
  const realProfiles = chrome.readable ? (chrome.profiles ?? []) : [];
  const profileOf = (label: string) =>
    realProfiles[label === "P2" ? 1 : 0] ?? "";
  const folderOf = (menuName: string) =>
    [...profileFolders()].find(([name]) =>
      menuName.endsWith(`(${name})`),
    )?.[1] ?? "Default";
  const ids = new Map<string, { app: string; id: string }>();
  const titles = new Map<string, string>();
  const windowOf = (label: string) => ids.get(label) ?? { app: "", id: "" };
  const ownTextEdit = () =>
    new Set(
      [...ids.values()].filter((w) => w.app === textEdit).map((w) => w.id),
    );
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
        const id = await openOwnChromeWindow(
          run,
          folderOf(profileOf(profile ?? "P1")),
        );
        ids.set(label, { app, id });
      } else {
        const made: unknown = JSON.parse(await jxa(run, openTextEdit));
        ids.set(label, {
          app,
          id: String(Reflect.get(Object(made), "id")),
        });
        titles.set(String(Reflect.get(Object(made), "title")), label);
        await waitUntil(run, app, (seen) => seen.front === app);
      }
    },
    close: async (label) => {
      const { app, id } = windowOf(label);
      await jxa(run, closeWindow, app, id);
      await waitUntil(
        run,
        app,
        (seen) => !seen.windows.some((w) => w.id === id),
      );
    },
    minimise: async (label) => {
      const { app, id } = windowOf(label);
      await jxa(run, minimiseWindow, app, id);
      await waitUntil(run, app, (seen) =>
        seen.windows.some((w) => w.id === id && w.minimised),
      );
    },
    fullScreen: async (label) => {
      const { app, id } = windowOf(label);
      await jxa(run, raiseThenFullScreen, app, id);
      await waitUntil(
        run,
        app,
        (seen) =>
          seen.front === app &&
          seen.axFullScreen.includes(true) &&
          seen.windows[0]?.id === id,
      );
    },
    hide: async (app) => {
      await jxa(run, hideApp, app);
      await waitUntil(run, app, (seen) => !seen.visible && seen.front !== app);
    },
    switchAway: async () => {
      await jxa(run, activateApp, "Finder");
      await waitUntil(run, "Finder", (seen) => seen.front === "Finder");
    },
    quit: async (app) => {
      if (app === textEdit) await closeOwnTextEditDocuments(run, ownTextEdit());
      else await waitUntil(run, app, (seen) => !seen.running);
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
      for (const { app, id } of opened) await jxa(run, closeWindow, app, id);
      await jxa(run, showApp, chromeApp);
      await waitUntil(
        run,
        chromeApp,
        (seen) =>
          !seen.windows.some((w) => opened.some((mine) => mine.id === w.id)),
      );
      const own = ownTextEdit();
      ids.clear();
      titles.clear();
      await closeOwnTextEditDocuments(run, own);
    },
  };
}
