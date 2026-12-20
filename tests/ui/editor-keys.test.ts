import { describe, it, expect } from 'vitest';
import { EDITOR_TOOL_KEYS, editorControlsHint, editorKeyAction } from '../../src/ui/editorKeys';

describe('editorKeyAction', () => {
  it('maps Digit1..7 to tools', () => {
    for (let i = 0; i < 7; i++) {
      expect(editorKeyAction(`Digit${i + 1}`)).toEqual({ kind: 'tool', tool: EDITOR_TOOL_KEYS[i] });
    }
  });
  it('maps the other keys', () => {
    expect(editorKeyAction('KeyQ')).toEqual({ kind: 'material', step: -1 });
    expect(editorKeyAction('KeyE')).toEqual({ kind: 'material', step: 1 });
    expect(editorKeyAction('BracketLeft')).toEqual({ kind: 'radius', step: -1 });
    expect(editorKeyAction('BracketRight')).toEqual({ kind: 'radius', step: 1 });
    expect(editorKeyAction('KeyP')).toEqual({ kind: 'pick' });
    expect(editorKeyAction('KeyX')).toEqual({ kind: 'xray' });
    expect(editorKeyAction('Delete')).toEqual({ kind: 'deletePin' });
    expect(editorKeyAction('Backspace')).toEqual({ kind: 'deletePin' });
    expect(editorKeyAction('KeyH')).toEqual({ kind: 'home' });
    expect(editorKeyAction('KeyV')).toEqual({ kind: 'toggleFly' });
    expect(editorKeyAction('KeyF')).toEqual({ kind: 'fastFly' });
  });
  it('leaves other keys unbound', () => {
    for (const c of ['Digit8', 'Digit0', 'KeyT', 'KeyW', 'Space', 'KeyZ']) {
      expect(editorKeyAction(c)).toBeNull();
    }
  });
  it('hint strings', () => {
    expect(editorControlsHint(false)).toBe(
      '1–7 Tools · Q/E Material · [ ] Size · LMB Sculpt · RMB Orbit · MMB/Shift+Drag Pan · WASD Pan · Wheel Zoom · P Pick · X X-ray · Del Pin · H Home · V Fly · Ctrl+Z/Y Undo/Redo · Ctrl+S Save',
    );
    expect(editorControlsHint(true)).toBe(
      '1–7 Tools · Q/E Material · [ ] Size · WASD Fly · W×2 Sprint · Space/Shift Up/Down · F Fast · Wheel Forward/Back · LMB Break · RMB Place · MMB/P Pick · X X-ray · Del Pin · H Home · V Orbit · Esc Cursor · Ctrl+Z/Y Undo/Redo · Ctrl+S Save',
    );
  });
});
