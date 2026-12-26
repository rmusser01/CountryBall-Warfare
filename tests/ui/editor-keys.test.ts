import { describe, it, expect } from 'vitest';
import {
  EDITOR_TOOL_KEYS,
  createWheelStepper,
  editorControlsHint,
  editorKeyAction,
  editorToolHelp,
  editorViewHelp,
  flyClickTool, flyInput, nextHillTool,
} from '../../src/ui/editorKeys';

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
  });

  it('maps O to the Objects tool and R and T to turning and flipping', () => {
    expect(editorKeyAction('KeyO')).toEqual({ kind: 'tool', tool: 'objects' });
    expect(editorKeyAction('KeyR')).toEqual({ kind: 'turnObject' });
    expect(editorKeyAction('KeyT')).toEqual({ kind: 'flipObject' });
    expect(editorControlsHint(false)).toContain('O Objects');
  });

  it('maps G to the Move tool', () => {
    expect(editorKeyAction('KeyG')).toEqual({ kind: 'tool', tool: 'move' });
    expect(editorControlsHint(false)).toContain('G Move');
    expect(editorControlsHint(false, true)).toContain('G Move');
  });

  it('maps the other keys', () => {
    expect(editorKeyAction('KeyQ')).toEqual({ kind: 'material', step: -1 });
    expect(editorKeyAction('KeyE')).toEqual({ kind: 'material', step: 1 });
    expect(editorKeyAction('BracketLeft')).toEqual({ kind: 'radius', step: -1 });
    expect(editorKeyAction('BracketRight')).toEqual({ kind: 'radius', step: 1 });
    expect(editorKeyAction('KeyP')).toEqual({ kind: 'pick' });
    expect(editorKeyAction('KeyU')).toEqual({ kind: 'xray' });
    expect(editorKeyAction('KeyL')).toEqual({ kind: 'centreLine' });
    expect(editorKeyAction('KeyC')).toEqual({ kind: 'squareUp' });
    expect(editorKeyAction('KeyM')).toEqual({ kind: 'mirrorX' });
    expect(editorKeyAction('Delete')).toEqual({ kind: 'deletePin' });
    expect(editorKeyAction('Backspace')).toEqual({ kind: 'deletePin' });
    expect(editorKeyAction('KeyH')).toEqual({ kind: 'home' });
    expect(editorKeyAction('KeyV')).toEqual({ kind: 'toggleFly' });
    expect(editorKeyAction('KeyF')).toEqual({ kind: 'fastFly' });
  });
  it('leaves other keys unbound', () => {
    for (const c of ['KeyJ', 'KeyW', 'Space', 'KeyZ', 'KeyX']) {
      expect(editorKeyAction(c)).toBeNull();
    }
  });
});

describe('flyClickTool', () => {
  it('left always uses the picked tool', () => {
    for (const tool of ['add', 'carve', 'paint', 'tunnel', 'spawn'] as const) {
      expect(flyClickTool(tool, 0)).toBe(tool);
    }
  });
  it('right does the opposite of Add and Carve or Raise and Lower, and nothing for the rest', () => {
    expect(flyClickTool('add', 2)).toBe('carve');
    expect(flyClickTool('carve', 2)).toBe('add');
    expect(flyClickTool('raise', 2)).toBe('lower');
    expect(flyClickTool('lower', 2)).toBe('raise');
    for (const tool of ['paint', 'tunnel', 'smooth', 'flatten', 'spawn'] as const) {
      expect(flyClickTool(tool, 2)).toBeNull();
    }
  });
});

it('key 5 goes from any tool to Raise, then Lower, Smooth and round again', () => {
  expect((['add', 'raise', 'lower', 'smooth'] as const).map(nextHillTool)).toEqual(['raise', 'lower', 'smooth', 'raise']);
});

it('fly mode: WASD flies, Z goes up and X down, as do Space and Shift', () => {
  const fly = (...keys: string[]) => Object.values(flyInput(new Set(keys)));
  expect(fly('KeyW', 'KeyD')).toEqual([1, 1, 0]);
  expect(fly('KeyS', 'KeyA', 'KeyZ')).toEqual([-1, -1, 1]);
  expect([fly('KeyX'), fly('Space'), fly('ShiftLeft')]).toEqual([[0, 0, -1], [0, 0, 1], [0, 0, -1]]);
  expect(fly('KeyZ', 'KeyX')).toEqual([0, 0, 0]);
  expect(fly('Space', 'KeyZ')).toEqual([0, 0, 1]); // two keys are no faster
});

describe('createWheelStepper', () => {
  it('steps once per wheel notch, up is bigger', () => {
    const step = createWheelStepper();
    expect(step(-100)).toBe(1);
    expect(step(100)).toBe(-1);
  });
  it('adds up small trackpad moves and starts again on turning back', () => {
    const step = createWheelStepper();
    expect([step(-10), step(-10), step(-10)]).toEqual([0, 0, 1]);
    expect([step(-20), step(10), step(10), step(10)]).toEqual([0, 0, 0, -1]);
  });
});

describe('help line', () => {
  it('says what the picked tool does in each view', () => {
    expect(editorToolHelp('add', false)).toBe('Left: add · Shift+Wheel: size · Q/E: material');
    expect(editorToolHelp('add', true)).toBe('Left: add · Right: dig · Wheel: size · Q/E: material');
    expect(editorToolHelp('carve', false)).toBe('Left: dig · Shift+Wheel: size');
    expect(editorToolHelp('carve', true)).toBe('Left: dig · Right: add · Wheel: size · Q/E: material');
    expect(editorToolHelp('box', false)).toBe('Left drag: build a box · Shift+Wheel: height · Q/E: material');
    expect(editorToolHelp('objects', false)).toBe('Left: stamp · R: turn · T: flip');
  });
  it('names the next hill tool, and offers a material only where one is used', () => {
    expect(editorToolHelp('raise', false)).toBe('Hold left: raise · 5: lower · Shift+Wheel: size · Q/E: material');
    expect(editorToolHelp('smooth', false)).toBe('Hold left: smooth · 5: raise · Shift+Wheel: size');
    expect(editorToolHelp('lower', true)).toBe('Hold left: lower · 5: smooth · Right: raise · Wheel: size · Q/E: material');
  });
  it('says what Move does before and while carrying', () => {
    expect(editorToolHelp('move', false)).toBe('Left drag: around what to move');
    expect(editorToolHelp('move', false, false, true)).toBe('Left: drop · R: turn · T: flip · Esc: cancel');
    expect(editorToolHelp('move', false, true, true)).toBe('Left: drop · T: flip · Esc: cancel');
  });
  it('leaves out what a side view map does not have', () => {
    expect(editorToolHelp('box', false, true)).not.toContain('height');
    expect(editorViewHelp(false, true)).not.toContain('fly');
  });
});
