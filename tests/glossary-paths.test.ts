import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");

test("every repository path the glossary names exists", () => {
  const glossary = readFileSync(join(root, "GLOSSARY.md"), "utf8");
  const named = [...glossary.matchAll(/`([^`\s]+\/[^`\s]*)`/gu)].map(
    (found) => found[1] ?? "",
  );
  expect(named.length).toBeGreaterThan(0);
  expect(named.filter((path) => !existsSync(join(root, path)))).toEqual([]);
});
