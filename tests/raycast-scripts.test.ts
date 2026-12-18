import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { testFolder } from "./support/test-folder.ts";

const slotScript = join(import.meta.dir, "..", "raycast", "hyperflow-slot.sh");
const macToolCall = /\/usr\/bin\/(nc|plutil)\b/gu;
const macToolsHidden = process.env.HYPERFLOW_TEST_MAC_TOOLS === "hidden";
const macToolsPresent = process.platform === "darwin" && !macToolsHidden;
const servedLine = (app: string): string =>
  `${JSON.stringify({ line: `Slot 1: ${app}`, ok: true, v: 1 })}\n`;
const homeConfig = "./.config/nathanvale/hyperflow";

type Place = {
  readonly root: string;
  readonly script: string;
  readonly connections: () => number;
  readonly requests: () => readonly string[];
  readonly answerWith: (answer: string) => void;
  readonly stop: () => void;
};

function serveAppSocket(
  path: string,
  answer: () => string,
  heard: string[],
): { readonly connections: () => number; readonly stop: () => void } {
  let seen = 0;
  const server = Bun.listen({
    unix: path,
    socket: {
      data(socket, data) {
        seen += 1;
        heard.push(data.toString());
        socket.end(answer());
      },
    },
  });
  return { connections: () => seen, stop: () => server.stop(true) };
}

function placeScript(options: { readonly macTools: boolean }): Place {
  const root = testFolder("hfr-");
  mkdirSync(join(root, "raycast"));
  mkdirSync(join(root, "bin"));
  const script = join(root, "raycast", "hyperflow-slot.sh");
  const text = readFileSync(slotScript, "utf8");
  const hidden = text.replace(macToolCall, (_call, tool: string) =>
    join(root, "absent", tool),
  );
  if (hidden === text)
    throw new Error(
      "The slot script calls no macOS nc or plutil, so the hiding seam hides nothing. Repair: update macToolCall to the tools the script calls.",
    );
  writeFileSync(script, options.macTools ? text : hidden);
  const cli = join(root, "bin", "hyperflow");
  writeFileSync(cli, '#!/bin/sh\necho "cli $*"\nexit 3\n');
  chmodSync(cli, 0o700);
  const sockets = [
    join(root, ".local", "state", "nathanvale", "hyperflow"),
    join(root, "rel", "nathanvale", "hyperflow"),
  ];
  let answer = servedLine("TextEdit");
  const heard: string[] = [];
  const served = sockets.map((folder) => {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    return serveAppSocket(join(folder, "app.socket"), () => answer, heard);
  });
  return {
    root,
    script,
    connections: () =>
      served.reduce((total, socket) => total + socket.connections(), 0),
    requests: () => [...heard],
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

const pressRequest = (config: string): string =>
  `${JSON.stringify({ v: 1, request: "press", slot: "1", config })}\n`;

describe("the slot Raycast script with macOS nc and plutil", () => {
  let place: Place;
  beforeAll(() => {
    place = placeScript({ macTools: macToolsPresent });
  });
  afterAll(() => {
    place.stop();
    rmSync(place.root, { recursive: true, force: true });
  });

  test.if(macToolsPresent).each([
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
    "sends its press request to the app socket under HOME with %s (needs macOS nc and plutil)",
    async (_name, settings) => {
      const before = place.connections();
      expect(await press(place, settings)).toEqual({
        stdout: "Slot 1: TextEdit\n",
        exitCode: 0,
      });
      expect(place.connections()).toBe(before + 1);
    },
  );

  test.if(macToolsPresent).each([
    ["no config setting", {}, homeConfig],
    [
      "an absolute HYPERFLOW_CONFIG_HOME",
      { HYPERFLOW_CONFIG_HOME: "/h/c" },
      "/h/c/nathanvale/hyperflow",
    ],
    [
      "an absolute XDG_CONFIG_HOME",
      { XDG_CONFIG_HOME: "/x/c" },
      "/x/c/nathanvale/hyperflow",
    ],
    [
      "HYPERFLOW_CONFIG_HOME before XDG_CONFIG_HOME",
      { HYPERFLOW_CONFIG_HOME: "/h/c", XDG_CONFIG_HOME: "/x/c" },
      "/h/c/nathanvale/hyperflow",
    ],
    [
      "a relative XDG_CONFIG_HOME, which the CLI ignores too",
      { XDG_CONFIG_HOME: "rel" },
      homeConfig,
    ],
  ] as const)(
    "names the config folder it resolved in its press request with %s (needs macOS nc)",
    async (_name, settings, config) => {
      const before = place.requests().length;
      const pressed = await press(place, settings);
      expect(pressed.exitCode, pressed.stdout).toBe(0);
      expect(place.requests().slice(before)).toEqual([pressRequest(config)]);
    },
  );

  test.if(macToolsPresent).each([
    ["a double quote", 'Say "Hi"'],
    ["a backslash", "Back\\slash"],
    ["a non-ASCII letter", "Café"],
  ] as const)(
    "prints the app's press line decoded when the app name holds %s (needs macOS nc and plutil)",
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

  test.if(macToolsPresent).each([
    ["an ok answer with no line", '{"ok":true,"v":1}\n'],
    ["an ok answer whose line is not text", '{"line":7,"ok":true,"v":1}\n'],
    [
      "an answer naming ok only inside the line",
      '{"line":"\\"ok\\":true","ok":false,"v":1}\n',
    ],
    ["an answer that is not JSON", '"ok":true "line":"TextEdit"\n'],
  ] as const)(
    "runs the CLI after %s (needs macOS nc and plutil to read the answer at all)",
    async (_name, answer) => {
      place.answerWith(answer);
      try {
        expect(await press(place, {})).toEqual({
          stdout: "cli slot focus 1\n",
          exitCode: 3,
        });
      } finally {
        place.answerWith(servedLine("TextEdit"));
      }
    },
  );
});

describe("the slot Raycast script on any platform", () => {
  let place: Place;
  let toolless: Place;
  beforeAll(() => {
    place = placeScript({ macTools: macToolsPresent });
    toolless = placeScript({ macTools: false });
  });
  afterAll(() => {
    for (const each of [place, toolless]) {
      each.stop();
      rmSync(each.root, { recursive: true, force: true });
    }
  });

  test.each([
    ["HYPERFLOW_STATE_HOME", ""],
    ["HYPERFLOW_STATE_HOME", "rel"],
    ["HYPERFLOW_CONFIG_HOME", ""],
    ["HYPERFLOW_CONFIG_HOME", "rel"],
    ["HYPERFLOW_CONFIG_HOME", '/a"quote'],
    ["HYPERFLOW_CONFIG_HOME", "/a\\backslash"],
    ["HYPERFLOW_CONFIG_HOME", "/a\ttab"],
    ["XDG_CONFIG_HOME", '/a"quote'],
  ] as const)(
    "probes no socket and runs the CLI when %s is %p, so the CLI judges the setting",
    async (variable, value) => {
      const before = place.connections();
      expect(await press(place, { [variable]: value })).toEqual({
        stdout: "cli slot focus 1\n",
        exitCode: 3,
      });
      expect(place.connections()).toBe(before);
    },
  );

  test("runs the CLI when macOS nc and plutil are missing, as on Linux", async () => {
    expect(await press(toolless, {})).toEqual({
      stdout: "cli slot focus 1\n",
      exitCode: 3,
    });
  });
});
