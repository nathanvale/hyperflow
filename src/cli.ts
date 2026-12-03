import { runProcess } from "agent-cli-kernel";
import { hyperflowCli } from "./commands.ts";
import { storagePaths } from "./storage/rules.ts";

const storage = storagePaths(process.env);
const osascript = Bun.which("osascript") ?? undefined;
const open = Bun.which("open") ?? undefined;

if (storage === undefined)
  throw new Error(
    "Set HOME to an absolute path, or set both XDG_CONFIG_HOME and XDG_STATE_HOME to absolute paths.",
  );

const { contract, setup } = hyperflowCli({
  home: storage.home,
  configHome: storage.configHome,
  stateHome: storage.stateHome,
  osascript,
  open,
  programTimeoutMilliseconds: 3_000,
  environment: process.env,
});

await runProcess(contract, setup)(process.argv.slice(2));
