import {
  chromeGroupingProviderApp,
  chromeGroupingProviderName,
} from "../grouping-provider/rules.ts";
import type { GroupingProvider } from "../grouping-provider/rules.ts";
import { titleProfile } from "../profile-cycle/rules.ts";
import type { ChromeController } from "./chrome-controller.ts";

export function chromeGroupingProvider(
  chrome: ChromeController,
): GroupingProvider {
  let cachedGroups: readonly string[] | null | undefined;
  return {
    name: chromeGroupingProviderName,
    app: chromeGroupingProviderApp,
    label: "Chrome",
    supports: {
      listGroups: true,
      windowGroup: true,
      raiseWindow: true,
      openWindow: true,
    },
    async readWindows() {
      const reading = await chrome.readWindows();
      if (!reading.readable) {
        cachedGroups = undefined;
        return reading;
      }
      cachedGroups = reading.profiles;
      return {
        readable: true,
        version: reading.version,
        windows: reading.windows,
      };
    },
    async listGroups() {
      if (cachedGroups !== undefined) {
        const groups = cachedGroups;
        cachedGroups = undefined;
        return groups;
      }
      const reading = await chrome.readWindows();
      return reading.readable ? reading.profiles : null;
    },
    windowGroup(window) {
      return window.seenTitle === null ? null : titleProfile(window.seenTitle);
    },
    raiseWindow(id, title) {
      return chrome.raiseWindow(id, title);
    },
    openWindow(group) {
      return chrome.openProfile(group);
    },
    restoreWindow(id, title) {
      return chrome.restoreWindow(id, title);
    },
    showing() {
      return chrome.showing();
    },
  };
}
