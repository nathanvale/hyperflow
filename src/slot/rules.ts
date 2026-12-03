export type Slot = {
  readonly apps: readonly string[];
  readonly description: string;
  readonly profiles: boolean;
};

export type SlotMap = {
  readonly slots: ReadonlyMap<string, Slot>;
  readonly processNames: ReadonlyMap<string, string>;
};

export type SlotMapFromText =
  | { readonly ok: true; readonly map: SlotMap }
  | { readonly ok: false; readonly problem: string };

export type FocusStep =
  | { readonly kind: "activate"; readonly app: string }
  | { readonly kind: "reopen"; readonly app: string }
  | { readonly kind: "cycle-windows" }
  | { readonly kind: "cycle-profiles" }
  | { readonly kind: "keep-window"; readonly app: string }
  | { readonly kind: "restore-finder" };

export type WindowSystemStep = Exclude<
  FocusStep,
  { kind: "cycle-profiles" } | { kind: "keep-window" }
>;

export function cycleMemoryChanged(
  landed: string | undefined,
  front: string | undefined,
): boolean {
  return landed !== undefined && front !== undefined && front !== landed;
}

const profilesApp = "Google Chrome";

const builtInProcessNames: ReadonlyMap<string, string> = new Map([
  ["Visual Studio Code", "Code"],
  ["Microsoft Teams", "MSTeams"],
  ["Ghostty", "ghostty"],
  ["Codex", "ChatGPT"],
]);

const profileNameGrammar = /^[a-z0-9]([a-z0-9]|-[a-z0-9]){0,31}$/;
const profileNameLength = 32;

export function workProfileName(selectorText: string): string | undefined {
  const name = selectorText.endsWith("\n")
    ? selectorText.slice(0, -1)
    : selectorText;
  if (name.length === 0 || name.length > profileNameLength) return undefined;
  return profileNameGrammar.test(name) ? name : undefined;
}

function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? Reflect.get(value, key)
    : undefined;
}

function entriesOf(value: unknown): readonly (readonly [string, unknown])[] {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.entries(value)
    : [];
}

function appNames(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined;
  const names: string[] = [];
  for (const item of value) {
    if (typeof item !== "string" || item.trim().length === 0) return undefined;
    names.push(item);
  }
  return names;
}

function processNamesOf(value: unknown): ReadonlyMap<string, string> {
  const names = new Map(builtInProcessNames);
  for (const [app, process] of entriesOf(value))
    if (typeof process === "string" && process.length > 0)
      names.set(app, process);
  return names;
}

export function slotMapFromText(text: string): SlotMapFromText {
  let document: unknown;
  try {
    document = JSON.parse(text);
  } catch {
    return { ok: false, problem: "The file is not valid JSON." };
  }
  const workspaces = field(document, "workspaces");
  if (typeof workspaces !== "object" || workspaces === null)
    return { ok: false, problem: 'The file has no "workspaces" object.' };
  const slots = new Map<string, Slot>();
  for (const [id, raw] of entriesOf(workspaces)) {
    const apps = appNames(field(raw, "apps"));
    if (apps === undefined)
      return {
        ok: false,
        problem: `Slot ${id} needs a non-empty "apps" list of names.`,
      };
    const description = field(raw, "description");
    const profiles = field(raw, "profiles") === true;
    if (profiles && (apps.length !== 1 || apps[0] !== profilesApp))
      return {
        ok: false,
        problem: `Slot ${id} sets "profiles", which only works for a slot holding just ${profilesApp}.`,
      };
    slots.set(id, {
      apps,
      description: typeof description === "string" ? description : id,
      profiles,
    });
  }
  return {
    ok: true,
    map: {
      slots,
      processNames: processNamesOf(field(document, "processNames")),
    },
  };
}

function activation(app: string): FocusStep {
  return app === "Finder"
    ? { kind: "restore-finder" }
    : { kind: "activate", app };
}

function frontAppSteps(
  app: string,
  profiles: boolean,
  hasWindow: boolean,
  keepFront: boolean,
): readonly FocusStep[] {
  if (app === "Finder")
    return [
      activation(app),
      keepFront ? { kind: "keep-window", app } : { kind: "cycle-windows" },
    ];
  if (profiles) return [{ kind: "cycle-profiles" }];
  if (!hasWindow) return [{ kind: "reopen", app }];
  return keepFront
    ? [{ kind: "keep-window", app }]
    : [{ kind: "cycle-windows" }];
}

export function planFocus(
  apps: readonly string[],
  frontmost: string | undefined,
  processNames: ReadonlyMap<string, string>,
  profiles = false,
  hasWindow = true,
  keepFront = false,
): readonly FocusStep[] {
  const processOf = (app: string) => processNames.get(app) ?? app;
  const current = apps.findIndex((app) => processOf(app) === frontmost);
  const first = apps[0];
  if (first === undefined) return [];
  if (apps.length === 1)
    return current < 0
      ? [activation(first)]
      : frontAppSteps(first, profiles, hasWindow, keepFront);
  if (current >= 0) {
    const next = apps[(current + 1) % apps.length];
    return next === undefined ? [] : [activation(next)];
  }
  return [...apps.slice(1), first].map(activation);
}
