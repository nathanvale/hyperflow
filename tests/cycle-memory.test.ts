import { expect, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  readCycleMemory,
  recordCycleMemory,
} from "../src/shared/cycle-memory.ts";
import {
  readProfileCycleState,
  recordProfileCycleState,
} from "../src/profile-cycle/profile-cycle-state.ts";
import { testFolder } from "./support/test-folder.ts";

function folderWithReadOnlyFile(name: string) {
  const root = testFolder("hyperflow-state-");
  const folder = join(root, "state");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, name), "{}");
  chmodSync(join(folder, name), 0o400);
  return { root, folder };
}

function settled(folder: string, name: string) {
  return {
    files: readdirSync(folder),
    mode: (statSync(join(folder, name)).mode & 0o777).toString(8),
  };
}

test("recording cycle memory replaces the slot file whole, private, with no temporary file left", async () => {
  const { root, folder } = folderWithReadOnlyFile("2.json");
  try {
    await recordCycleMemory(folder, "2", "number:2648");
    expect({
      window: await readCycleMemory(folder, "2"),
      ...settled(folder, "2.json"),
    }).toEqual({ window: "number:2648", files: ["2.json"], mode: "600" });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("recording a profile cycle replaces the slot file whole, private, with no temporary file left", async () => {
  const { root, folder } = folderWithReadOnlyFile("3.json");
  try {
    await recordProfileCycleState(folder, "3", {
      profile: "Work",
      presses: 1,
      at: 1,
      landed: "1001",
    });
    expect({
      landed: (await readProfileCycleState(folder, "3"))?.landed,
      ...settled(folder, "3.json"),
    }).toEqual({ landed: "1001", files: ["3.json"], mode: "600" });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a failed recording leaves no temporary file behind", async () => {
  const root = testFolder("hyperflow-state-");
  const folder = join(root, "state");
  mkdirSync(join(folder, "2.json"), { recursive: true });
  try {
    const failed = await recordCycleMemory(folder, "2", "number:1").then(
      () => false,
      () => true,
    );
    expect({ failed, files: readdirSync(folder) }).toEqual({
      failed: true,
      files: ["2.json"],
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function memoryFolders() {
  const root = testFolder("hyperflow-state-");
  const location = {
    current: join(root, "current"),
    legacy: join(root, "legacy"),
  };
  mkdirSync(location.current, { recursive: true });
  mkdirSync(location.legacy, { recursive: true });
  return { root, location };
}

const windowMemory = (window: Uint8Array) =>
  new Uint8Array([
    ...new TextEncoder().encode('{"window":"'),
    ...window,
    ...new TextEncoder().encode('"}'),
  ]);

test("a memory file that is not valid UTF-8 reads as no memory, and the same file in UTF-8 reads its window", async () => {
  const { root, location } = memoryFolders();
  const file = join(location.current, "2.json");
  try {
    writeFileSync(file, windowMemory(new TextEncoder().encode("number:7")));
    const valid = await readCycleMemory(location, "2");
    writeFileSync(file, windowMemory(new Uint8Array([0x6e, 0xff])));
    expect({
      valid,
      notUtf8: await readCycleMemory(location, "2"),
    }).toEqual({ valid: "number:7", notUtf8: undefined });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a missing legacy memory file reads as no memory", async () => {
  const { root, location } = memoryFolders();
  try {
    expect(await readCycleMemory(location, "2")).toBeUndefined();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an unreadable legacy memory file reads as no memory, as an unreadable current one does", async () => {
  const { root, location } = memoryFolders();
  try {
    mkdirSync(join(location.legacy, "2.json"));
    mkdirSync(join(location.current, "3.json"));
    const unreadable = await Promise.allSettled([
      readCycleMemory(location, "2"),
      readCycleMemory(location, "3"),
    ]);
    expect(unreadable).toEqual([
      { status: "fulfilled", value: undefined },
      { status: "fulfilled", value: undefined },
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
