import type { FocusStep } from "./rules.ts";

export type ProgramName = "osascript" | "open";

export type ProgramOutcome = {
  readonly observed: boolean;
  readonly exitCode: number | null;
  readonly stdout: string;
};

export type FocusStepResult = {
  readonly observed: boolean;
  readonly succeeded: boolean;
};

export type ProgramRun = (
  tool: ProgramName,
  args: readonly string[],
) => Promise<ProgramOutcome>;

export type AppController = {
  readonly frontmostProcess: () => Promise<string | undefined>;
  readonly perform: (step: FocusStep) => Promise<FocusStepResult>;
};

const frontmostScript =
  'tell application "System Events" to name of first process whose frontmost is true';

const cycleWindowsScript =
  'tell application "System Events" to keystroke "n" using {option down}';

const restoreFinderScript = `tell application "Finder"
  if (count of Finder windows) is 0 then
    make new Finder window to home
  end if
  set collapsed of Finder window 1 to false
  set index of Finder window 1 to 1
  activate
end tell`;

export function appController(run: ProgramRun): AppController {
  return {
    async frontmostProcess() {
      const outcome = await run("osascript", ["-e", frontmostScript]);
      const name = outcome.stdout.trim();
      const answered = outcome.observed && outcome.exitCode === 0;
      return answered && name.length > 0 ? name : undefined;
    },
    async perform(step) {
      const outcome =
        step.kind === "activate"
          ? await run("open", ["-a", step.app])
          : await run("osascript", [
              "-e",
              step.kind === "cycle-windows"
                ? cycleWindowsScript
                : restoreFinderScript,
            ]);
      return {
        observed: outcome.observed,
        succeeded: outcome.observed && outcome.exitCode === 0,
      };
    },
  };
}
