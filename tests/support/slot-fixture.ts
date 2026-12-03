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
case "$*" in
*hyperflow-chrome-*) exec "${process.execPath}" "${chromeFixture}" '${files.chromeFile}' '${files.logFile}' "$@";;
*AXRaise*)
  ${cycleFailure}
  printf 'osascript %s\\n' "$(printf '%s' "$*" | tr '\\n' ' ')" >> '${logFile}'
  printf '{"app":"%s","windows":${String(options.windowCount ?? 2)},"raised":"Window B","before":"${options.windowBefore ?? "Window A"}","after":"${options.windowAfter ?? options.windowBefore ?? "Window A"}","modifiers":[${modifierList}]}\\n' "$(cat '${frontFile}')"
  exit 0;;
*"frontmost: true"*)
  ${frontmostGate}sleep ${String(options.frontmostSleepSeconds ?? 0)}
  window=$(cat '${files.windowFile}')
  if [ -z "$window" ]; then window=null; else window="\\"$window\\""; fi
  printf '{"name":"%s","window":%s,"subrole":"%s","modifiers":[${modifierList}]}\\n' "$(cat '${frontFile}')" "$window" "$(cat '${files.windowFile}.subrole' 2>/dev/null || printf AXStandardWindow)"
  exit 0;;
esac
printf 'osascript %s\\n' "$(printf '%s' "$*" | tr '\\n' ' ')" >> '${logFile}'
`;
}

export function makeSlotFixture(options: WorldOptions = {}): SlotFixture {
  const root = testFolder("hyperflow-");
  const home = join(root, "home");
  const configHome = join(home, ".config");
  const stateHome = join(home, ".local", "state");
  const bin = join(root, "bin");
  const logFile = join(root, "log.txt");
  const frontFile = join(root, "frontmost.txt");
  const chromeFile = join(root, "chrome.json");
  const windowFile = join(root, "window.txt");
  writeFileSync(
    windowFile,
    options.noWindow === true ? "" : (options.windowBefore ?? "Window A"),
  );
  writeFileSync(
    chromeFile,
    JSON.stringify(options.chrome ?? { version: "1", titles: [] }),
  );
  mkdirSync(join(configHome, "nathanvale", "hyperflow"), { recursive: true });
  mkdirSync(bin, { recursive: true });
  writeFileSync(
    join(configHome, "nathanvale", "hyperflow", "workspaces.json"),
    configText(options),
  );
  writeFileSync(frontFile, options.frontmost ?? "Finder");
  writeFileSync(logFile, "");
  const readyFifo = join(root, "ready");
  const releaseFifo = join(root, "release");
  if (options.gated === true || options.frontmostGated === true)
    for (const fifo of [readyFifo, releaseFifo])
      Bun.spawnSync(["mkfifo", fifo]);
  const gateText = `printf started > '${readyFifo}'\ncat '${releaseFifo}' > /dev/null\n`;
  const gate = options.gated === true ? gateText : "";
  const gateOnce = join(root, "gated-once");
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

  const runnerFor = () => {
    const cli = hyperflowCli({
      home,
      configHome,
      stateHome,
      osascript,
      open,
      programTimeoutMilliseconds: options.timeoutMilliseconds ?? 5_000,
      environment: { HOME: home },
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
    readyFifo,
    releaseFifo,
    home,
    configHome,
    stateHome,
    run: runnerFor(),
    again: (next) => {
      writeFileSync(
        open,
        openScript(next?.openExit ?? 0, next?.openSleepSeconds ?? 0),
      );
      return runnerFor();
    },
    setFrontmost: (name) => writeFileSync(frontFile, name),
    chromeTitles: () => {
      const parsed: unknown = JSON.parse(readFileSync(chromeFile, "utf8"));
      const titles: unknown = Reflect.get(Object(parsed), "titles");
      return Array.isArray(titles) ? titles.map(String) : [];
    },
    log: () =>
      readFileSync(logFile, "utf8")
        .split("\n")
        .filter((line) => line.length > 0),
    dispose: () => rmSync(root, { recursive: true, force: true }),
  };
}
