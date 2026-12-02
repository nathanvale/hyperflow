import { expect, test } from "bun:test";
import { fakeDesk } from "./support/fake-press.ts";
import type { FakeDesk } from "./support/fake-press.ts";
import {
  axWindows,
  fakeWorld,
  userBringsForward,
} from "./support/fake-window-system.ts";

const textEdit = "TextEdit";
const workspaces = {
  "5": { apps: [textEdit], description: "TextEdit" },
  "6": { apps: ["Claude"], description: "Claude" },
};

function twoTextEditWindows() {
  return fakeDesk(
    fakeWorld({
      front: "Finder",
      apps: {
        [textEdit]: {
          windows: [{ tab: "Draft" }, { tab: "Notes" }],
        },
      },
    }),
    workspaces,
  );
}

const draft = "1001";
const notes = "1002";

function textEditFront(desk: FakeDesk): string | null {
  if (desk.world.front !== textEdit) return null;
  return axWindows(desk.world, textEdit)[0]?.id ?? null;
}

test("coming back to an app lands on the window you left, and only the next press steps to another window", async () => {
  const desk = twoTextEditWindows();
  try {
    await desk.press("5");
    const left = textEditFront(desk);
    await desk.press("6");
    await desk.press("5");
    const back = textEditFront(desk);
    await desk.press("5");
    expect({ left, back, stepped: textEditFront(desk) }).toEqual({
      left: draft,
      back: draft,
      stepped: notes,
    });
  } finally {
    desk.dispose();
  }
});

test("a press on an app window you brought forward yourself stays on it, and the next press steps on", async () => {
  const desk = twoTextEditWindows();
  try {
    await desk.press("5");
    userBringsForward(desk.world, notes);
    await desk.press("5");
    const kept = textEditFront(desk);
    await desk.press("5");
    expect({ kept, stepped: textEditFront(desk) }).toEqual({
      kept: notes,
      stepped: draft,
    });
  } finally {
    desk.dispose();
  }
});

test("coming back to an app lands on the window you brought forward yourself before you left", async () => {
  const desk = twoTextEditWindows();
  try {
    await desk.press("5");
    userBringsForward(desk.world, notes);
    await desk.press("6");
    await desk.press("5");
    expect(textEditFront(desk)).toBe(notes);
  } finally {
    desk.dispose();
  }
});
