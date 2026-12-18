import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { readSlotMap } from "../src/slot/slot-map-file.ts";
import { slotMapFromText } from "../src/slot/rules.ts";
import { readStorageSetting } from "../src/storage/rules.ts";
import { testFolder } from "./support/test-folder.ts";

type Made = "file" | "folder";

type FileCase = {
  readonly name: string;
  readonly made: readonly (readonly [string, Made])[];
  readonly selector: string | null;
  readonly picked: string | null;
  readonly unreadable: string | null;
};

type TextCase = {
  readonly name: string;
  readonly text: string;
  readonly outcome: string;
  readonly apps: readonly string[];
  readonly grouping: string | null;
  readonly processName: string | null;
};

const textOrNull = (value: unknown): string | null =>
  typeof value === "string" ? value : null;

function entriesOf(value: unknown): readonly (readonly [string, unknown])[] {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.entries(value)
    : [];
}

function listOf(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

function fieldsOf(value: unknown): ReadonlyMap<string, unknown> {
  return new Map(entriesOf(value));
}

function fileCase(value: unknown): FileCase {
  const fields = fieldsOf(value);
  return {
    name: String(fields.get("name")),
    made: entriesOf(fields.get("made")).map(
      ([path, kind]) => [path, kind === "folder" ? "folder" : "file"] as const,
    ),
    selector: textOrNull(fields.get("selector")),
    picked: textOrNull(fields.get("picked")),
    unreadable: textOrNull(fields.get("unreadable")),
  };
}

function textCase(value: unknown): TextCase {
  const fields = fieldsOf(value);
  return {
    name: String(fields.get("name")),
    text: String(fields.get("text")),
    outcome: String(fields.get("outcome")),
    apps: listOf(fields.get("apps")).map(String),
    grouping: textOrNull(fields.get("grouping")),
    processName: textOrNull(fields.get("processName")),
  };
}

const parity = fieldsOf(
  JSON.parse(
    readFileSync(join(import.meta.dir, "slot-map-parity.json"), "utf8"),
  ),
);
const fileCases = listOf(parity.get("files")).map(fileCase);
const textCases = listOf(parity.get("texts")).map(textCase);
const slotMapNaming = (path: string): string =>
  JSON.stringify({ workspaces: { "1": { apps: [path] } } });

describe("slot map parity with the HyperFlow app", () => {
  test("the shared parity cases loaded", () => {
    expect(fileCases.length).toBeGreaterThan(5);
    expect(textCases.length).toBeGreaterThan(5);
  });

  test.each(fileCases.map((item) => [item.name, item] as const))(
    "the CLI picks %s",
    async (_name, item) => {
      const root = testFolder("smp-");
      try {
        const configHome = join(root, "c");
        const home = join(root, "h");
        for (const [path, kind] of item.made) {
          const full = join(configHome, path);
          mkdirSync(kind === "folder" ? full : dirname(full), {
            recursive: true,
          });
          if (kind === "file") writeFileSync(full, slotMapNaming(path));
        }
        if (item.selector !== null) {
          mkdirSync(join(home, ".dotfiles_state"), { recursive: true });
          writeFileSync(
            join(home, ".dotfiles_state", "work-profile"),
            item.selector,
          );
        }
        const setting = readStorageSetting({
          HOME: home,
          HYPERFLOW_CONFIG_HOME: configHome,
          HYPERFLOW_STATE_HOME: join(root, "s"),
        });
        if (!setting.ok) throw new Error("No storage paths resolved.");
        const paths = setting.paths;
        const read = await readSlotMap({
          config: paths.config,
          workProfileSelector: paths.workProfileSelector,
        });
        if (item.unreadable !== null) {
          expect(read).toMatchObject({
            ok: false,
            source: join(configHome, item.unreadable),
          });
          expect(read.ok ? "" : read.problem).toStartWith(
            "The slot map file cannot be read",
          );
        } else if (item.picked === null) {
          expect(read).toMatchObject({
            ok: false,
            problem: "The slot map file is missing.",
          });
        } else {
          expect(read).toMatchObject({
            ok: true,
            source: join(configHome, item.picked),
          });
        }
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
  );

  test.each(textCases.map((item) => [item.name, item] as const))(
    "the CLI reads %s",
    (_name, item) => {
      const parsed = slotMapFromText(item.text);
      if (item.outcome === "unusable") {
        expect(parsed.ok).toBe(false);
        return;
      }
      const map = parsed.ok ? parsed.value : undefined;
      const slot = map?.slots.get("1");
      if (item.outcome === "unknown") {
        expect(parsed.ok).toBe(true);
        expect(slot).toBeUndefined();
        return;
      }
      const first = slot?.apps[0];
      expect({
        apps: slot?.apps,
        grouping: slot?.grouping ?? null,
        processName:
          (first === undefined ? undefined : map?.processNames.get(first)) ??
          null,
      }).toEqual({
        apps: item.apps,
        grouping: item.grouping,
        processName: item.processName,
      });
    },
  );
});
