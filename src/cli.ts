import { isAbsolute } from "node:path";
import { runProcess } from "agent-cli-kernel";
import { xdgBaseFolder } from "agent-cli-kernel/xdg-base";
import { hyperflowCli } from "./commands.ts";

const home =
  process.env.HOME !== undefined && isAbsolute(process.env.HOME)
    ? process.env.HOME
    : undefined;
const configHome = xdgBaseFolder(process.env, "config");
const stateHome = xdgBaseFolder(process.env, "state");

const osascript = Bun.which("osascript") ?? undefined;
const open = Bun.which("open") ?? undefined;

if (configHome === undefined || stateHome === undefined)
  throw new Error(
    "Set HOME to an absolute path, or set both XDG_CONFIG_HOME and XDG_STATE_HOME to absolute paths.",
  );

const { contract, setup } = hyperflowCli({
  home,
  configHome,
  stateHome,
  osascript,
  open,
  programTimeoutMilliseconds: 3_000,
  environment: process.env,
});

await runProcess(contract, setup)(process.argv.slice(2));
