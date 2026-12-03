import { afterAll, expect, test } from "bun:test";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { runInProcess } from "agent-cli-kernel";
import { hyperflowCli } from "../src/commands.ts";
import { runFocusSteps } from "../src/commands/focus-steps.ts";
import { realWindowSystem } from "../src/window-system/window-system.ts";
import type { PressRecord } from "../src/shared/press-record.ts";
import {
  axWindows,
  chrome,
  fakeWindowSystem,
  fakeWorld,
  makeCountingProgramRun,
  userBringsForward,
  userSwitchesAway,
} from "./support/fake-window-system.ts";
import type { FakeWorld } from "./support/fake-window-system.ts";
import { homeSlotMap } from "./support/slot-fixture.ts";

const roots: string[] = [];

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function makeBudgetDesk(world: FakeWorld) {
  const { root, home, configHome, stateHome } = homeSlotMap(
    "hyperflow-budget-",
    JSON.stringify({
      workspaces: {
        "3": { apps: [chrome], profiles: true, description: "Chrome" },
        "4": { apps: [chrome], description: "Plain Chrome" },
        "5": { apps: ["TextEdit"], description: "TextEdit" },
        "6": { apps: ["Finder", chrome], description: "Finder and Chrome" },
      },
    }),
  );
  roots.push(root);
  const counter = makeCountingProgramRun(world);
  const cli = hyperflowCli(
    {
      home,
      configHome,
      stateHome,
      osascript: undefined,
      open: undefined,
      programTimeoutMilliseconds: 3_000,
      environment: { HOME: home },
    },
    () => realWindowSystem(counter.run),
  );
  const run = runInProcess(cli.contract, cli.setup);
  return {
    stateHome,
    press: async (slot: string) => {
      counter.reset();
      const ran = await run(["slot", "focus", slot]);
      if (ran.kind !== "envelope")
        throw new Error(`Expected envelope, got ${ran.kind}.`);
      return {
        causeCode: ran.envelope.result.causeCode,
        message: ran.envelope.message,
        counts: counter.counts(),
      };
    },
  };
}

test("each press kind stays within its fixed osascript call budget", async () => {
  const world = fakeWorld({
    front: chrome,
    chromeProfiles: ["Work", "Home"],
    apps: {
      [chrome]: {
        windows: [
          { tab: "Inbox", profile: "Work" },
          { tab: "Calendar", profile: "Home" },
        ],
      },
      TextEdit: {
        windows: [{ tab: "Draft" }, { tab: "Notes" }],
      },
    },
  });
  const draftId = world.apps.get("TextEdit")?.windows[0]?.id ?? "";
  const desk = makeBudgetDesk(world);

  const switchProfile = await desk.press("3");
  expect(switchProfile.causeCode).toBe("SUCCESS_COMPLETED");
  expect(switchProfile.message).toBe(
    "Slot 3: Chrome, Home (1 windows): Calendar - Google Chrome – Home",
  );
  expect(world.front).toBe(chrome);
  expect(axWindows(world, chrome)[0]?.tab).toBe("Calendar");
  expect(switchProfile.counts).toEqual({ osascript: 2, open: 0 });

  const goToAnotherApp = await desk.press("5");
  expect(goToAnotherApp.causeCode).toBe("SUCCESS_COMPLETED");
  expect(goToAnotherApp.message).toBe("Slot 5: TextEdit: Draft");
  expect(world.front).toBe("TextEdit");
  expect(axWindows(world, "TextEdit")[0]?.tab).toBe("Draft");
  expect(goToAnotherApp.counts).toEqual({ osascript: 2, open: 1 });

  const windowCycle = await desk.press("5");
  expect(windowCycle.causeCode).toBe("SUCCESS_COMPLETED");
  expect(windowCycle.message).toBe("Slot 5: TextEdit (2 windows): Notes");
  expect(world.front).toBe("TextEdit");
  expect(axWindows(world, "TextEdit")[0]?.tab).toBe("Notes");
  expect(windowCycle.counts).toEqual({ osascript: 2, open: 0 });

  userBringsForward(world, draftId);
  const keepWindow = await desk.press("5");
  expect(keepWindow.causeCode).toBe("SUCCESS_COMPLETED");
  expect(keepWindow.message).toBe("Slot 5: TextEdit: Draft");
  expect(world.front).toBe("TextEdit");
  expect(axWindows(world, "TextEdit")[0]?.tab).toBe("Draft");
  expect(keepWindow.counts).toEqual({ osascript: 1, open: 0 });

  userSwitchesAway(world);
  const comeBackToChrome = await desk.press("3");
  expect(comeBackToChrome.causeCode).toBe("SUCCESS_COMPLETED");
  expect(comeBackToChrome.message).toBe(
    "Slot 3: Google Chrome: Calendar - Google Chrome – Home",
  );
  expect(world.front).toBe(chrome);
  expect(axWindows(world, chrome)[0]?.tab).toBe("Calendar");
  expect(comeBackToChrome.counts).toEqual({ osascript: 2, open: 0 });

  userSwitchesAway(world);
  const plainChromeReturn = await desk.press("4");
  expect(plainChromeReturn.causeCode).toBe("SUCCESS_COMPLETED");
  expect(plainChromeReturn.message).toBe(
    "Slot 4: Google Chrome: Calendar - Google Chrome – Home",
  );
  expect(world.front).toBe(chrome);
  expect(axWindows(world, chrome)[0]?.tab).toBe("Calendar");
  expect(plainChromeReturn.counts).toEqual({ osascript: 3, open: 0 });

  const plainChromeCycle = await desk.press("4");
  expect(plainChromeCycle.causeCode).toBe("SUCCESS_COMPLETED");
  expect(plainChromeCycle.message).toBe(
    "Slot 4: Google Chrome (2 windows): Inbox - Google Chrome – Work",
  );
  expect(world.front).toBe(chrome);
  expect(axWindows(world, chrome)[0]?.tab).toBe("Inbox");
  expect(plainChromeCycle.counts).toEqual({ osascript: 2, open: 0 });
});

test("returning to a Chrome window on another desktop Space reads the post-switch Space instead of reusing a stale snapshot", async () => {
  const world = fakeWorld({
    front: "Finder",
    space: 1,
    chromeProfiles: ["Work", "Home"],
    apps: {
      Finder: { windows: [{ tab: "Home" }] },
      [chrome]: {
        windows: [
          { tab: "Cal", profile: "Home", space: 2 },
          { tab: "Mail", profile: "Work", space: 1 },
        ],
      },
    },
  });
  const desk = makeBudgetDesk(world);

  const returned = await desk.press("3");
  expect(returned.causeCode).toBe("SUCCESS_COMPLETED");
  expect(returned.message).toBe(
    "Slot 3: Google Chrome: Cal - Google Chrome – Home",
  );
  expect(world.front).toBe(chrome);
  expect(world.space).toBe(2);
  const statePath = join(
    desk.stateHome,
    "nathanvale",
    "hyperflow",
    "profile-cycle",
    "3.json",
  );
  const saved: unknown = JSON.parse(readFileSync(statePath, "utf8"));
  expect(saved).toMatchObject({ profile: "Home" });

  const cycled = await desk.press("3");
  expect(cycled.causeCode).toBe("SUCCESS_COMPLETED");
  expect(axWindows(world, chrome)[0]?.tab).toBe("Mail");
});

test("a later focus step with no front does not retain an earlier step's front", async () => {
  const world = fakeWorld({
    front: "TextEdit",
    chromeProfiles: ["Work"],
    apps: {
      TextEdit: { windows: [{ tab: "Draft" }] },
      Finder: { windows: [{ tab: "Home" }] },
      [chrome]: { windows: [{ tab: "Inbox", profile: "Work" }] },
    },
  });
  const desk = makeBudgetDesk(world);

  const pressed = await desk.press("6");
  expect(pressed.causeCode).toBe("SUCCESS_COMPLETED");
  expect(world.front).toBe("Finder");
  expect(pressed.message).toBe("Slot 6: Google Chrome, Finder: Home");

  const { root, stateHome } = homeSlotMap(
    "hyperflow-step-front-",
    JSON.stringify({
      workspaces: { "6": { apps: ["Finder", chrome] } },
    }),
  );
  roots.push(root);
  const base = fakeWindowSystem(world);
  const record: PressRecord = {
    event: () => undefined,
    start: () => undefined,
    result: () => undefined,
    program: () => undefined,
  };
  const outcome = await runFocusSteps(
    [{ kind: "activate", app: "TextEdit" }, { kind: "restore-finder" }],
    {
      ...base,
      perform: async (step) => {
        const result = await base.perform(step);
        return step.kind === "restore-finder"
          ? { ...result, front: undefined }
          : result;
      },
    },
    record,
    {
      folder: {
        current: join(stateHome, "profile-cycle"),
        legacy: join(stateHome, "legacy-profile-cycle"),
      },
      slot: "6",
      apps: ["Finder", chrome],
      grouping: undefined,
      memoryFolder: {
        current: join(stateHome, "cycle-memory"),
        legacy: join(stateHome, "legacy-cycle-memory"),
      },
    },
  );
  expect(outcome.succeeded).toBe(true);
  expect(outcome.front?.name).toBe("Finder");
  expect(outcome.front?.window).toBe("Home");
});

test("fakeWindowSystem withholds windowNumber and windowBounds for a minimised frontmost window", async () => {
  const world = fakeWorld({
    front: "TextEdit",
    apps: {
      TextEdit: { windows: [{ tab: "Draft", minimised: true }] },
    },
  });
  const system = fakeWindowSystem(world);
  const reading = await system.frontmost();
  expect(reading.readable).toBe(true);
  if (reading.readable) {
    expect(reading.windowNumber).toBeNull();
    expect(reading.windowBounds).toBeNull();
  }
  const snap = await system.snapshot({ includeChrome: false });
  expect(snap.ok).toBe(true);
  if (snap.ok) {
    expect(snap.value.frontmost.windowNumber).toBeNull();
    expect(snap.value.frontmost.windowBounds).toBeNull();
  }
});
