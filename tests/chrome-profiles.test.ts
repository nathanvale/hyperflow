import { afterAll, expect, test } from "bun:test";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeSlotFixture } from "./support/slot-fixture.ts";
import type { SlotFixture } from "./support/slot-fixture.ts";

const fixtures: SlotFixture[] = [];

afterAll(() => {
  for (const fixture of fixtures) fixture.dispose();
});

const suffix = " - Google Chrome – ";

function chromeWith(titles: string[], vanish?: string) {
  const fixture = makeSlotFixture({
    config: JSON.stringify({
      workspaces: { "3": { apps: ["Google Chrome"], profiles: true } },
    }),
    frontmost: "Google Chrome",
    chrome:
      vanish === undefined
        ? { version: "158.0", titles }
        : { version: "158.0", titles, vanish },
  });
  fixtures.push(fixture);
  return fixture;
}

function frontProfile(fixture: SlotFixture): string {
  const title = fixture.chromeTitles()[0] ?? "";
  const at = title.lastIndexOf(suffix);
  return at < 0 ? "(none)" : title.slice(at + suffix.length);
}

function recordText(fixture: SlotFixture): string {
  const folder = join(
    fixture.stateHome,
    "my-agent-dojo",
    "hyperflow",
    "diagnostics",
  );
  return readdirSync(folder)
    .filter((name) => name.endsWith(".jsonl"))
    .map((name) => readFileSync(join(folder, name), "utf8"))
    .join("\n");
}

async function pressTimes(fixture: SlotFixture, times: number) {
  const seen: string[] = [];
  for (let press = 0; press < times; press += 1) {
    expect(await fixture.run(["slot", "focus", "3"])).toMatchObject({
      causeCode: "SUCCESS_COMPLETED",
    });
    seen.push(frontProfile(fixture));
  }
  return seen;
}

test("presses visit every window of the current profile, then the next profile's", async () => {
  const fixture = chromeWith([
    `A${suffix}Work`,
    `B${suffix}Home`,
    `Fake${suffix}Home${suffix}Work`,
  ]);
  expect(await pressTimes(fixture, 4)).toEqual([
    "Work",
    "Home",
    "Work",
    "Work",
  ]);
});

test("the press line names the profile and its window count", async () => {
  const fixture = chromeWith([`A${suffix}Work`, `C${suffix}Work`]);
  await fixture.run(["slot", "focus", "3"]);
  expect(recordText(fixture)).toContain(
    `Slot 3: Chrome, Work (2 windows): C${suffix}Work`,
  );
});

test("when the Profiles menu cannot be read, only open windows are visited", async () => {
  const fixture = chromeWith([`A${suffix}Work`, `B${suffix}Work`]);
  expect(await pressTimes(fixture, 3)).toEqual(["Work", "Work", "Work"]);
  expect(fixture.log().filter((line) => line.startsWith("open"))).toEqual([]);
});

test("slow presses with long gaps still move on to the next profile", async () => {
  const fixture = chromeWith([
    `A${suffix}Work`,
    `B${suffix}Home`,
    `C${suffix}Work`,
  ]);
  const file = join(
    fixture.stateHome,
    "nathanvale",
    "hyperflow",
    "profile-cycle",
    "3.json",
  );
  const seen: string[] = [];
  for (let press = 0; press < 3; press += 1) {
    await fixture.run(["slot", "focus", "3"]);
    seen.push(frontProfile(fixture));
    const saved: unknown = JSON.parse(readFileSync(file, "utf8"));
    writeFileSync(file, JSON.stringify({ ...Object(saved), at: 0 }));
  }
  expect(seen).toEqual(["Work", "Home", "Work"]);
});

test("leaving Chrome and coming back restarts the cycle in the window in front", async () => {
  const fixture = chromeWith([
    `A${suffix}Work`,
    `B${suffix}Work`,
    `C${suffix}Home`,
  ]);
  await fixture.run(["slot", "focus", "3"]);
  fixture.setFrontmost("Ghostty");
  await fixture.run(["slot", "focus", "3"]);
  expect(recordText(fixture)).toContain('"move":"restart"');
  await fixture.run(["slot", "focus", "3"]);
  expect(frontProfile(fixture)).toBe("Work");
});

test("windows without a profile name are cycled as one group, last", async () => {
  const fixture = chromeWith([`A${suffix}Work`, "Incognito - Google Chrome"]);
  expect(await pressTimes(fixture, 2)).toEqual(["(none)", "Work"]);
  expect(recordText(fixture)).toContain(
    "Slot 3: Chrome, no profile (1 windows)",
  );
});

test("the press record holds the Chrome version", async () => {
  const fixture = chromeWith([`A${suffix}Work`]);
  await fixture.run(["slot", "focus", "3"]);
  expect(recordText(fixture)).toContain('"chromeVersion":"158.0"');
});

test("profiles on a slot that is not just Google Chrome is refused as a broken slot map", async () => {
  const fixture = makeSlotFixture({
    config: JSON.stringify({
      workspaces: { "2": { apps: ["Safari"], profiles: true } },
    }),
  });
  fixtures.push(fixture);
  expect(await fixture.run(["slot", "list"])).toMatchObject({
    causeCode: "DOMAIN_HYPERFLOW_CONFIG_UNUSABLE",
  });
});

test("a window that closes before the raise is skipped: the press picks again and raises another", async () => {
  const fixture = chromeWith(
    [`A${suffix}Work`, `B${suffix}Work`, `C${suffix}Work`],
    `C${suffix}Work`,
  );
  expect(await fixture.run(["slot", "focus", "3"])).toMatchObject({
    causeCode: "SUCCESS_COMPLETED",
  });
  expect(fixture.chromeTitles()[0]).toBe(`B${suffix}Work`);
  expect(
    fixture.log().filter((line) => line.startsWith("chrome raise")),
  ).toEqual([`chrome raise C${suffix}Work`, `chrome raise B${suffix}Work`]);
});

function chromeProfiles(profiles: string[], titles: string[]) {
  const fixture = makeSlotFixture({
    config: JSON.stringify({
      workspaces: { "3": { apps: ["Google Chrome"], profiles: true } },
    }),
    frontmost: "Google Chrome",
    chrome: { version: "158.0", titles, profiles },
  });
  fixtures.push(fixture);
  return fixture;
}

test("one window in each of two profiles: presses ping-pong between them", async () => {
  const fixture = chromeProfiles(
    ["Work", "Home"],
    [`A${suffix}Work`, `B${suffix}Home`],
  );
  expect(await pressTimes(fixture, 4)).toEqual([
    "Home",
    "Work",
    "Home",
    "Work",
  ]);
  expect(fixture.log().filter((line) => line.includes("open-profile"))).toEqual(
    [],
  );
});

test("one window in one profile and none in the other: opens the other, then goes back to the first window", async () => {
  const fixture = chromeProfiles(["Work", "Home"], [`A${suffix}Work`]);
  expect(await pressTimes(fixture, 3)).toEqual(["Home", "Work", "Home"]);
  expect(fixture.log().filter((line) => line.startsWith("chrome"))).toEqual([
    "chrome open-profile Home",
    `chrome raise A${suffix}Work`,
    `chrome raise New Tab${suffix}Home`,
  ]);
  expect(recordText(fixture)).toContain(
    `Slot 3: Chrome, Home (new window): New Tab${suffix}Home`,
  );
});

test("three windows in one profile and one in the other: all three, then the other", async () => {
  const fixture = chromeProfiles(
    ["Work", "Home"],
    [
      `A1${suffix}Work`,
      `B1${suffix}Home`,
      `A2${suffix}Work`,
      `A3${suffix}Work`,
    ],
  );
  expect(await pressTimes(fixture, 4)).toEqual([
    "Work",
    "Work",
    "Home",
    "Work",
  ]);
});

test("no Chrome window at all: the press reopens Chrome instead of failing", async () => {
  const fixture = makeSlotFixture({
    config: JSON.stringify({
      workspaces: { "3": { apps: ["Google Chrome"], profiles: true } },
    }),
    frontmost: "Google Chrome",
    noWindow: true,
    chrome: { version: "158.0", titles: [], profiles: ["Work", "Home"] },
  });
  fixtures.push(fixture);
  expect(await fixture.run(["slot", "focus", "3"])).toMatchObject({
    causeCode: "SUCCESS_COMPLETED",
  });
  expect(fixture.log()).toEqual(["open -a Google Chrome"]);
});

test("a profile whose windows are all minimised gets one restored, not a new window", async () => {
  const fixture = makeSlotFixture({
    config: JSON.stringify({
      workspaces: { "3": { apps: ["Google Chrome"], profiles: true } },
    }),
    frontmost: "Google Chrome",
    chrome: {
      version: "158.0",
      titles: [`A${suffix}Work`],
      minimised: [`Hidden${suffix}Home`],
      profiles: ["Work", "Home"],
    },
  });
  fixtures.push(fixture);
  expect(await pressTimes(fixture, 2)).toEqual(["Home", "Work"]);
  const chrome = fixture.log().filter((line) => line.startsWith("chrome"));
  expect(chrome).toEqual([
    `chrome restore Hidden${suffix}Home`,
    `chrome raise A${suffix}Work`,
  ]);
  expect(recordText(fixture)).toContain(
    `Slot 3: Chrome, Home (restored): Hidden${suffix}Home`,
  );
});

test("Chrome not in front but with windows is brought forward, and no window is opened", async () => {
  const fixture = makeSlotFixture({
    config: JSON.stringify({
      workspaces: { "3": { apps: ["Google Chrome"], profiles: true } },
    }),
    frontmost: "Ghostty",
    chrome: {
      version: "158.0",
      titles: [`A${suffix}Work`],
      profiles: ["Work", "Home"],
    },
  });
  fixtures.push(fixture);
  expect(await fixture.run(["slot", "focus", "3"])).toMatchObject({
    causeCode: "SUCCESS_COMPLETED",
  });
  expect(fixture.log()).toEqual([`chrome raise A${suffix}Work`]);
  expect(fixture.chromeTitles()).toEqual([`A${suffix}Work`]);
});

function chromeQuit(
  launchTitles: string[],
  lastProfile: string | null,
  profiles: string[] | null = ["Work", "Home"],
) {
  const fixture = makeSlotFixture({
    config: JSON.stringify({
      workspaces: { "3": { apps: ["Google Chrome"], profiles: true } },
    }),
    frontmost: "Ghostty",
    chrome: {
      version: "158.0",
      titles: [],
      ...(profiles === null ? {} : { profiles }),
      running: false,
      launchTitles,
    },
  });
  fixtures.push(fixture);
  if (lastProfile !== null) {
    const folder = join(fixture.stateHome, "hyperflow", "profile-cycle");
    Bun.spawnSync(["mkdir", "-p", folder]);
    writeFileSync(
      join(folder, "3.json"),
      JSON.stringify({ profile: lastProfile, presses: 1, at: 0 }),
    );
  }
  return fixture;
}

test("Chrome quit: the launch keeps the profile Chrome restored, because Chrome reopens in the profile you last used", async () => {
  const fixture = chromeQuit([`New Tab${suffix}Work`], "Home");
  expect(await fixture.run(["slot", "focus", "3"])).toMatchObject({
    causeCode: "SUCCESS_COMPLETED",
  });
  expect(frontProfile(fixture)).toBe("Work");
  expect(fixture.log().some((line) => line.includes("open-profile"))).toBe(
    false,
  );
  expect(recordText(fixture)).toContain('"action":"kept"');
});

test("Chrome quit: when Chrome's own launch restores the last profile, no menu click is made", async () => {
  const fixture = chromeQuit([`New Tab${suffix}Home`], "Home");
  await fixture.run(["slot", "focus", "3"]);
  expect(frontProfile(fixture)).toBe("Home");
  expect(fixture.log().some((line) => line.includes("open-profile"))).toBe(
    false,
  );
  expect(recordText(fixture)).toContain('"action":"kept"');
});

test("Chrome quit into its profile picker with no remembered profile: the launch uses the first profile in the menu", async () => {
  const fixture = chromeQuit(["Who's using Chrome?"], null);
  await fixture.run(["slot", "focus", "3"]);
  expect(frontProfile(fixture)).toBe("Work");
  expect(fixture.log()).toContain("chrome open-profile Work");
});

test("Chrome quit and launching into its profile picker: the last profile's window is opened in front", async () => {
  const fixture = chromeQuit(["Who's using Chrome?"], "Home");
  expect(await fixture.run(["slot", "focus", "3"])).toMatchObject({
    causeCode: "SUCCESS_COMPLETED",
  });
  expect(frontProfile(fixture)).toBe("Home");
});

test("Chrome quit, profile picker shown and no Profiles menu: the press fails with its own cause", async () => {
  const fixture = chromeQuit(["Who's using Chrome?"], "Home", null);
  expect(await fixture.run(["slot", "focus", "3"])).toMatchObject({
    exitCode: 3,
    causeCode: "DOMAIN_HYPERFLOW_PROFILE_LAUNCH_MISSED",
  });
  expect(recordText(fixture)).toContain('"action":"missed"');
});

function chromeAcrossSpaces(
  titles: string[],
  noWindowSeen: boolean,
  known: Record<string, string> = {},
) {
  const fixture = makeSlotFixture({
    config: JSON.stringify({
      workspaces: { "3": { apps: ["Google Chrome"], profiles: true } },
    }),
    frontmost: "Google Chrome",
    noWindow: noWindowSeen,
    chrome: {
      version: "158.0",
      titles,
      profiles: ["Monash", "Home"],
    },
  });
  fixtures.push(fixture);
  if (Object.keys(known).length > 0) {
    const folder = join(fixture.stateHome, "hyperflow", "profile-cycle");
    Bun.spawnSync(["mkdir", "-p", folder]);
    writeFileSync(
      join(folder, "3.json"),
      JSON.stringify({
        profile: null,
        presses: 1,
        at: 0,
        windowProfiles: known,
      }),
    );
  }
  return fixture;
}

test("Chrome in front on a full-screen Space: the press toggles windows and never reopens or opens one", async () => {
  const fixture = chromeAcrossSpaces(
    [`@Full${suffix}Monash`, `Normal${suffix}Home`],
    true,
  );
  expect(await fixture.run(["slot", "plan", "3"])).toMatchObject({
    data: { steps: ["cycle-profiles"] },
  });
  const fronts: string[] = [];
  for (let press = 0; press < 3; press += 1) {
    expect(await fixture.run(["slot", "focus", "3"])).toMatchObject({
      causeCode: "SUCCESS_COMPLETED",
    });
    fronts.push(fixture.chromeTitles()[0] ?? "");
  }
  expect(fronts).toEqual([
    `Normal${suffix}Home`,
    `@Full${suffix}Monash`,
    `Normal${suffix}Home`,
  ]);
  expect(
    fixture
      .log()
      .some((line) => line.includes("open-profile") || line.startsWith("open")),
  ).toBe(false);
  expect(recordText(fixture)).toContain('"windowsOnOtherSpaces":1');
});

test("a full-screen window on another Space is reached from a normal window", async () => {
  const fixture = chromeAcrossSpaces(
    [`Normal${suffix}Home`, `@Full${suffix}Monash`],
    false,
  );
  await fixture.run(["slot", "focus", "3"]);
  expect(fixture.chromeTitles()[0]).toBe(`@Full${suffix}Monash`);
  expect(fixture.log().some((line) => line.includes("open-profile"))).toBe(
    false,
  );
});

test("a window seen before keeps its profile while it is on another Space", async () => {
  const fixture = chromeAcrossSpaces(
    [`Normal${suffix}Home`, `@Full${suffix}Monash`],
    false,
    { [`@Full${suffix}Monash`]: "Monash" },
  );
  await fixture.run(["slot", "focus", "3"]);
  expect(recordText(fixture)).toContain("Slot 3: Chrome, Monash (1 windows)");
});

test("two windows with the same bounds and different profiles are not guessed: their profiles stay unknown", async () => {
  const fixture = makeSlotFixture({
    config: JSON.stringify({
      workspaces: { "3": { apps: ["Google Chrome"], profiles: true } },
    }),
    frontmost: "Google Chrome",
    chrome: {
      version: "158.0",
      titles: [`Same${suffix}Monash`, `Same${suffix}Home`],
      profiles: ["Monash", "Home"],
      sameBounds: true,
    },
  });
  fixtures.push(fixture);
  await fixture.run(["slot", "focus", "3"]);
  const text = recordText(fixture);
  expect(text).toContain('"ambiguousWindows":2');
  const saved: unknown = JSON.parse(
    readFileSync(
      join(
        fixture.stateHome,
        "nathanvale",
        "hyperflow",
        "profile-cycle",
        "3.json",
      ),
      "utf8",
    ),
  );
  expect(saved).toMatchObject({ windowProfiles: {} });
  expect(fixture.log().some((line) => line.includes("open-profile"))).toBe(
    false,
  );
});

test("same bounds but a distinct active tab title still learns each profile", async () => {
  const fixture = makeSlotFixture({
    config: JSON.stringify({
      workspaces: { "3": { apps: ["Google Chrome"], profiles: true } },
    }),
    frontmost: "Google Chrome",
    chrome: {
      version: "158.0",
      titles: [`Mail${suffix}Monash`, `Docs${suffix}Home`],
      profiles: ["Monash", "Home"],
      sameBounds: true,
    },
  });
  fixtures.push(fixture);
  await fixture.run(["slot", "focus", "3"]);
  expect(recordText(fixture)).toContain('"ambiguousWindows":0');
  expect(frontProfile(fixture)).toBe("Home");
});
