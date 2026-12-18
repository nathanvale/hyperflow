import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeStrict } from "./strict-text.ts";

type ModelValues = Record<string, string>;
type Step = { readonly to: string; readonly action: string };

const modelFolder = join(import.meta.dir, "..", "press-model");
const walkLength = 40;
const pressActions = new Set(["YouPress", "YouLaunchChrome"]);

function graphFromTlc(java: string, jar: string): string {
  const work = mkdtempSync(join(tmpdir(), "press-model-"));
  try {
    const graph = join(work, "graph.dot");
    const ran = Bun.spawnSync(
      [
        java,
        "-XX:+UseParallelGC",
        "-cp",
        jar,
        "tlc2.TLC",
        "-config",
        join(modelFolder, "model-paths.cfg"),
        "-dump",
        "dot,actionlabels",
        graph,
        "-workers",
        "4",
        "-metadir",
        join(work, "states"),
        join(modelFolder, "ChromeSlot.tla"),
      ],
      { timeout: 300_000 },
    );
    if (ran.exitCode !== 0) {
      const stdout = decodeStrict(ran.stdout);
      throw new Error(
        `TLC exited ${String(ran.exitCode)}: ${stdout.kind === "ok" ? stdout.text : "its output is not valid UTF-8 text."}`,
      );
    }
    const dot = decodeStrict(readFileSync(graph));
    if (dot.kind === "not-utf8")
      throw new Error(
        "TLC wrote a state graph that is not valid UTF-8 text; check the TLC version and its -dump output, then rerun bun run model-paths.",
      );
    return dot.text;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

function valuesOf(label: string): ModelValues {
  const values: ModelValues = {};
  const text = label
    .replace(/\\\\/g, "\\")
    .replace(/\\n/g, "\n")
    .replace(/\\"/g, '"');
  for (const part of text.split(/\n\/\\ /)) {
    const clean = part.replace(/^\/\\ /, "");
    const at = clean.indexOf(" = ");
    values[clean.slice(0, at)] = clean.slice(at + 3).replace(/\s+/g, " ");
  }
  return values;
}

const names = (value = "") =>
  [...value.matchAll(/"(\w+)"/g)].map((found) => found[1] ?? "").sort();
const nameOf = (value = "") => /"(\w+)"/.exec(value)?.[1] ?? "none";

function stateOf(values: ModelValues) {
  return {
    running: values.running === "TRUE",
    hidden: values.hidden === "TRUE",
    open: names(values.open),
    mini: names(values.mini),
    fullScreen: names(values.fullScreen),
    front: nameOf(values.front),
    lastProf: nameOf(values.lastProf),
    unseenMove: values.unseenMove === "TRUE",
  };
}

function nearestPress(
  steps: ReadonlyMap<string, readonly Step[]>,
  from: string,
  uncovered: ReadonlySet<string>,
): readonly string[] | undefined {
  const previous = new Map<string, string>([[from, ""]]);
  const queue = [from];
  for (let next = queue.shift(); next !== undefined; next = queue.shift())
    for (const step of steps.get(next) ?? []) {
      if (uncovered.has(`${next}>${step.to}`)) {
        const route = [step.to];
        for (let at = next; at !== from; at = previous.get(at) ?? from)
          route.unshift(at);
        return route;
      }
      if (!previous.has(step.to)) {
        previous.set(step.to, next);
        queue.push(step.to);
      }
    }
  return undefined;
}

type ModelGraph = {
  readonly states: ReadonlyMap<string, ModelValues>;
  readonly steps: ReadonlyMap<string, readonly Step[]>;
  readonly start: string;
};

function readGraph(graph: string): ModelGraph {
  const states = new Map<string, ModelValues>();
  const steps = new Map<string, Step[]>();
  let start = "";
  for (const found of graph.matchAll(
    /^(-?\d+) \[label="(.*?)"(,style = filled)?\];?$/gms,
  )) {
    states.set(found[1] ?? "", valuesOf(found[2] ?? ""));
    if (found[3] !== undefined) start = found[1] ?? "";
  }
  for (const found of graph.matchAll(/^(-?\d+) -> (-?\d+) \[label="(\w+)"/gm)) {
    const from = found[1] ?? "";
    steps.set(from, [
      ...(steps.get(from) ?? []),
      { to: found[2] ?? "", action: found[3] ?? "" },
    ]);
  }
  return { states, steps, start };
}

function pressSteps(model: ModelGraph): Set<string> {
  return new Set(
    [...model.steps].flatMap(([from, list]) =>
      list
        .filter((step) => pressActions.has(step.action))
        .map((step) => `${from}>${step.to}`),
    ),
  );
}

function coveringWalks(model: ModelGraph): readonly string[][] {
  const { steps, start } = model;
  const uncovered = pressSteps(model);
  const walks: string[][] = [];
  for (;;) {
    const walk = [start];
    let route = nearestPress(steps, start, uncovered);
    while (route !== undefined && walk.length < walkLength) {
      const before = route.at(-2) ?? walk.at(-1) ?? start;
      uncovered.delete(`${before}>${route.at(-1) ?? ""}`);
      walk.push(...route);
      route = nearestPress(steps, walk.at(-1) ?? start, uncovered);
    }
    if (walk.length === 1) return walks;
    walks.push(walk);
  }
}

function pathsFrom(graph: string) {
  const model = readGraph(graph);
  const actionOf = (from: string, to: string) =>
    (model.steps.get(from) ?? []).find((step) => step.to === to)?.action ?? "";
  return coveringWalks(model).map((walk) =>
    walk.slice(1).map((state, at) => ({
      action: actionOf(walk[at] ?? "", state),
      after: stateOf(model.states.get(state) ?? {}),
    })),
  );
}

const [output] = process.argv.slice(2);
const jar = process.env.TLA2TOOLS_JAR;
if (output === undefined || jar === undefined)
  throw new Error(
    "Usage: TLA2TOOLS_JAR=<tla2tools.jar> bun scripts/model-paths.ts <output.json>",
  );
const paths = pathsFrom(graphFromTlc(process.env.JAVA ?? "java", jar));
writeFileSync(output, JSON.stringify(paths));
process.stdout.write(
  `${String(paths.length)} paths, ${String(paths.reduce((sum, path) => sum + path.length, 0))} steps\n`,
);
