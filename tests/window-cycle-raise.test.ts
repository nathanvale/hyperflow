import { expect, test } from "bun:test";
import { runInNewContext } from "node:vm";
import { realAppWindows } from "../src/app-controller.ts";
import type { ProgramOutcome, SystemWindow } from "../src/app-controller.ts";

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
  const appWindows = realAppWindows((tool, args): Promise<ProgramOutcome> => {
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
        CGWindowListCopyWindowInfo: () => listed,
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
  return appWindows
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
