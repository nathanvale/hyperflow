import type { ParityWindows } from "./parity-suite.ts";
import { chromeApp, textEdit } from "./parity-suite.ts";
import {
  fakeWindowSystem,
  fakeWorld,
  userClosesWindow,
  userHides,
  userMakesFullScreen,
  userMinimisesWindow,
  userOpensDocument,
  userQuits,
  userSwitchesAway,
} from "./fake-window-system.ts";

export function fakeParityWindows(): ParityWindows {
  const world = fakeWorld({
    front: "Finder",
    chromeProfiles: ["P1", "P2"],
    apps: {
      [textEdit]: { running: false, reopen: "open-panel" },
      [chromeApp]: { reopen: "restore-minimised" },
    },
  });
  const system = fakeWindowSystem(world);
  const ids = new Map<string, string>();
  const idOf = (label: string) => ids.get(label) ?? "";
  return {
    system,
    open: async (app, label, profile) => {
      if (app === chromeApp) {
        const opened = await system.chrome.openProfile(profile ?? "P1");
        ids.set(label, opened.done ? (opened.opened ?? "") : "");
      } else ids.set(label, userOpensDocument(world, app, label).id);
    },
    close: (label) => Promise.resolve(userClosesWindow(world, idOf(label))),
    minimise: (label) =>
      Promise.resolve(userMinimisesWindow(world, idOf(label))),
    fullScreen: (label) =>
      Promise.resolve(userMakesFullScreen(world, idOf(label))),
    hide: (app) => Promise.resolve(userHides(world, app)),
    switchAway: () => Promise.resolve(userSwitchesAway(world)),
    quit: (app) => Promise.resolve(userQuits(world, app)),
    idOf,
    labelOf: (text) => text,
  };
}
