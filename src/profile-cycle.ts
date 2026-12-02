export type ProfileCycleState = {
  readonly profile: string | null;
  readonly presses: number;
  readonly at: number;
};

export type ChromeWindows = {
  readonly version: string | null;
  readonly titles: readonly string[];
  readonly minimised: readonly string[];
  readonly profiles: readonly string[] | null;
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
      readonly profile: string;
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

export function planProfileMove(
  windows: ChromeWindows,
  state: ProfileCycleState | undefined,
  now: number,
  gapMilliseconds: number,
): ProfileMove | undefined {
  const { titles } = windows;
  if (titles.length === 0) return undefined;
  const owners = titles.map(titleProfile);
  const move = (index: number, presses: number): ProfileMove => {
    const profile = owners[index] ?? null;
    return {
      kind: "raise",
      title: titles[index] ?? "",
      index,
      profile,
      windowsInProfile: owners.filter((owner) => owner === profile).length,
      state: { profile, presses, at: now },
    };
  };
  const current = owners[0] ?? null;
  const rearmost = owners.lastIndexOf(current);
  const fresh =
    state !== undefined &&
    state.profile === current &&
    now - state.at <= gapMilliseconds;
  const counted = fresh ? state.presses : 1;
  const windowsHere = owners.filter((owner) => owner === current).length;
  if (counted < windowsHere) return move(rearmost, counted + 1);
  const hidden = windows.minimised.map(titleProfile);
  const order = profileOrder([...owners, ...hidden], windows.profiles);
  const following = (order.indexOf(current) + 1) % order.length;
  const next = following < order.length ? order[following] : undefined;
  if (next === undefined || next === current) return move(rearmost, 1);
  const newest = owners.indexOf(next);
  if (newest >= 0) return move(newest, 1);
  if (next === null) return move(rearmost, 1);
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
