import { cycleMemoryChanged } from "../slot/rules.ts";
export type LastChromeWindow = {
  readonly number: string | null;
  readonly bounds: string | null;
  readonly title: string | null;
};

export type ProfileCycleState = {
  readonly profile: string | null;
  readonly presses: number;
  readonly at: number;
  readonly visited?: readonly string[];
  readonly landed?: string;
  readonly windowProfiles?: Readonly<Record<string, string>>;
};

export type ChromeWindow = {
  readonly id: string;
  readonly title: string;
  readonly minimised: boolean;
  readonly seenTitle: string | null;
  readonly ambiguous: boolean;
  readonly bounds?: string;
};

export type ChromeWindows = {
  readonly version: string | null;
  readonly titles: readonly string[];
  readonly ids: readonly string[];
  readonly minimised: readonly string[];
  readonly minimisedIds: readonly string[];
  readonly profiles: readonly string[] | null;
  readonly otherSpaces: number;
  readonly unknownProfile: number;
  readonly ambiguous: number;
};

export type ProfileMove =
  | {
      readonly kind: "raise";
      readonly title: string;
      readonly index: number;
      readonly profile: string | null;
      readonly windowsInProfile: number;
      readonly state: ProfileCycleState;
    }
  | {
      readonly kind: "restore";
      readonly title: string;
      readonly index: number;
      readonly profile: string | null;
      readonly state: ProfileCycleState;
    }
  | {
      readonly kind: "open-profile";
      readonly profile: string;
      readonly state: ProfileCycleState;
    };

const titleSuffix = " - Google Chrome – ";

export function titleProfile(title: string): string | null {
  const at = title.lastIndexOf(titleSuffix);
  if (at < 0) return null;
  const profile = title.slice(at + titleSuffix.length).trim();
  return profile.length > 0 ? profile : null;
}

function labelled(title: string, profile: string | undefined): string {
  return profile === undefined || titleProfile(title) !== null
    ? title
    : `${title}${titleSuffix}${profile}`;
}

export function chromeWindowsFrom(
  version: string | null,
  profiles: readonly string[] | null,
  entries: readonly ChromeWindow[],
  known: Readonly<Record<string, string>>,
): { readonly windows: ChromeWindows; readonly known: Record<string, string> } {
  const learned: Record<string, string> = { ...known };
  for (const entry of entries) {
    const profile =
      entry.seenTitle === null ? null : titleProfile(entry.seenTitle);
    if (profile !== null) learned[entry.id] = profile;
  }
  const titleOf = (entry: ChromeWindow) =>
    labelled(entry.seenTitle ?? entry.title, learned[entry.id]);
  const showing = entries.filter((entry) => !entry.minimised);
  const hidden = entries.filter((entry) => entry.minimised);
  return {
    windows: {
      version,
      profiles,
      titles: showing.map(titleOf),
      ids: showing.map((entry) => entry.id),
      minimised: hidden.map(titleOf),
      minimisedIds: hidden.map((entry) => entry.id),
      otherSpaces: showing.filter(
        (entry) => entry.seenTitle === null && !entry.ambiguous,
      ).length,
      ambiguous: showing.filter((entry) => entry.ambiguous).length,
      unknownProfile: showing.filter(
        (entry) => entry.seenTitle === null && learned[entry.id] === undefined,
      ).length,
    },
    known: learned,
  };
}

function byName(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function profileOrder(
  owners: readonly (string | null)[],
  profiles: readonly string[] | null,
): (string | null)[] {
  const seen = owners.filter((owner) => owner !== null);
  const listed = profiles ?? [];
  const unlisted = [...new Set(seen)]
    .filter((owner) => !listed.includes(owner))
    .sort(byName);
  const order: (string | null)[] = [...listed, ...unlisted];
  return owners.includes(null) ? [...order, null] : order;
}

function restoreWhenAllMinimised(
  windows: ChromeWindows,
  state: ProfileCycleState | undefined,
  now: number,
): ProfileMove | undefined {
  const hidden = windows.minimised.map(titleProfile);
  const remembered = hidden.indexOf(state?.profile ?? null);
  const index = remembered >= 0 ? remembered : 0;
  const title = windows.minimised[index];
  if (title === undefined) return undefined;
  const profile = hidden[index] ?? null;
  return {
    kind: "restore",
    title,
    index,
    profile,
    state: { profile, presses: 1, at: now },
  };
}

function visitedIn(
  state: ProfileCycleState | undefined,
  profile: string | null,
): readonly string[] {
  return state !== undefined && state.profile === profile
    ? (state.visited ?? [])
    : [];
}

function otherSpaceTarget(
  ids: readonly string[],
  owners: readonly (string | null)[],
  state: ProfileCycleState | undefined,
): number {
  const landed = state?.landed === undefined ? -1 : ids.indexOf(state.landed);
  if (landed >= 0) return landed;
  const remembered =
    state?.profile === undefined || state.profile === null
      ? -1
      : owners.indexOf(state.profile);
  return remembered >= 0 ? remembered : 0;
}

export function planProfileMove(
  windows: ChromeWindows,
  state: ProfileCycleState | undefined,
  now: number,
): ProfileMove | undefined {
  const { titles } = windows;
  if (titles.length === 0) return restoreWhenAllMinimised(windows, state, now);
  const owners = titles.map(titleProfile);
  const { ids } = windows;
  const move = (index: number, visited: readonly string[]): ProfileMove => {
    const profile = owners[index] ?? null;
    return {
      kind: "raise",
      title: titles[index] ?? "",
      index,
      profile,
      windowsInProfile: owners.filter((owner) => owner === profile).length,
      state: { profile, presses: visited.length, at: now, visited },
    };
  };
  const fresh = (index: number) => move(index, [ids[index] ?? ""]);
  if (windows.otherSpaces === titles.length)
    return fresh(otherSpaceTarget(ids, owners, state));
  const current = owners[0] ?? null;
  const front = ids[0] ?? "";
  const cycled = visitedIn(state, current);
  if (cycleMemoryChanged(state?.landed, front))
    return move(0, [...cycled.filter((id) => id !== front), front]);
  const rearmost = owners.lastIndexOf(current);
  const visited = new Set([...cycled, front]);
  const unseen = owners.findLastIndex(
    (owner, index) => owner === current && !visited.has(ids[index] ?? ""),
  );
  if (unseen >= 0) return move(unseen, [...visited, ids[unseen] ?? ""]);
  const hidden = windows.minimised.map(titleProfile);
  const order = profileOrder([...owners, ...hidden], windows.profiles);
  const start = order.indexOf(current);
  const reachable = (profile: string | null) =>
    owners.includes(profile) ||
    hidden.includes(profile) ||
    windows.unknownProfile === 0;
  const next = order
    .slice(start + 1)
    .concat(order.slice(0, start + 1))
    .find((profile) => reachable(profile));
  if (next === undefined || next === current) return fresh(rearmost);
  const newest = owners.indexOf(next);
  if (newest >= 0) return fresh(newest);
  if (next === null) return fresh(rearmost);
  const arrived = { profile: next, presses: 1, at: now };
  const restorable = hidden.indexOf(next);
  return restorable >= 0
    ? {
        kind: "restore",
        title: windows.minimised[restorable] ?? "",
        index: restorable,
        profile: next,
        state: arrived,
      }
    : { kind: "open-profile", profile: next, state: arrived };
}
