import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pressLine } from "../src/press/press-line.ts";

type Activation = {
  readonly name: string;
  readonly app: string;
  readonly line: string;
};

function activationsFrom(text: string): readonly Activation[] {
  const parsed: unknown = JSON.parse(text);
  const listed =
    typeof parsed === "object" && parsed !== null && "activations" in parsed
      ? parsed.activations
      : undefined;
  if (!Array.isArray(listed))
    throw new Error(
      "tests/press-line-parity.json has no activations list. Repair: restore the file, then rerun bun test tests/press-line-parity.test.ts.",
    );
  return listed.map((item: unknown): Activation => {
    const fields = new Map(
      typeof item === "object" && item !== null ? Object.entries(item) : [],
    );
    const [name, app, line] = ["name", "app", "line"].map((key) =>
      fields.get(key),
    );
    if (
      typeof name !== "string" ||
      typeof app !== "string" ||
      typeof line !== "string"
    )
      throw new Error(
        `A press line parity case is not three strings: ${JSON.stringify(item)}. Repair: give it a name, an app and a line.`,
      );
    return { name, app, line };
  });
}

const activations = activationsFrom(
  readFileSync(join(import.meta.dir, "press-line-parity.json"), "utf8"),
);

describe("press line parity with the HyperFlow app", () => {
  test("the shared cases loaded", () => {
    expect(activations.length).toBeGreaterThan(2);
  });

  test.each(activations.map((item) => [item.name, item] as const))(
    "the CLI prints the line the app answers for %s",
    (_name, item) => {
      expect(
        pressLine(
          "1",
          [{ kind: "activate", app: item.app }],
          "Terminal",
          undefined,
          undefined,
          new Map(),
        ),
      ).toBe(item.line);
    },
  );
});
