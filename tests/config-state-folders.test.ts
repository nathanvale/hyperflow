import { expect, setDefaultTimeout, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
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

function slotMap(app: string): string {
  return JSON.stringify({ workspaces: { "3": { apps: [app] } } });
}

function putSlotMap(configHome: string, name: string, app: string) {
  mkdirSync(join(configHome, "nathanvale", "hyperflow"), { recursive: true });
  writeFileSync(
    join(configHome, "nathanvale", "hyperflow", name),
    slotMap(app),
  );
}

function expectSource(ran: Run, source: string) {
  expect(ran.exitCode).toBe(0);
  expect(JSON.parse(ran.stdout)).toMatchObject({
    result: { data: { source } },
  });
}

function inFolder(body: (root: string) => void) {
  const root = testFolder("hyperflow-xdg-");
  try {
    body(root);
  } finally {
    rmSync(root, { recursive: true });
  }
}

function modeOf(path: string): number {
  return statSync(path).mode & 0o777;
}

test("an absolute XDG_CONFIG_HOME wins over the folder under HOME", () => {
  inFolder((root) => {
    putSlotMap(join(root, "home", ".config"), "workspaces.json", "Home App");
    putSlotMap(join(root, "xdg"), "workspaces.json", "Xdg App");
    const ran = invoke(
      { HOME: join(root, "home"), XDG_CONFIG_HOME: join(root, "xdg") },
      root,
      "slot",
      "list",
      "--json",
    );
    expectSource(
      ran,
      join(root, "xdg", "nathanvale", "hyperflow", "workspaces.json"),
    );
  });
});

test.each([
  ["empty", ""],
  ["relative", "relative-config"],
])(
  "an %s XDG_CONFIG_HOME is ignored and the default under HOME is used",
  (_, value) => {
    inFolder((root) => {
      putSlotMap(join(root, "home", ".config"), "workspaces.json", "Home App");
      putSlotMap(
        join(root, "relative-config"),
        "workspaces.json",
        "Relative App",
      );
      const ran = invoke(
        { HOME: join(root, "home"), XDG_CONFIG_HOME: value },
        root,
        "slot",
        "list",
        "--json",
      );
      expectSource(
        ran,
        join(
          root,
          "home",
          ".config",
          "nathanvale",
          "hyperflow",
          "workspaces.json",
        ),
      );
    });
  },
);

test("a relative HOME is never used to find the work profile", () => {
  inFolder((root) => {
    const configHome = join(root, "xdg");
    putSlotMap(configHome, "workspaces.json", "Base App");
    putSlotMap(configHome, "workspaces.acme.json", "Work App");
    const planted = join(root, "cwd", "relative-home", ".dotfiles_state");
    mkdirSync(planted, { recursive: true });
    writeFileSync(join(planted, "work-profile"), "acme\n");
    const ran = invoke(
      {
        HOME: "relative-home",
        XDG_CONFIG_HOME: configHome,
        XDG_STATE_HOME: join(root, "state"),
      },
      join(root, "cwd"),
      "slot",
      "list",
      "--json",
    );
    expectSource(
      ran,
      join(configHome, "nathanvale", "hyperflow", "workspaces.json"),
    );
  });
});

test("an unset HOME still runs when both XDG folders are absolute", () => {
  inFolder((root) => {
    putSlotMap(join(root, "xdg"), "workspaces.json", "Xdg App");
    const ran = invoke(
      {
        XDG_CONFIG_HOME: join(root, "xdg"),
        XDG_STATE_HOME: join(root, "state"),
      },
      root,
      "slot",
      "list",
      "--json",
    );
    expectSource(
      ran,
      join(root, "xdg", "nathanvale", "hyperflow", "workspaces.json"),
    );
  });
});

test("with no usable HOME or XDG folders the CLI says how to repair it", () => {
  inFolder((root) => {
    const ran = invoke({ HOME: "relative-home" }, root, "slot", "list");
    expect(ran.exitCode).not.toBe(0);
    expect(ran.stderr).toContain("XDG_CONFIG_HOME");
    expect(ran.stderr).toContain("XDG_STATE_HOME");
  });
});

function pressFixture(root: string): string {
  const bin = join(root, "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(
    join(bin, "osascript"),
    `#!/bin/sh\necho '{"name":"Finder","window":null,"modifiers":[]}'\n`,
  );
  writeFileSync(join(bin, "open"), "#!/bin/sh\nexit 0\n");
  chmodSync(join(bin, "osascript"), 0o755);
  chmodSync(join(bin, "open"), 0o755);
  putSlotMap(join(root, "home", ".config"), "workspaces.json", "Some App");
  return bin;
}

test("a press creates its state folder private and namespaced, leaving an existing base alone", () => {
  inFolder((root) => {
    const bin = pressFixture(root);
    const base = join(root, "state-base");
    mkdirSync(base, { mode: 0o755 });
    chmodSync(base, 0o755);
    const ran = invoke(
      {
        HOME: join(root, "home"),
        PATH: bin,
        XDG_STATE_HOME: join(base, "nested", "state"),
      },
      root,
      "slot",
      "focus",
      "3",
    );
    expect(ran.exitCode).toBe(0);
    expect(modeOf(base)).toBe(0o755);
    const created = join(base, "nested", "state", "nathanvale", "hyperflow");
    for (const folder of [
      join(base, "nested"),
      join(base, "nested", "state"),
      join(base, "nested", "state", "nathanvale"),
      created,
    ])
      expect(modeOf(folder)).toBe(0o700);
    expect(readdirSync(join(base, "nested", "state")).sort()).toEqual([
      "my-agent-dojo",
      "nathanvale",
    ]);
    expect(modeOf(join(base, "nested", "state", "my-agent-dojo"))).toBe(0o700);
  });
});

test.each([
  ["empty", ""],
  ["relative", "relative-state"],
])("an %s XDG_STATE_HOME is ignored and state goes under HOME", (_, value) => {
  inFolder((root) => {
    const bin = pressFixture(root);
    const ran = invoke(
      { HOME: join(root, "home"), PATH: bin, XDG_STATE_HOME: value },
      root,
      "slot",
      "focus",
      "3",
    );
    expect(ran.exitCode).toBe(0);
    expect(
      existsSync(
        join(
          root,
          "home",
          ".local",
          "state",
          "nathanvale",
          "hyperflow",
          "format",
        ),
      ),
    ).toBe(true);
    expect(existsSync(join(root, "relative-state"))).toBe(false);
  });
});

test("a press writes nothing outside the state folder, and never to the shared temp folder", () => {
  inFolder((root) => {
    const bin = pressFixture(root);
    const before = readdirSync(root).sort();
    const ran = invoke(
      { HOME: join(root, "home"), PATH: bin },
      root,
      "slot",
      "focus",
      "3",
    );
    expect(ran.exitCode).toBe(0);
    expect(readdirSync(root).sort()).toEqual(before);
    expect(readdirSync(join(root, "home", ".local"))).toEqual(["state"]);
    expect(readdirSync(join(root, "home", ".local", "state")).sort()).toEqual([
      "my-agent-dojo",
      "nathanvale",
    ]);
  });
});
