import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACCESSORY_LABELS, buildCountryEditor } from '../../src/ui/CountryEditor';
import { ACCESSORY_IDS } from '../../src/net/CountryLibraryFormat';
import { GENERIC_QUIPS } from '../../src/sim/game/Roster';
import { assetUrl } from '../../src/net/TeamLibraryFormat';

class El {
  children: El[] = [];
  attributes: Record<string, string> = {};
  className = '';
  value = '';
  disabled = false;
  hidden = false;
  placeholder = '';
  textContent = '';
  src = '';
  files: unknown[] | null = null;
  private l: Record<string, Array<() => void>> = {};
  constructor(public tagName: string) {}
  appendChild(c: El): El {
    this.children.push(c);
    return c;
  }
  setAttribute(k: string, v: string): void {
    this.attributes[k] = v;
  }
  addEventListener(t: string, f: () => void): void {
    (this.l[t] ??= []).push(f);
  }
  fire(t: string): void {
    for (const f of this.l[t] ?? []) f();
  }
  click(): void {
    if (!this.disabled) this.fire('click');
  }
  all(): El[] {
    return [this as El, ...this.children.flatMap((c) => c.all())];
  }
}

const FLAG = 'f'.repeat(64) + '.png';
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  (globalThis as { document?: unknown }).document = { createElement: (t: string) => new El(t) };
});
afterEach(() => {
  delete (globalThis as { document?: unknown }).document;
});

function mk(over: Record<string, unknown> = {}) {
  const deps = {
    uploadPicture: vi.fn(async () => FLAG as string | null),
    save: vi.fn(async () => ({ ok: true as const, id: 'abc' })),
    onDone: vi.fn(),
    ...over,
  };
  const root = buildCountryEditor(deps as never) as unknown as El;
  const by = (label: string) => root.all().find((e) => e.attributes['aria-label'] === label)!;
  const upload = async () => {
    const f = by('Flag picture');
    f.files = [{}];
    f.fire('change');
    await flush();
  };
  const cls = (c: string) => root.all().find((e) => e.className === c || e.className.split(' ').includes(c))!;
  return { deps, root, by, upload, cls };
}

describe('country editor', () => {
  it('Save needs a name and an uploaded flag; thumbnail shows the asset', async () => {
    const { by, upload, cls, deps } = mk();
    expect(by('Save country').disabled).toBe(true);
    by('Country name').value = 'Nowhere';
    by('Country name').fire('input');
    expect(by('Save country').disabled).toBe(true);
    await upload();
    expect(deps.uploadPicture).toHaveBeenCalledTimes(1);
    expect(cls('country-flag-thumb').src).toBe(assetUrl(FLAG));
    expect(by('Save country').disabled).toBe(false);
    by('Country name').value = '  ';
    by('Country name').fire('input');
    expect(by('Save country').disabled).toBe(true);
  });

  it('a failed upload shows an error and keeps the fields', async () => {
    const { by, upload, cls } = mk({ uploadPicture: vi.fn(async () => null) });
    by('Country name').value = 'Keep';
    await upload();
    expect(cls('country-editor-status').textContent).toMatch(/failed/i);
    expect(by('Country name').value).toBe('Keep');
    expect(by('Save country').disabled).toBe(true);
  });

  it('lists 21 readable props and five labelled quip boxes with generic placeholders', () => {
    const { by, root } = mk();
    const opts = by('Prop').children;
    expect(opts.map((o) => o.value)).toEqual([...ACCESSORY_IDS]);
    expect(opts).toHaveLength(21);
    expect(opts.every((o) => o.textContent !== '' && o.textContent !== o.value)).toBe(true);
    expect(ACCESSORY_LABELS.tophat_monocle).toBe('Top hat & monocle');
    expect(ACCESSORY_LABELS.none).toBe('No prop');
    const cats = { Fire: 'fire', Hurt: 'hurt', Drown: 'drown', Victory: 'victory', Crate: 'crate' } as const;
    for (const [label, cat] of Object.entries(cats)) {
      expect(by(label).placeholder).toBe(GENERIC_QUIPS[cat].join('\n'));
    }
    expect(root.all().filter((e) => e.tagName === 'textarea')).toHaveLength(5);
  });

  it('saves a cleaned country; failure keeps fields and shows the error; cancel closes', async () => {
    const save = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, error: 'Nope' })
      .mockResolvedValueOnce({ ok: true, id: 'abc' });
    const { by, upload, cls, deps } = mk({ save });
    by('Country name').value = ' Nowhere ';
    by('Country name').fire('input');
    by('Prop').value = 'fez';
    by('Fire').value = ' Boom \n\n  Pow  \n';
    await upload();
    by('Save country').click();
    expect(cls('country-editor-status').textContent).toBe('Saving…');
    expect(by('Save country').disabled).toBe(true);
    await flush();
    expect(save).toHaveBeenCalledWith({ name: 'Nowhere', flag: FLAG, accessory: 'fez', quips: { fire: ['Boom', 'Pow'] } });
    expect(cls('country-editor-status').textContent).toBe('Nope');
    expect(by('Fire').value).toBe(' Boom \n\n  Pow  \n');
    expect(by('Save country').disabled).toBe(false);
    expect(deps.onDone).not.toHaveBeenCalled();
    by('Save country').click();
    await flush();
    expect(deps.onDone).toHaveBeenCalledWith('abc');
    by('Cancel new country').click();
    expect(deps.onDone).toHaveBeenLastCalledWith(null);
  });

  it('cancel during a pending save ignores the later save result', async () => {
    let resolve!: (v: { ok: true; id: string }) => void;
    const save = vi.fn(() => new Promise<{ ok: true; id: string }>((r) => (resolve = r)));
    const { by, upload, deps } = mk({ save });
    by('Country name').value = 'X';
    by('Country name').fire('input');
    await upload();
    by('Save country').click();
    by('Cancel new country').click();
    resolve({ ok: true, id: 'late' });
    await flush();
    expect(deps.onDone).toHaveBeenCalledTimes(1);
    expect(deps.onDone).toHaveBeenCalledWith(null);
  });

  describe('3D preview', () => {
    const fake = () => ({ element: new El('canvas'), update: vi.fn(), dispose: vi.fn() });

    it('mounts in .country-preview and updates on open, upload and prop change', async () => {
      const p = fake();
      const { by, upload, cls } = mk({ createPreview: () => p });
      expect(cls('country-preview').children).toContain(p.element);
      expect(p.update).toHaveBeenLastCalledWith({ accessory: 'none' });
      await upload();
      expect(p.update).toHaveBeenLastCalledWith({ flag: FLAG, accessory: 'none' });
      by('Prop').value = 'beret';
      by('Prop').fire('change');
      expect(p.update).toHaveBeenLastCalledWith({ flag: FLAG, accessory: 'beret' });
    });

    it('Save and Cancel each dispose exactly once', async () => {
      const a = fake();
      const m = mk({ createPreview: () => a });
      await m.upload();
      m.by('Country name').value = 'X';
      m.by('Country name').fire('input');
      m.by('Save country').click();
      await flush();
      expect(a.dispose).toHaveBeenCalledTimes(1);
      const b = fake();
      mk({ createPreview: () => b }).by('Cancel new country').click();
      expect(b.dispose).toHaveBeenCalledTimes(1);
    });

    it('without a preview there is no .country-preview and the thumbnail still works', async () => {
      for (const createPreview of [undefined, () => null]) {
        const { root, upload, cls } = mk({ createPreview });
        expect(root.all().some((e) => e.className === 'country-preview')).toBe(false);
        await upload();
        expect(cls('country-flag-thumb').src).toBe(assetUrl(FLAG));
      }
    });
  });
});
