import type { Validation } from "agent-cli-kernel";
import {
  chromeGroupingProviderApp,
  chromeGroupingProviderName,
  groupingProviderApps,
} from "../grouping-provider/rules.ts";

export const starterSlotMap = `${JSON.stringify(
  {
    workspaces: {
      "1": { apps: ["Finder"], description: "Files" },
      "2": { apps: ["Terminal"], description: "Terminal" },
      "3": { apps: ["Google Chrome"], description: "Browser" },
    },
  },
  null,
  2,
)}\n`;

export const chromeProfileGrouping =
  'Add "grouping": "chrome-profiles" to the Google Chrome slot in workspaces.json to turn on Chrome profile cycling.';

export function hasChromeGrouping(map: SlotMap): boolean {
  for (const slot of map.slots.values()) {
    if (
      slot.apps.includes(chromeGroupingProviderApp) &&
      slot.grouping !== undefined
    )
      return true;
  }
  return false;
}

export type Slot = {
  readonly apps: readonly string[];
  readonly description: string;
  readonly grouping: string | undefined;
};

export type SlotMap = {
  readonly slots: ReadonlyMap<string, Slot>;
  readonly processNames: ReadonlyMap<string, string>;
};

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

function isRecord(value: unknown): boolean {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function recordEntries(
  value: unknown,
): readonly (readonly [string, unknown])[] | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.entries(value)
    : undefined;
}

function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? Reflect.get(value, key)
    : undefined;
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

function invalidSlot(path: string, reason: string): Validation<never> {
  return { ok: false, path, reason };
}

function parseProcessNames(
  value: unknown,
): Validation<ReadonlyMap<string, string>> {
  const names = new Map(builtInProcessNames);
  if (value === undefined) return { ok: true, value: names };
  const entries = recordEntries(value);
  if (entries === undefined)
    return invalidSlot(
      "processNames",
      '"processNames" must be an object mapping app names to process names.',
    );
  for (const [app, process] of entries) {
    if (typeof process !== "string" || process.trim().length === 0)
      return invalidSlot(
        `processNames.${app}`,
        `Process name for "${app}" must be a non-empty string.`,
      );
    names.set(app, process);
  }
  return { ok: true, value: names };
}

type RawGroupingFields = {
  readonly profiles: boolean | undefined;
  readonly grouping: string | undefined;
};

function parseGroupingFields(
  id: string,
  raw: unknown,
): Validation<RawGroupingFields> {
  const profiles = field(raw, "profiles");
  if (profiles !== undefined && typeof profiles !== "boolean")
    return invalidSlot(
      `workspaces.${id}.profiles`,
      `Slot ${id} sets "profiles" to a non-boolean value.`,
    );
  const grouping = field(raw, "grouping");
  if (
    grouping !== undefined &&
    (typeof grouping !== "string" || grouping.trim().length === 0)
  )
    return invalidSlot(
      `workspaces.${id}.grouping`,
      `Slot ${id} sets "grouping" to a non-string or empty value.`,
    );
  return { ok: true, value: { profiles, grouping } };
}

function groupingConflicts(fields: RawGroupingFields): boolean {
  if (fields.grouping === undefined) return false;
  if (fields.profiles === false) return true;
  return (
    fields.profiles === true && fields.grouping !== chromeGroupingProviderName
  );
}

function validateSlotGrouping(
  id: string,
  apps: readonly string[],
  raw: unknown,
  knownProviders: ReadonlyMap<string, string>,
): Validation<string | undefined> {
  const parsed = parseGroupingFields(id, raw);
  if (!parsed.ok) return parsed;
  const { profiles, grouping: explicit } = parsed.value;
  if (groupingConflicts(parsed.value))
    return invalidSlot(
      `workspaces.${id}.grouping`,
      `Slot ${id} sets both "profiles" and "grouping" to conflicting values.`,
    );
  const grouping =
    explicit ?? (profiles === true ? chromeGroupingProviderName : undefined);
  if (grouping === undefined) return { ok: true, value: undefined };
  const providerApp = knownProviders.get(grouping);
  if (providerApp === undefined)
    return invalidSlot(
      `workspaces.${id}.grouping`,
      `Slot ${id} names unknown grouping provider "${grouping}".`,
    );
  const fieldName = explicit !== undefined ? "grouping" : "profiles";
  if (apps.length !== 1)
    return invalidSlot(
      `workspaces.${id}.${fieldName}`,
      `Slot ${id} sets "${fieldName}", which only works on a single-app slot.`,
    );
  if (apps[0] !== providerApp)
    return invalidSlot(
      `workspaces.${id}.${fieldName}`,
      `Slot ${id} sets "${fieldName}", which only works for a slot holding just ${providerApp}.`,
    );
  return { ok: true, value: grouping };
}

function parseSlot(
  id: string,
  raw: unknown,
  knownProviders: ReadonlyMap<string, string>,
): Validation<Slot> {
  if (!isRecord(raw))
    return invalidSlot(`workspaces.${id}`, `Slot ${id} must be an object.`);
  const apps = appNames(field(raw, "apps"));
  if (apps === undefined)
    return invalidSlot(
      `workspaces.${id}.apps`,
      `Slot ${id} needs a non-empty "apps" list of names.`,
    );
  const description = field(raw, "description");
  if (description !== undefined && typeof description !== "string")
    return invalidSlot(
      `workspaces.${id}.description`,
      `Slot ${id} sets "description" to a non-string value.`,
    );
  const grouping = validateSlotGrouping(id, apps, raw, knownProviders);
  if (!grouping.ok) return grouping;
  return {
    ok: true,
    value: {
      apps,
      description: description ?? id,
      grouping: grouping.value,
    },
  };
}

export function slotMapFromText(
  text: string,
  knownProviders: ReadonlyMap<string, string> = groupingProviderApps,
): Validation<SlotMap> {
  let document: unknown;
  try {
    document = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError)
      return invalidSlot("", "The file is not valid JSON.");
    throw error;
  }
  const workspaceEntries = recordEntries(field(document, "workspaces"));
  if (workspaceEntries === undefined)
    return invalidSlot("workspaces", 'The file has no "workspaces" object.');
  const slots = new Map<string, Slot>();
  for (const [id, raw] of workspaceEntries) {
    const slot = parseSlot(id, raw, knownProviders);
    if (!slot.ok) return slot;
    slots.set(id, slot.value);
  }
  const processNames = parseProcessNames(field(document, "processNames"));
  if (!processNames.ok) return processNames;
  return {
    ok: true,
    value: {
      slots,
      processNames: processNames.value,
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
