import { describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  rmSync,
  statSync,
  watch,
  writeFileSync,
} from "node:fs";
import { createConnection } from "node:net";
import { join } from "node:path";
import { textEdit } from "./support/parity-suite.ts";
import { realParityWindows } from "./support/real-parity-windows.ts";
import { testFolder } from "./support/test-folder.ts";

const onTheMac = process.env.HYPERFLOW_REAL_WINDOWS === "1";
const appPath =
  process.env.HYPERFLOW_APP ??
  join(import.meta.dir, "..", "app", "build", "HyperFlow.app");
const slotScript = join(import.meta.dir, "..", "raycast", "hyperflow-slot.sh");
const socketPathLimit = 103;
const answerWaitMilliseconds = 1_000;
const firstLaunchScanMilliseconds = 30_000;
const tool = (name: string): string => Bun.which(name) ?? name;
const developerIdLeaf = "certificate leaf[field.1.2.840.113635.100.6.1.13]";

setDefaultTimeout(120_000);

type Answer = Readonly<Record<string, unknown>>;

function ask(socket: string, request: Answer): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const connection = createConnection({ path: socket });
    let text = "";
    const timer = setTimeout(() => {
      connection.destroy();
      reject(new Error(`The app socket gave no answer within 1 s.`));
    }, answerWaitMilliseconds);
    connection.on("data", (chunk) => {
      text += chunk.toString();
    });
    connection.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    connection.on("close", () => {
      clearTimeout(timer);
      const parsed: unknown = JSON.parse(text);
      resolve(
        typeof parsed === "object" && parsed !== null
          ? Object.fromEntries(Object.entries(parsed))
          : {},
      );
    });
    connection.end(`${JSON.stringify({ v: 1, ...request })}\n`);
  });
}

function socketAppears(folder: string, socket: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const watcher = watch(folder);
    const timer = setTimeout(() => {
      watcher.close();
      reject(
        new Error(
          `HyperFlow.app made no socket at ${socket} within 30 s. Repair: build it with bun run --cwd app build, then open it by hand to read its error.`,
        ),
      );
    }, firstLaunchScanMilliseconds);
    const settle = () => {
      if (!existsSync(socket)) return;
      clearTimeout(timer);
      watcher.close();
      resolve();
    };
    watcher.on("change", settle);
    settle();
  });
}

async function output(
  command: readonly string[],
  env: Readonly<Record<string, string | undefined>> = process.env,
) {
  const child = Bun.spawn([...command], {
    env: { ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { stdout, stderr, exitCode };
}

type Storage = {
  readonly root: string;
  readonly configHome: string;
  readonly stateFolder: string;
  readonly socket: string;
};

function storageWithSlot(app: string): Storage {
  const root = testFolder("hfa-");
  const configHome = join(root, "c");
  const stateFolder = join(root, "nathanvale", "hyperflow");
  const socket = join(stateFolder, "app.socket");
  if (Buffer.byteLength(socket) > socketPathLimit)
    throw new Error(
      `The app socket path ${socket} is longer than ${String(socketPathLimit)} bytes, so the app would refuse it. Repair: run bun test directly, or set STATE_TEST_DIR to a short folder such as /tmp.`,
    );
  const configFolder = join(configHome, "nathanvale", "hyperflow");
  mkdirSync(configFolder, { recursive: true, mode: 0o700 });
  mkdirSync(stateFolder, { recursive: true, mode: 0o700 });
  writeFileSync(
    join(configFolder, "workspaces.json"),
    JSON.stringify({ workspaces: { "1": { apps: [app] } } }),
  );
  return { root, configHome, stateFolder, socket };
}

async function launch(storage: Storage): Promise<Answer> {
  const opened = await output([
    tool("open"),
    "-n",
    "-g",
    "--env",
    "PATH=/usr/bin:/bin:/usr/sbin:/sbin",
    "--env",
    "HYPERFLOW_APP_TEST=1",
    "--env",
    `HYPERFLOW_CONFIG_HOME=${storage.configHome}`,
    "--env",
    `HYPERFLOW_STATE_HOME=${storage.root}`,
    appPath,
  ]);
  expect(opened.stderr).toBe("");
  await socketAppears(storage.stateFolder, storage.socket);
  return ask(storage.socket, { request: "hello" });
}

function scriptWithFallbackMark(storage: Storage): string {
  const raycast = join(storage.root, "raycast");
  const bin = join(storage.root, "bin");
  mkdirSync(raycast);
  mkdirSync(bin);
  const script = join(raycast, "hyperflow-slot.sh");
  copyFileSync(slotScript, script);
  const fallback = join(bin, "hyperflow");
  writeFileSync(fallback, "#!/bin/sh\necho fallback\nexit 3\n");
  chmodSync(fallback, 0o700);
  return script;
}

describe.skipIf(!onTheMac)("HyperFlow.app on this Mac", () => {
  test("skeleton: launched by Launch Services it answers hello and accessibility as Developer ID, and a Raycast script press brings a one-app slot forward", async () => {
    const storage = storageWithSlot(textEdit);
    let pid: number | undefined;
    try {
      const hello = await launch(storage);
      pid = typeof hello.pid === "number" ? hello.pid : undefined;
      expect(hello).toMatchObject({
        v: 1,
        ok: true,
        state: storage.stateFolder,
      });
      expect(statSync(storage.stateFolder).mode & 0o777).toBe(0o700);
      expect(statSync(storage.socket).mode & 0o777).toBe(0o600);
      expect(
        await ask(storage.socket, { request: "accessibility" }),
      ).toMatchObject({ ok: true, accessibility: "granted", test: true });
      const requirement = await output([
        tool("codesign"),
        "-d",
        "-r-",
        appPath,
      ]);
      const designated = requirement.stdout + requirement.stderr;
      expect(designated).toContain(developerIdLeaf);
      expect(designated).not.toContain("cdhash");

      const desk = await realParityWindows();
      try {
        await desk.open(textEdit, "w1");
        await desk.switchAway();
        const press = await output(
          [tool("sh"), scriptWithFallbackMark(storage)],
          { ...process.env, HYPERFLOW_STATE_HOME: storage.root },
        );
        expect(press).toEqual({
          stdout: `${textEdit}\n`,
          stderr: "",
          exitCode: 0,
        });
        const front = await desk.system.frontmost();
        expect(front.readable && front.name).toBe(textEdit);
      } finally {
        await desk.cleanUp();
      }
    } finally {
      if (pid !== undefined) process.kill(pid, "SIGTERM");
      rmSync(storage.root, { recursive: true, force: true });
    }
  });
});
