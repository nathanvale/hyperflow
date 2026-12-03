import { expect, test } from "bun:test";
import { runInNewContext } from "node:vm";
import { realAppWindows } from "../src/window-system/real-app-windows.ts";
import type { SystemWindow } from "../src/window-system/real-app-windows.ts";
import type { ProgramOutcome } from "../src/window-system/rules.ts";

const pid = 4242;

function listedWindow(
  number: number,
  x: number,
  y: number,
  width: number,
  height: number,
): SystemWindow {
  return {
    kCGWindowNumber: number,
    kCGWindowOwnerPID: pid,
    kCGWindowLayer: 0,
    kCGWindowBounds: { X: x, Y: y, Width: width, Height: height },
  };
}

function jxaAppWindows(
  front: unknown,
  readListed: () => readonly SystemWindow[],
  extra?: {
    readonly workspace?: {
      readonly processIdentifier: number;
      readonly localizedName: unknown;
    } | null;
    readonly fallbackFront?: unknown;
    readonly chromeApp?: unknown;
    readonly chromeProcess?: unknown;
  },
) {
  return realAppWindows((tool, args): Promise<ProgramOutcome> => {
    const scriptIndex = args.indexOf("-e");
    const script = scriptIndex >= 0 ? (args[scriptIndex + 1] ?? "") : "";
    const scriptArgv = scriptIndex >= 0 ? args.slice(scriptIndex + 2) : [];
    const wrapped = script.includes("function run(argv)")
      ? `${script}\nrun(${JSON.stringify(scriptArgv)});`
      : script;
    const output: unknown = runInNewContext(wrapped, {
      ObjC: {
        import: () => undefined,
        castRefToObject: (value: unknown) => value,
        deepUnwrap: (value: unknown) => value,
        unwrap: (value: unknown) => value,
      },
      $: {
        NSEvent: { modifierFlags: 0 },
        ...(extra?.workspace !== undefined
          ? {
              NSWorkspace: {
                sharedWorkspace: { frontmostApplication: extra.workspace },
              },
            }
          : {}),
        kCGWindowListOptionOnScreenOnly: 1,
        kCGWindowListExcludeDesktopElements: 2,
        CGWindowListCopyWindowInfo: readListed,
      },
      Application: (name: string) => {
        if (name === "Google Chrome" && extra?.chromeApp !== undefined)
          return extra.chromeApp;
        return {
          processes: {
            whose: (filter: Record<string, unknown>) =>
              Object.hasOwn(filter, "frontmost") &&
              extra?.fallbackFront !== undefined
                ? [extra.fallbackFront]
                : [front],
            byName: () => extra?.chromeProcess ?? front,
          },
        };
      },
    });
    return Promise.resolve({
      observed: tool === "osascript",
      exitCode: 0,
      stdout: typeof output === "string" ? output : "",
      stderr: "",
      timedOut: false,
      durationMilliseconds: 1,
    });
  });
}

function runCycleScript(options: {
  readonly count: number;
  readonly readTitles: () => readonly (string | null)[];
}) {
  const raised: { readonly index: number; readonly action: string }[] = [];
  const listed: SystemWindow[] = [];
  const positions: (readonly [number, number])[] = [];
  const sizes: (readonly [number, number])[] = [];
  const subroles: string[] = [];
  const minimised: boolean[] = [];
  const items = Array.from({ length: options.count }, (_, index) => {
    const x = index * 100;
    listed.push(listedWindow(2000 + index, x, 33, 800, 600));
    positions.push([x, 33]);
    sizes.push([800, 600]);
    subroles.push("AXStandardWindow");
    minimised.push(false);
    return {
      actions: {
        byName: (action: string) => ({
          perform: () => {
            raised.push({ index, action });
          },
        }),
      },
    };
  });
  const windows: Record<number | string, unknown> = {
    subrole: () => subroles,
    attributes: {
      byName: () => ({
        value: () => minimised,
      }),
    },
    name: options.readTitles,
    position: () => positions,
    size: () => sizes,
  };
  for (let index = 0; index < items.length; index += 1)
    windows[index] = items[index];
  const front = {
    name: () => "TextEdit",
    unixId: () => pid,
    windows,
  };
  return jxaAppWindows(front, () => listed)
    .perform({ kind: "cycle-windows" })
    .then((result) => ({ result, raised }));
}

test("window cycling raises the rearmost standard window when its title is null", async () => {
  const { result, raised } = await runCycleScript({
    count: 2,
    readTitles: () => ["Front", null],
  });
  expect({
    succeeded: result.succeeded,
    raised,
    landedNumber: result.cycle?.landedNumber,
  }).toEqual({
    succeeded: true,
    raised: [{ index: 1, action: "AXRaise" }],
    landedNumber: "2001",
  });
});

test("window cycling raises the rearmost standard window when reading titles throws", async () => {
  const { result, raised } = await runCycleScript({
    count: 2,
    readTitles: () => {
      throw new Error("no title");
    },
  });
  expect({
    succeeded: result.succeeded,
    raised,
    landedNumber: result.cycle?.landedNumber,
  }).toEqual({
    succeeded: true,
    raised: [{ index: 1, action: "AXRaise" }],
    landedNumber: "2001",
  });
});

test("window cycling does not raise when there is only one standard window", async () => {
  const { result, raised } = await runCycleScript({
    count: 1,
    readTitles: () => ["Only"],
  });
  expect({
    succeeded: result.succeeded,
    raised,
    landedNumber: result.cycle?.landedNumber,
  }).toEqual({
    succeeded: true,
    raised: [],
    landedNumber: "2000",
  });
});

function runFrontmostScript(options: {
  readonly readMinimised: () => readonly boolean[];
  readonly readListed: () => readonly SystemWindow[];
}) {
  const windows: Record<number | string, unknown> = {
    0: {
      name: () => "",
      subrole: () => "AXUnknown",
    },
    position: () => [[0, 0]],
    size: () => [[1512, 982]],
    attributes: {
      byName: () => ({
        value: options.readMinimised,
      }),
    },
  };
  const front = {
    name: () => "Google Chrome",
    unixId: () => pid,
    windows,
  };
  return jxaAppWindows(front, options.readListed).frontmostProcess();
}

test("frontmost window bounds survive when the CoreGraphics window list throws", async () => {
  const reading = await runFrontmostScript({
    readMinimised: () => [false],
    readListed: () => {
      throw new Error("CoreGraphics unavailable");
    },
  });
  expect(reading).toEqual({
    readable: true,
    name: "Google Chrome",
    window: "",
    windowSubrole: "AXUnknown",
    windowNumber: null,
    windowBounds: "0,0,1512,982",
    modifiers: [],
  });
});

test("frontmost window bounds survive when reading AXMinimized throws", async () => {
  const reading = await runFrontmostScript({
    readMinimised: () => {
      throw new Error("AXMinimized unavailable");
    },
    readListed: () => [listedWindow(2000, 0, 0, 1512, 982)],
  });
  expect(reading).toEqual({
    readable: true,
    name: "Google Chrome",
    window: "",
    windowSubrole: "AXUnknown",
    windowNumber: "2000",
    windowBounds: "0,0,1512,982",
    modifiers: [],
  });
});

test("frontmost window bounds are null when the window is minimised", async () => {
  const reading = await runFrontmostScript({
    readMinimised: () => [true],
    readListed: () => [listedWindow(2000, 0, 0, 1512, 982)],
  });
  expect(reading).toEqual({
    readable: true,
    name: "Google Chrome",
    window: "",
    windowSubrole: "AXUnknown",
    windowNumber: null,
    windowBounds: null,
    modifiers: [],
  });
});

test("frontmost, snapshot, and cycle use the System Events process name when NSWorkspace localizedName differs", async () => {
  const listed = [
    listedWindow(2000, 0, 33, 800, 600),
    listedWindow(2001, 100, 33, 800, 600),
  ];
  const raised: number[] = [];
  const makeItem = (index: number) => ({
    name: () => (index === 0 ? "Shell 1" : "Shell 2"),
    subrole: () => "AXStandardWindow",
    actions: {
      byName: () => ({
        perform: () => {
          raised.push(index);
        },
      }),
    },
  });
  const front = {
    name: () => "ghostty",
    unixId: () => pid,
    windows: {
      0: makeItem(0),
      1: makeItem(1),
      name: () => ["Shell 1", "Shell 2"],
      subrole: () => ["AXStandardWindow", "AXStandardWindow"],
      position: () => [
        [0, 33],
        [100, 33],
      ],
      size: () => [
        [800, 600],
        [800, 600],
      ],
      attributes: { byName: () => ({ value: () => [false, false] }) },
    },
  };
  const system = jxaAppWindows(front, () => listed, {
    workspace: { processIdentifier: pid, localizedName: "Ghostty" },
  });

  const reading = await system.frontmostProcess();
  expect(reading.readable).toBe(true);
  if (reading.readable) expect(reading.name).toBe("ghostty");

  const snap = await system.snapshot({ includeChrome: false });
  expect(snap.ok).toBe(true);
  if (snap.ok) expect(snap.value.frontmost.name).toBe("ghostty");

  const cycled = await system.perform({ kind: "cycle-windows" });
  expect(cycled.succeeded).toBe(true);
  expect(cycled.cycle?.app).toBe("ghostty");
  expect(cycled.front?.name).toBe("ghostty");
  expect(raised).toEqual([1]);
});

test("frontmostProcess guards a nil NSWorkspace localizedName instead of returning undefined text", async () => {
  const brokenPidFront = {
    name: () => {
      throw new Error("process lookup failed");
    },
    unixId: () => pid,
    windows: {},
  };
  const fallbackFront = {
    name: () => "ghostty",
    unixId: () => pid,
    windows: {
      0: { name: () => "Shell", subrole: () => "AXStandardWindow" },
      position: () => [[0, 33]],
      size: () => [[800, 600]],
      attributes: { byName: () => ({ value: () => [false] }) },
    },
  };
  const system = jxaAppWindows(
    brokenPidFront,
    () => [listedWindow(2000, 0, 33, 800, 600)],
    {
      workspace: { processIdentifier: pid, localizedName: undefined },
      fallbackFront,
    },
  );
  const reading = await system.frontmostProcess();
  expect(reading.readable).toBe(true);
  if (reading.readable) {
    expect(reading.name).toBe("ghostty");
    expect(reading.window).toBe("Shell");
  }
});

test("snapshot survives missing Chrome accessibility geometry without throwing", async () => {
  const front = {
    name: () => "Finder",
    unixId: () => pid,
    windows: {
      0: { name: () => "Home", subrole: () => "AXStandardWindow" },
      position: () => [[0, 33]],
      size: () => [[800, 600]],
      attributes: { byName: () => ({ value: () => [false] }) },
    },
  };
  const chromeProcess = {
    windows: {
      name: () => ["Inbox - Google Chrome – Work"],
      position: () => {
        throw new Error("AXPosition unavailable");
      },
      size: () => [[800, 600]],
    },
    menuBars: [],
  };
  const chromeApp = {
    running: () => true,
    version: () => "158.0",
    windows: () => [
      {
        id: () => 101,
        index: () => 1,
        name: () => "Inbox",
        minimized: () => false,
        bounds: () => ({ x: 0, y: 33, width: 800, height: 600 }),
      },
    ],
  };
  const system = jxaAppWindows(
    front,
    () => [listedWindow(2000, 0, 33, 800, 600)],
    { chromeApp, chromeProcess },
  );
  const snap = await system.snapshot({ includeChrome: true });
  expect(snap.ok).toBe(true);
  if (snap.ok && snap.value.chrome.state === "running") {
    expect(snap.value.chrome.windows).toHaveLength(1);
    expect(snap.value.chrome.windows[0]?.title).toBe("Inbox");
  }
});

test("window cycling returns the actual front window number when a dialog sits in front of one standard window", async () => {
  const raised: number[] = [];
  const listed = [
    listedWindow(2000, 0, 33, 400, 300),
    listedWindow(2001, 100, 33, 800, 600),
  ];
  const front = {
    name: () => "TextEdit",
    unixId: () => pid,
    windows: {
      0: {
        actions: {
          byName: () => ({
            perform: () => {
              raised.push(0);
            },
          }),
        },
      },
      1: {
        actions: {
          byName: () => ({
            perform: () => {
              raised.push(1);
            },
          }),
        },
      },
      subrole: () => ["AXDialog", "AXStandardWindow"],
      attributes: { byName: () => ({ value: () => [false, false] }) },
      name: () => ["Find", "Doc"],
      position: () => [
        [0, 33],
        [100, 33],
      ],
      size: () => [
        [400, 300],
        [800, 600],
      ],
    },
  };
  const result = await jxaAppWindows(front, () => listed).perform({
    kind: "cycle-windows",
  });
  expect(result.succeeded).toBe(true);
  expect(raised).toEqual([]);
  expect(result.cycle?.after).toBe("Find");
  expect(result.cycle?.landedNumber).toBe("2000");
  expect(result.front).toEqual({
    name: "TextEdit",
    window: "Find",
    number: "2000",
  });
});
