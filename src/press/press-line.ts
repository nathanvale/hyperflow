import type { WindowCycleOutcome } from "../window-system/rules.ts";
import type { FocusStep } from "../slot/rules.ts";

const titleLimit = 60;

export type FrontmostAfterPress = {
  readonly name: string;
  readonly window: string | null;
  readonly number?: string | null;
};

export function titleText(title: string | null): string {
  const trimmed = title?.trim() ?? "";
  if (trimmed.length === 0) return "window title not readable";
  return trimmed.length > titleLimit
    ? `${trimmed.slice(0, titleLimit - 1)}…`
    : trimmed;
}

function cycleLine(
  frontmost: string,
  cycle: WindowCycleOutcome | undefined,
): string {
  if (cycle === undefined)
    return `${frontmost}, window cycled: window title not readable`;
  if (cycle.windows === 1)
    return `${frontmost} has one window: ${titleText(cycle.before)}`;
  return `${frontmost} (${String(cycle.windows)} windows): ${titleText(cycle.after)}`;
}

function activateLine(
  steps: readonly FocusStep[],
  front: FrontmostAfterPress | undefined,
  processNames: ReadonlyMap<string, string>,
): string {
  const apps = steps.map((step) =>
    step.kind === "activate" || step.kind === "reopen" ? step.app : "Finder",
  );
  const last = apps[apps.length - 1] ?? "";
  const expected = processNames.get(last) ?? last;
  const named = steps.some((step) => step.kind === "reopen")
    ? `${apps.join(", ")} reopened`
    : apps.join(", ");
  return front !== undefined &&
    front.name === expected &&
    (front.window?.trim() ?? "") !== ""
    ? `${named}: ${titleText(front.window)}`
    : named;
}

function keepLine(
  app: string,
  front: FrontmostAfterPress | undefined,
  processNames: ReadonlyMap<string, string>,
): string {
  const expected = processNames.get(app) ?? app;
  return front !== undefined &&
    front.name === expected &&
    (front.window?.trim() ?? "") !== ""
    ? `${app}: ${titleText(front.window)}`
    : app;
}

export function pressLine(
  slot: string,
  steps: readonly FocusStep[],
  frontmost: string,
  cycle: WindowCycleOutcome | undefined,
  front: FrontmostAfterPress | undefined,
  processNames: ReadonlyMap<string, string>,
): string {
  if (steps.some((step) => step.kind === "cycle-windows"))
    return `Slot ${slot}: ${cycleLine(frontmost, cycle)}`;
  const kept = steps.find((step) => step.kind === "keep-window");
  if (kept !== undefined)
    return `Slot ${slot}: ${keepLine(kept.app, front, processNames)}`;
  return `Slot ${slot}: ${activateLine(steps, front, processNames)}`;
}
