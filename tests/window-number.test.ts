import { expect, test } from "bun:test";
import { jxaAppWindows } from "./support/app-windows-script.ts";
import type { SystemWindow } from "./support/app-windows-script.ts";

const pid = 4242;
const maximised = [0, 33, 1512, 949] as const;

type Frame = readonly [number, number, number, number];

type AppWindow = {
  readonly frame: Frame;
  readonly minimised: boolean;
};

function listedAt(number: number, frame: Frame, owner = pid): SystemWindow {
  return {
    kCGWindowNumber: number,
    kCGWindowOwnerPID: owner,
    kCGWindowLayer: 0,
    kCGWindowBounds: {
      X: frame[0],
      Y: frame[1],
      Width: frame[2],
      Height: frame[3],
    },
  };
}

const listed = [
  listedAt(71, [0, 33, 1512, 33]),
  listedAt(2648, maximised),
  listedAt(90, maximised, 999),
  listedAt(2651, maximised),
  listedAt(72, [40, 40, 64, 64]),
];

const shown = (frame: Frame): AppWindow => ({ frame, minimised: false });

function appWindowsOf(appWindows: readonly AppWindow[]) {
  const windows: Record<number | string, unknown> = {
    name: () => appWindows.map((_, index) => `Window ${String(index)}`),
    subrole: () => appWindows.map(() => "AXStandardWindow"),
    position: () => appWindows.map((item) => [item.frame[0], item.frame[1]]),
    size: () => appWindows.map((item) => [item.frame[2], item.frame[3]]),
    attributes: {
      byName: () => ({
        value: () => appWindows.map((item) => item.minimised),
      }),
    },
  };
  for (let index = 0; index < appWindows.length; index += 1)
    windows[index] = {
      name: () => `Window ${String(index)}`,
      subrole: () => "AXStandardWindow",
      actions: { byName: () => ({ perform: () => undefined }) },
    };
  const front = { name: () => "TextEdit", unixId: () => pid, windows };
  return jxaAppWindows(front, () => listed);
}

async function frontWindowNumber(
  appWindows: readonly AppWindow[],
): Promise<string | null | undefined> {
  const reading = await appWindowsOf(appWindows).frontmostProcess();
  if (!reading.readable)
    throw new Error(`The frontmost script failed: ${reading.reason}`);
  return reading.windowNumber;
}

async function rearmostWindowNumber(
  appWindows: readonly AppWindow[],
): Promise<string | null | undefined> {
  const result = await appWindowsOf(appWindows).perform({
    kind: "cycle-windows",
  });
  if (!result.succeeded)
    throw new Error(`The cycle script failed: ${String(result.failure)}`);
  return result.cycle?.landedNumber;
}

test("two maximised windows of one app are told apart by their front-to-back order", async () => {
  const appWindows = [shown(maximised), shown(maximised)];
  expect([
    await frontWindowNumber(appWindows),
    await rearmostWindowNumber(appWindows),
  ]).toEqual(["2648", "2651"]);
});

test("a minimised window with the same frame does not shift the order", async () => {
  expect(
    await rearmostWindowNumber([
      { frame: maximised, minimised: true },
      shown(maximised),
      shown(maximised),
    ]),
  ).toBe("2651");
});

test("a window list that disagrees with the app's windows gives no number, so the title stands in", async () => {
  expect(
    await frontWindowNumber([
      shown(maximised),
      shown(maximised),
      shown(maximised),
    ]),
  ).toBeNull();
});

test("a window whose frame matches nothing in the window list gives no number", async () => {
  expect(await frontWindowNumber([shown([10, 10, 800, 600])])).toBeNull();
});
