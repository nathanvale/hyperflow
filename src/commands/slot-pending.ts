import { command, station } from "agent-cli-kernel";
import type { stateAddon } from "agent-cli-kernel/addons/state";
import {
  causes,
  noInput,
  nothingChanged,
  stationWords,
  storageSettingResult,
  storageSettingStation,
  succeededUnchanged,
} from "./causes.ts";
import type { StorageSettingOutcome } from "../storage/rules.ts";

const identity = "hyperflow.slot-pending" as const;

export function slotPending(
  state: ReturnType<typeof stateAddon>,
  storageProblem?: StorageSettingOutcome,
) {
  return command({
    identity,
    route: ["slot", "pending"],
    summary: "List the slot presses that never finished.",
    input: noInput,
    capabilities: {},
    stations: [
      station(causes, {
        ...stationWords,
        commandIdentity: identity,
        causeCode: succeededUnchanged,
        trigger: "The slot state was read.",
        repairAction: null,
        guidance: {
          next: {
            kind: "instruction",
            text: "Check each unfinished slot by hand before pressing it again.",
          },
        },
        independentObservable: "hyperflow.slot-pending:read",
      }),
      station(causes, {
        ...stationWords,
        commandIdentity: identity,
        causeCode: "DOMAIN_PRECONDITION_UNMET" satisfies keyof typeof causes,
        trigger: "The slot state cannot be read.",
        repairAction: "Read the message and repair the hyperflow state folder.",
        guidance: {
          next: {
            kind: "instruction",
            text: "Repair the state folder, then run this command again.",
          },
        },
        independentObservable: "hyperflow.slot-pending:unreadable",
      }),
      storageSettingStation(identity),
    ],
    run: async (_input, context) => {
      if (storageProblem !== undefined)
        return context.result(
          ...storageSettingResult(identity, storageProblem),
        );
      const report = state.report();
      if (!report.ok && report.reason !== "missing")
        return context.result(
          {
            commandIdentity: identity,
            causeCode:
              "DOMAIN_PRECONDITION_UNMET" satisfies keyof typeof causes,
          },
          {
            message: `The slot state is ${report.reason}.`,
            data: null,
            effects: nothingChanged,
          },
        );
      const unfinished = report.ok
        ? await Promise.all(
            report.unfinished.map(async (entry) => {
              const record = await state.history(entry.operationId);
              const key = record.ok
                ? record.history.scope.resources.find(
                    (item) => item.resource === "slot",
                  )?.keys[0]
                : undefined;
              return {
                operationId: entry.operationId,
                slot: key?.startsWith("key:") ? key.slice(4) : null,
                effects: entry.effects,
              };
            }),
          )
        : [];
      return context.result(
        { commandIdentity: identity, causeCode: succeededUnchanged },
        {
          message: `${String(unfinished.length)} unfinished slot presses.`,
          data: { unfinished },
          effects: nothingChanged,
        },
      );
    },
  });
}
