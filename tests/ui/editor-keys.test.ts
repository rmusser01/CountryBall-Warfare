import { describe, it, expect } from 'vitest';
import { EDITOR_TOOL_KEYS, editorControlsHint, editorControlsHintShort, editorKeyAction } from '../../src/ui/editorKeys';

describe('editorKeyAction', () => {
  it('maps Digit1..9 and Digit0 to all 10 tools (including Fort tools)', () => {
    for (let i = 0; i < 9; i++) {
      expect(editorKeyAction(`Digit${i + 1}`)).toEqual({ kind: 'tool', tool: EDITOR_TOOL_KEYS[i] });
    }
    expect(editorKeyAction('Digit0')).toEqual({ kind: 'tool', tool: 'fort_bridge' });
  });
  it('maps B to the Box tool and names it in the hints', () => {
    expect(editorKeyAction('KeyB')).toEqual({ kind: 'tool', tool: 'box' });
    expect(editorControlsHint(false)).toContain('B Box');
    expect(editorControlsHintShort(false)).toContain('B Box');
  });

  it('maps O to the Objects tool and R and T to turning and flipping', () => {
    expect(editorKeyAction('KeyO')).toEqual({ kind: 'tool', tool: 'objects' });
    expect(editorKeyAction('KeyR')).toEqual({ kind: 'turnObject' });
    expect(editorKeyAction('KeyT')).toEqual({ kind: 'flipObject' });
    expect(editorControlsHint(false)).toContain('O Objects');
    expect(editorControlsHintShort(false)).toContain('O Objects');
  });

  it('maps the other keys', () => {
    expect(editorKeyAction('KeyQ')).toEqual({ kind: 'material', step: -1 });
    expect(editorKeyAction('KeyE')).toEqual({ kind: 'material', step: 1 });
    expect(editorKeyAction('BracketLeft')).toEqual({ kind: 'radius', step: -1 });
    expect(editorKeyAction('BracketRight')).toEqual({ kind: 'radius', step: 1 });
    expect(editorKeyAction('KeyP')).toEqual({ kind: 'pick' });
    expect(editorKeyAction('KeyX')).toEqual({ kind: 'xray' });
    expect(editorKeyAction('KeyM')).toEqual({ kind: 'mirrorX' });
    expect(editorKeyAction('Delete')).toEqual({ kind: 'deletePin' });
    expect(editorKeyAction('Backspace')).toEqual({ kind: 'deletePin' });
    expect(editorKeyAction('KeyH')).toEqual({ kind: 'home' });
    expect(editorKeyAction('KeyV')).toEqual({ kind: 'toggleFly' });
    expect(editorKeyAction('KeyF')).toEqual({ kind: 'fastFly' });
  });
  it('leaves other keys unbound', () => {
    for (const c of ['KeyG', 'KeyW', 'Space', 'KeyZ']) {
      expect(editorKeyAction(c)).toBeNull();
    }
  });
  it('hint strings', () => {
    expect(editorControlsHint(false)).toBe(
      '1–7 Tools · 8–0 Forts · B Box · O Objects · Q/E Material · [ ] Size · LMB Sculpt · RMB Orbit · MMB/Shift+Drag Pan · WASD Pan · Wheel Zoom · P Pick · X X-ray · Del Pin · H Home · V Fly · Ctrl+Z/Y Undo/Redo · Ctrl+S Save',
    );
    expect(editorControlsHint(false, true)).toBe(
      'LMB Place/Toggle · 8 Keep · 9 Slot · 0 Bridge · M Mirror X · Esc Cancel Bridge · RMB Orbit · MMB/Shift+Drag Pan · WASD Pan · Wheel Zoom · H Home · Ctrl+Z/Y Undo/Redo · Ctrl+S Save',
    );
    expect(editorControlsHint(true)).toBe(
      '1–7 Tools · 8–0 Forts · Q/E Material · [ ] Size · WASD Fly · W×2 Sprint · Space/Shift Up/Down · F Fast · Wheel Forward/Back · LMB Break · RMB Place · MMB/P Pick · X X-ray · Del Pin · H Home · V Orbit · Esc Cursor · Ctrl+Z/Y Undo/Redo · Ctrl+S Save',
    );
  });
});

describe('editorControlsHintShort', () => {
  it('the short hint keeps the main keys', () => {
    expect(editorControlsHintShort(true)).toBe(
      '1–7 Tools · WASD Fly · Space/Shift Up/Down · LMB Break · RMB Place · V Orbit · Esc Cursor · Ctrl+Z Undo',
    );
    expect(editorControlsHintShort(false, true)).toBe(
      'LMB Place · 8 Keep · 9 Slot · 0 Bridge · M Mirror · RMB Orbit · Ctrl+Z Undo',
    );
    expect(editorControlsHintShort(false)).toBe(
      '1–7 Tools · B Box · O Objects · LMB Sculpt · RMB Orbit · WASD Pan · Wheel Zoom · V Fly · Ctrl+Z Undo',
    );
    for (const [f, t] of [[true, false], [false, true], [false, false]] as const) {
      expect(editorControlsHintShort(f, t).length).toBeLessThan(editorControlsHint(f, t).length);
    }
  });
});
