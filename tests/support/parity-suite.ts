import type { WindowSystem } from "../../src/window-system/window-system.ts";

export const textEdit = "TextEdit";
export const chromeApp = "Google Chrome";

export type ParityWindows = {
  readonly system: WindowSystem;
  readonly open: (
    app: string,
    label: string,
    profile?: string,
  ) => Promise<void>;
  readonly close: (label: string) => Promise<void>;
  readonly minimise: (label: string) => Promise<void>;
  readonly fullScreen: (label: string) => Promise<void>;
  readonly hide: (app: string) => Promise<void>;
  readonly switchAway: () => Promise<void>;
  readonly quit: (app: string) => Promise<void>;
  readonly idOf: (label: string) => string;
  readonly labelOf: (text: string | null) => string | null;
};

export type ParityCase = {
  readonly name: string;
  readonly apps: readonly string[];
  readonly run: (desk: ParityWindows) => Promise<unknown>;
};

async function readFront(desk: ParityWindows) {
  const reading = await desk.system.snapshot({ includeChrome: false });
  return reading.ok ? reading.value.frontmost : undefined;
}

async function front(desk: ParityWindows) {
  const value = await readFront(desk);
  return value === undefined
    ? { unreadable: true }
    : {
        app: value.name,
        window: desk.labelOf(value.window),
        subrole: value.windowSubrole,
      };
}

async function frontWithBounds(desk: ParityWindows) {
  const value = await readFront(desk);
  return value === undefined
    ? { unreadable: true }
    : {
        app: value.name,
        window: desk.labelOf(value.window),
        subrole: value.windowSubrole,
        hasBounds: typeof value.windowBounds === "string",
      };
}

async function cycle(desk: ParityWindows) {
  const done = await desk.system.perform({ kind: "cycle-windows" });
  return {
    succeeded: done.succeeded,
    windows: done.cycle?.windows ?? null,
    raised: desk.labelOf(done.cycle?.raised ?? null),
    after: desk.labelOf(done.cycle?.after ?? null),
  };
}

async function ownChromeWindows(
  desk: ParityWindows,
  labels: readonly string[],
) {
  const reading = await desk.system.snapshot({ includeChrome: true });
  if (!reading.ok || reading.value.chrome.state !== "running")
    return { unreadable: true };
  const ids = new Map(labels.map((label) => [desk.idOf(label), label]));
  return reading.value.chrome.windows.flatMap((window) => {
    const label = ids.get(window.id);
    return label === undefined
      ? []
      : [
          {
            label,
            minimised: window.minimised,
            seen: desk.labelOf(window.seenTitle),
            ambiguous: window.ambiguous,
          },
        ];
  });
}

export const parityCases: readonly ParityCase[] = [
  {
    name: "textedit-not-running",
    apps: [textEdit],
    run: async (desk) => {
      await desk.quit(textEdit);
      await desk.system.perform({ kind: "activate", app: textEdit });
      return { launched: await front(desk) };
    },
  },
  {
    name: "textedit-two-windows",
    apps: [textEdit],
    run: async (desk) => {
      await desk.open(textEdit, "w1");
      await desk.open(textEdit, "w2");
      const before = await front(desk);
      const cycled = await cycle(desk);
      return { before, cycled, after: await front(desk) };
    },
  },
  {
    name: "textedit-one-of-three-minimised",
    apps: [textEdit],
    run: async (desk) => {
      await desk.open(textEdit, "w1");
      await desk.open(textEdit, "w2");
      await desk.open(textEdit, "w3");
      await desk.minimise("w2");
      const before = await front(desk);
      return { before, cycled: await cycle(desk) };
    },
  },
  {
    name: "textedit-only-minimised",
    apps: [textEdit],
    run: async (desk) => {
      await desk.open(textEdit, "w1");
      await desk.minimise("w1");
      const before = await front(desk);
      await desk.system.perform({ kind: "reopen", app: textEdit });
      return { before, reopened: await front(desk) };
    },
  },
  {
    name: "textedit-hidden",
    apps: [textEdit],
    run: async (desk) => {
      await desk.open(textEdit, "w1");
      await desk.hide(textEdit);
      const hidden = (await front(desk)).app === textEdit;
      await desk.system.perform({ kind: "activate", app: textEdit });
      return { hiddenInFront: hidden, activated: await front(desk) };
    },
  },
  {
    name: "textedit-no-windows",
    apps: [textEdit],
    run: async (desk) => {
      await desk.open(textEdit, "w1");
      await desk.close("w1");
      const before = await front(desk);
      await desk.system.perform({ kind: "reopen", app: textEdit });
      return { before, reopened: await front(desk) };
    },
  },
  {
    name: "textedit-full-screen",
    apps: [textEdit],
    run: async (desk) => {
      await desk.open(textEdit, "w1");
      await desk.open(textEdit, "w2");
      await desk.fullScreen("w2");
      const inFullScreen = await front(desk);
      const cycled = await cycle(desk);
      return { inFullScreen, cycled };
    },
  },
  {
    name: "chrome-one-window-per-profile-and-two-in-one",
    apps: [chromeApp],
    run: async (desk) => {
      await desk.open(chromeApp, "c1", "P1");
      await desk.open(chromeApp, "c2", "P2");
      await desk.open(chromeApp, "c3", "P2");
      const opened = await ownChromeWindows(desk, ["c1", "c2", "c3"]);
      await desk.system.chrome.raiseWindow(desk.idOf("c1"), "c1");
      return {
        opened,
        raised: await ownChromeWindows(desk, ["c1", "c2", "c3"]),
        front: await front(desk),
      };
    },
  },
  {
    name: "chrome-minimised-and-restored",
    apps: [chromeApp],
    run: async (desk) => {
      await desk.open(chromeApp, "c1", "P1");
      await desk.minimise("c1");
      const minimised = await ownChromeWindows(desk, ["c1"]);
      await desk.system.chrome.restoreWindow(desk.idOf("c1"), "c1");
      return {
        minimised,
        restored: await ownChromeWindows(desk, ["c1"]),
        front: await front(desk),
      };
    },
  },
  {
    name: "chrome-full-screen-and-other-space",
    apps: [chromeApp],
    run: async (desk) => {
      await desk.open(chromeApp, "c1", "P1");
      await desk.open(chromeApp, "c2", "P2");
      await desk.fullScreen("c1");
      const inFullScreen = await ownChromeWindows(desk, ["c1", "c2"]);
      await desk.system.chrome.raiseWindow(desk.idOf("c2"), "c2");
      return {
        inFullScreen,
        fromDesktop: await ownChromeWindows(desk, ["c1", "c2"]),
        front: await front(desk),
      };
    },
  },
  {
    name: "chrome-full-screen-switch-away",
    apps: [chromeApp],
    run: async (desk) => {
      await desk.open(chromeApp, "c1", "P1");
      await desk.open(chromeApp, "c2", "P2");
      await desk.fullScreen("c1");
      const frontInFullScreen = await frontWithBounds(desk);
      const inFullScreen = await ownChromeWindows(desk, ["c1", "c2"]);
      await desk.switchAway();
      return {
        frontInFullScreen,
        inFullScreen,
        afterSwitchAway: await ownChromeWindows(desk, ["c1", "c2"]),
      };
    },
  },
  {
    name: "chrome-hidden",
    apps: [chromeApp],
    run: async (desk) => {
      await desk.open(chromeApp, "c1", "P1");
      await desk.hide(chromeApp);
      const hidden = (await front(desk)).app === chromeApp;
      const counted = await desk.system.chrome.showing();
      await desk.system.perform({ kind: "activate", app: chromeApp });
      return {
        hiddenInFront: hidden,
        running: counted?.running ?? null,
        activated: await front(desk),
      };
    },
  },
];
