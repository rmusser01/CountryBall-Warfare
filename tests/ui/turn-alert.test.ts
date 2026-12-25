import { describe, expect, it, vi } from 'vitest';
import { createTurnAlert } from '../../src/ui/turnAlert';

function setup(visibility: DocumentVisibilityState = 'hidden') {
  let onChange = () => {};
  const doc = {
    title: 'CountryBall Warfare 3D',
    visibilityState: visibility,
    addEventListener: (_type: string, fn: () => void) => void (onChange = fn),
  };
  const play = vi.fn();
  const update = createTurnAlert(doc, play);
  const show = () => {
    doc.visibilityState = 'visible';
    onChange();
  };
  return { doc, play, update, show };
}

describe('your-turn alert', () => {
  it('changes the title and plays once when your turn starts in a hidden tab', () => {
    const { doc, play, update } = setup();
    update(false);
    update(true);
    update(true);
    expect(doc.title).toBe('Your turn! · CountryBall Warfare 3D');
    expect(play).toHaveBeenCalledTimes(1);
  });

  it('stays quiet when you are looking, even if you hide the tab mid-turn', () => {
    const { doc, play, update } = setup('visible');
    update(true);
    doc.visibilityState = 'hidden';
    update(true);
    expect(doc.title).toBe('CountryBall Warfare 3D');
    expect(play).not.toHaveBeenCalled();
  });

  it('puts the title back when you return', () => {
    const { doc, update, show } = setup();
    update(true);
    show();
    expect(doc.title).toBe('CountryBall Warfare 3D');
  });

  it('puts the title back when the turn passes unseen, and alerts again next turn', () => {
    const { doc, play, update } = setup();
    update(true);
    update(false);
    expect(doc.title).toBe('CountryBall Warfare 3D');
    update(true);
    expect(play).toHaveBeenCalledTimes(2);
  });
});
