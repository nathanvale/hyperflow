import {
  chmodSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { runInProcess } from "agent-cli-kernel";
import { hyperflowCli } from "../../src/commands.ts";
import { testFolder } from "./test-folder.ts";

const chromeFixture = join(import.meta.dir, "chrome-fixture.ts");

export type WorldOptions = {
  readonly slots?: Readonly<Record<string, readonly string[]>>;
  readonly config?: string;
  readonly frontmost?: string;
  readonly openExit?: number;
  readonly openSleepSeconds?: number;
  readonly gated?: boolean;
  readonly frontmostGated?: boolean;
  readonly frontmostSleepSeconds?: number;
  readonly cycleFailure?: string;
  readonly windowBefore?: string;
  readonly noWindow?: boolean;
  readonly reopenMakesNoWindow?: boolean;
  readonly reopenSubrole?: string;
  readonly windowAfter?: string;
  readonly modifiers?: readonly string[];
  readonly windowCount?: number;
  readonly accessibility?: boolean;
  readonly chrome?: {
    readonly version: string;
    readonly titles: readonly string[];
    readonly vanish?: string;
    readonly profiles?: readonly string[];
    readonly minimised?: readonly string[];
    readonly running?: boolean;
    readonly launchTitles?: readonly string[];
    readonly sameBounds?: boolean;
    readonly openAlso?: string;
  };
  readonly timeoutMilliseconds?: number;
  readonly clock?: () => number;
};

export type SlotFixture = {
  readonly root: string;
  readonly home: string;
  readonly configHome: string;
  readonly stateHome: string;
  readonly run: (argv: readonly string[]) => Promise<ResultFields>;
  readonly again: (
    options?: Pick<WorldOptions, "openExit" | "openSleepSeconds">,
  ) => SlotFixture["run"];
  readonly readyFifo: string;
  readonly releaseFifo: string;
  readonly setFrontmost: (name: string) => void;
  readonly chromeTitles: () => readonly string[];
  readonly log: () => readonly string[];
  readonly dispose: () => void;
};

type ResultFields = {
  readonly exitCode: number;
  readonly causeCode: string;
  readonly message: string;
  readonly data: unknown;
  readonly superseded?: readonly string[];
};

function configText(options: WorldOptions): string {
  if (options.config !== undefined) return options.config;
  const workspaces: Record<string, unknown> = {};
  for (const [slot, apps] of Object.entries(options.slots ?? {}))
    workspaces[slot] = { apps, description: slot };
  return JSON.stringify({ workspaces });
}

function osascriptScript(
  options: WorldOptions,
  files: {
    readonly frontFile: string;
    readonly logFile: string;
    readonly frontmostGate: string;
    readonly cycleFailure: string;
    readonly chromeFile: string;
    readonly windowFile: string;
  },
): string {
  const { frontFile, logFile, frontmostGate, cycleFailure } = files;
  const modifierList = (options.modifiers ?? [])
    .map((name) => `"${name}"`)
    .join(",");
  return `#!/bin/sh
PATH="/usr/bin:/bin:$PATH"
case "$*" in
*hyperflow-press-snapshot*)
  ${frontmostGate}sleep ${String(options.frontmostSleepSeconds ?? 0)}
  window=$(cat '${files.windowFile}')
  if [ -z "$window" ]; then window=null; else window="\\"$window\\""; fi
  front_json=$(printf '{"name":"%s","window":%s,"subrole":"%s","modifiers":[${modifierList}]}' "$(cat '${frontFile}')" "$window" "$(cat '${files.windowFile}.subrole' 2>/dev/null || printf AXStandardWindow)")
  last_arg=""
  for arg in "$@"; do last_arg="$arg"; done
  if [ "$last_arg" = "1" ]; then
    chrome_json=$("${process.execPath}" "${chromeFixture}" '${files.chromeFile}' '${files.logFile}' -e hyperflow-chrome-snapshot)
    printf '{"frontmost":%s,"chrome":%s}\\n' "$front_json" "$chrome_json"
  else
    printf '{"frontmost":%s}\\n' "$front_json"
  fi
  exit 0;;
*hyperflow-chrome-*) exec "${process.execPath}" "${chromeFixture}" '${files.chromeFile}' '${files.logFile}' "$@";;
*AXIsProcessTrusted*)
  printf '{"trusted":%s}\\n' "${String(options.accessibility ?? true)}"
  exit 0;;
*AXRaise*)
  ${cycleFailure}
  printf 'osascript %s\\n' "$(printf '%s' "$*" | tr '\\n' ' ')" >> '${logFile}'
  printf '{"app":"%s","windows":${String(options.windowCount ?? 2)},"raised":"Window B","before":"${options.windowBefore ?? "Window A"}","after":"${options.windowAfter ?? options.windowBefore ?? "Window A"}","modifiers":[${modifierList}]}\\n' "$(cat '${frontFile}')"
  exit 0;;
*"frontmost: true"*|*NSWorkspace*)
  ${frontmostGate}sleep ${String(options.frontmostSleepSeconds ?? 0)}
  window=$(cat '${files.windowFile}')
  if [ -z "$window" ]; then window=null; else window="\\"$window\\""; fi
  printf '{"name":"%s","window":%s,"subrole":"%s","modifiers":[${modifierList}]}\\n' "$(cat '${frontFile}')" "$window" "$(cat '${files.windowFile}.subrole' 2>/dev/null || printf AXStandardWindow)"
  exit 0;;
esac
printf 'osascript %s\\n' "$(printf '%s' "$*" | tr '\\n' ' ')" >> '${logFile}'
`;
}

export type FakeProgramOptions = Omit<
  WorldOptions,
  "slots" | "config" | "timeoutMilliseconds"
>;

export type FakePrograms = {
  readonly bin: string;
  readonly osascript: string;
  readonly open: string;
  readonly readyFifo: string;
  readonly releaseFifo: string;
  readonly frontFile: string;
  readonly logFile: string;
  readonly chromeFile: string;
  readonly rewriteOpen: (
    options?: Pick<WorldOptions, "openExit" | "openSleepSeconds">,
  ) => void;
};

export function makeFakePrograms(
  bin: string,
  options: FakeProgramOptions = {},
): FakePrograms {
  mkdirSync(bin, { recursive: true });
  const logFile = join(bin, "log.txt");
  const frontFile = join(bin, "frontmost.txt");
  const chromeFile = join(bin, "chrome.json");
  const windowFile = join(bin, "window.txt");
  writeFileSync(
    windowFile,
    options.noWindow === true ? "" : (options.windowBefore ?? "Window A"),
  );
  writeFileSync(
    chromeFile,
    JSON.stringify(options.chrome ?? { version: "1", titles: [] }),
  );
  writeFileSync(frontFile, options.frontmost ?? "Finder");
  writeFileSync(logFile, "");
  const readyFifo = join(bin, "ready");
  const releaseFifo = join(bin, "release");
  if (options.gated === true || options.frontmostGated === true)
    for (const fifo of [readyFifo, releaseFifo])
      Bun.spawnSync(["mkfifo", fifo]);
  const gateText = `printf started > '${readyFifo}'\ncat '${releaseFifo}' > /dev/null\n`;
  const gate = options.gated === true ? gateText : "";
  const gateOnce = join(bin, "gated-once");
  const frontmostGate =
    options.frontmostGated === true
      ? `if [ ! -e '${gateOnce}' ]; then touch '${gateOnce}'\n${gateText}fi\n`
      : "";
  const cycleFailure =
    options.cycleFailure === undefined
      ? "true"
      : `echo '${options.cycleFailure}' >&2; exit 1`;
  const osascript = join(bin, "osascript");
  const open = join(bin, "open");
  writeFileSync(
    osascript,
    osascriptScript(options, {
      frontFile,
      logFile,
      frontmostGate,
      cycleFailure,
      chromeFile,
      windowFile,
    }),
  );
  const openScript = (exitCode: number, sleepSeconds: number) => `#!/bin/sh
PATH="/usr/bin:/bin:$PATH"
printf 'open %s\\n' "$*" >> '${logFile}'
if [ "$1" = "-a" ] && [ "${String(exitCode)}" = "0" ]; then printf '%s' "$2" > '${frontFile}'; fi
if [ "$2" = "Google Chrome" ]; then "${process.execPath}" "${chromeFixture}" '${chromeFile}' '${logFile}' -e hyperflow-chrome-launch; fi
if [ "$1" = "-a" ] && [ "${String(exitCode)}" = "0" ] && [ ! -s '${windowFile}' ] && [ "${String(options.reopenMakesNoWindow === true)}" = "false" ]; then printf 'Reopened window' > '${windowFile}'; printf '${options.reopenSubrole ?? "AXStandardWindow"}' > '${windowFile}.subrole'; fi
${gate}sleep ${String(sleepSeconds)}
exit ${String(exitCode)}
`;
  writeFileSync(
    open,
    openScript(options.openExit ?? 0, options.openSleepSeconds ?? 0),
  );
  chmodSync(osascript, 0o755);
  chmodSync(open, 0o755);
  return {
    bin,
    osascript,
    open,
    readyFifo,
    releaseFifo,
    frontFile,
    logFile,
    chromeFile,
    rewriteOpen: (next) => {
      writeFileSync(
        open,
        openScript(next?.openExit ?? 0, next?.openSleepSeconds ?? 0),
      );
    },
  };
}

export function homeSlotMap(prefix: string, slotMapText: string) {
  const root = testFolder(prefix);
  const home = join(root, "home");
  const configHome = join(home, ".config");
  const stateHome = join(home, ".local", "state");
  mkdirSync(join(configHome, "nathanvale", "hyperflow"), { recursive: true });
  writeFileSync(
    join(configHome, "nathanvale", "hyperflow", "workspaces.json"),
    slotMapText,
  );
  return { root, home, configHome, stateHome };
}

export function makeSlotFixture(options: WorldOptions = {}): SlotFixture {
  const { root, home, configHome, stateHome } = homeSlotMap(
    "hyperflow-",
    configText(options),
  );
  const programs = makeFakePrograms(join(root, "bin"), options);

  const runnerFor = () => {
    const cli = hyperflowCli({
      home,
      configHome,
      stateHome,
      osascript: programs.osascript,
      open: programs.open,
      programTimeoutMilliseconds: options.timeoutMilliseconds ?? 5_000,
      environment: { HOME: home },
      ...(options.clock === undefined ? {} : { clock: options.clock }),
    });
    const run = runInProcess(cli.contract, cli.setup);
    return async (argv: readonly string[]): Promise<ResultFields> => {
      const ran = await run(argv);
      if (ran.kind !== "envelope")
        throw new Error(`Expected an envelope, got ${ran.kind}.`);
      return { ...ran.envelope.result, message: ran.envelope.message };
    };
  };

  return {
    root,
    readyFifo: programs.readyFifo,
    releaseFifo: programs.releaseFifo,
    home,
    configHome,
    stateHome,
    run: runnerFor(),
    again: (next) => {
      programs.rewriteOpen(next);
      return runnerFor();
    },
    setFrontmost: (name) => writeFileSync(programs.frontFile, name),
    chromeTitles: () => {
      const parsed: unknown = JSON.parse(
        readFileSync(programs.chromeFile, "utf8"),
      );
      const titles: unknown = Reflect.get(Object(parsed), "titles");
      return Array.isArray(titles) ? titles.map(String) : [];
    },
    log: () =>
      readFileSync(programs.logFile, "utf8")
        .split("\n")
        .filter((line) => line.length > 0),
    dispose: () => rmSync(root, { recursive: true, force: true }),
  };
}
