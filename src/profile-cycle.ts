export type ProfileCycleState = {
  readonly profile: string | null;
  readonly presses: number;
  readonly at: number;
};

export type ChromeWindows = {
  readonly version: string | null;
  readonly titles: readonly string[];
};

export type ProfileMove = {
  readonly title: string;
  readonly index: number;
  readonly profile: string | null;
  readonly windowsInProfile: number;
  readonly state: ProfileCycleState;
};

const titleSuffix = " - Google Chrome – ";

function profileOfTitle(title: string): string | null {
  const at = title.lastIndexOf(titleSuffix);
  if (at < 0) return null;
  const profile = title.slice(at + titleSuffix.length).trim();
  return profile.length > 0 ? profile : null;
}

function profileOrder(owners: readonly (string | null)[]): (string | null)[] {
  const named = [...new Set(owners.filter((owner) => owner !== null))].sort(
    (a, b) => (a < b ? -1 : a > b ? 1 : 0),
  );
  return owners.includes(null) ? [...named, null] : named;
}

export function planProfileMove(
  windows: ChromeWindows,
  state: ProfileCycleState | undefined,
  now: number,
  gapMilliseconds: number,
): ProfileMove | undefined {
  const { titles } = windows;
  if (titles.length === 0) return undefined;
  const owners = titles.map(profileOfTitle);
  const move = (index: number, presses: number): ProfileMove => {
    const profile = owners[index] ?? null;
    return {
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
  const order = profileOrder(owners);
  const following = (order.indexOf(current) + 1) % order.length;
  const next = following < order.length ? order[following] : undefined;
  return next === undefined || next === current
    ? move(rearmost, 1)
    : move(owners.indexOf(next), 1);
}
