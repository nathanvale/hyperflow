import { expect, test } from "bun:test";
import { fakeDesk } from "./support/fake-press.ts";
import type { FakeDesk } from "./support/fake-press.ts";
import {
  axWindows,
  fakeWorld,
  userBringsForward,
  userOpensDocument,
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

test("a press on a Finder window you brought forward yourself stays on it", async () => {
  const desk = fakeDesk(
    fakeWorld({
      front: textEdit,
      apps: {
        [textEdit]: { windows: [{ tab: "Draft" }] },
        Finder: { windows: [{ tab: "Home" }, { tab: "Downloads" }] },
      },
    }),
    { F: { apps: ["Finder"], description: "Finder" } },
  );
  try {
    await desk.press("F");
    const landed = axWindows(desk.world, "Finder")[0]?.id;
    userBringsForward(desk.world, "1003");
    await desk.press("F");
    expect({ landed, kept: axWindows(desk.world, "Finder")[0]?.id }).toEqual({
      landed: "1002",
      kept: "1003",
    });
  } finally {
    desk.dispose();
  }
});

test("coming back to a Chrome slot without profiles lands on the Chrome window you left", async () => {
  const desk = fakeDesk(
    fakeWorld({
      front: "Finder",
      space: 2,
      apps: {
        "Google Chrome": {
          windows: [
            { tab: "Inbox", space: 2 },
            { tab: "Recipes", space: 1 },
          ],
        },
        [textEdit]: { windows: [{ tab: "Notes", space: 1 }] },
      },
    }),
    {
      "3": { apps: ["Google Chrome"], description: "Chrome" },
      ...workspaces,
    },
  );
  try {
    await desk.press("3");
    await desk.press("5");
    await desk.press("3");
    expect({
      front: desk.world.front,
      window: axWindows(desk.world, "Google Chrome")[0]?.id,
    }).toEqual({ front: "Google Chrome", window: "1001" });
  } finally {
    desk.dispose();
  }
});

test("after reopening an app's window, a press steps on from it", async () => {
  const desk = fakeDesk(
    fakeWorld({
      front: textEdit,
      apps: { [textEdit]: { windows: [{ tab: "Draft", minimised: true }] } },
    }),
    workspaces,
  );
  try {
    await desk.press("5");
    userOpensDocument(desk.world, textEdit, "Notes");
    userBringsForward(desk.world, draft);
    await desk.press("5");
    expect(textEditFront(desk)).toBe("1002");
  } finally {
    desk.dispose();
  }
});

test("after reopening a Chrome window in a slot without profiles, a press steps on from it", async () => {
  const desk = fakeDesk(
    fakeWorld({
      front: "Google Chrome",
      apps: {
        "Google Chrome": { windows: [{ tab: "Inbox", minimised: true }] },
      },
    }),
    { "3": { apps: ["Google Chrome"], description: "Chrome" } },
  );
  try {
    await desk.press("3");
    userOpensDocument(desk.world, "Google Chrome", "Recipes");
    userBringsForward(desk.world, "1001");
    await desk.press("3");
    expect(axWindows(desk.world, "Google Chrome")[0]?.id).toBe("1002");
  } finally {
    desk.dispose();
  }
});

function resultMessages(desk: FakeDesk): string[] {
  const found: string[] = [];
  for (const line of desk.events()) {
    const entry: unknown = JSON.parse(line);
    if (
      typeof entry !== "object" ||
      entry === null ||
      Reflect.get(entry, "event") !== "press.result"
    )
      continue;
    const facts: unknown = Reflect.get(entry, "facts");
    const message: unknown =
      typeof facts === "object" && facts !== null
        ? Reflect.get(facts, "message")
        : undefined;
    if (typeof message === "string") found.push(message);
  }
  return found;
}

async function pressResultMessage(
  desk: FakeDesk,
  slot: string,
): Promise<string | undefined> {
  const before = resultMessages(desk);
  await desk.press(slot);
  const after = resultMessages(desk);
  for (const seen of before) {
    const index = after.indexOf(seen);
    if (index >= 0) after.splice(index, 1);
  }
  return after[0];
}

test("keeping a window you brought forward names the slot's app and front window in its press line", async () => {
  const appDesk = twoTextEditWindows();
  const finderDesk = fakeDesk(
    fakeWorld({
      front: textEdit,
      apps: {
        [textEdit]: { windows: [{ tab: "Draft" }] },
        Finder: { windows: [{ tab: "Home" }, { tab: "Downloads" }] },
      },
    }),
    { F: { apps: ["Finder"], description: "Finder" } },
  );
  try {
    await appDesk.press("5");
    userBringsForward(appDesk.world, notes);
    const appKept = await pressResultMessage(appDesk, "5");

    await finderDesk.press("F");
    userBringsForward(finderDesk.world, "1003");
    const finderKept = await pressResultMessage(finderDesk, "F");

    expect({ appKept, finderKept }).toEqual({
      appKept: "Slot 5: TextEdit: Notes",
      finderKept: "Slot F: Finder: Downloads",
    });
  } finally {
    appDesk.dispose();
    finderDesk.dispose();
  }
});
