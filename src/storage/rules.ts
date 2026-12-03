import { isAbsolute, join, normalize } from "node:path";
import { xdgBaseFolder } from "agent-cli-kernel/xdg-base";

export type StoragePath = {
  readonly current: string;
  readonly legacy: string;
};

export type LegacyPathRecord = (newPath: string, oldPath: string) => void;

export type StoragePaths = {
  readonly home: string | undefined;
  readonly configHome: string;
  readonly stateHome: string;
  readonly config: StoragePath;
  readonly state: StoragePath;
  readonly profileCycle: StoragePath;
  readonly cycleMemory: StoragePath;
  readonly pressUsage: string;
  readonly pressRecords: string;
  readonly workProfileSelector: string | undefined;
};

const namespace = ["nathanvale", "hyperflow"] as const;
const legacyApp = "hyperflow";
const legacyDojo = "my-agent-dojo";

export function storagePathsFrom(bases: {
  readonly configHome: string;
  readonly stateHome: string;
  readonly home: string | undefined;
}): StoragePaths {
  const currentConfig = join(bases.configHome, ...namespace);
  const legacyConfig = join(bases.configHome, legacyApp);
  const currentState = join(bases.stateHome, ...namespace);
  const legacyState = join(bases.stateHome, legacyApp);
  return {
    home: bases.home,
    configHome: bases.configHome,
    stateHome: bases.stateHome,
    config: {
      current: currentConfig,
      legacy: legacyConfig,
    },
    state: {
      current: currentState,
      legacy: legacyState,
    },
    profileCycle: {
      current: join(currentState, "profile-cycle"),
      legacy: join(legacyState, "profile-cycle"),
    },
    cycleMemory: {
      current: join(currentState, "cycle-memory"),
      legacy: join(legacyState, "cycle-memory"),
    },
    pressUsage: join(currentState, "press-usage"),
    pressRecords: join(bases.stateHome, legacyDojo, legacyApp, "diagnostics"),
    workProfileSelector:
      bases.home === undefined
        ? undefined
        : join(bases.home, ".dotfiles_state", "work-profile"),
  };
}

type StorageSettingVariable = "HYPERFLOW_CONFIG_HOME" | "HYPERFLOW_STATE_HOME";

export type StorageSettingOutcome = {
  readonly variable: StorageSettingVariable;
  readonly value: string;
  readonly reason: string;
};

export type StoragePathsResult =
  | { readonly ok: true; readonly paths: StoragePaths }
  | {
      readonly ok: false;
      readonly kind: "invalid-setting";
      readonly problem: StorageSettingOutcome;
      readonly fallback: StoragePaths | undefined;
    }
  | { readonly ok: false; readonly kind: "missing-base" };

type OverrideRead =
  | { readonly kind: "unset" }
  | { readonly kind: "valid"; readonly path: string }
  | { readonly kind: "invalid"; readonly problem: StorageSettingOutcome };

function readOverride(
  environment: Readonly<Record<string, string | undefined>>,
  variable: StorageSettingVariable,
): OverrideRead {
  const raw = Object.hasOwn(environment, variable)
    ? environment[variable]
    : undefined;
  if (raw === undefined) return { kind: "unset" };
  if (raw.length === 0)
    return {
      kind: "invalid",
      problem: {
        variable,
        value: raw,
        reason: `${variable} must not be empty; set it to an absolute path or unset it.`,
      },
    };
  if (!isAbsolute(raw))
    return {
      kind: "invalid",
      problem: {
        variable,
        value: raw,
        reason: `${variable} must be an absolute path, got "${raw}".`,
      },
    };
  return { kind: "valid", path: normalize(raw) };
}

export function readStorageSetting(
  environment: Readonly<Record<string, string | undefined>>,
): StoragePathsResult {
  const configOverride = readOverride(environment, "HYPERFLOW_CONFIG_HOME");
  const stateOverride = readOverride(environment, "HYPERFLOW_STATE_HOME");
  const xdgConfig = xdgBaseFolder(environment, "config");
  const xdgState = xdgBaseFolder(environment, "state");
  const rawHome = Object.hasOwn(environment, "HOME")
    ? environment.HOME
    : undefined;
  const home =
    typeof rawHome === "string" && rawHome.length > 0 && isAbsolute(rawHome)
      ? normalize(rawHome)
      : undefined;
  const fallback =
    xdgConfig !== undefined && xdgState !== undefined
      ? storagePathsFrom({ configHome: xdgConfig, stateHome: xdgState, home })
      : undefined;
  if (configOverride.kind === "invalid")
    return {
      ok: false,
      kind: "invalid-setting",
      problem: configOverride.problem,
      fallback,
    };
  if (stateOverride.kind === "invalid")
    return {
      ok: false,
      kind: "invalid-setting",
      problem: stateOverride.problem,
      fallback,
    };
  const configHome =
    configOverride.kind === "valid" ? configOverride.path : xdgConfig;
  const stateHome =
    stateOverride.kind === "valid" ? stateOverride.path : xdgState;
  if (configHome === undefined || stateHome === undefined)
    return { ok: false, kind: "missing-base" };
  return { ok: true, paths: storagePathsFrom({ configHome, stateHome, home }) };
}

export function storagePaths(
  environment: Readonly<Record<string, string | undefined>>,
): StoragePaths | undefined {
  const resolved = readStorageSetting(environment);
  return resolved.ok ? resolved.paths : undefined;
}
