import {
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { runInProcess } from "agent-cli-kernel";
import { groupingProviderApps } from "../../src/grouping-provider/rules.ts";
import type { GroupingProvider } from "../../src/grouping-provider/rules.ts";
import { hyperflowCli } from "../../src/commands.ts";
import { fakeWindowSystem } from "./fake-window-system.ts";
import type { FakeWorld } from "./fake-window-system.ts";
import { testFolder } from "./test-folder.ts";

export type FakePressResult = {
  readonly exitCode: number;
  readonly causeCode: string;
  readonly message: string;
};

export type FakeDesk = {
  readonly world: FakeWorld;
  readonly stateHome: string;
  readonly press: (slot: string) => Promise<FakePressResult>;
  readonly events: () => readonly string[];
  readonly dispose: () => void;
};

const profileSlot = {
  "3": { apps: ["Google Chrome"], profiles: true, description: "Chrome" },
  "5": { apps: ["TextEdit"], description: "TextEdit" },
};

export function fakeDesk(
  world: FakeWorld,
  workspaces: Readonly<Record<string, unknown>> = profileSlot,
  extraProviders: readonly (readonly [string, GroupingProvider])[] = [],
): FakeDesk {
  const root = testFolder("hyperflow-fake-");
  const home = join(root, "home");
  const configHome = join(home, ".config");
  const stateHome = join(home, ".local", "state");
  mkdirSync(join(configHome, "nathanvale", "hyperflow"), { recursive: true });
  writeFileSync(
    join(configHome, "nathanvale", "hyperflow", "workspaces.json"),
    JSON.stringify({ workspaces }),
  );
  const groupingProviders = new Map<string, string>([
    ...groupingProviderApps,
    ...extraProviders.map(([name, provider]) => [name, provider.app] as const),
  ]);
  const cli = hyperflowCli(
    {
      home,
      configHome,
      stateHome,
      groupingProviders,
      osascript: undefined,
      open: undefined,
      programTimeoutMilliseconds: 5_000,
      environment: { HOME: home },
    },
    () => {
      const base = fakeWindowSystem(world);
      return extraProviders.length === 0
        ? base
        : {
            ...base,
            groupingProviders: new Map([
              ...base.groupingProviders,
              ...extraProviders,
            ]),
          };
    },
  );
  const run = runInProcess(cli.contract, cli.setup);
  return {
    world,
    stateHome,
    press: async (slot) => {
      const ran = await run(["slot", "focus", slot]);
      if (ran.kind !== "envelope")
        throw new Error(`Expected an envelope, got ${ran.kind}.`);
      const { result } = ran.envelope;
      return {
        exitCode: result.exitCode,
        causeCode: result.causeCode,
        message: ran.envelope.message,
      };
    },
    events: () => {
      const folder = join(
        stateHome,
        "my-agent-dojo",
        "hyperflow",
        "diagnostics",
      );
      return readdirSync(folder)
        .filter((name) => name.endsWith(".jsonl"))
        .sort()
        .flatMap((name) => readFileSync(join(folder, name), "utf8").split("\n"))
        .filter((line) => line.includes('"press.'));
    },
    dispose: () => rmSync(root, { recursive: true, force: true }),
  };
}
