/** Ball skins and what earns each one. Looks only: nothing here changes how a match plays. */

export const SKIN_IDS = ['classic', 'camo', 'warpaint', 'frost', 'tiger', 'midnight', 'golden'] as const;
export type SkinId = (typeof SKIN_IDS)[number];

export function isSkinId(v: unknown): v is SkinId {
  return (SKIN_IDS as readonly unknown[]).includes(v);
}

export interface SkinProgress {
  played: number;
  won: number;
  damage: number;
  /** Countries you have won a match with. */
  wonWith: string[];
}

export const NO_PROGRESS: Readonly<SkinProgress> = { played: 0, won: 0, damage: 0, wonWith: [] };

interface SkinDef {
  name: string;
  /** How to unlock it, shown beside a locked skin. */
  how: string;
  unlocked: (p: SkinProgress, nationId: string) => boolean;
}

export const SKINS: Record<SkinId, SkinDef> = {
  classic: { name: 'Classic', how: '', unlocked: () => true },
  camo: { name: 'Camo', how: 'finish 1 match', unlocked: (p) => p.played >= 1 },
  warpaint: { name: 'War Paint', how: 'deal 500 damage in total', unlocked: (p) => p.damage >= 500 },
  frost: { name: 'Frost', how: 'win 1 match', unlocked: (p) => p.won >= 1 },
  tiger: { name: 'Tiger', how: 'finish 10 matches', unlocked: (p) => p.played >= 10 },
  midnight: { name: 'Midnight', how: 'win 5 matches', unlocked: (p) => p.won >= 5 },
  golden: { name: 'Golden', how: 'win with this country', unlocked: (p, nation) => p.wonWith.includes(nation) },
};

export function skinUnlocked(skin: SkinId, p: SkinProgress, nationId: string): boolean {
  return SKINS[skin].unlocked(p, nationId);
}

export function recordMatch(
  p: SkinProgress,
  m: { won: boolean; damage: number; nations: string[] },
): SkinProgress {
  return {
    played: p.played + 1,
    won: p.won + (m.won ? 1 : 0),
    damage: p.damage + Math.round(m.damage),
    wonWith: m.won ? [...new Set([...p.wonWith, ...m.nations])] : p.wonWith,
  };
}

/** A picked list from outside: unknown entries become classic, trailing classics drop. */
export function cleanSkins(raw: unknown, max = Infinity): SkinId[] {
  if (!Array.isArray(raw)) return [];
  const skins = raw.slice(0, max).map((s): SkinId => (isSkinId(s) ? s : 'classic'));
  while (skins.length > 0 && skins[skins.length - 1] === 'classic') skins.pop();
  return skins;
}

/** A team's list with one ball's skin changed. */
export function wearBallSkin(nations: string[], current: SkinId[] | undefined, ball: number, skin: SkinId): SkinId[] {
  return cleanSkins(nations.map((_, i) => (i === ball ? skin : current?.[i])));
}

/** A team's list with `skin` on every ball that has unlocked it; the others keep what they wear. */
export function wearTeamSkin(nations: string[], current: SkinId[] | undefined, skin: SkinId, p: SkinProgress): SkinId[] {
  return cleanSkins(nations.map((n, i) => (skinUnlocked(skin, p, n) ? skin : current?.[i])));
}
