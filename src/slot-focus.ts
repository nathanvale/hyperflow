import { changing, station } from "agent-cli-kernel";
import type { stateAddon } from "agent-cli-kernel/addons/state";
import { appController } from "./app-controller.ts";
import {
  causes,
  noInput,
  nothingChanged,
  slotArgument,
  stationWords,
  succeededCompleted,
} from "./causes.ts";
import { runProgramWith } from "./program-runner.ts";
import type { ProgramSetup } from "./program-runner.ts";
import type { SlotMapFolders } from "./slot-map-file.ts";
import { openPress, planSlot } from "./plan-slot.ts";
import type { WindowCycleOutcome } from "./app-controller.ts";
import { pressLine } from "./press-line.ts";
import type { FrontmostAfterPress } from "./press-line.ts";
import type { FocusStep } from "./rules.ts";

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
  programs: () => ProgramSetup,
  state: ReturnType<typeof stateAddon>,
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
    ],
    run: async (input, context) => {
      const stopped = () => context.signal.aborted;
      const { record, found } = await openPress(
        folders,
        input.slot,
        context.diagnostics,
        identity,
      );
      const answer: typeof context.result = (selected, facts) => {
        record.result(selected.causeCode, facts.message);
        return context.result(selected, facts);
      };
      if (!found.ok)
        return answer(
          { commandIdentity: identity, causeCode: found.causeCode },
          { message: found.message, data: null, effects: nothingChanged },
        );
      let unreadable: string | undefined;
      let steps: readonly FocusStep[] = [];
      let frontmostName = "";
      let cycle: WindowCycleOutcome | undefined;
      let front: FrontmostAfterPress | undefined;
      let succeeded = false;
      let failure: string | undefined;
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
            (request) => context.programs.inspect(request),
            programs,
            stopped,
            record,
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
              step.kind === "activate" ? `activate ${step.app}` : step.kind,
            ),
          });
          const ran = await transaction.record(
            "slot.focus",
            async (recorded) => {
              const controller = appController(
                runProgramWith(
                  (request) => context.programs.domain(recorded).start(request),
                  programs(),
                  stopped,
                  record,
                ),
              );
              for (const step of steps) {
                const stepOutcome = await controller.perform(step);
                if (stepOutcome.cycle !== undefined) {
                  cycle = stepOutcome.cycle;
                  record.event("press.cycle", {
                    app: cycle.app,
                    windows: cycle.windows,
                    raised: cycle.raised,
                    beforeWindow: cycle.before,
                    afterWindow: cycle.after,
                    windowChanged:
                      cycle.windows > 1 && cycle.before !== cycle.after,
                    modifiers: [...cycle.modifiers],
                  });
                }
                if (!stepOutcome.succeeded) {
                  failure = stepOutcome.failure;
                  return { observed: stepOutcome.observed, succeeded: false };
                }
              }
              if (cycle === undefined) {
                const reading = await controller.frontmostProcess();
                if (reading.readable)
                  front = { name: reading.name, window: reading.window };
              }
              return { observed: true, succeeded: true };
            },
            (result) => Promise.resolve(result.observed),
          );
          succeeded = ran.succeeded;
        },
      );
      if (outcome.kind !== "ran") {
        const causeCode =
          outcome.kind === "held-lock"
            ? "DOMAIN_HYPERFLOW_SLOT_HELD"
            : outcome.kind === "unresolved-case"
              ? "DOMAIN_HYPERFLOW_SLOT_UNRESOLVED"
              : "DOMAIN_HYPERFLOW_SLOT_UNAVAILABLE";
        return answer(
          { commandIdentity: identity, causeCode },
          {
            message: `Slot ${input.slot} was not pressed: ${outcome.kind}.`,
            data: null,
            effects: nothingChanged,
          },
        );
      }
      if (unreadable !== undefined)
        return answer(
          {
            commandIdentity: identity,
            causeCode: "DOMAIN_HYPERFLOW_FRONTMOST_UNREADABLE",
          },
          { message: unreadable, data: null, effects: nothingChanged },
        );
      if (outcome.proof.transactionState === "unchanged")
        return answer(
          {
            commandIdentity: identity,
            causeCode: "DOMAIN_HYPERFLOW_SLOT_UNAVAILABLE",
          },
          {
            message: `Nothing was done for slot ${input.slot}.`,
            data: null,
            effects: nothingChanged,
          },
        );
      if (outcome.proof.transactionState === "partially-completed")
        return answer(
          {
            commandIdentity: identity,
            causeCode: "DOMAIN_HYPERFLOW_SLOT_PARTIAL",
          },
          {
            message: `Slot ${input.slot} stopped before its step started.`,
            data: null,
            transaction: outcome.proof,
          },
        );
      if (outcome.proof.transactionState !== "completed")
        return answer(
          {
            commandIdentity: identity,
            causeCode: "DOMAIN_HYPERFLOW_SLOT_UNCONFIRMED",
          },
          {
            message: `Slot ${input.slot} is not confirmed.`,
            data: null,
            transaction: outcome.proof,
          },
        );
      if (!succeeded && cycle?.windows === 0)
        return answer(
          {
            commandIdentity: identity,
            causeCode: "DOMAIN_HYPERFLOW_APP_NO_WINDOWS",
          },
          {
            message: `${frontmostName} has no standard window to cycle.`,
            data: null,
            transaction: outcome.proof,
          },
        );
      if (!succeeded)
        return answer(
          {
            commandIdentity: identity,
            causeCode: "DOMAIN_HYPERFLOW_SLOT_NOT_FOCUSED",
          },
          {
            message: `A step for slot ${input.slot} failed: ${failure ?? "unknown"}.`,
            data: null,
            transaction: outcome.proof,
          },
        );
      return answer(
        { commandIdentity: identity, causeCode: succeededCompleted },
        {
          message: pressLine(
            input.slot,
            steps,
            frontmostName,
            cycle,
            front,
            found.map.processNames,
          ),
          data: { slot: input.slot, steps: steps.length },
          transaction: outcome.proof,
        },
      );
    },
  });
}
