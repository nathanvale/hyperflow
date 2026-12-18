import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import fc from "fast-check";
import { type BuildReading, findingsFor } from "../scripts/app-verify-rules.ts";
import { verifyBuilds } from "../scripts/app-verify.ts";
import { bundleFileText, trueProgramPath } from "./support/app-bundle.ts";
import { testFolder } from "./support/test-folder.ts";

const appleEvents = "com.apple.security.automation.apple-events";
const developerRequirement =
  'designated => identifier "com.nathanvale.hyperflow" and anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] /* exists */ and certificate leaf[field.1.2.840.113635.100.6.1.13] /* exists */ and certificate leaf[subject.OU] = "ABCDE12345"';
const developerSignature = [
  "Executable=/Applications/HyperFlow.app/Contents/MacOS/HyperFlow",
  "Identifier=com.nathanvale.hyperflow",
  "CodeDirectory v=20500 size=889 flags=0x10000(runtime) hashes=17+7 location=embedded",
  "Signature size=9054",
  "Authority=Developer ID Application: Example (ABCDE12345)",
  "Timestamp=18 Dec 2026 at 10:00:00 am",
  "TeamIdentifier=ABCDE12345",
  "Runtime Version=27.3.0",
].join("\n");

function developerBuild(app: string): BuildReading {
  return {
    app,
    strict: { passed: true },
    signature: developerSignature,
    requirement: `# ${developerRequirement}\n`,
    entitlements: { [appleEvents]: true },
    usage: {
      read: true,
      text: "HyperFlow brings your Chrome profile windows forward.",
    },
  };
}

const first = developerBuild("/builds/first/HyperFlow.app");
const second = developerBuild("/builds/second/HyperFlow.app");

describe("findingsFor", () => {
  test("two Developer ID builds with one requirement and every flag pass", () => {
    expect(findingsFor({ scope: "full", first, second })).toEqual([]);
  });

  test.each([
    [
      "strict verify refused",
      { strict: { passed: false, output: "a sealed resource is missing\n" } },
      "/builds/first/HyperFlow.app: codesign --verify --strict refused the bundle: a sealed resource is missing. Repair: delete /builds/first, then run bun run app:verify again.",
    ],
    [
      "no hardened runtime",
      {
        signature: developerSignature.replace(
          "flags=0x10000(runtime)",
          "flags=0x0(none)",
        ),
      },
      "/builds/first/HyperFlow.app: the signature has no hardened runtime (CodeDirectory flags 0x0). Repair: sign with --options runtime, as app/build-app.sh does, then run bun run app:verify again.",
    ],
    [
      "no secure timestamp",
      {
        signature: developerSignature.replace(
          "Timestamp=18 Dec 2026 at 10:00:00 am",
          "Signed Time=18 Dec 2026 at 10:00:00 am",
        ),
      },
      "/builds/first/HyperFlow.app: the signature has no secure timestamp. Repair: set HYPERFLOW_SIGNING_IDENTITY to your Developer ID Application identity, so app/build-app.sh signs with --timestamp, then run bun run app:verify again.",
    ],
    [
      "the Apple Events entitlement set to false",
      { entitlements: { [appleEvents]: false } },
      `/builds/first/HyperFlow.app: the entitlement ${appleEvents} is missing or not true. Repair: set it to true in app/AppShell/HyperFlow.entitlements, then run bun run app:verify again.`,
    ],
    [
      "no entitlements at all",
      { entitlements: {} },
      `/builds/first/HyperFlow.app: the entitlement ${appleEvents} is missing or not true. Repair: set it to true in app/AppShell/HyperFlow.entitlements, then run bun run app:verify again.`,
    ],
    [
      "entitlements that are not a dictionary",
      { entitlements: [appleEvents] },
      "/builds/first/HyperFlow.app: the signed entitlements are not a dictionary. Repair: make app/AppShell/HyperFlow.entitlements a property list dictionary, then run bun run app:verify again.",
    ],
    [
      "no usage string",
      { usage: { read: false, reason: "No value at that key path" } },
      "/builds/first/HyperFlow.app: Info.plist has no NSAppleEventsUsageDescription text (No value at that key path). Repair: add it to app/AppShell/Info.plist, then run bun run app:verify again.",
    ],
    [
      "a blank usage string",
      { usage: { read: true, text: "  " } },
      "/builds/first/HyperFlow.app: Info.plist has no NSAppleEventsUsageDescription text. Repair: add it to app/AppShell/Info.plist, then run bun run app:verify again.",
    ],
    [
      "a cdhash requirement",
      { requirement: '# designated => cdhash H"3646341c452a6125"\n' },
      '/builds/first/HyperFlow.app: the designated requirement is a cdhash (cdhash H"3646341c452a6125"), so every rebuild loses the Accessibility and Automation grants. Repair: set HYPERFLOW_SIGNING_IDENTITY to your Developer ID Application identity, then run bun run app:verify again.',
    ],
    [
      "no requirement line",
      { requirement: "" },
      "/builds/first/HyperFlow.app: codesign printed no designated requirement. Repair: sign the bundle, as app/build-app.sh does, then run bun run app:verify again.",
    ],
    [
      "no CodeDirectory flags",
      {
        signature: developerSignature.replace(
          "CodeDirectory v=20500 size=889 flags=0x10000(runtime) hashes=17+7 location=embedded",
          "",
        ),
      },
      "/builds/first/HyperFlow.app: codesign printed no CodeDirectory flags. Repair: sign the bundle, as app/build-app.sh does, then run bun run app:verify again.",
    ],
  ] as const)("refuses %s, naming it alone", (_case, change, finding) => {
    expect(
      findingsFor({ scope: "full", first: { ...first, ...change }, second }),
    ).toEqual([finding]);
  });

  test("refuses two builds whose requirements differ, naming both", () => {
    const other = developerRequirement.replace("ABCDE12345", "ZZZZZ99999");
    expect(
      findingsFor({
        scope: "full",
        first,
        second: { ...second, requirement: `# ${other}\n` },
      }),
    ).toEqual([
      `/builds/first/HyperFlow.app and /builds/second/HyperFlow.app: the designated requirements differ, so a rebuild loses the grants. First: identifier "com.nathanvale.hyperflow" and anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] /* exists */ and certificate leaf[field.1.2.840.113635.100.6.1.13] /* exists */ and certificate leaf[subject.OU] = "ABCDE12345". Second: ${other.replace("designated => ", "")}. Repair: sign both builds with one identity and one bundle identifier, then run bun run app:verify again.`,
    ]);
  });

  test("refuses a cdhash requirement on the second build alone, without calling the two builds different", () => {
    expect(
      findingsFor({
        scope: "full",
        first,
        second: {
          ...second,
          requirement: '# designated => cdhash H"7e04892177ad0b8b"\n',
        },
      }),
    ).toEqual([
      '/builds/second/HyperFlow.app: the designated requirement is a cdhash (cdhash H"7e04892177ad0b8b"), so every rebuild loses the Accessibility and Automation grants. Repair: set HYPERFLOW_SIGNING_IDENTITY to your Developer ID Application identity, then run bun run app:verify again.',
    ]);
  });

  test("names every entitlement beyond Apple Events, and only those", () => {
    const extraKey = fc
      .string({ minLength: 1 })
      .filter((key) => key !== appleEvents && key !== "__proto__");
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.tuple(extraKey, fc.boolean()), {
          minLength: 1,
          maxLength: 5,
          selector: ([key]) => key,
        }),
        fc.boolean(),
        (extraEntries, appleEventsHeld) => {
          const extras = extraEntries.map(([key]) => key);
          const held: readonly (readonly [string, boolean])[] = [
            ...(appleEventsHeld ? [[appleEvents, true] as const] : []),
            ...extraEntries,
          ];
          const entitlements = Object.fromEntries(held);
          const found = findingsFor({
            scope: "build-only",
            only: { ...first, entitlements },
          });
          const expected = [
            ...(appleEventsHeld
              ? []
              : [
                  `/builds/first/HyperFlow.app: the entitlement ${appleEvents} is missing or not true. Repair: set it to true in app/AppShell/HyperFlow.entitlements, then run bun run app:verify again.`,
                ]),
            ...extras.map(
              (key) =>
                `/builds/first/HyperFlow.app: the entitlement ${key} is signed in, but the app may hold only ${appleEvents}. Repair: remove ${key} from app/AppShell/HyperFlow.entitlements, then run bun run app:verify again.`,
            ),
          ];
          expect([...found].sort()).toEqual(expected.sort());
        },
      ),
    );
  });

  test("refuses every cdhash requirement, however it continues", () => {
    fc.assert(
      fc.property(fc.string(), fc.boolean(), (rest, commented) => {
        const requirement = `${commented ? "# " : ""}designated => cdhash${rest}`;
        const found = findingsFor({
          scope: "full",
          first: { ...first, requirement },
          second: { ...second, requirement },
        });
        expect(found).toHaveLength(2);
        for (const line of found)
          expect(line).toContain("the designated requirement is a cdhash");
      }),
    );
  });

  test("the build-only scope passes an ad hoc build and still refuses App Sandbox", () => {
    const adHoc: BuildReading = {
      ...first,
      signature:
        "CodeDirectory v=20500 size=889 flags=0x10002(adhoc,runtime) hashes=17+7 location=embedded\nSignature=adhoc\n",
      requirement: '# designated => cdhash H"3646341c452a6125"\n',
    };
    expect(findingsFor({ scope: "build-only", only: adHoc })).toEqual([]);
    expect(
      findingsFor({
        scope: "build-only",
        only: {
          ...adHoc,
          entitlements: {
            [appleEvents]: true,
            "com.apple.security.app-sandbox": true,
          },
        },
      }),
    ).toEqual([
      `/builds/first/HyperFlow.app: the entitlement com.apple.security.app-sandbox is signed in, but the app may hold only ${appleEvents}. Repair: remove com.apple.security.app-sandbox from app/AppShell/HyperFlow.entitlements, then run bun run app:verify again.`,
    ]);
  });
});

const onMac = process.platform === "darwin";

describe.skipIf(!onMac)("verifyBuilds reads real codesign output", () => {
  let root: string;
  let trueProgram: string;
  beforeAll(() => {
    trueProgram = trueProgramPath();
    root = testFolder("hav-");
  });
  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  function entitlementsFile(name: string, keys: readonly string[]): string {
    const path = join(root, `${name}.entitlements`);
    writeFileSync(
      path,
      bundleFileText(keys.map((key) => `<key>${key}</key><true/>`).join("")),
    );
    return path;
  }

  async function signedBundle(
    name: string,
    sign: readonly string[] | "unsigned",
  ): Promise<string> {
    const app = join(root, name, "Tiny.app");
    mkdirSync(join(app, "Contents", "MacOS"), { recursive: true });
    const executable = join(app, "Contents", "MacOS", "Tiny");
    if (sign === "unsigned") writeFileSync(executable, "#!/bin/sh\n");
    else copyFileSync(trueProgram, executable);
    chmodSync(executable, 0o755);
    writeFileSync(
      join(app, "Contents", "Info.plist"),
      bundleFileText(
        "<key>CFBundleExecutable</key><string>Tiny</string><key>CFBundleIdentifier</key><string>com.example.tiny</string><key>NSAppleEventsUsageDescription</key><string>Tiny sends Apple Events.</string>",
      ),
    );
    if (sign === "unsigned") return app;
    const signed = Bun.spawn(
      ["codesign", "--force", ...sign, "--sign", "-", app],
      { env: { ...process.env }, stdout: "pipe", stderr: "pipe" },
    );
    const [stderr, exitCode] = await Promise.all([
      new Response(signed.stderr).text(),
      signed.exited,
    ]);
    if (exitCode !== 0) throw new Error(`codesign failed: ${stderr}`);
    return app;
  }

  const asBuilt = (entitlements: string) => [
    "--options",
    "runtime",
    "--timestamp=none",
    "--entitlements",
    entitlements,
  ];

  test("an ad hoc bundle signed with the hardened runtime and exactly Apple Events passes the build-only part", async () => {
    const app = await signedBundle(
      "as-built",
      asBuilt(entitlementsFile("as-built", [appleEvents])),
    );
    expect(await verifyBuilds({ scope: "build-only", only: app })).toEqual([]);
  });

  test("the full check refuses two ad hoc builds for their cdhash requirement and missing timestamp only", async () => {
    const entitlements = entitlementsFile("full", [appleEvents]);
    const one = await signedBundle("full-one", asBuilt(entitlements));
    const two = await signedBundle("full-two", asBuilt(entitlements));
    const found = await verifyBuilds({
      scope: "full",
      first: one,
      second: two,
    });
    expect(
      found.map((line) =>
        line
          .replace(one, "<one>")
          .replace(two, "<two>")
          .replace(/\(cdhash .*?\)/, "(cdhash …)"),
      ),
    ).toEqual([
      "<one>: the signature has no secure timestamp. Repair: set HYPERFLOW_SIGNING_IDENTITY to your Developer ID Application identity, so app/build-app.sh signs with --timestamp, then run bun run app:verify again.",
      "<one>: the designated requirement is a cdhash (cdhash …), so every rebuild loses the Accessibility and Automation grants. Repair: set HYPERFLOW_SIGNING_IDENTITY to your Developer ID Application identity, then run bun run app:verify again.",
      "<two>: the signature has no secure timestamp. Repair: set HYPERFLOW_SIGNING_IDENTITY to your Developer ID Application identity, so app/build-app.sh signs with --timestamp, then run bun run app:verify again.",
      "<two>: the designated requirement is a cdhash (cdhash …), so every rebuild loses the Accessibility and Automation grants. Repair: set HYPERFLOW_SIGNING_IDENTITY to your Developer ID Application identity, then run bun run app:verify again.",
    ]);
  });

  test("a signed App Sandbox entitlement is red, naming it", async () => {
    const app = await signedBundle(
      "sandboxed",
      asBuilt(
        entitlementsFile("sandboxed", [
          appleEvents,
          "com.apple.security.app-sandbox",
        ]),
      ),
    );
    expect(await verifyBuilds({ scope: "build-only", only: app })).toEqual([
      `${app}: the entitlement com.apple.security.app-sandbox is signed in, but the app may hold only ${appleEvents}. Repair: remove com.apple.security.app-sandbox from app/AppShell/HyperFlow.entitlements, then run bun run app:verify again.`,
    ]);
  });

  test("a bundle signed without the hardened runtime is red, naming it", async () => {
    const app = await signedBundle("no-runtime", [
      "--timestamp=none",
      "--entitlements",
      entitlementsFile("no-runtime", [appleEvents]),
    ]);
    expect(await verifyBuilds({ scope: "build-only", only: app })).toEqual([
      `${app}: the signature has no hardened runtime (CodeDirectory flags 0x2). Repair: sign with --options runtime, as app/build-app.sh does, then run bun run app:verify again.`,
    ]);
  });

  test("an unsigned bundle is refused with one finding that names codesign's answer", async () => {
    const app = await signedBundle("unsigned", "unsigned");
    const found = await verifyBuilds({ scope: "build-only", only: app });
    expect(found).toHaveLength(1);
    expect(found[0]).toStartWith(
      `${app}: codesign could not read the signature: `,
    );
    expect(found[0]).toContain("code object is not signed at all");
    expect(found[0]).toEndWith(
      `Repair: delete ${dirname(app)}, then run bun run app:verify again.`,
    );
  });
});
