import { afterEach, beforeEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import type { ProgramRun } from "../src/window-system/real-app-windows.ts";
import type { ProgramOutcome } from "../src/window-system/rules.ts";
import { chromeApp, textEdit } from "./support/parity-suite.ts";
import { realParityWindows } from "./support/real-parity-windows.ts";
import { testFolder } from "./support/test-folder.ts";

type FakeDocument = {
  readonly window: string;
  readonly modified: boolean;
  readonly file: boolean;
};

type FakeMac = {
  front: string;
  readonly textEdit: { running: boolean; documents: FakeDocument[] };
  readonly chrome: { running: boolean; windows: string[]; opens: number };
  nextId: number;
};

function fakeMac(): FakeMac {
  return {
    front: "Finder",
    textEdit: { running: false, documents: [] },
    chrome: { running: true, windows: ["1"], opens: 1 },
    nextId: 100,
  };
}

const answer = (stdout: string): Promise<ProgramOutcome> =>
  Promise.resolve({
    observed: true,
    exitCode: 0,
    stdout,
    stderr: "",
    timedOut: false,
    durationMilliseconds: 0,
  });

function probe(mac: FakeMac, app: string): string {
  const windows =
    app === textEdit
      ? mac.textEdit.documents.map((document) => document.window)
      : app === chromeApp
        ? mac.chrome.windows
        : [];
  const running =
    app === textEdit
      ? mac.textEdit.running
      : app === chromeApp
        ? mac.chrome.running
        : true;
  return JSON.stringify({
    front: mac.front,
    running,
    visible: true,
    windows: windows.map((id) => ({ id, minimised: false })),
    axFullScreen: [],
  });
}

function newId(mac: FakeMac): string {
  mac.nextId += 1;
  return String(mac.nextId);
}

function closeWindows(mac: FakeMac, ids: readonly string[]) {
  mac.textEdit.documents = mac.textEdit.documents.filter(
    (document) => !ids.includes(document.window),
  );
  mac.chrome.windows = mac.chrome.windows.filter((id) => !ids.includes(id));
}

function osascript(mac: FakeMac, script: string, argv: readonly string[]) {
  const purpose = /purpose = "([^"]+)"/u.exec(script)?.[1] ?? "";
  const [app = ""] = argv;
  if (purpose === "parity-probe") return probe(mac, app);
  if (purpose === "parity-textedit-documents")
    return JSON.stringify({
      running: mac.textEdit.running,
      documents: mac.textEdit.documents,
    });
  if (purpose === "parity-open-textedit") {
    const window = newId(mac);
    mac.textEdit.running = true;
    mac.textEdit.documents.unshift({ window, modified: false, file: false });
    mac.front = textEdit;
    return JSON.stringify({ id: window, title: "Untitled" });
  }
  if (purpose === "parity-close-window") closeWindows(mac, [argv[1] ?? ""]);
  if (purpose === "parity-close-documents") closeWindows(mac, argv);
  if (purpose === "parity-quit-textedit") {
    mac.textEdit.documents = [];
    mac.textEdit.running = false;
  }
  if (purpose === "parity-activate") mac.front = app;
  if (script.includes("hyperflow-chrome-read"))
    return JSON.stringify({ profiles: ["P1", "P2"], windows: [], seen: [] });
  return "ok";
}

function fakeRun(mac: FakeMac): ProgramRun {
  return (tool, args) => {
    if (tool === "open") {
      for (let made = 0; made < mac.chrome.opens; made += 1)
        mac.chrome.windows.unshift(newId(mac));
      mac.chrome.running = true;
      mac.front = chromeApp;
      return answer("");
    }
    return answer(osascript(mac, args[3] ?? "", args.slice(4)));
  };
}

async function failureOf(promise: Promise<unknown>): Promise<string> {
  return promise.then(
    () => "no failure",
    (error: unknown) => String(error),
  );
}

let home = "";
const realHome = process.env.HOME;

beforeEach(() => {
  home = testFolder("hyperflow-parity-home-");
  process.env.HOME = home;
});

afterEach(() => {
  process.env.HOME = realHome;
  rmSync(home, { recursive: true, force: true });
});

const unsaved: FakeDocument = { window: "7", modified: true, file: false };

test("a parity run refuses to start while TextEdit has documents, and leaves them open", async () => {
  const mac = fakeMac();
  mac.textEdit.running = true;
  mac.textEdit.documents = [unsaved];
  expect(await failureOf(realParityWindows(fakeRun(mac)))).toContain(
    "TextEdit has 1 open document",
  );
  expect(mac.textEdit.documents).toEqual([unsaved]);
});

test("cleanup closes the documents the run opened and an empty untitled one, then quits TextEdit", async () => {
  const mac = fakeMac();
  const desk = await realParityWindows(fakeRun(mac));
  await desk.open(textEdit, "w1");
  mac.textEdit.documents.push({ window: "50", modified: false, file: false });
  await desk.cleanUp();
  expect(mac.textEdit).toEqual({ running: false, documents: [] });
});

test("cleanup leaves open a document the run did not open, and says so", async () => {
  const mac = fakeMac();
  const desk = await realParityWindows(fakeRun(mac));
  await desk.open(textEdit, "w1");
  const yours: FakeDocument = { window: "60", modified: true, file: true };
  mac.textEdit.documents.push(yours);
  expect(await failureOf(desk.cleanUp())).toContain("did not open");
  expect(mac.textEdit.documents).toEqual([yours]);
});

test("a Chrome window is not taken as the run's own when two windows appeared", async () => {
  const mac = fakeMac();
  mac.chrome.opens = 2;
  const desk = await realParityWindows(fakeRun(mac));
  expect(await failureOf(desk.open(chromeApp, "c1", "P1"))).toContain(
    "2 new windows",
  );
  await desk.cleanUp();
  expect(mac.chrome.windows).toHaveLength(3);
});

test("a parity run will not open a Chrome window while Chrome is not running", async () => {
  const mac = fakeMac();
  mac.chrome.running = false;
  mac.chrome.windows = [];
  const desk = await realParityWindows(fakeRun(mac));
  expect(await failureOf(desk.open(chromeApp, "c1", "P1"))).toContain(
    "Chrome is not running",
  );
  expect(mac.chrome.windows).toEqual([]);
});
