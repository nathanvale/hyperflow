import { createConnection } from "node:net";

const answerWaitMilliseconds = 1_000;

export type Answer = Readonly<Record<string, unknown>>;

export function askAppSocket(socket: string, request: Answer): Promise<Answer> {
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
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        reject(
          new Error(
            `The app socket answered ${JSON.stringify(text)}, which is not JSON.`,
          ),
        );
        return;
      }
      resolve(
        typeof parsed === "object" && parsed !== null
          ? Object.fromEntries(Object.entries(parsed))
          : {},
      );
    });
    connection.end(`${JSON.stringify({ v: 1, ...request })}\n`);
  });
}
