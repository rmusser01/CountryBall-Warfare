import type { LibraryItem } from '../net/LibraryApi';
import type { SavedTeam } from '../net/TeamLibraryFormat';
import { flagImg } from './teamMedia';

/** Pick list of saved teams. Delete (two clicks) only appears when `onDelete` is given. */
export function buildTeamLibraryMenu(opts: {
  items: LibraryItem<SavedTeam>[];
  onPick(id: string): void;
  onDelete?(id: string): Promise<unknown>;
}): HTMLElement {
  const menu = document.createElement('div');
  menu.className = 'team-library-menu';
  if (opts.items.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'team-library-empty';
    empty.textContent = 'No saved teams yet.';
    menu.appendChild(empty);
  }
  for (const it of opts.items) {
    const t = it.data;
    const row = document.createElement('div');
    row.className = 'team-library-row';

    const pick = document.createElement('button');
    pick.type = 'button';
    pick.className = 'btn btn-sm team-library-pick';
    pick.setAttribute('aria-label', `Load team ${t.name}`);
    const flag = flagImg(t.media.flag, t.nations[0], 'roster-chip-flag');
    if (flag) pick.appendChild(flag);
    const text = document.createElement('span');
    text.textContent = `${t.name} · by ${it.savedBy} · ${t.nations.length} ${t.nations.length === 1 ? 'ball' : 'balls'}`;
    pick.appendChild(text);
    pick.addEventListener('click', () => opts.onPick(it.id));
    row.appendChild(pick);

    if (opts.onDelete) {
      const onDelete = opts.onDelete;
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'btn btn-sm team-library-delete';
      del.textContent = '×';
      del.setAttribute('aria-label', `Delete saved team ${t.name}`);
      let armTimer: ReturnType<typeof setTimeout> | null = null;
      const reset = (): void => {
        armTimer = null;
        del.textContent = '×';
        del.setAttribute('aria-label', `Delete saved team ${t.name}`);
        del.disabled = false;
      };
      del.addEventListener('click', () => {
        if (armTimer === null) {
          del.textContent = 'Delete?';
          del.setAttribute('aria-label', `Confirm delete saved team ${t.name}`);
          armTimer = setTimeout(reset, 3000);
          return;
        }
        clearTimeout(armTimer);
        del.disabled = true;
        void onDelete(it.id)
          .catch(() => undefined)
          .finally(reset);
      });
      row.appendChild(del);
    }
    menu.appendChild(row);
  }
  return menu;
}
