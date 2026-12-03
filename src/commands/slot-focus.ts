import { changing, station } from "agent-cli-kernel";
import type { stateAddon } from "agent-cli-kernel/addons/state";
import {
  causes,
  noInput,
  nothingChanged,
  slotArgument,
  stationWords,
  storageSettingResult,
  storageSettingStation,
  succeededCompleted,
} from "./causes.ts";
import type { StorageSettingOutcome } from "../storage/rules.ts";
import type { PressWindowSystem } from "../window-system/window-system.ts";
import type { SlotMapFolders } from "../slot/slot-map-file.ts";
import { readCycleMemory } from "../shared/cycle-memory.ts";
import type { CycleMemoryPath } from "../shared/cycle-memory.ts";
import { recordChromeSlotWindow } from "./profile-cycle-run.ts";
import { openPress, planSlot } from "./plan-slot.ts";
import { pressProblem, pressMessage, runFocusSteps } from "./focus-steps.ts";
import type { FocusStepsOutcome } from "./focus-steps.ts";
import type { FocusStep } from "../slot/rules.ts";
import { recordPressUsage } from "../press/press-usage.ts";
import { epochMillisecondsFrom } from "../press/rules.ts";
import { millisecondsFrom } from "../window-system/rules.ts";
import type { Clock } from "../window-system/rules.ts";

const identity = "hyperflow.slot-focus" as const;

const pendingStep = {
  kind: "command",
  command: "hyperflow.slot-pending",
  args: [],
} as const;

const unresolvedRepair =
  "Run slot pending to see the slot and operation id, then check that app by hand. That slot stays blocked until a qualified close exists.";

export function slotFocus(
  folders: SlotMapFolders,
  windowSystem: PressWindowSystem,
  state: ReturnType<typeof stateAddon>,
  profileMemoryFolder: CycleMemoryPath,
  memoryFolder: CycleMemoryPath,
  usageFolder: string,
  clock: Clock,
  storageProblem?: StorageSettingOutcome,
) {
  return changing({
    identity,
    route: ["slot", "focus"],
    summary:
      "Open the slot's app, or step to its next window when it is already in front.",
    input: { ...noInput, arguments: [slotArgument] },
    capabilities: { programs: true, diagnostics: true },
    effectClass: "external",
    effects: ["slot.focus"],
    ifNoResult: state.descriptor.ifNoResult,
    heldLockCause: "DOMAIN_HYPERFLOW_SLOT_HELD",
    unresolvedCaseCause: "DOMAIN_HYPERFLOW_SLOT_UNRESOLVED",
    stations: [
      station(causes, {
        ...stationWords,
        commandIdentity: identity,
        causeCode: succeededCompleted,
        trigger: "Every step of the slot's plan ran and exited 0.",
        repairAction: null,
        guidance: { next: { kind: "done" } },
        independentObservable: "hyperflow.slot-focus:focused",
      }),
      station(causes, {
        ...stationWords,
        commandIdentity: identity,
        causeCode: "DOMAIN_HYPERFLOW_UNKNOWN_SLOT",
        trigger: "The slot map has no slot with that name.",
        repairAction: "Use a slot that slot list returns.",
        guidance: {
          next: { kind: "command", command: "hyperflow.slot-list", args: [] },
        },
        independentObservable: "hyperflow.slot-focus:unknown-slot",
      }),
      station(causes, {
        ...stationWords,
        commandIdentity: identity,
        causeCode: "DOMAIN_HYPERFLOW_CONFIG_UNUSABLE",
        trigger: "The slot map file is missing or does not parse.",
        repairAction:
          "Create or repair workspaces.json under the hyperflow config folder.",
        guidance: {
          next: {
            kind: "instruction",
            text: "Repair the slot map file named in the message, then run this command again.",
          },
        },
        independentObservable: "hyperflow.slot-focus:config-unusable",
      }),
      station(causes, {
        ...stationWords,
        commandIdentity: identity,
        causeCode: "DOMAIN_HYPERFLOW_SLOT_NOT_FOCUSED",
        trigger: "A step of the plan exited non-zero.",
        repairAction:
          "Check that the app is installed and that this machine allows System Events control, then press the slot again.",
        guidance: {
          handoff: {
            owner: "human",
            reason: "A step of the plan exited non-zero.",
            inspect: [
              {
                kind: "instruction",
                text: "Check the app and the Automation and Accessibility permissions, then press the slot again.",
              },
            ],
          },
        },
        independentObservable: "hyperflow.slot-focus:not-focused",
      }),
      station(causes, {
        ...stationWords,
        reachability: "declared-unreachable",
        unreachableRationale:
          "slot.focus is the only effect of a press, so a press cannot stop after one effect and before another.",
        commandIdentity: identity,
        causeCode: "DOMAIN_HYPERFLOW_SLOT_PARTIAL",
        trigger: "The press stopped before its step started.",
        repairAction: unresolvedRepair,
        guidance: {
          handoff: {
            owner: "human",
            reason: "The press stopped before its step started.",
            inspect: [pendingStep],
          },
        },
        independentObservable: "hyperflow.slot-focus:partial",
      }),
      station(causes, {
        ...stationWords,
        commandIdentity: identity,
        causeCode: "DOMAIN_HYPERFLOW_SLOT_UNCONFIRMED",
        trigger: "A step started and was not confirmed to stop.",
        repairAction: unresolvedRepair,
        guidance: {
          handoff: {
            owner: "human",
            reason: "A step started and was not confirmed to stop.",
            inspect: [pendingStep],
          },
        },
        independentObservable: "hyperflow.slot-focus:unconfirmed",
      }),
      station(causes, {
        ...stationWords,
        commandIdentity: identity,
        causeCode: "DOMAIN_HYPERFLOW_SLOT_HELD",
        trigger: "Another press of this slot is running.",
        repairAction: "Wait for that press to end, then press again.",
        guidance: {
          handoff: {
            owner: "human",
            reason: "Another press of this slot is running.",
            inspect: [pendingStep],
          },
        },
        independentObservable: "hyperflow.slot-focus:held",
      }),
      station(causes, {
        ...stationWords,
        reachability: "declared-unreachable",
        unreachableRationale:
          "The press supersedes an earlier unfinished press of the same slot before it runs, so an earlier case never blocks it.",
        commandIdentity: identity,
        causeCode: "DOMAIN_HYPERFLOW_SLOT_UNRESOLVED",
        trigger: "An earlier press of this slot never finished.",
        repairAction: unresolvedRepair,
        guidance: {
          handoff: {
            owner: "human",
            reason: "An earlier press of this slot never finished.",
            inspect: [pendingStep],
          },
        },
        independentObservable: "hyperflow.slot-focus:unresolved",
      }),
      station(causes, {
        ...stationWords,
        commandIdentity: identity,
        causeCode: "DOMAIN_HYPERFLOW_SLOT_UNAVAILABLE",
        trigger: "The slot state cannot take a change.",
        repairAction:
          "Read the message, then repair the hyperflow state folder.",
        guidance: {
          handoff: {
            owner: "human",
            reason: "The slot state cannot take a change.",
            inspect: [pendingStep],
          },
        },
        independentObservable: "hyperflow.slot-focus:unavailable",
      }),
      station(causes, {
        ...stationWords,
        commandIdentity: identity,
        causeCode: "DOMAIN_HYPERFLOW_FRONTMOST_UNREADABLE",
        trigger: "System Events did not name the frontmost app.",
        repairAction:
          "Allow Automation for System Events to the app that runs HyperFlow, then run this command again.",
        guidance: {
          next: {
            kind: "instruction",
            text: "Allow Automation for System Events, then run this command again.",
          },
        },
        independentObservable: "hyperflow.slot-focus:frontmost-unreadable",
      }),
      station(causes, {
        ...stationWords,
        commandIdentity: identity,
        causeCode: "DOMAIN_HYPERFLOW_APP_NO_WINDOWS",
        trigger: "The app in front has no standard window to cycle.",
        repairAction:
          "Open a window in that app, or press the slot while another app is in front so the app is brought forward.",
        guidance: {
          handoff: {
            owner: "human",
            reason: "The app in front has no standard window to cycle.",
            inspect: [
              {
                kind: "instruction",
                text: "Open a window in the app, then press the slot again.",
              },
            ],
          },
        },
        independentObservable: "hyperflow.slot-focus:no-windows",
      }),
      station(causes, {
        ...stationWords,
        commandIdentity: identity,
        causeCode: "DOMAIN_HYPERFLOW_PROFILE_LAUNCH_MISSED",
        trigger:
          "Chrome launched, but no window in the last profile could be brought to the front, for example behind its profile picker.",
        repairAction: "Pick the profile in Chrome, then press the slot again.",
        guidance: {
          handoff: {
            owner: "human",
            reason: "Chrome launched in another profile or its profile picker.",
            inspect: [
              {
                kind: "instruction",
                text: "Run slot presses to see the launch, then pick the profile in Chrome.",
              },
            ],
          },
        },
        independentObservable: "hyperflow.slot-focus:profile-launch-missed",
      }),
      storageSettingStation(identity),
    ],
    run: async (input, context) => {
      if (storageProblem !== undefined)
        return context.result(
          ...storageSettingResult(identity, storageProblem),
        );
      const startedRaw = Math.max(0, Math.round(clock()));
      const stopped = () => context.signal.aborted;
      const { record, onLegacy, found } = await openPress(
        folders,
        input.slot,
        context.diagnostics,
        identity,
      );
      let steps: readonly FocusStep[] = [];
      const recordOutcome = async (
        causeCode: string,
        message: string,
      ): Promise<void> => {
        record.result(causeCode, message);
        const startedAt = epochMillisecondsFrom(startedRaw);
        const duration = millisecondsFrom(
          Math.max(0, Math.round(clock() - startedRaw)),
        );
        if (startedAt.ok && duration.ok) {
          await recordPressUsage({
            folder: usageFolder,
            startedAt: startedAt.value,
            slot: input.slot,
            steps,
            durationMilliseconds: duration.value,
            causeCode,
            onFailure: (reason) =>
              context.diagnostics.record(
                "press.usage-failed",
                { reason },
                "warning",
              ),
          });
        }
      };
      if (!found.ok) {
        await recordOutcome(found.causeCode, found.message);
        return context.result(
          { commandIdentity: identity, causeCode: found.causeCode },
          { message: found.message, data: null, effects: nothingChanged },
        );
      }
      let unreadable: string | undefined;
      let frontmostName = "";
      let done: FocusStepsOutcome = { observed: false, succeeded: false };
      const outcome = await state.transaction(
        context.state,
        {
          command: identity,
          scope: { resources: [{ resource: "slot", key: input.slot }] },
          facts: { slot: input.slot },
          supersedeUnresolved: true,
        },
        async (transaction) => {
          const planned = await planSlot(
            found,
            windowSystem(
              (request) => context.programs.inspect(request),
              stopped,
              record,
            ),
            await readCycleMemory(memoryFolder, input.slot, onLegacy),
          );
          if (!planned.ok) {
            unreadable = planned.message;
            return;
          }
          steps = planned.steps;
          frontmostName = planned.frontmost;
          record.event("press.plan", {
            slot: input.slot,
            apps: [...found.slot.apps],
            frontmost: planned.frontmost,
            window: planned.window,
            modifiers: [...planned.modifiers],
            steps: steps.map((step) =>
              step.kind === "activate" || step.kind === "reopen"
                ? `${step.kind} ${step.app}`
                : step.kind,
            ),
          });
          await recordChromeSlotWindow(
            planned.frontmost,
            steps,
            found.map,
            {
              number: planned.windowNumber,
              bounds: planned.windowBounds,
              title: planned.window,
            },
            profileMemoryFolder,
            memoryFolder,
            record,
            onLegacy,
          );
          await transaction.record(
            "slot.focus",
            async (recorded) => {
              done = await runFocusSteps(
                steps,
                windowSystem(
                  (request) => context.programs.domain(recorded).start(request),
                  stopped,
                  record,
                ),
                record,
                {
                  folder: profileMemoryFolder,
                  slot: input.slot,
                  apps: found.slot.apps,
                  grouping: found.slot.grouping,
                  memoryFolder,
                  onLegacy,
                  snapshot: planned.snapshot,
                },
              );
              return { observed: done.observed, succeeded: done.succeeded };
            },
            (result) => Promise.resolve(result.observed),
          );
        },
      );
      if (outcome.kind !== "ran") {
        const causeCode =
          outcome.kind === "held-lock"
            ? "DOMAIN_HYPERFLOW_SLOT_HELD"
            : outcome.kind === "unresolved-case"
              ? "DOMAIN_HYPERFLOW_SLOT_UNRESOLVED"
              : "DOMAIN_HYPERFLOW_SLOT_UNAVAILABLE";
        const message = `Slot ${input.slot} was not pressed: ${outcome.kind}.`;
        await recordOutcome(causeCode, message);
        return context.result(
          { commandIdentity: identity, causeCode },
          { message, data: null, effects: nothingChanged },
        );
      }
      if (unreadable !== undefined) {
        await recordOutcome(
          "DOMAIN_HYPERFLOW_FRONTMOST_UNREADABLE",
          unreadable,
        );
        return context.result(
          {
            commandIdentity: identity,
            causeCode: "DOMAIN_HYPERFLOW_FRONTMOST_UNREADABLE",
          },
          { message: unreadable, data: null, effects: nothingChanged },
        );
      }
      if (outcome.proof.transactionState === "unchanged") {
        const message = `Nothing was done for slot ${input.slot}.`;
        await recordOutcome("DOMAIN_HYPERFLOW_SLOT_UNAVAILABLE", message);
        return context.result(
          {
            commandIdentity: identity,
            causeCode: "DOMAIN_HYPERFLOW_SLOT_UNAVAILABLE",
          },
          { message, data: null, effects: nothingChanged },
        );
      }
      if (outcome.proof.transactionState === "partially-completed") {
        const message = `Slot ${input.slot} stopped before its step started.`;
        await recordOutcome("DOMAIN_HYPERFLOW_SLOT_PARTIAL", message);
        return context.result(
          {
            commandIdentity: identity,
            causeCode: "DOMAIN_HYPERFLOW_SLOT_PARTIAL",
          },
          { message, data: null, transaction: outcome.proof },
        );
      }
      if (outcome.proof.transactionState !== "completed") {
        const message = `Slot ${input.slot} is not confirmed.`;
        await recordOutcome("DOMAIN_HYPERFLOW_SLOT_UNCONFIRMED", message);
        return context.result(
          {
            commandIdentity: identity,
            causeCode: "DOMAIN_HYPERFLOW_SLOT_UNCONFIRMED",
          },
          { message, data: null, transaction: outcome.proof },
        );
      }
      if (!done.succeeded) {
        const failed = pressProblem(done, input.slot, frontmostName);
        await recordOutcome(failed.causeCode, failed.message);
        return context.result(
          { commandIdentity: identity, causeCode: failed.causeCode },
          { message: failed.message, data: null, transaction: outcome.proof },
        );
      }
      const message = pressMessage(
        input.slot,
        done,
        steps,
        frontmostName,
        found.map.processNames,
      );
      await recordOutcome(succeededCompleted, message);
      return context.result(
        { commandIdentity: identity, causeCode: succeededCompleted },
        {
          message,
          data: { slot: input.slot, steps: steps.length },
          transaction: outcome.proof,
        },
      );
    },
  });
}
