import { afterAll, expect, test } from "bun:test";
import fc from "fast-check";
import { slotMapFromText } from "../src/slot/rules.ts";
import { makeSlotFixture } from "./support/slot-fixture.ts";
import type { SlotFixture } from "./support/slot-fixture.ts";

const fixtures: SlotFixture[] = [];

afterAll(() => {
  for (const fixture of fixtures) fixture.dispose();
});

test("accepts grouping set to chrome-profiles on a Google Chrome slot", () => {
  const parsed = slotMapFromText(
    JSON.stringify({
      workspaces: {
        "3": { apps: ["Google Chrome"], grouping: "chrome-profiles" },
      },
    }),
  );
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) return;
  expect(parsed.value.slots.get("3")?.grouping).toBe("chrome-profiles");
});

test("accepts legacy profiles: true as chrome-profiles", () => {
  const parsed = slotMapFromText(
    JSON.stringify({
      workspaces: { "3": { apps: ["Google Chrome"], profiles: true } },
    }),
  );
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) return;
  expect(parsed.value.slots.get("3")?.grouping).toBe("chrome-profiles");
});

test("accepts agreeing profiles: true and grouping: chrome-profiles", () => {
  const parsed = slotMapFromText(
    JSON.stringify({
      workspaces: {
        "3": {
          apps: ["Google Chrome"],
          profiles: true,
          grouping: "chrome-profiles",
        },
      },
    }),
  );
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) return;
  expect(parsed.value.slots.get("3")?.grouping).toBe("chrome-profiles");
});

test("refuses an unknown grouping provider and names the grouping field", async () => {
  const config = JSON.stringify({
    workspaces: {
      "3": { apps: ["Google Chrome"], grouping: "unknown-provider" },
    },
  });
  const parsed = slotMapFromText(config);
  expect(parsed).toMatchObject({
    ok: false,
    path: "workspaces.3.grouping",
  });
  if (!parsed.ok) expect(parsed.reason).toContain("unknown-provider");

  const fixture = makeSlotFixture({ config });
  fixtures.push(fixture);
  const result = await fixture.run(["slot", "list"]);
  expect(result).toMatchObject({
    causeCode: "DOMAIN_HYPERFLOW_CONFIG_UNUSABLE",
  });
  expect(result.message).toContain("workspaces.3.grouping");
});

test("refuses a grouping provider on a multi-app slot and names the grouping field", async () => {
  const config = JSON.stringify({
    workspaces: {
      "3": {
        apps: ["Google Chrome", "Safari"],
        grouping: "chrome-profiles",
      },
    },
  });
  const parsed = slotMapFromText(config);
  expect(parsed).toMatchObject({
    ok: false,
    path: "workspaces.3.grouping",
  });

  const fixture = makeSlotFixture({ config });
  fixtures.push(fixture);
  const result = await fixture.run(["slot", "list"]);
  expect(result).toMatchObject({
    causeCode: "DOMAIN_HYPERFLOW_CONFIG_UNUSABLE",
  });
  expect(result.message).toContain("workspaces.3.grouping");
});

test("refuses profiles: false with grouping: chrome-profiles as conflicting", async () => {
  const config = JSON.stringify({
    workspaces: {
      "3": {
        apps: ["Google Chrome"],
        profiles: false,
        grouping: "chrome-profiles",
      },
    },
  });
  const parsed = slotMapFromText(config);
  expect(parsed.ok).toBe(false);
  if (!parsed.ok) {
    expect(parsed.path).toBe("workspaces.3.grouping");
    expect(parsed.reason).toContain("profiles");
  }

  const fixture = makeSlotFixture({ config });
  fixtures.push(fixture);
  const result = await fixture.run(["slot", "list"]);
  expect(result).toMatchObject({
    causeCode: "DOMAIN_HYPERFLOW_CONFIG_UNUSABLE",
  });
});

test("refuses profiles: true with a different grouping provider as conflicting", () => {
  const parsed = slotMapFromText(
    JSON.stringify({
      workspaces: {
        "4": {
          apps: ["Mail"],
          profiles: true,
          grouping: "mail-accounts",
        },
      },
    }),
    new Map([
      ["chrome-profiles", "Google Chrome"],
      ["mail-accounts", "Mail"],
    ]),
  );
  expect(parsed.ok).toBe(false);
  if (!parsed.ok) {
    expect(parsed.path).toBe("workspaces.4.grouping");
    expect(parsed.reason).toContain("profiles");
  }
});

test("refuses non-string grouping and non-boolean profiles with field paths", () => {
  const badGrouping = slotMapFromText(
    JSON.stringify({
      workspaces: { "3": { apps: ["Google Chrome"], grouping: 42 } },
    }),
  );
  expect(badGrouping).toMatchObject({
    ok: false,
    path: "workspaces.3.grouping",
  });

  const badProfiles = slotMapFromText(
    JSON.stringify({
      workspaces: { "3": { apps: ["Google Chrome"], profiles: "yes" } },
    }),
  );
  expect(badProfiles).toMatchObject({
    ok: false,
    path: "workspaces.3.profiles",
  });
});

test("property: any unknown provider name is refused at workspaces.<slot>.grouping", () => {
  fc.assert(
    fc.property(
      fc
        .string({ minLength: 1, maxLength: 24 })
        .filter((name) => name !== "chrome-profiles"),
      (provider) => {
        const parsed = slotMapFromText(
          JSON.stringify({
            workspaces: {
              "3": { apps: ["Google Chrome"], grouping: provider },
            },
          }),
        );
        expect(parsed).toMatchObject({
          ok: false,
          path: "workspaces.3.grouping",
        });
      },
    ),
    { numRuns: 50 },
  );
});

test("property: any multi-app slot with a known provider is refused at workspaces.<slot>.grouping", () => {
  const appName = fc
    .string({ minLength: 1, maxLength: 16 })
    .filter((name) => name.trim().length > 0);
  fc.assert(
    fc.property(fc.array(appName, { minLength: 2, maxLength: 5 }), (apps) => {
      const parsed = slotMapFromText(
        JSON.stringify({
          workspaces: { "3": { apps, grouping: "chrome-profiles" } },
        }),
      );
      expect(parsed).toMatchObject({
        ok: false,
        path: "workspaces.3.grouping",
      });
    }),
    { numRuns: 50 },
  );
});

test("refuses a grouping provider on the wrong app and names the grouping field", async () => {
  const config = JSON.stringify({
    workspaces: {
      "3": { apps: ["Safari"], grouping: "chrome-profiles" },
    },
  });
  const parsed = slotMapFromText(config);
  expect(parsed).toMatchObject({
    ok: false,
    path: "workspaces.3.grouping",
  });
  if (!parsed.ok) expect(parsed.reason).toContain("Google Chrome");

  const fixture = makeSlotFixture({ config });
  fixtures.push(fixture);
  const result = await fixture.run(["slot", "list"]);
  expect(result).toMatchObject({
    causeCode: "DOMAIN_HYPERFLOW_CONFIG_UNUSABLE",
  });
  expect(result.message).toContain("workspaces.3.grouping");
});

test("property: any single app other than Google Chrome with chrome-profiles is refused at workspaces.<slot>.grouping", () => {
  const otherApp = fc
    .string({ minLength: 1, maxLength: 24 })
    .filter((name) => name.trim().length > 0 && name !== "Google Chrome");
  fc.assert(
    fc.property(otherApp, (app) => {
      const parsed = slotMapFromText(
        JSON.stringify({
          workspaces: { "3": { apps: [app], grouping: "chrome-profiles" } },
        }),
      );
      expect(parsed).toMatchObject({
        ok: false,
        path: "workspaces.3.grouping",
      });
    }),
    { numRuns: 50 },
  );
});

test("refuses workspaces when it is an array instead of an object", async () => {
  const config = JSON.stringify({ workspaces: [] });
  const parsed = slotMapFromText(config);
  expect(parsed).toMatchObject({ ok: false, path: "workspaces" });

  const fixture = makeSlotFixture({ config });
  fixtures.push(fixture);
  const result = await fixture.run(["slot", "list"]);
  expect(result).toMatchObject({
    causeCode: "DOMAIN_HYPERFLOW_CONFIG_UNUSABLE",
  });
  expect(result.message).toContain("workspaces");
});

test("refuses invalid apps values at workspaces.<slot>.apps", () => {
  for (const apps of [undefined, "Safari", [], [42], ["   "]]) {
    const slot = apps === undefined ? {} : { apps };
    const parsed = slotMapFromText(
      JSON.stringify({ workspaces: { "1": slot } }),
    );
    expect(parsed).toMatchObject({ ok: false, path: "workspaces.1.apps" });
  }
});

test("refuses non-string description at workspaces.<slot>.description", async () => {
  const config = JSON.stringify({
    workspaces: { "1": { apps: ["Safari"], description: 42 } },
  });
  const parsed = slotMapFromText(config);
  expect(parsed).toMatchObject({
    ok: false,
    path: "workspaces.1.description",
  });

  const fixture = makeSlotFixture({ config });
  fixtures.push(fixture);
  const result = await fixture.run(["slot", "list"]);
  expect(result).toMatchObject({
    causeCode: "DOMAIN_HYPERFLOW_CONFIG_UNUSABLE",
  });
  expect(result.message).toContain("workspaces.1.description");
});

test("refuses invalid processNames object and entries with field paths", async () => {
  const badMap = slotMapFromText(
    JSON.stringify({
      workspaces: { "1": { apps: ["Safari"] } },
      processNames: [],
    }),
  );
  expect(badMap).toMatchObject({ ok: false, path: "processNames" });

  const badEntryConfig = JSON.stringify({
    workspaces: { "1": { apps: ["Safari"] } },
    processNames: { "Odd App": "" },
  });
  const badEntry = slotMapFromText(badEntryConfig);
  expect(badEntry).toMatchObject({
    ok: false,
    path: "processNames.Odd App",
  });

  const fixture = makeSlotFixture({ config: badEntryConfig });
  fixtures.push(fixture);
  const result = await fixture.run(["slot", "list"]);
  expect(result).toMatchObject({
    causeCode: "DOMAIN_HYPERFLOW_CONFIG_UNUSABLE",
  });
  expect(result.message).toContain("processNames.Odd App");
});

test("loads a complete user-shaped slot map with legacy profiles, grouping, descriptions and processNames", () => {
  const parsed = slotMapFromText(
    JSON.stringify({
      workspaces: {
        "1": { apps: ["Ghostty"], description: "Terminal" },
        "2": { apps: ["Visual Studio Code"], description: "Editor" },
        "3": {
          apps: ["Google Chrome"],
          profiles: true,
          description: "Browser",
        },
        "4": {
          apps: ["Google Chrome"],
          grouping: "chrome-profiles",
          description: "Browser Grouping",
        },
        "5": { apps: ["Mail", "Calendar"] },
      },
      processNames: { "Odd App": "oddapp" },
    }),
  );
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) return;
  expect(parsed.value.slots.size).toBe(5);
  expect(parsed.value.slots.get("3")?.grouping).toBe("chrome-profiles");
  expect(parsed.value.slots.get("4")?.grouping).toBe("chrome-profiles");
  expect(parsed.value.slots.get("5")?.description).toBe("5");
  expect(parsed.value.processNames.get("Odd App")).toBe("oddapp");
});
