import { pressSnapshotFrom } from "../../src/window-system/press-snapshot.ts";
import type {
  PressSnapshotInput,
  PressSnapshotResult,
} from "../../src/window-system/press-snapshot.ts";
import type { FrontmostApp } from "../../src/window-system/real-app-windows.ts";
import type { FrontmostWindow } from "../../src/window-system/rules.ts";

export type Bounds = readonly [number, number, number, number];
export type FakeWindow = {
  readonly id: string;
  tab: string;
  readonly profile: string | null;
  subrole: string;
  minimised: boolean;
  space: number;
  bounds: Bounds;
};
export type ReopenHabit = "new-window" | "open-panel";
export type FakeApp = {
  running: boolean;
  hidden: boolean;
  windows: FakeWindow[];
  readonly reopen: ReopenHabit;
  lastProfile: string | null;
};
export type FakeWorld = {
  readonly apps: Map<string, FakeApp>;
  front: string;
  space: number;
  modifiers: readonly string[];
  readonly chromeProfiles: readonly string[] | null;
  readonly chromeVersion: string;
  readonly accessibility: boolean;
  readonly newChromeWindowBounds: Bounds | undefined;
  nextId: number;
  nextSpace: number;
};
export type FakeWindowSpec = {
  readonly tab: string;
  readonly profile?: string;
  readonly minimised?: boolean;
  readonly space?: number;
  readonly subrole?: string;
  readonly bounds?: Bounds;
};
export type FakeAppSpec = {
  readonly running?: boolean;
  readonly hidden?: boolean;
  readonly windows?: readonly FakeWindowSpec[];
  readonly reopen?: ReopenHabit;
  readonly launchProfile?: string | null;
};
export type FakeWorldSpec = {
  readonly front?: string;
  readonly space?: number;
  readonly modifiers?: readonly string[];
  readonly chromeProfiles?: readonly string[] | null;
  readonly accessibility?: boolean;
  readonly newChromeWindowBounds?: Bounds;
  readonly apps?: Readonly<Record<string, FakeAppSpec>>;
};

export function landedFromFrontmost(
  reading: FrontmostApp,
): FrontmostWindow | undefined {
  return reading.readable
    ? {
        name: reading.name,
        window: reading.window,
        number: reading.windowNumber ?? null,
      }
    : undefined;
}

export function snapshotFromFakeState(
  reading: FrontmostApp,
  chromeRunning: boolean,
  chromeRead: () => Record<string, unknown>,
  options: PressSnapshotInput,
): PressSnapshotResult {
  if (!reading.readable) return { ok: false, reason: reading.reason };
  const bounds =
    reading.windowBounds === null || reading.windowBounds === undefined
      ? null
      : reading.windowBounds.split(",").map(Number);
  return pressSnapshotFrom(
    {
      frontmost: {
        name: reading.name,
        window: reading.window,
        subrole: reading.windowSubrole,
        number: reading.windowNumber ?? null,
        bounds,
        modifiers: [...reading.modifiers],
      },
      ...(options.includeChrome
        ? {
            chrome: chromeRunning
              ? { running: true, ...chromeRead() }
              : { running: false },
          }
        : {}),
    },
    options,
  );
}
