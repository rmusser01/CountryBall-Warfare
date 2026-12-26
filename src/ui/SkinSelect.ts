import { SKIN_IDS, SKINS, skinUnlocked, wearBallSkin, wearTeamSkin, type SkinId, type SkinProgress } from '../sim/game/Skins';

/**
 * A skin picker for one ball, or for the whole team when `ball` is left out. Locked skins are listed
 * with how to unlock them. `onPick` receives the team's whole skin list.
 */
export function buildSkinSelect(opts: {
  label: string;
  nations: string[];
  skins: SkinId[] | undefined;
  ball?: number;
  progress: SkinProgress;
  onPick: (skins: SkinId[]) => void;
}): HTMLSelectElement {
  const { nations, skins, ball, progress } = opts;
  const worn = (i: number): SkinId => skins?.[i] ?? 'classic';
  const first = worn(ball ?? 0);
  const current = ball !== undefined || nations.every((_, i) => worn(i) === first) ? first : '';

  const select = document.createElement('select');
  select.className = 'setup-select';
  select.setAttribute('aria-label', opts.label);
  const add = (value: string, text: string, disabled: boolean): void => {
    const opt = document.createElement('option');
    opt.value = value;
    opt.textContent = text;
    opt.disabled = disabled;
    select.appendChild(opt);
  };
  if (current === '') add('', 'Mixed', true);
  for (const id of SKIN_IDS) {
    const open =
      ball === undefined
        ? nations.some((n) => skinUnlocked(id, progress, n))
        : skinUnlocked(id, progress, nations[ball]);
    // A skin already worn (from a saved team) stays choosable.
    add(id, open ? SKINS[id].name : `${SKINS[id].name} (${SKINS[id].how})`, !open && id !== current);
  }
  select.value = current;
  select.addEventListener('change', () => {
    if (select.value === '') return;
    const skin = select.value as SkinId;
    opts.onPick(
      ball === undefined ? wearTeamSkin(nations, skins, skin, progress) : wearBallSkin(nations, skins, ball, skin),
    );
  });
  return select;
}
