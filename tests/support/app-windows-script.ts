import { runInNewContext } from "node:vm";
import { realAppWindows } from "../../src/window-system/real-app-windows.ts";
import type { ProgramOutcome } from "../../src/window-system/rules.ts";

export type SystemWindow = {
  readonly kCGWindowNumber: number;
  readonly kCGWindowOwnerPID: number;
  readonly kCGWindowLayer: number;
  readonly kCGWindowBounds: {
    readonly X: number;
    readonly Y: number;
    readonly Width: number;
    readonly Height: number;
  };
};

export function jxaAppWindows(
  front: unknown,
  readListed: () => readonly SystemWindow[],
  extra?: {
    readonly workspace?: {
      readonly processIdentifier: number;
      readonly localizedName: unknown;
    } | null;
    readonly fallbackFront?: unknown;
    readonly chromeApp?: unknown;
    readonly chromeProcess?: unknown;
  },
) {
  return realAppWindows((tool, args): Promise<ProgramOutcome> => {
    const scriptIndex = args.indexOf("-e");
    const script = scriptIndex >= 0 ? (args[scriptIndex + 1] ?? "") : "";
    const scriptArgv = scriptIndex >= 0 ? args.slice(scriptIndex + 2) : [];
    const wrapped = script.includes("function run(argv)")
      ? `${script}\nrun(${JSON.stringify(scriptArgv)});`
      : script;
    const output: unknown = runInNewContext(wrapped, {
      ObjC: {
        import: () => undefined,
        castRefToObject: (value: unknown) => value,
        deepUnwrap: (value: unknown) => value,
        unwrap: (value: unknown) => value,
      },
      $: {
        NSEvent: { modifierFlags: 0 },
        ...(extra?.workspace !== undefined
          ? {
              NSWorkspace: {
                sharedWorkspace: { frontmostApplication: extra.workspace },
              },
            }
          : {}),
        kCGWindowListOptionOnScreenOnly: 1,
        kCGWindowListExcludeDesktopElements: 2,
        CGWindowListCopyWindowInfo: readListed,
      },
      Application: (name: string) => {
        if (name === "Google Chrome" && extra?.chromeApp !== undefined)
          return extra.chromeApp;
        return {
          processes: {
            whose: (filter: Record<string, unknown>) =>
              Object.hasOwn(filter, "frontmost") &&
              extra?.fallbackFront !== undefined
                ? [extra.fallbackFront]
                : [front],
            byName: () => extra?.chromeProcess ?? front,
          },
        };
      },
    });
    return Promise.resolve({
      observed: tool === "osascript",
      exitCode: 0,
      stdout: typeof output === "string" ? output : "",
      stderr: "",
      timedOut: false,
      durationMilliseconds: 1,
    });
  });
}
