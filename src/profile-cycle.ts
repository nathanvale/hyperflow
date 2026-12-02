export type ProfileCycleState = {
  readonly profile: string | null;
  readonly presses: number;
  readonly at: number;
};

export type ChromeWindows = {
  readonly version: string | null;
  readonly profiles: readonly string[] | null;
  readonly titles: readonly string[];
};

export type ProfileMove =
  | {
      readonly kind: "raise";
      readonly title: string;
      readonly index: number;
      readonly profile: string | null;
      readonly windowsInProfile: number;
      readonly memory: ProfileCycleState;
    }
  | {
      readonly kind: "open-profile";
      readonly profile: string;
      readonly memory: ProfileCycleState;
    }
  | { readonly kind: "unreadable"; readonly reason: string };

const titleSuffix = " - Google Chrome – ";

function profileOfTitle(title: string): string | null {
  const at = title.lastIndexOf(titleSuffix);
  if (at < 0) return null;
  const profile = title.slice(at + titleSuffix.length).trim();
  return profile.length > 0 ? profile : null;
}

function raise(
  titles: readonly string[],
  index: number,
  profile: string | null,
  windowsInProfile: number,
  memory: ProfileCycleState,
): ProfileMove {
  return {
    kind: "raise",
    title: titles[index] ?? "",
    index,
    profile,
    windowsInProfile,
    memory,
  };
}

type Owners =
  | { readonly ok: true; readonly owners: readonly (string | null)[] }
  | { readonly ok: false; readonly reason: string };

function ownersOf(windows: ChromeWindows): Owners {
  const { profiles, titles } = windows;
  if (profiles === null)
    return { ok: false, reason: "Chrome's Profiles menu was not found" };
  const only = profiles.length === 1 ? (profiles[0] ?? null) : null;
  const owners = titles.map((title) => profileOfTitle(title) ?? only);
  const unnamed = owners.every((owner) => owner === null);
  if (profiles.length > 1 && titles.length > 0 && unnamed)
    return { ok: false, reason: "no Chrome window title names its profile" };
  return { ok: true, owners };
}

function nextProfile(
  profiles: readonly string[],
  owners: readonly (string | null)[],
  titles: readonly string[],
  current: string | null,
  now: number,
): ProfileMove | undefined {
  const order: (string | null)[] = [...profiles];
  if (owners.includes(null)) order.push(null);
  const start = Math.max(0, order.indexOf(current));
  for (let step = 1; step < order.length; step += 1) {
    const next = order[(start + step) % order.length] ?? null;
    const newest = owners.indexOf(next);
    const count = owners.filter((owner) => owner === next).length;
    const memory = { profile: next, presses: 1, at: now };
    if (newest >= 0) return raise(titles, newest, next, count, memory);
    if (next !== null) return { kind: "open-profile", profile: next, memory };
  }
  return undefined;
}

export function planProfileMove(
  windows: ChromeWindows,
  memory: ProfileCycleState | undefined,
  now: number,
  gapMilliseconds: number,
): ProfileMove {
  const read = ownersOf(windows);
  if (!read.ok) return { kind: "unreadable", reason: read.reason };
  const { owners } = read;
  const { titles } = windows;
  const profiles = windows.profiles ?? [];
  const first = profiles[0];
  if (titles.length === 0)
    return first === undefined
      ? { kind: "unreadable", reason: "Chrome lists no profile" }
      : {
          kind: "open-profile",
          profile: first,
          memory: { profile: first, presses: 1, at: now },
        };
  const current = owners[0] ?? null;
  const mine = owners.flatMap((owner, index) =>
    owner === current ? [index] : [],
  );
  const fresh =
    memory !== undefined &&
    memory.profile === current &&
    now - memory.at <= gapMilliseconds;
  const counted = fresh ? memory.presses : 1;
  const rearmost = mine[mine.length - 1] ?? 0;
  const stay = (presses: number) =>
    raise(titles, rearmost, current, mine.length, {
      profile: current,
      presses,
      at: now,
    });
  if (counted < mine.length) return stay(counted + 1);
  return nextProfile(profiles, owners, titles, current, now) ?? stay(1);
}
