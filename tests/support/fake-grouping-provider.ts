import type { GroupingProvider } from "../../src/grouping-provider/rules.ts";
import {
  appOf,
  userBringsForward,
  userOpensDocument,
} from "./fake-window-system.ts";
import type { FakeWorld } from "./fake-window-system.ts";

type GroupingProviderSteps = GroupingProvider["supports"];

type FakeGroupingProviderCalls = {
  listGroups: number;
  windowGroup: string[];
  raiseWindow: string[];
  openWindow: string[];
};

type FakeMailProviderSpec = {
  readonly groups?: readonly string[];
  readonly supports?: Partial<GroupingProviderSteps>;
};

export const mailGroupingProviderName = "mail-accounts";

export function fakeMailGroupingProvider(
  world: FakeWorld,
  spec: FakeMailProviderSpec = {},
): {
  readonly provider: GroupingProvider;
  readonly calls: FakeGroupingProviderCalls;
} {
  const groups = spec.groups ?? ["Work", "Personal"];
  const calls: FakeGroupingProviderCalls = {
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
    name: mailGroupingProviderName,
    app: "Mail",
    label: "Mail",
    supports,
    readWindows: () => {
      const owner = appOf(world, "Mail");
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
      return Promise.resolve([...groups]);
    },
    windowGroup: (window) => {
      calls.windowGroup.push(window.id);
      const found = appOf(world, "Mail").windows.find(
        (item) => item.id === window.id,
      );
      return found?.profile ?? null;
    },
    raiseWindow: (id, title) => {
      calls.raiseWindow.push(id);
      const found = appOf(world, "Mail").windows.find((item) => item.id === id);
      if (found !== undefined) found.minimised = false;
      userBringsForward(world, id);
      return Promise.resolve({
        observed: true,
        done: true,
        after: title,
      });
    },
    openWindow: (group) => {
      calls.openWindow.push(group);
      const opened = userOpensDocument(world, "Mail", `New ${group}`, group);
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
