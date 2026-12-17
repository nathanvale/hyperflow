import { dirname } from "node:path";

const appleEvents = "com.apple.security.automation.apple-events";
const hardenedRuntimeFlag = 0x1_00_00;
const again = "then run bun run app:verify again.";
const developerIdentity =
  "set HYPERFLOW_SIGNING_IDENTITY to your Developer ID Application identity";

export type BuildReading = {
  readonly app: string;
  readonly strict:
    | { readonly passed: true }
    | { readonly passed: false; readonly output: string };
  readonly signature: string;
  readonly requirement: string;
  readonly entitlements: unknown;
  readonly usage:
    | { readonly read: true; readonly text: string }
    | { readonly read: false; readonly reason: string };
};

type Builds =
  | {
      readonly scope: "full";
      readonly first: BuildReading;
      readonly second: BuildReading;
    }
  | { readonly scope: "build-only"; readonly only: BuildReading };

type Requirement =
  | { readonly kind: "missing" }
  | { readonly kind: "cdhash"; readonly text: string }
  | { readonly kind: "stable"; readonly text: string };

function signatureFields(signature: string): ReadonlyMap<string, string> {
  const fields = new Map<string, string>();
  for (const line of signature.split("\n")) {
    const equals = line.indexOf("=");
    if (equals > 0) fields.set(line.slice(0, equals), line.slice(equals + 1));
  }
  return fields;
}

function codeDirectoryFlags(signature: string): number | undefined {
  const codeDirectory = signature
    .split("\n")
    .find((line) => line.startsWith("CodeDirectory "));
  const flags = codeDirectory?.match(/\bflags=0x([0-9a-fA-F]+)\b/)?.[1];
  return flags === undefined ? undefined : Number.parseInt(flags, 16);
}

function designatedRequirement(output: string): Requirement {
  for (const line of output.split("\n")) {
    const text = line.match(/^(?:# )?designated => (.+)$/)?.[1];
    if (text === undefined) continue;
    return text.startsWith("cdhash")
      ? { kind: "cdhash", text }
      : { kind: "stable", text };
  }
  return { kind: "missing" };
}

function isDictionary(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function entitlementFindings(entitlements: unknown): string[] {
  if (!isDictionary(entitlements))
    return [
      `the signed entitlements are not a dictionary. Repair: make app/AppShell/HyperFlow.entitlements a property list dictionary, ${again}`,
    ];
  const missing =
    entitlements[appleEvents] === true
      ? []
      : [
          `the entitlement ${appleEvents} is missing or not true. Repair: set it to true in app/AppShell/HyperFlow.entitlements, ${again}`,
        ];
  const extras = Object.keys(entitlements)
    .filter((key) => key !== appleEvents)
    .map(
      (key) =>
        `the entitlement ${key} is signed in, but the app may hold only ${appleEvents}. Repair: remove ${key} from app/AppShell/HyperFlow.entitlements, ${again}`,
    );
  return [...missing, ...extras];
}

function runtimeFindings(signature: string): string[] {
  const flags = codeDirectoryFlags(signature);
  if (flags === undefined)
    return [
      `codesign printed no CodeDirectory flags. Repair: sign the bundle, as app/build-app.sh does, ${again}`,
    ];
  if ((flags & hardenedRuntimeFlag) !== 0) return [];
  return [
    `the signature has no hardened runtime (CodeDirectory flags 0x${flags.toString(16)}). Repair: sign with --options runtime, as app/build-app.sh does, ${again}`,
  ];
}

function usageFindings(usage: BuildReading["usage"]): string[] {
  const repair = `Repair: add it to app/AppShell/Info.plist, ${again}`;
  if (!usage.read)
    return [
      `Info.plist has no NSAppleEventsUsageDescription text (${usage.reason}). ${repair}`,
    ];
  return usage.text.trim() === ""
    ? [`Info.plist has no NSAppleEventsUsageDescription text. ${repair}`]
    : [];
}

function anyIdentityFindings(build: BuildReading): string[] {
  const strict = build.strict.passed
    ? []
    : [
        `codesign --verify --strict refused the bundle: ${build.strict.output.trim()}. Repair: delete ${dirname(build.app)}, ${again}`,
      ];
  const usage = usageFindings(build.usage);
  return [
    ...strict,
    ...runtimeFindings(build.signature),
    ...entitlementFindings(build.entitlements),
    ...usage,
  ];
}

function requirementFindings(requirement: Requirement): string[] {
  switch (requirement.kind) {
    case "stable":
      return [];
    case "cdhash":
      return [
        `the designated requirement is a cdhash (${requirement.text}), so every rebuild loses the Accessibility and Automation grants. Repair: ${developerIdentity}, ${again}`,
      ];
    case "missing":
      return [
        `codesign printed no designated requirement. Repair: sign the bundle, as app/build-app.sh does, ${again}`,
      ];
    default: {
      const unhandled: never = requirement;
      return unhandled;
    }
  }
}

function developerIdFindings(build: BuildReading): string[] {
  const timestamp = signatureFields(build.signature).has("Timestamp")
    ? []
    : [
        `the signature has no secure timestamp. Repair: ${developerIdentity}, so app/build-app.sh signs with --timestamp, ${again}`,
      ];
  return [
    ...timestamp,
    ...requirementFindings(designatedRequirement(build.requirement)),
  ];
}

function sameRequirementFindings(
  first: BuildReading,
  second: BuildReading,
): string[] {
  const one = designatedRequirement(first.requirement);
  const two = designatedRequirement(second.requirement);
  if (one.kind !== "stable" || two.kind !== "stable" || one.text === two.text)
    return [];
  return [
    `${first.app} and ${second.app}: the designated requirements differ, so a rebuild loses the grants. First: ${one.text}. Second: ${two.text}. Repair: sign both builds with one identity and one bundle identifier, ${again}`,
  ];
}

function located(
  build: BuildReading,
  findings: readonly string[],
): readonly string[] {
  return findings.map((finding) => `${build.app}: ${finding}`);
}

export function findingsFor(builds: Builds): readonly string[] {
  switch (builds.scope) {
    case "build-only":
      return located(builds.only, anyIdentityFindings(builds.only));
    case "full":
      return [
        ...[builds.first, builds.second].flatMap((build) =>
          located(build, [
            ...anyIdentityFindings(build),
            ...developerIdFindings(build),
          ]),
        ),
        ...sameRequirementFindings(builds.first, builds.second),
      ];
    default: {
      const unhandled: never = builds;
      return unhandled;
    }
  }
}
