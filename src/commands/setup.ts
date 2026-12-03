import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { changing, station } from "agent-cli-kernel";
import type { stateAddon } from "agent-cli-kernel/addons/state";
import {
  causes,
  noInput,
  nothingChanged,
  stationWords,
  storageSettingResult,
  storageSettingStation,
  succeededCompleted,
} from "./causes.ts";
import { storageList } from "./storage.ts";
import { pressRecord } from "../shared/press-record.ts";
import { chromeProfileGrouping, starterSlotMap } from "../slot/rules.ts";
import { readSlotMapPath } from "../slot/slot-map-file.ts";
import type { SlotMapFolders } from "../slot/slot-map-file.ts";
import type { StoragePaths, StorageSettingOutcome } from "../storage/rules.ts";
import type { AccessibilityPermission } from "../window-system/real-app-windows.ts";
import type { PressWindowSystem } from "../window-system/window-system.ts";

const identity = "hyperflow.setup" as const;

const pendingStep = {
  kind: "command",
  command: "hyperflow.slot-pending",
  args: [],
} as const;

const unresolvedRepair =
  "Run slot pending to see the operation id, then check the HyperFlow config and state folders by hand. Setup stays blocked until a qualified close exists.";

const accessibilitySettingsPage =
  "System Settings > Privacy & Security > Accessibility";

type SetupStatus = "created" | "kept" | "needs-you";

type SetupStep =
  | {
      readonly name: "storage";
      readonly status: SetupStatus;
      readonly configHome: string;
      readonly stateHome: string;
    }
  | {
      readonly name: "folders";
      readonly status: SetupStatus;
      readonly created: readonly string[];
      readonly kept: readonly string[];
    }
  | {
      readonly name: "slot-map";
      readonly status: SetupStatus;
      readonly path: string;
      readonly chromeGrouping: string;
    }
  | {
      readonly name: "accessibility";
      readonly status: SetupStatus;
      readonly granted: boolean;
      readonly detail: string;
      readonly settingsPage?: string;
      readonly appsToAllow?: readonly string[];
      readonly reason?: string;
    }
  | {
      readonly name: "raycast";
      readonly status: "needs-you";
      readonly scriptsFolder: string;
      readonly steps: readonly string[];
    };

async function pathExists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  );
}

async function folderPartition(paths: readonly string[]) {
  const checks = await Promise.all(
    paths.map(async (path) => ({ path, exists: await pathExists(path) })),
  );
  return {
    missing: checks.filter((item) => !item.exists).map((item) => item.path),
    existing: checks.filter((item) => item.exists).map((item) => item.path),
  };
}

function accessibilityStep(permission: AccessibilityPermission): SetupStep {
  if (permission.granted)
    return {
      name: "accessibility",
      status: "kept",
      granted: true,
      detail: "Accessibility permission is granted.",
    };
  return {
    name: "accessibility",
    status: "needs-you",
    granted: false,
    settingsPage: accessibilitySettingsPage,
    appsToAllow: ["Raycast", "Terminal"],
    reason: permission.reason,
    detail: `Open ${accessibilitySettingsPage} and allow Raycast (and your terminal app when running HyperFlow from the shell).`,
  };
}

function raycastStep(scriptsFolder: string): SetupStep {
  return {
    name: "raycast",
    status: "needs-you",
    scriptsFolder,
    steps: [
      "Open Raycast Settings > Extensions > Script Commands.",
      `Add the script directory: ${scriptsFolder}`,
      "Bind a hotkey to each HyperFlow slot script (hyperflow-slot.sh, hyperflow-chrome.sh, or copies for your other slots).",
    ],
  };
}

function setupSummary(
  steps: readonly SetupStep[],
  folderCount: number,
): string {
  const summary = steps
    .map((step) => `${step.name}: ${step.status}`)
    .join(", ");
  return `HyperFlow setup (${summary}); ${String(folderCount)} storage folders.`;
}

async function writeSetupChanges(
  missingFolders: readonly string[],
  starterPath: string | undefined,
): Promise<void> {
  for (const folder of missingFolders)
    await mkdir(folder, { recursive: true, mode: 0o700 });
  if (starterPath !== undefined)
    await writeFile(starterPath, starterSlotMap, {
      mode: 0o600,
      flag: "wx",
    });
}

async function confirmSetupChanges(
  requiredFolders: readonly string[],
  starterPath: string | undefined,
): Promise<boolean> {
  const foldersPresent = await Promise.all(requiredFolders.map(pathExists));
  if (foldersPresent.some((present) => !present)) return false;
  if (starterPath === undefined) return true;
  return (await readFile(starterPath, "utf8")) === starterSlotMap;
}

export function setupCommand(
  storage: StoragePaths,
  slotMapFolders: SlotMapFolders,
  windowSystem: PressWindowSystem,
  state: ReturnType<typeof stateAddon>,
  raycastScripts: string,
  storageProblem?: StorageSettingOutcome,
) {
  return changing({
    identity,
    route: ["setup"],
    summary:
      "Prepare HyperFlow's storage folders, starter slot map, Accessibility check and Raycast steps.",
    input: noInput,
    capabilities: { programs: true, diagnostics: true },
    effectClass: "external",
    effects: ["setup.prepare"],
    ifNoResult: state.descriptor.ifNoResult,
    heldLockCause: "DOMAIN_HYPERFLOW_SETUP_HELD",
    unresolvedCaseCause: "DOMAIN_HYPERFLOW_SETUP_UNRESOLVED",
    stations: [
      station(causes, {
        ...stationWords,
        commandIdentity: identity,
        causeCode: succeededCompleted,
        trigger:
          "Storage folders and slot map were prepared or already present.",
        repairAction: null,
        guidance: { next: { kind: "done" } },
        independentObservable: "hyperflow.setup:completed",
      }),
      storageSettingStation(identity),
      station(causes, {
        ...stationWords,
        commandIdentity: identity,
        causeCode: "DOMAIN_HYPERFLOW_SETUP_HELD",
        trigger: "Another HyperFlow setup run is active.",
        repairAction:
          "Wait for that setup run to finish, then run setup again.",
        guidance: {
          handoff: {
            owner: "human",
            reason: "Another HyperFlow setup run is active.",
            inspect: [pendingStep],
          },
        },
        independentObservable: "hyperflow.setup:held",
      }),
      station(causes, {
        ...stationWords,
        reachability: "declared-unreachable",
        unreachableRationale:
          "Setup supersedes an earlier unfinished setup run before it runs, because setup is idempotent.",
        commandIdentity: identity,
        causeCode: "DOMAIN_HYPERFLOW_SETUP_UNRESOLVED",
        trigger: "An earlier setup run never finished.",
        repairAction: unresolvedRepair,
        guidance: {
          handoff: {
            owner: "human",
            reason: "An earlier setup run never finished.",
            inspect: [pendingStep],
          },
        },
        independentObservable: "hyperflow.setup:unresolved",
      }),
      station(causes, {
        ...stationWords,
        commandIdentity: identity,
        causeCode: "DOMAIN_HYPERFLOW_SETUP_UNAVAILABLE",
        trigger: "The HyperFlow state folder cannot take a setup transaction.",
        repairAction:
          "Read the message, then repair the HyperFlow state folder.",
        guidance: {
          handoff: {
            owner: "human",
            reason:
              "The HyperFlow state folder cannot take a setup transaction.",
            inspect: [pendingStep],
          },
        },
        independentObservable: "hyperflow.setup:unavailable",
      }),
      station(causes, {
        ...stationWords,
        reachability: "declared-unreachable",
        unreachableRationale:
          "setup.prepare is the only effect of setup, so setup cannot stop after one effect and before another.",
        commandIdentity: identity,
        causeCode: "DOMAIN_HYPERFLOW_SETUP_PARTIAL",
        trigger: "Setup stopped before its write started.",
        repairAction: unresolvedRepair,
        guidance: {
          handoff: {
            owner: "human",
            reason: "Setup stopped before its write started.",
            inspect: [pendingStep],
          },
        },
        independentObservable: "hyperflow.setup:partial",
      }),
      station(causes, {
        ...stationWords,
        commandIdentity: identity,
        causeCode: "DOMAIN_HYPERFLOW_SETUP_UNCONFIRMED",
        trigger:
          "Created folders or the starter slot map were not confirmed on read-back.",
        repairAction: unresolvedRepair,
        guidance: {
          handoff: {
            owner: "human",
            reason:
              "Created folders or the starter slot map were not confirmed on read-back.",
            inspect: [pendingStep],
          },
        },
        independentObservable: "hyperflow.setup:unconfirmed",
      }),
    ],
    run: async (_input, context) => {
      if (storageProblem !== undefined)
        return context.result(
          ...storageSettingResult(identity, storageProblem),
        );
      const requiredFolders = [
        storage.config.current,
        storage.state.current,
        storage.profileCycle.current,
        storage.cycleMemory.current,
      ];
      const [partition, existingSlotMap] = await Promise.all([
        folderPartition(requiredFolders),
        readSlotMapPath(slotMapFolders),
      ]);
      const starterPath =
        existingSlotMap === undefined
          ? join(storage.config.current, "workspaces.json")
          : undefined;
      const record = pressRecord(context.diagnostics);
      const permission = await windowSystem(
        (request) => context.programs.inspect(request),
        () => context.signal.aborted,
        record,
      ).accessibility();
      const steps: readonly SetupStep[] = [
        {
          name: "storage",
          status: "kept",
          configHome: storage.configHome,
          stateHome: storage.stateHome,
        },
        {
          name: "folders",
          status: partition.missing.length > 0 ? "created" : "kept",
          created: partition.missing,
          kept: partition.existing,
        },
        {
          name: "slot-map",
          status: starterPath === undefined ? "kept" : "created",
          path:
            existingSlotMap ?? join(storage.config.current, "workspaces.json"),
          chromeGrouping: chromeProfileGrouping,
        },
        accessibilityStep(permission),
        raycastStep(raycastScripts),
      ];
      const outcome = await state.transaction(
        context.state,
        {
          command: identity,
          scope: { resources: [{ resource: "setup", key: "hyperflow" }] },
          facts: {
            config: storage.config.current,
            state: storage.state.current,
          },
          supersedeUnresolved: true,
        },
        async (transaction) => {
          await transaction.record(
            "setup.prepare",
            () => writeSetupChanges(partition.missing, starterPath),
            () => confirmSetupChanges(requiredFolders, starterPath),
          );
        },
      );
      if (outcome.kind !== "ran") {
        const causeCode =
          outcome.kind === "held-lock"
            ? "DOMAIN_HYPERFLOW_SETUP_HELD"
            : outcome.kind === "unresolved-case"
              ? "DOMAIN_HYPERFLOW_SETUP_UNRESOLVED"
              : "DOMAIN_HYPERFLOW_SETUP_UNAVAILABLE";
        return context.result(
          { commandIdentity: identity, causeCode },
          {
            message: `Setup did not run: ${outcome.kind}.`,
            data: null,
            effects: nothingChanged,
          },
        );
      }
      if (outcome.proof.transactionState === "unchanged")
        return context.result(
          {
            commandIdentity: identity,
            causeCode: "DOMAIN_HYPERFLOW_SETUP_UNAVAILABLE",
          },
          {
            message: "Setup stopped before creating folders.",
            data: null,
            effects: nothingChanged,
          },
        );
      if (outcome.proof.transactionState === "partially-completed")
        return context.result(
          {
            commandIdentity: identity,
            causeCode: "DOMAIN_HYPERFLOW_SETUP_PARTIAL",
          },
          {
            message: "Setup stopped before its write started.",
            data: null,
            transaction: outcome.proof,
          },
        );
      if (outcome.proof.transactionState !== "completed")
        return context.result(
          {
            commandIdentity: identity,
            causeCode: "DOMAIN_HYPERFLOW_SETUP_UNCONFIRMED",
          },
          {
            message: "Setup could not confirm the created folders or slot map.",
            data: null,
            transaction: outcome.proof,
          },
        );
      const folders = await storageList(storage);
      return context.result(
        { commandIdentity: identity, causeCode: succeededCompleted },
        {
          message: setupSummary(steps, folders.length),
          data: { steps, folders },
          transaction: outcome.proof,
        },
      );
    },
  });
}
