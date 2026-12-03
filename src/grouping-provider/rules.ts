import type { FrontmostWindow } from "../window-system/rules.ts";

export const chromeGroupingProviderName = "chrome-profiles";
export const chromeGroupingProviderApp = "Google Chrome";

export const groupingProviderApps: ReadonlyMap<string, string> = new Map([
  [chromeGroupingProviderName, chromeGroupingProviderApp],
]);

export type GroupingProviderSteps = {
  readonly listGroups: boolean;
  readonly windowGroup: boolean;
  readonly raiseWindow: boolean;
  readonly openWindow: boolean;
};

export type GroupingWindow = {
  readonly id: string;
  readonly title: string;
  readonly minimised: boolean;
  readonly seenTitle: string | null;
  readonly ambiguous: boolean;
  readonly bounds?: string;
};

export type GroupingWindowsRead =
  | {
      readonly readable: true;
      readonly version: string | null;
      readonly windows: readonly GroupingWindow[];
    }
  | { readonly readable: false; readonly reason: string };

export type GroupingStep =
  | {
      readonly observed: boolean;
      readonly done: true;
      readonly after: string | null;
      readonly front?: FrontmostWindow | undefined;
      readonly opened?: string;
      readonly unrecorded?: string;
    }
  | {
      readonly observed: boolean;
      readonly done: false;
      readonly vanished: boolean;
      readonly failure: string;
    };

export type GroupingShowing = {
  readonly running: boolean;
  readonly showing: number | null;
  readonly minimised: number | null;
};

export type GroupingProvider = {
  readonly name: string;
  readonly app: string;
  readonly label: string;
  readonly supports: GroupingProviderSteps;
  readonly readWindows: () => Promise<GroupingWindowsRead>;
  readonly listGroups: () => Promise<readonly string[] | null>;
  readonly windowGroup: (window: GroupingWindow) => string | null;
  readonly raiseWindow: (
    id: string,
    title: string,
    group: string | null,
  ) => Promise<GroupingStep>;
  readonly openWindow: (group: string) => Promise<GroupingStep>;
  readonly restoreWindow?: (id: string, title: string) => Promise<GroupingStep>;
  readonly showing?: () => Promise<GroupingShowing | undefined>;
};
