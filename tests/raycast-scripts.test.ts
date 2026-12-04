import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { testFolder } from "./support/test-folder.ts";

const slotScript = join(import.meta.dir, "..", "raycast", "hyperflow-slot.sh");
const servedLine = (app: string): string =>
  `${JSON.stringify({ line: `Slot 1: ${app}`, ok: true, v: 1 })}\n`;

type Place = {
  readonly root: string;
  readonly script: string;
  readonly connections: () => number;
  readonly answerWith: (answer: string) => void;
  readonly stop: () => void;
};

function serveAppSocket(
  path: string,
  answer: () => string,
): {
  readonly connections: () => number;
  readonly stop: () => void;
} {
  let seen = 0;
  const server = Bun.listen({
    unix: path,
    socket: {
      data(socket) {
        seen += 1;
        socket.end(answer());
      },
    },
  });
  return { connections: () => seen, stop: () => server.stop(true) };
}

function placeScript(): Place {
  const root = testFolder("hfr-");
  mkdirSync(join(root, "raycast"));
  mkdirSync(join(root, "bin"));
  const script = join(root, "raycast", "hyperflow-slot.sh");
  copyFileSync(slotScript, script);
  const cli = join(root, "bin", "hyperflow");
  writeFileSync(cli, '#!/bin/sh\necho "cli $*"\nexit 3\n');
  chmodSync(cli, 0o700);
  const sockets = [
    join(root, ".local", "state", "nathanvale", "hyperflow"),
    join(root, "rel", "nathanvale", "hyperflow"),
  ];
  let answer = servedLine("TextEdit");
  const served = sockets.map((folder) => {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    return serveAppSocket(join(folder, "app.socket"), () => answer);
  });
  return {
    root,
    script,
    connections: () =>
      served.reduce((total, socket) => total + socket.connections(), 0),
    answerWith: (next) => {
      answer = next;
    },
    stop: () => {
      for (const socket of served) socket.stop();
    },
  };
}

async function press(
  place: Place,
  settings: Readonly<Record<string, string>>,
): Promise<{ readonly stdout: string; readonly exitCode: number }> {
  const child = Bun.spawn(["/bin/sh", place.script], {
    cwd: place.root,
    env: { PATH: process.env.PATH, HOME: ".", ...settings },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    child.exited,
  ]);
  return { stdout, exitCode };
}

describe("the slot Raycast script", () => {
  let place: Place;
  beforeAll(() => {
    place = placeScript();
  });
  afterAll(() => {
    place.stop();
    rmSync(place.root, { recursive: true, force: true });
  });

  test.each([
    ["no storage setting", {}],
    [
      "an empty XDG_STATE_HOME, which the CLI ignores too",
      { XDG_STATE_HOME: "" },
    ],
    [
      "a relative XDG_STATE_HOME, which the CLI ignores too",
      { XDG_STATE_HOME: "rel" },
    ],
  ] as const)(
    "sends its press request to the app socket under HOME with %s",
    async (_name, settings) => {
      const before = place.connections();
      expect(await press(place, settings)).toEqual({
        stdout: "Slot 1: TextEdit\n",
        exitCode: 0,
      });
      expect(place.connections()).toBe(before + 1);
    },
  );

  test.each([
    ["a double quote", 'Say "Hi"'],
    ["a backslash", "Back\\slash"],
    ["a non-ASCII letter", "Caf\u00e9"],
  ] as const)(
    "prints the app's press line decoded when the app name holds %s",
    async (_name, app) => {
      place.answerWith(servedLine(app));
      try {
        expect(await press(place, {})).toEqual({
          stdout: `Slot 1: ${app}\n`,
          exitCode: 0,
        });
      } finally {
        place.answerWith(servedLine("TextEdit"));
      }
    },
  );

  test.each([
    ["an ok answer with no line", '{"ok":true,"v":1}\n'],
    ["an ok answer whose line is not text", '{"line":7,"ok":true,"v":1}\n'],
    [
      "an answer naming ok only inside the line",
      '{"line":"\\"ok\\":true","ok":false,"v":1}\n',
    ],
    ["an answer that is not JSON", '"ok":true "line":"TextEdit"\n'],
  ] as const)("runs the CLI after %s", async (_name, answer) => {
    place.answerWith(answer);
    try {
      expect(await press(place, {})).toEqual({
        stdout: "cli slot focus 1\n",
        exitCode: 3,
      });
    } finally {
      place.answerWith(servedLine("TextEdit"));
    }
  });

  test.each([
    ["HYPERFLOW_STATE_HOME", ""],
    ["HYPERFLOW_STATE_HOME", "rel"],
    ["HYPERFLOW_CONFIG_HOME", ""],
    ["HYPERFLOW_CONFIG_HOME", "rel"],
  ] as const)(
    "probes no socket and runs the CLI when %s is %p, so the CLI refuses the setting",
    async (variable, value) => {
      const before = place.connections();
      expect(await press(place, { [variable]: value })).toEqual({
        stdout: "cli slot focus 1\n",
        exitCode: 3,
      });
      expect(place.connections()).toBe(before);
    },
  );
});
