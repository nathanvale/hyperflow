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
) {
  return realAppWindows((tool, args): Promise<ProgramOutcome> => {
    const script = args[args.length - 1] ?? "";
    const output: unknown = runInNewContext(script, {
      ObjC: {
        import: () => undefined,
        castRefToObject: (value: unknown) => value,
        deepUnwrap: (value: unknown) => value,
      },
      $: {
        NSEvent: { modifierFlags: 0 },
        kCGWindowListOptionOnScreenOnly: 1,
        kCGWindowListExcludeDesktopElements: 2,
        CGWindowListCopyWindowInfo: readListed,
      },
      Application: () => ({
        processes: {
          whose: () => [front],
        },
      }),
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
