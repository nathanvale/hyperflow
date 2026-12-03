import { runProcess } from "agent-cli-kernel";
import { hyperflowCli } from "./commands.ts";
import { readStorageSetting } from "./storage/rules.ts";

const resolved = readStorageSetting(process.env);
const osascript = Bun.which("osascript") ?? undefined;
const open = Bun.which("open") ?? undefined;

if (!resolved.ok && resolved.kind === "missing-base")
  throw new Error(
    "Set HOME to an absolute path, or set both XDG_CONFIG_HOME and XDG_STATE_HOME to absolute paths.",
  );

const paths = resolved.ok ? resolved.paths : resolved.fallback;
const { contract, setup } = hyperflowCli({
  home: paths?.home,
  configHome: paths?.configHome ?? "/nonexistent/hyperflow-invalid-config",
  stateHome: paths?.stateHome ?? "/nonexistent/hyperflow-invalid-state",
  osascript,
  open,
  programTimeoutMilliseconds: 3_000,
  environment: process.env,
  ...(resolved.ok ? {} : { storageProblem: resolved.problem }),
});

await runProcess(contract, setup)(process.argv.slice(2));
