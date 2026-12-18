import { expect, setDefaultTimeout, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  changing,
  command,
  commonCauses,
  contractFor,
  runInProcess,
  station,
} from "agent-cli-kernel";
import { stateAddon } from "agent-cli-kernel/addons/state";
import { makeFakePrograms } from "./support/slot-fixture.ts";
import { testFolder } from "./support/test-folder.ts";

const cli = join(import.meta.dir, "../src/cli.ts");

setDefaultTimeout(30_000);

type Run = {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
};

function invoke(
  env: Record<string, string>,
  cwd: string,
  ...argv: string[]
): Run {
  const ran = Bun.spawnSync([process.execPath, cli, ...argv], {
    cwd,
    timeout: 20_000,
    env,
  });
  return {
    exitCode: ran.exitCode,
    stdout: ran.stdout.toString(),
    stderr: ran.stderr.toString(),
  };
}

async function invokeAsync(
  env: Record<string, string>,
  cwd: string,
  ...argv: string[]
): Promise<Run> {
  const child = Bun.spawn([process.execPath, cli, ...argv], {
    cwd,
    env,
    stdout: "pipe",
    stderr: "pipe",
  });
  const timer = setTimeout(() => {
    child.kill();
  }, 20_000);
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]).finally(() => {
    clearTimeout(timer);
  });
  return { exitCode, stdout, stderr };
}

function inFolder(body: (root: string) => void | Promise<void>) {
  const root = testFolder("hyperflow-setup-stations-");
  return Promise.resolve()
    .then(() => body(root))
    .finally(() => {
      rmSync(root, { recursive: true, force: true });
    });
}

function setupEnv(root: string, extra: Record<string, string> = {}) {
  const home = join(root, "home");
  const xdgConfig = join(root, "xdg-config");
  const xdgState = join(root, "xdg-state");
  const hyperflowConfig = join(root, "hf-config");
  const hyperflowState = join(root, "hf-state");
  const { bin } = makeFakePrograms(join(root, "bin"), { accessibility: true });
  return {
    xdgConfig,
    xdgState,
    hyperflowConfig,
    hyperflowState,
    env: {
      HOME: home,
      XDG_CONFIG_HOME: xdgConfig,
      XDG_STATE_HOME: xdgState,
      HYPERFLOW_CONFIG_HOME: hyperflowConfig,
      HYPERFLOW_STATE_HOME: hyperflowState,
      PATH: bin,
      ...extra,
    },
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : null;
}

function envelopeOf(ran: Run): {
  readonly message: string;
  readonly result: {
    readonly causeCode: string;
    readonly outcome: string;
    readonly transactionState: string;
  };
} {
  const parsed: unknown = JSON.parse(ran.stdout);
  const envelope = asRecord(parsed);
  const message = typeof envelope?.message === "string" ? envelope.message : "";
  const result = asRecord(envelope?.result);
  return {
    message,
    result: {
      causeCode: typeof result?.causeCode === "string" ? result.causeCode : "",
      outcome: typeof result?.outcome === "string" ? result.outcome : "",
      transactionState:
        typeof result?.transactionState === "string"
          ? result.transactionState
          : "",
    },
  };
}

const allCommandRoutes: readonly (readonly string[])[] = [
  ["setup"],
  ["slot", "list"],
  ["slot", "focus", "1"],
  ["slot", "plan", "1"],
  ["slot", "pending"],
  ["slot", "presses"],
  ["storage", "show"],
];

test.each([
  ["HYPERFLOW_CONFIG_HOME", ""],
  ["HYPERFLOW_CONFIG_HOME", "relative/config"],
  ["HYPERFLOW_STATE_HOME", ""],
  ["HYPERFLOW_STATE_HOME", "relative/state"],
])(
  "every command refuses %s set to %j with DOMAIN_HYPERFLOW_STORAGE_INVALID and creates nothing",
  async (variable, badValue) => {
    await inFolder((root) => {
      const { xdgConfig, xdgState, env } = setupEnv(root, {
        [variable]: badValue,
      });
      for (const route of allCommandRoutes) {
        const ran = invoke(env, root, ...route, "--json");
        expect(ran.exitCode, `${ran.stderr}${ran.stdout}`).toBe(3);
        const body = envelopeOf(ran);
        expect(body.result.causeCode).toBe("DOMAIN_HYPERFLOW_STORAGE_INVALID");
        expect(body.message).toContain(variable);
      }
      expect(existsSync(join(xdgConfig, "nathanvale"))).toBe(false);
      expect(existsSync(join(xdgState, "nathanvale"))).toBe(false);
    });
  },
);

test("setup refuses a required storage path that is a regular file and names the path", async () => {
  await inFolder((root) => {
    const { hyperflowConfig, hyperflowState, env } = setupEnv(root);
    const stateDir = join(hyperflowState, "nathanvale", "hyperflow");
    mkdirSync(stateDir, { recursive: true, mode: 0o700 });
    const blockingFile = join(stateDir, "profile-cycle");
    writeFileSync(blockingFile, "not a directory");

    const ran = invoke(env, root, "setup", "--json");
    expect(ran.exitCode, `${ran.stderr}${ran.stdout}`).toBe(3);
    const body = envelopeOf(ran);
    expect(body.result.causeCode).toBe("DOMAIN_HYPERFLOW_SETUP_UNAVAILABLE");
    expect(body.result.outcome).toBe("refused");
    expect(body.message).toContain(blockingFile);
    expect(existsSync(join(hyperflowConfig, "nathanvale", "hyperflow"))).toBe(
      false,
    );
  });
});

test("setup refuses an unwritable state folder with DOMAIN_HYPERFLOW_SETUP_UNAVAILABLE", async () => {
  await inFolder((root) => {
    const { hyperflowState, env } = setupEnv(root);
    const stateDir = join(hyperflowState, "nathanvale", "hyperflow");
    mkdirSync(join(stateDir, "profile-cycle"), {
      recursive: true,
      mode: 0o700,
    });
    mkdirSync(join(stateDir, "cycle-memory"), { recursive: true, mode: 0o700 });
    chmodSync(stateDir, 0o500);
    try {
      const ran = invoke(env, root, "setup", "--json");
      expect(ran.exitCode, `${ran.stderr}${ran.stdout}`).toBe(3);
      const body = envelopeOf(ran);
      expect(body.result.causeCode).toBe("DOMAIN_HYPERFLOW_SETUP_UNAVAILABLE");
      expect(body.result.outcome).toBe("refused");
    } finally {
      chmodSync(stateDir, 0o700);
    }
  });
});

test("setup fails with DOMAIN_HYPERFLOW_SETUP_UNCONFIRMED when the starter slot map cannot be written and confirmed", async () => {
  await inFolder((root) => {
    const { hyperflowConfig, env } = setupEnv(root);
    const configDir = join(hyperflowConfig, "nathanvale", "hyperflow");
    mkdirSync(configDir, { recursive: true, mode: 0o700 });
    chmodSync(configDir, 0o500);
    try {
      const ran = invoke(env, root, "setup", "--json");
      expect(ran.exitCode, `${ran.stderr}${ran.stdout}`).toBe(3);
      const body = envelopeOf(ran);
      expect(body.result.causeCode).toBe("DOMAIN_HYPERFLOW_SETUP_UNCONFIRMED");
      expect(body.result.outcome).toBe("failed");
      expect(body.result.transactionState).toBe("unknown");
    } finally {
      chmodSync(configDir, 0o700);
    }
  });
});

const holderCauses = {
  ...commonCauses,
  DOMAIN_HOLDER_HELD: {
    outcome: "refused",
    transactionState: "unchanged",
    failureClass: "domain",
    exitCode: 3,
    retryable: false,
    guidance: "handoff",
  },
  DOMAIN_HOLDER_UNRESOLVED: {
    outcome: "refused",
    transactionState: "unchanged",
    failureClass: "domain",
    exitCode: 3,
    retryable: false,
    guidance: "handoff",
  },
} as const;

const holderStationWords = {
  retryDelayPolicy: { kind: "none" },
  reachability: "required",
  unreachableRationale: null,
} as const;

const holderNoInput = {
  arguments: [],
  options: [],
  constraints: [],
  deadlineSupported: false,
  additionalArguments: false,
  additionalOptions: false,
} as const;

const holderNothingChanged = {
  completed: [],
  remaining: [],
  uncertain: [],
  inventoryComplete: true,
} as const;

function lockHolderContract(
  stateRoot: string,
  onEntered: () => void,
  release: Promise<void>,
) {
  const state = stateAddon({ root: stateRoot, report: "holder.pending" });
  const pending = command({
    identity: "holder.pending",
    route: ["pending"],
    summary: "Inspect holder state.",
    input: holderNoInput,
    capabilities: {},
    stations: [
      station(holderCauses, {
        ...holderStationWords,
        commandIdentity: "holder.pending",
        causeCode: "SUCCESS_UNCHANGED",
        trigger: "Inspected.",
        repairAction: null,
        guidance: { next: { kind: "instruction", text: "Check holder." } },
        independentObservable: "holder.pending:ok",
      }),
    ],
    run: (_input, context) =>
      Promise.resolve(
        context.result(
          { commandIdentity: "holder.pending", causeCode: "SUCCESS_UNCHANGED" },
          { message: "ok", data: null, effects: holderNothingChanged },
        ),
      ),
  });
  const hold = changing({
    identity: "holder.hold",
    route: ["hold"],
    summary: "Hold setup scope lock.",
    input: holderNoInput,
    capabilities: {},
    effectClass: "external",
    effects: ["setup.prepare"],
    ifNoResult: state.descriptor.ifNoResult,
    heldLockCause: "DOMAIN_HOLDER_HELD",
    unresolvedCaseCause: "DOMAIN_HOLDER_UNRESOLVED",
    stations: [
      station(holderCauses, {
        ...holderStationWords,
        commandIdentity: "holder.hold",
        causeCode: "SUCCESS_COMPLETED",
        trigger: "Held and released.",
        repairAction: null,
        guidance: { next: { kind: "done" } },
        independentObservable: "holder.hold:done",
      }),
      station(holderCauses, {
        ...holderStationWords,
        commandIdentity: "holder.hold",
        causeCode: "DOMAIN_HOLDER_HELD",
        trigger: "Held.",
        repairAction: "Wait.",
        guidance: {
          handoff: {
            owner: "human",
            reason: "Held.",
            inspect: [{ kind: "command", command: "holder.pending", args: [] }],
          },
        },
        independentObservable: "holder.hold:held",
      }),
      station(holderCauses, {
        ...holderStationWords,
        commandIdentity: "holder.hold",
        causeCode: "DOMAIN_HOLDER_UNRESOLVED",
        trigger: "Unresolved.",
        repairAction: "Inspect.",
        guidance: {
          handoff: {
            owner: "human",
            reason: "Unresolved.",
            inspect: [{ kind: "command", command: "holder.pending", args: [] }],
          },
        },
        independentObservable: "holder.hold:unresolved",
      }),
    ],
    run: async (_input, context) => {
      const outcome = await state.transaction(
        context.state,
        {
          command: "hyperflow.setup",
          scope: { resources: [{ resource: "setup", key: "hyperflow" }] },
          facts: {},
        },
        async (transaction) => {
          await transaction.record(
            "setup.prepare",
            async () => {
              onEntered();
              await release;
            },
            () => Promise.resolve(true),
          );
        },
      );
      if (outcome.kind !== "ran")
        return context.result(
          { commandIdentity: "holder.hold", causeCode: "DOMAIN_HOLDER_HELD" },
          { message: "held", data: null, effects: holderNothingChanged },
        );
      return context.result(
        { commandIdentity: "holder.hold", causeCode: "SUCCESS_COMPLETED" },
        { message: "done", data: null, transaction: outcome.proof },
      );
    },
  });
  return {
    contract: contractFor({
      cli: "holder",
      commands: [hold, pending],
      causes: holderCauses,
      state: state.descriptor,
      installedAddons: ["state"],
    }),
    setup: { addons: {}, emergencyRecord: state.emergencyRecord },
  };
}

test("setup refuses with DOMAIN_HYPERFLOW_SETUP_HELD when another setup transaction holds the lock", async () => {
  await inFolder(async (root) => {
    const { hyperflowState, env } = setupEnv(root);
    const stateDir = join(hyperflowState, "nathanvale", "hyperflow");
    mkdirSync(stateDir, { recursive: true, mode: 0o700 });
    let markEntered: () => void = () => {};
    let releaseLock: () => void = () => {};
    const entered = new Promise<void>((resolve) => {
      markEntered = resolve;
    });
    const release = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    const holder = lockHolderContract(stateDir, markEntered, release);
    const holding = runInProcess(holder.contract, holder.setup)(["hold"]);
    await entered;
    try {
      const ran = await invokeAsync(env, root, "setup", "--json");
      expect(ran.exitCode, `${ran.stderr}${ran.stdout}`).toBe(3);
      const body = envelopeOf(ran);
      expect(body.result.causeCode).toBe("DOMAIN_HYPERFLOW_SETUP_HELD");
      expect(body.result.outcome).toBe("refused");
    } finally {
      releaseLock();
      await holding;
    }
  });
});
