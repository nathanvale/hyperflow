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
  readonly pressRecords: StoragePath;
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
    pressRecords: {
      current: join(currentState, "diagnostics"),
      legacy: join(bases.stateHome, legacyDojo, legacyApp, "diagnostics"),
    },
    workProfileSelector:
      bases.home === undefined
        ? undefined
        : join(bases.home, ".dotfiles_state", "work-profile"),
  };
}

export function storagePaths(
  environment: Readonly<Record<string, string | undefined>>,
): StoragePaths | undefined {
  const configHome = xdgBaseFolder(environment, "config");
  const stateHome = xdgBaseFolder(environment, "state");
  if (configHome === undefined || stateHome === undefined) return undefined;
  const rawHome = Object.hasOwn(environment, "HOME")
    ? environment.HOME
    : undefined;
  const home =
    typeof rawHome === "string" && rawHome.length > 0 && isAbsolute(rawHome)
      ? normalize(rawHome)
      : undefined;
  return storagePathsFrom({ configHome, stateHome, home });
}
