import { runProcess } from "agent-cli-kernel";
import { xdgBaseFolder } from "agent-cli-kernel/xdg-base";
import { hyperflowCli } from "./commands.ts";

const home = process.env.HOME;
const configHome = xdgBaseFolder(process.env, "config");
const stateHome = xdgBaseFolder(process.env, "state");

const osascript = Bun.which("osascript");
const open = Bun.which("open");

if (home === undefined || configHome === undefined || stateHome === undefined)
  throw new Error("HOME must be an absolute path.");

if (osascript === null || open === null)
  throw new Error("osascript and open must be on PATH.");

const { contract, setup } = hyperflowCli({
  home,
  configHome,
  stateHome,
  osascript,
  open,
  programTimeoutMilliseconds: 5_000,
});

await runProcess(contract, setup)(process.argv.slice(2));
