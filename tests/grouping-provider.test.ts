import { rmSync } from "node:fs";
import { expect, test } from "bun:test";
import { runFocusSteps } from "../src/commands/focus-steps.ts";
import { profileLaunch } from "../src/commands/profile-launch.ts";
import { recordProfileCycleState } from "../src/profile-cycle/profile-cycle-state.ts";
import type { PressRecord } from "../src/shared/press-record.ts";
import { fakeDesk } from "./support/fake-press.ts";
import {
  fakeMailGroupingProvider,
  mailGroupingProviderName,
} from "./support/fake-grouping-provider.ts";
import {
  appOf,
  chrome,
  fakeWindowSystem,
  fakeWorld,
} from "./support/fake-window-system.ts";
import { testFolder } from "./support/test-folder.ts";

const quietRecord: PressRecord = {
  event: () => {},
  start: () => {},
  result: () => {},
  program: () => {},
};

test("swapping only the slot map runs the same press code against fake Chrome or fake Mail provider", async () => {
  const chromeWorld = fakeWorld({
    front: chrome,
    chromeProfiles: ["Work", "Home"],
    apps: {
      [chrome]: {
        windows: [
          { tab: "Inbox", profile: "Work" },
          { tab: "Docs", profile: "Work" },
        ],
      },
      Mail: {
        windows: [{ tab: "Work Mail", profile: "Work" }],
      },
    },
  });
  const fakeMailForChromeRun = fakeMailGroupingProvider(chromeWorld, {
    groups: ["Work", "Personal"],
  });
  const chromeDesk = fakeDesk(
    chromeWorld,
    {
      "3": {
        apps: [chrome],
        grouping: "chrome-profiles",
        description: "Browser",
      },
    },
    [[mailGroupingProviderName, fakeMailForChromeRun.provider]],
  );
  try {
    const first = await chromeDesk.press("3");
    expect(first).toMatchObject({ causeCode: "SUCCESS_COMPLETED" });
    expect(appOf(chromeWorld, chrome).windows[0]?.tab).toBe("Docs");
    const second = await chromeDesk.press("3");
    expect(second).toMatchObject({ causeCode: "SUCCESS_COMPLETED" });
    expect(appOf(chromeWorld, chrome).windows[0]?.profile).toBe("Home");
    expect(appOf(chromeWorld, chrome).windows).toHaveLength(3);
    expect(appOf(chromeWorld, "Mail").windows).toHaveLength(1);
    expect(fakeMailForChromeRun.calls).toEqual({
      listGroups: 0,
      windowGroup: [],
      raiseWindow: [],
      openWindow: [],
    });
  } finally {
    chromeDesk.dispose();
  }

  const mailWorld = fakeWorld({
    front: "Mail",
    chromeProfiles: ["Work", "Home"],
    apps: {
      [chrome]: {
        windows: [{ tab: "Inbox", profile: "Work" }],
      },
      Mail: {
        windows: [
          { tab: "Work Inbox", profile: "Work" },
          { tab: "Work Archive", profile: "Work" },
        ],
      },
    },
  });
  const fakeMail = fakeMailGroupingProvider(mailWorld, {
    groups: ["Work", "Personal"],
  });
  const mailDesk = fakeDesk(
    mailWorld,
    {
      "3": {
        apps: ["Mail"],
        grouping: mailGroupingProviderName,
        description: "Mail",
      },
    },
    [[mailGroupingProviderName, fakeMail.provider]],
  );
  try {
    expect(await mailDesk.press("3")).toMatchObject({
      causeCode: "SUCCESS_COMPLETED",
    });
    expect(appOf(mailWorld, "Mail").windows[0]?.tab).toBe("Work Archive");
    expect(await mailDesk.press("3")).toMatchObject({
      causeCode: "SUCCESS_COMPLETED",
    });
    expect(appOf(mailWorld, "Mail").windows[0]?.profile).toBe("Personal");
    expect(fakeMail.calls.listGroups).toBeGreaterThan(0);
    expect(fakeMail.calls.windowGroup.length).toBeGreaterThan(0);
    expect(fakeMail.calls.raiseWindow.length).toBe(1);
    expect(fakeMail.calls.openWindow).toEqual(["Personal"]);
    expect(appOf(mailWorld, chrome).windows).toHaveLength(1);
    expect(appOf(mailWorld, chrome).windows[0]?.tab).toBe("Inbox");
  } finally {
    mailDesk.dispose();
  }
});

test("a provider that declares openWindow unsupported skips empty groups without calling openWindow", async () => {
  const world = fakeWorld({
    front: "Mail",
    apps: {
      Mail: {
        windows: [
          { tab: "Work Inbox", profile: "Work" },
          { tab: "Personal Inbox", profile: "Personal" },
        ],
      },
    },
  });
  const fakeMail = fakeMailGroupingProvider(world, {
    groups: ["Work", "EmptyAccount", "Personal"],
    supports: { openWindow: false },
  });
  const desk = fakeDesk(
    world,
    {
      "4": {
        apps: ["Mail"],
        grouping: mailGroupingProviderName,
        description: "Mail",
      },
    },
    [[mailGroupingProviderName, fakeMail.provider]],
  );
  try {
    expect(await desk.press("4")).toMatchObject({
      causeCode: "SUCCESS_COMPLETED",
    });
    expect(fakeMail.calls.openWindow).toEqual([]);
    expect(fakeMail.calls.raiseWindow).toEqual(["1002"]);
  } finally {
    desk.dispose();
  }
});

test("a provider that declares raiseWindow unsupported fails cycling and restoring without calling raiseWindow", async () => {
  const showingWorld = fakeWorld({
    front: "Mail",
    apps: {
      Mail: {
        windows: [
          { tab: "Work Inbox", profile: "Work" },
          { tab: "Work Archive", profile: "Work" },
        ],
      },
    },
  });
  const showingMail = fakeMailGroupingProvider(showingWorld, {
    groups: ["Work"],
    supports: { raiseWindow: false },
  });
  const showingDesk = fakeDesk(
    showingWorld,
    {
      "4": {
        apps: ["Mail"],
        grouping: mailGroupingProviderName,
        description: "Mail",
      },
    },
    [[mailGroupingProviderName, showingMail.provider]],
  );
  try {
    const result = await showingDesk.press("4");
    expect(result).toMatchObject({
      causeCode: "DOMAIN_HYPERFLOW_SLOT_NOT_FOCUSED",
    });
    expect(result.message).toContain("does not support raising a window");
    expect(showingMail.calls.raiseWindow).toEqual([]);
  } finally {
    showingDesk.dispose();
  }

  const restoreWorld = fakeWorld({
    front: "Mail",
    apps: {
      Mail: {
        windows: [
          { tab: "Work Inbox", profile: "Work" },
          { tab: "Personal Inbox", profile: "Personal", minimised: true },
        ],
      },
    },
  });
  const restoreMail = fakeMailGroupingProvider(restoreWorld, {
    groups: ["Work", "Personal"],
    supports: { raiseWindow: false },
  });
  const restoreDesk = fakeDesk(
    restoreWorld,
    {
      "4": {
        apps: ["Mail"],
        grouping: mailGroupingProviderName,
        description: "Mail",
      },
    },
    [[mailGroupingProviderName, restoreMail.provider]],
  );
  try {
    const result = await restoreDesk.press("4");
    expect(result).toMatchObject({
      causeCode: "DOMAIN_HYPERFLOW_SLOT_NOT_FOCUSED",
    });
    expect(result.message).toContain("does not support raising a window");
    expect(restoreMail.calls.raiseWindow).toEqual([]);
  } finally {
    restoreDesk.dispose();
  }
});

test("profileLaunch returns missed without calling raiseWindow when raiseWindow is unsupported", async () => {
  const folder = testFolder("hyperflow-launch-cap-");
  try {
    await recordProfileCycleState(folder, "4", {
      profile: "Personal",
      presses: 1,
      at: Date.now(),
      visited: [],
    });

    const showingWorld = fakeWorld({
      front: "Mail",
      apps: {
        Mail: {
          windows: [
            { tab: "Account Picker" },
            { tab: "Personal Inbox", profile: "Personal" },
          ],
        },
      },
    });
    const showingMail = fakeMailGroupingProvider(showingWorld, {
      groups: ["Work", "Personal"],
      supports: { raiseWindow: false },
    });
    const showingOutcome = await profileLaunch(
      showingMail.provider,
      folder,
      "4",
      quietRecord,
    );
    expect(showingOutcome).toMatchObject({ ok: false, missed: true });
    expect(showingMail.calls.raiseWindow).toEqual([]);

    const hiddenWorld = fakeWorld({
      front: "Mail",
      apps: {
        Mail: {
          windows: [
            { tab: "Account Picker" },
            { tab: "Personal Inbox", profile: "Personal", minimised: true },
          ],
        },
      },
    });
    const hiddenMail = fakeMailGroupingProvider(hiddenWorld, {
      groups: ["Work", "Personal"],
      supports: { raiseWindow: false },
    });
    const hiddenOutcome = await profileLaunch(
      hiddenMail.provider,
      folder,
      "4",
      quietRecord,
    );
    expect(hiddenOutcome).toMatchObject({ ok: false, missed: true });
    expect(hiddenMail.calls.raiseWindow).toEqual([]);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("runFocusSteps refuses a provider whose app does not match the slot at run time", async () => {
  const folder = testFolder("hyperflow-provider-guard-");
  try {
    const world = fakeWorld({
      front: "Safari",
      chromeProfiles: ["Work", "Home"],
      apps: {
        Safari: { windows: [{ tab: "Docs" }] },
        [chrome]: {
          windows: [
            { tab: "Inbox", profile: "Work" },
            { tab: "Calendar", profile: "Work" },
          ],
        },
      },
    });
    const outcome = await runFocusSteps(
      [{ kind: "cycle-profiles" }],
      fakeWindowSystem(world),
      quietRecord,
      {
        folder,
        slot: "3",
        apps: ["Safari"],
        grouping: "chrome-profiles",
        memoryFolder: folder,
      },
    );
    expect(outcome).toMatchObject({ observed: false, succeeded: false });
    expect(outcome.failure).toContain("chrome-profiles");
    expect(world.front).toBe("Safari");
    expect(appOf(world, chrome).windows[0]?.tab).toBe("Inbox");
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
