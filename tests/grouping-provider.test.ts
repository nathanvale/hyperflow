import { expect, test } from "bun:test";
import type {
  GroupingProvider,
  GroupingProviderSteps,
} from "../src/grouping-provider/rules.ts";
import { fakeDesk } from "./support/fake-press.ts";
import {
  appOf,
  chrome,
  fakeWorld,
  userBringsForward,
  userOpensDocument,
} from "./support/fake-window-system.ts";
import type { FakeWorld } from "./support/fake-window-system.ts";

type ProviderCalls = {
  listGroups: number;
  windowGroup: string[];
  raiseWindow: string[];
  openWindow: string[];
};

function makeFakeProvider(
  world: FakeWorld,
  spec: {
    readonly name: string;
    readonly app: string;
    readonly label: string;
    readonly groups: readonly string[];
    readonly supports?: Partial<GroupingProviderSteps>;
  },
): { readonly provider: GroupingProvider; readonly calls: ProviderCalls } {
  const calls: ProviderCalls = {
    listGroups: 0,
    windowGroup: [],
    raiseWindow: [],
    openWindow: [],
  };
  const supports: GroupingProviderSteps = {
    listGroups: spec.supports?.listGroups ?? true,
    windowGroup: spec.supports?.windowGroup ?? true,
    raiseWindow: spec.supports?.raiseWindow ?? true,
    openWindow: spec.supports?.openWindow ?? true,
  };
  const provider: GroupingProvider = {
    name: spec.name,
    app: spec.app,
    label: spec.label,
    supports,
    readWindows: () => {
      const owner = appOf(world, spec.app);
      return Promise.resolve({
        readable: true,
        version: "1.0",
        windows: owner.windows.map((window) => ({
          id: window.id,
          title: window.tab,
          minimised: window.minimised,
          seenTitle:
            window.profile === null
              ? window.tab
              : `${window.tab} [${window.profile}]`,
          ambiguous: false,
          bounds: window.bounds.join(","),
        })),
      });
    },
    listGroups: () => {
      calls.listGroups += 1;
      return Promise.resolve([...spec.groups]);
    },
    windowGroup: (window) => {
      calls.windowGroup.push(window.id);
      const found = appOf(world, spec.app).windows.find(
        (item) => item.id === window.id,
      );
      return found?.profile ?? null;
    },
    raiseWindow: (id, title) => {
      calls.raiseWindow.push(id);
      userBringsForward(world, id);
      return Promise.resolve({
        observed: true,
        done: true,
        after: title,
      });
    },
    openWindow: (group) => {
      calls.openWindow.push(group);
      const opened = userOpensDocument(world, spec.app, `New ${group}`, group);
      return Promise.resolve({
        observed: true,
        done: true,
        after: opened.tab,
        opened: opened.id,
      });
    },
  };
  return { provider, calls };
}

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
  const fakeChrome = makeFakeProvider(chromeWorld, {
    name: "chrome-profiles",
    app: chrome,
    label: "Chrome",
    groups: ["Work", "Home"],
  });
  const fakeMailForChromeRun = makeFakeProvider(chromeWorld, {
    name: "mail-accounts",
    app: "Mail",
    label: "Mail",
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
    [
      ["chrome-profiles", fakeChrome.provider],
      ["mail-accounts", fakeMailForChromeRun.provider],
    ],
  );
  try {
    expect(await chromeDesk.press("3")).toMatchObject({
      causeCode: "SUCCESS_COMPLETED",
    });
    expect(await chromeDesk.press("3")).toMatchObject({
      causeCode: "SUCCESS_COMPLETED",
    });
    expect(fakeChrome.calls.listGroups).toBeGreaterThan(0);
    expect(fakeChrome.calls.windowGroup.length).toBeGreaterThan(0);
    expect(fakeChrome.calls.raiseWindow.length).toBe(1);
    expect(fakeChrome.calls.openWindow).toEqual(["Home"]);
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
  const fakeChromeForMailRun = makeFakeProvider(mailWorld, {
    name: "chrome-profiles",
    app: chrome,
    label: "Chrome",
    groups: ["Work", "Home"],
  });
  const fakeMail = makeFakeProvider(mailWorld, {
    name: "mail-accounts",
    app: "Mail",
    label: "Mail",
    groups: ["Work", "Personal"],
  });
  const mailDesk = fakeDesk(
    mailWorld,
    {
      "3": {
        apps: ["Mail"],
        grouping: "mail-accounts",
        description: "Mail",
      },
    },
    [
      ["chrome-profiles", fakeChromeForMailRun.provider],
      ["mail-accounts", fakeMail.provider],
    ],
  );
  try {
    expect(await mailDesk.press("3")).toMatchObject({
      causeCode: "SUCCESS_COMPLETED",
    });
    expect(await mailDesk.press("3")).toMatchObject({
      causeCode: "SUCCESS_COMPLETED",
    });
    expect(fakeMail.calls.listGroups).toBeGreaterThan(0);
    expect(fakeMail.calls.windowGroup.length).toBeGreaterThan(0);
    expect(fakeMail.calls.raiseWindow.length).toBe(1);
    expect(fakeMail.calls.openWindow).toEqual(["Personal"]);
    expect(fakeChromeForMailRun.calls).toEqual({
      listGroups: 0,
      windowGroup: [],
      raiseWindow: [],
      openWindow: [],
    });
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
  const fakeMail = makeFakeProvider(world, {
    name: "mail-accounts",
    app: "Mail",
    label: "Mail",
    groups: ["Work", "EmptyAccount", "Personal"],
    supports: { openWindow: false },
  });
  const desk = fakeDesk(
    world,
    {
      "4": { apps: ["Mail"], grouping: "mail-accounts", description: "Mail" },
    },
    [["mail-accounts", fakeMail.provider]],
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
