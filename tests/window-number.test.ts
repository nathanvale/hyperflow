import { expect, test } from "bun:test";
import { windowNumberAt } from "../src/window-system/real-app-windows.ts";
import type { SystemWindow } from "../src/window-system/real-app-windows.ts";

const pid = 4242;
const maximised = [0, 33, 1512, 949] as const;

function listedAt(
  number: number,
  frame: readonly number[],
  owner = pid,
): SystemWindow {
  return {
    kCGWindowNumber: number,
    kCGWindowOwnerPID: owner,
    kCGWindowLayer: 0,
    kCGWindowBounds: {
      X: frame[0] ?? 0,
      Y: frame[1] ?? 0,
      Width: frame[2] ?? 0,
      Height: frame[3] ?? 0,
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

test("two maximised windows of one app are told apart by their front-to-back order", () => {
  const frames = [maximised, maximised];
  expect([
    windowNumberAt(listed, pid, frames, 0),
    windowNumberAt(listed, pid, frames, 1),
  ]).toEqual(["2648", "2651"]);
});

test("a minimised window with the same frame does not shift the order", () => {
  expect(windowNumberAt(listed, pid, [null, maximised, maximised], 2)).toBe(
    "2651",
  );
});

test("a window list that disagrees with the app's windows gives no number, so the title stands in", () => {
  expect(
    windowNumberAt(listed, pid, [maximised, maximised, maximised], 0),
  ).toBeNull();
});

test("a window whose frame matches nothing in the window list gives no number", () => {
  expect(windowNumberAt(listed, pid, [[10, 10, 800, 600]], 0)).toBeNull();
});
