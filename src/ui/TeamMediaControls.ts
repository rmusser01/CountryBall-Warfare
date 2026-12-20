import type { TeamConfig, TeamMedia } from '../sim/game/Types';
import { flagImg } from './teamMedia';

export interface TeamMediaDeps {
  canRecord: boolean;
  uploadPicture(file: File): Promise<string | null>;
  uploadClip(fileOrRecording: Blob): Promise<string | null>;
  record(): Promise<Blob | null>;
  onChange(): void;
}

/** Upload / record / remove controls for a team's flag, grave picture and win/lose clips. */
export function buildTeamMediaControls(team: TeamConfig, deps: TeamMediaDeps): HTMLElement {
  const root = document.createElement('div');
  root.className = 'team-media-controls';
  const status = document.createElement('div');
  status.className = 'team-media-status';
  const buttons: HTMLButtonElement[] = [];

  const setBusy = (busy: boolean, msg = ''): void => {
    for (const b of buttons) b.disabled = busy;
    status.textContent = msg;
  };
  /** Runs `job` with controls disabled; a thrown Error's message goes to the status line. */
  const run = async (msg: string, job: () => Promise<string | null>, field: keyof TeamMedia): Promise<void> => {
    setBusy(true, msg);
    try {
      const id = await job();
      setBusy(false);
      if (id) {
        (team.media ??= {})[field] = id;
        deps.onChange();
      }
    } catch (e) {
      setBusy(false, e instanceof Error ? e.message : 'Upload failed.');
    }
  };

  const btn = (label: string, aria: string, onClick: () => void): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn btn-sm';
    b.textContent = label;
    b.setAttribute('aria-label', `${aria} for ${team.name}`);
    b.addEventListener('click', onClick);
    buttons.push(b);
    return b;
  };
  const fileInput = (accept: string, onFile: (f: File) => void): HTMLInputElement => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.style.display = 'none';
    input.addEventListener('change', () => {
      const f = input.files?.[0];
      input.value = '';
      if (f) onFile(f);
    });
    return input;
  };
  const row = (label: string, ...kids: (HTMLElement | null)[]): void => {
    const r = document.createElement('div');
    r.className = 'team-media-row';
    const t = document.createElement('span');
    t.textContent = label;
    r.appendChild(t);
    for (const k of kids) if (k) r.appendChild(k);
    root.appendChild(r);
  };
  const remove = (aria: string, field: keyof TeamMedia): HTMLButtonElement =>
    btn('×', `Remove ${aria}`, () => {
      if (!team.media?.[field]) return;
      delete team.media[field];
      deps.onChange();
    });
  const upload = (
    label: string,
    aria: string,
    accept: string,
    go: (f: File) => void,
  ): HTMLElement[] => {
    const input = fileInput(accept, go);
    return [btn(label, aria, () => input.click()), input];
  };

  const picture = (label: string, aria: string, field: 'flag' | 'grave', ...lead: (HTMLElement | null)[]): void => {
    const [b, input] = upload(field === 'flag' ? 'Upload…' : 'Upload picture…', `Upload ${aria}`, 'image/*', (f) =>
      void run('Uploading…', () => deps.uploadPicture(f), field),
    );
    row(label, ...lead, b, input, remove(aria, field));
  };
  const clip = (label: string, kind: 'victory' | 'loser', word: string): void => {
    const aria = `${word} clip`;
    const send = (blob: Blob): Promise<string | null> => deps.uploadClip(blob);
    const [b, input] = upload('Upload…', `Upload ${aria}`, 'audio/*', (f) =>
      void run('Uploading…', () => send(f), kind),
    );
    const rec = deps.canRecord
      ? btn('● Rec', `Record ${aria}`, () =>
          void run('Recording…', async () => {
            const blob = await deps.record();
            if (!blob) return null;
            status.textContent = 'Uploading…';
            return send(blob);
          }, kind),
        )
      : null;
    row(label, b, input, rec, remove(aria, kind));
  };

  picture('Flag', 'flag picture', 'flag', flagImg(team.media?.flag, team.nations[0], 'team-media-thumb'));
  picture('Grave', 'grave picture', 'grave');
  clip('Win clip', 'victory', 'victory');
  clip('Lose clip', 'loser', 'loser');
  root.appendChild(status);
  return root;
}
