import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { askAppSocket } from "./support/app-socket.ts";
import { testFolder } from "./support/test-folder.ts";

describe("the parity suite's app socket asker", () => {
  let root: string;
  let answer = "";
  let server: { stop: (closeActive?: boolean) => void };
  beforeAll(() => {
    root = testFolder("hfc-");
    server = Bun.listen({
      unix: join(root, "app.socket"),
      socket: {
        data(socket) {
          socket.end(answer);
        },
      },
    });
  });
  afterAll(() => {
    server.stop(true);
    rmSync(root, { recursive: true, force: true });
  });

  test("reads one JSON answer line", async () => {
    answer = '{"ok":true,"v":1}\n';
    expect(
      await askAppSocket(join(root, "app.socket"), { request: "hello" }),
    ).toEqual({ ok: true, v: 1 });
  });

  test("rejects an answer that is not JSON, naming what came back", async () => {
    answer = "not json\n";
    const failure = await askAppSocket(join(root, "app.socket"), {
      request: "hello",
    }).then(
      () => undefined,
      (error: unknown) => (error instanceof Error ? error.message : error),
    );
    expect(failure).toBe(
      `The app socket answered ${JSON.stringify(answer)}, which is not JSON.`,
    );
  });
});
