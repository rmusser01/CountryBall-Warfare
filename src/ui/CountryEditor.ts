import { MAX_QUIP_LEN, MAX_QUIPS_PER_CATEGORY, ACCESSORY_IDS } from '../net/CountryLibraryFormat';
import { assetUrl } from '../net/TeamLibraryFormat';
import { GENERIC_QUIPS, MAX_BALL_NAME_LEN } from '../sim/game/Roster';
import type { CountryPreview } from '../render/CountryPreview';
import type { AccessoryId, CustomCountry, QuipCategory } from '../sim/game/Types';

export const ACCESSORY_LABELS: Record<AccessoryId, string> = {
  none: 'No prop',
  plunger: 'Plunger',
  sunglasses: 'Sunglasses',
  tophat_monocle: 'Top hat & monocle',
  beret: 'Beret',
  pickelhaube: 'Spiked helmet',
  ushanka: 'Fur hat',
  headband: 'Headband',
  chefhat: 'Chef hat',
  coonskin: 'Coonskin cap',
  viking: 'Viking helmet',
  montera: 'Montera',
  sombrero: 'Sombrero',
  tulip_clogs: 'Tulips & clogs',
  army_knife: 'Army knife',
  laurel: 'Laurel wreath',
  fez: 'Fez',
  nemes: 'Pharaoh headdress',
  cricket_bat: 'Cricket bat',
  cork_hat: 'Cork hat',
  headset: 'Headset',
};

const QUIP_FIELDS: ReadonlyArray<{ cat: QuipCategory; label: string }> = [
  { cat: 'fire', label: 'Fire' },
  { cat: 'hurt', label: 'Hurt' },
  { cat: 'drown', label: 'Drown' },
  { cat: 'victory', label: 'Victory' },
  { cat: 'crate', label: 'Crate' },
];

export interface CountryEditorDeps {
  /** Resolves to the uploaded asset id, or null when the upload failed. */
  uploadPicture(file: File): Promise<string | null>;
  save(c: CustomCountry): Promise<{ ok: true; id: string } | { ok: false; error: string }>;
  onDone(savedId: string | null): void;
  /** Optional turning 3D ball; null (or absent) falls back to the flag thumbnail alone. */
  createPreview?: () => CountryPreview | null;
}

/** Inline form for making a custom country. Fields live in the DOM, so a kept element keeps its state. */
export function buildCountryEditor(deps: CountryEditorDeps): HTMLElement {
  const root = document.createElement('div');
  root.className = 'country-editor';
  let flag: string | null = null;
  let uploading = false;
  let saving = false;
  let closed = false;

  const status = document.createElement('div');
  status.className = 'country-editor-status';
  status.setAttribute('role', 'status');

  const field = (label: string, control: HTMLElement): void => {
    control.setAttribute('aria-label', label);
    const row = document.createElement('div');
    row.className = 'country-editor-row';
    const t = document.createElement('span');
    t.textContent = label;
    row.appendChild(t);
    row.appendChild(control);
    root.appendChild(row);
  };

  const name = document.createElement('input');
  name.type = 'text';
  name.className = 'setup-input';
  name.maxLength = MAX_BALL_NAME_LEN;
  field('Country name', name);

  const preview = deps.createPreview?.() ?? null;
  if (preview) {
    const box = document.createElement('div');
    box.className = 'country-preview';
    box.appendChild(preview.element);
    root.appendChild(box);
  }
  let previewDisposed = false;
  const finish = (): void => {
    closed = true;
    if (preview && !previewDisposed) {
      previewDisposed = true;
      preview.dispose();
    }
  };

  const thumb = document.createElement('img');
  thumb.className = 'country-flag-thumb';
  thumb.alt = 'Flag preview';
  thumb.hidden = true;
  const file = document.createElement('input');
  file.type = 'file';
  file.accept = 'image/png,image/jpeg,image/gif,image/webp';
  file.addEventListener('change', () => {
    const f = file.files?.[0];
    file.value = '';
    if (!f || uploading) return;
    uploading = true;
    status.textContent = 'Uploading flag…';
    sync();
    void (async () => {
      let id: string | null = null;
      let err = '';
      try {
        id = await deps.uploadPicture(f);
      } catch (e) {
        err = e instanceof Error ? e.message : '';
      }
      uploading = false;
      if (closed) return;
      if (id) {
        flag = id;
        preview?.update({ flag, accessory: prop.value as AccessoryId });
        thumb.src = assetUrl(id);
        thumb.hidden = false;
        status.textContent = '';
      } else {
        status.textContent = err || 'Flag upload failed. Try another picture.';
      }
      sync();
    })();
  });
  field('Flag picture', file);
  root.appendChild(thumb);

  const prop = document.createElement('select');
  prop.className = 'setup-select';
  for (const id of ACCESSORY_IDS) {
    const o = document.createElement('option');
    o.value = id;
    o.textContent = ACCESSORY_LABELS[id];
    prop.appendChild(o);
  }
  prop.value = ACCESSORY_IDS[0];
  field('Prop', prop);
  const refreshPreview = (): void => preview?.update({ ...(flag ? { flag } : {}), accessory: prop.value as AccessoryId });
  prop.addEventListener('change', refreshPreview);
  refreshPreview();

  const quipBoxes = QUIP_FIELDS.map(({ cat, label }) => {
    const ta = document.createElement('textarea');
    ta.className = 'setup-input';
    ta.rows = 3;
    ta.placeholder = GENERIC_QUIPS[cat].join('\n');
    field(label, ta);
    return { cat, ta };
  });

  const actions = document.createElement('div');
  actions.className = 'country-editor-actions';
  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'btn btn-sm';
  saveBtn.textContent = 'Save';
  saveBtn.setAttribute('aria-label', 'Save country');
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'btn btn-sm';
  cancel.textContent = 'Cancel';
  cancel.setAttribute('aria-label', 'Cancel new country');
  actions.appendChild(saveBtn);
  actions.appendChild(cancel);
  root.appendChild(actions);
  root.appendChild(status);

  const sync = (): void => {
    saveBtn.disabled = saving || uploading || !name.value.trim() || !flag;
  };
  name.addEventListener('input', sync);
  sync();

  saveBtn.addEventListener('click', () => {
    if (saveBtn.disabled || !flag) return;
    const quips: CustomCountry['quips'] = {};
    for (const { cat, ta } of quipBoxes) {
      const lines = ta.value
        .split('\n')
        .map((l) => l.trim().slice(0, MAX_QUIP_LEN))
        .filter(Boolean)
        .slice(0, MAX_QUIPS_PER_CATEGORY);
      if (lines.length) quips[cat] = lines;
    }
    saving = true;
    status.textContent = 'Saving…';
    sync();
    void (async () => {
      let r: Awaited<ReturnType<CountryEditorDeps['save']>>;
      try {
        r = await deps.save({ name: name.value.trim(), flag: flag!, accessory: prop.value as AccessoryId, quips });
      } catch (e) {
        r = { ok: false, error: e instanceof Error ? e.message : 'Save failed.' };
      }
      saving = false;
      if (closed) return; // cancelled while saving
      if (r.ok) {
        finish();
        deps.onDone(r.id);
        return;
      }
      status.textContent = r.error;
      sync();
    })();
  });
  cancel.addEventListener('click', () => {
    finish();
    deps.onDone(null);
  });
  return root;
}
