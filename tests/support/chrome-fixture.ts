import { appendFileSync, readFileSync, writeFileSync } from "node:fs";

type ChromeState = {
  version: string | null;
  titles: string[];
  vanish: string | null;
  profiles: string[] | null;
  minimised: string[];
  running: boolean;
  launchTitles: string[];
};

const [stateFile = "", logFile = "", ...rest] = process.argv.slice(2);
const script = rest[rest.indexOf("-e") + 1] ?? "";
const argv = rest.slice(rest.indexOf("-e") + 2);
const parsed: unknown = JSON.parse(readFileSync(stateFile, "utf8"));
function strings(value: unknown): string[] | null {
  return Array.isArray(value) ? value.map(String) : null;
}

const version: unknown = Reflect.get(Object(parsed), "version");
const state: ChromeState = {
  version: typeof version === "string" ? version : null,
  titles: strings(Reflect.get(Object(parsed), "titles")) ?? [],
  vanish: String(Reflect.get(Object(parsed), "vanish") ?? "") || null,
  profiles: strings(Reflect.get(Object(parsed), "profiles")),
  minimised: strings(Reflect.get(Object(parsed), "minimised")) ?? [],
  running: Reflect.get(Object(parsed), "running") !== false,
  launchTitles: strings(Reflect.get(Object(parsed), "launchTitles")) ?? [],
};

function save(after: string | null) {
  writeFileSync(stateFile, JSON.stringify(state));
  return JSON.stringify({ done: true, after });
}

if (script.includes("hyperflow-chrome-running")) {
  process.stdout.write(JSON.stringify({ running: state.running }));
} else if (script.includes("hyperflow-chrome-launch")) {
  if (!state.running) {
    state.running = true;
    state.titles = [...state.launchTitles];
  } else if (state.titles.length === 0 && state.minimised.length === 0)
    state.titles =
      state.launchTitles.length > 0
        ? [...state.launchTitles]
        : [`New Tab - Google Chrome – ${state.profiles?.[0] ?? "Default"}`];
  writeFileSync(stateFile, JSON.stringify(state));
} else if (script.includes("hyperflow-chrome-read")) {
  const entry = (title: string, minimised: boolean) => ({
    id: title,
    title: title.replace(/^@/, "").split(" - Google Chrome")[0] ?? "",
    minimised,
    seenTitle: title.startsWith("@") ? null : title,
  });
  process.stdout.write(
    JSON.stringify({
      version: state.version,
      profiles: state.profiles,
      windows: [
        ...state.titles.map((title) => entry(title, false)),
        ...state.minimised.map((title) => entry(title, true)),
      ],
    }),
  );
} else if (script.includes("hyperflow-chrome-raise")) {
  const [title = ""] = argv;
  const at = state.titles.indexOf(title);
  appendFileSync(logFile, `chrome raise ${title}\n`);
  if (state.vanish !== null && state.vanish === title) {
    state.titles = state.titles.filter((item) => item !== title);
    state.vanish = null;
    writeFileSync(stateFile, JSON.stringify(state));
    process.stdout.write(JSON.stringify({ done: false }));
    process.exit(0);
  }
  if (at < 0) process.stdout.write(JSON.stringify({ done: false }));
  else {
    const [moved = ""] = state.titles.splice(at, 1);
    state.titles.unshift(moved);
    process.stdout.write(save(moved.replace(/^@/, "")));
  }
} else if (script.includes("hyperflow-chrome-restore")) {
  const [title = ""] = argv;
  appendFileSync(logFile, `chrome restore ${title}\n`);
  const at = state.minimised.indexOf(title);
  if (at < 0) process.stdout.write(JSON.stringify({ done: false }));
  else {
    state.minimised.splice(at, 1);
    state.titles.unshift(title);
    process.stdout.write(save(title));
  }
} else if (script.includes("hyperflow-chrome-open-profile")) {
  const [profile = ""] = argv;
  appendFileSync(logFile, `chrome open-profile ${profile}\n`);
  const title = `New Tab - Google Chrome – ${profile}`;
  state.titles.unshift(title);
  process.stdout.write(save(title));
}
