import type { FocusStep } from "./rules.ts";

export type ProgramName = "osascript" | "open";

export type ProgramOutcome = {
  readonly observed: boolean;
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
  readonly durationMilliseconds: number;
};

export type FocusStepResult = {
  readonly observed: boolean;
  readonly succeeded: boolean;
  readonly failure: string | undefined;
};

export type FrontmostApp =
  | { readonly readable: true; readonly name: string }
  | { readonly readable: false; readonly reason: string };

export type ProgramRun = (
  tool: ProgramName,
  args: readonly string[],
) => Promise<ProgramOutcome>;

export type AppController = {
  readonly frontmostProcess: () => Promise<FrontmostApp>;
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

const reasonBytes = 240;

export function problemWith(outcome: ProgramOutcome): string | undefined {
  if (outcome.timedOut)
    return `no answer within ${String(outcome.durationMilliseconds)} ms; a permission prompt may be waiting`;
  if (!outcome.observed) return "the program was not seen to stop";
  if (outcome.exitCode === 0) return undefined;
  const detail = outcome.stderr.trim().slice(0, reasonBytes);
  return detail.length > 0
    ? `exit ${String(outcome.exitCode)}: ${detail}`
    : `exit ${String(outcome.exitCode)}`;
}

export function appController(run: ProgramRun): AppController {
  return {
    async frontmostProcess() {
      const outcome = await run("osascript", ["-e", frontmostScript]);
      const failure = problemWith(outcome);
      const name = outcome.stdout.trim();
      if (failure !== undefined)
        return { readable: false, reason: `System Events: ${failure}` };
      return name.length > 0
        ? { readable: true, name }
        : { readable: false, reason: "System Events named no app" };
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
      const failure = problemWith(outcome);
      return {
        observed: outcome.observed,
        succeeded: failure === undefined,
        failure,
      };
    },
  };
}
