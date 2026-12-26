import { HILL_TOOLS, type EditorToolId } from '../sim/editor/VoxelBrush';

export const EDITOR_TOOL_KEYS: readonly EditorToolId[] = [
  'add',
  'carve',
  'tunnel',
  'paint',
  'raise',
  'flatten',
  'spawn',
  'fort_keep',
  'fort_slot',
  'fort_bridge',
];

export type EditorKeyAction =
  | { kind: 'tool'; tool: EditorToolId }
  | { kind: 'material'; step: 1 | -1 }
  | { kind: 'radius'; step: 1 | -1 }
  | { kind: 'pick' }
  | { kind: 'xray' }
  | { kind: 'centreLine' }
  | { kind: 'squareUp' }
  | { kind: 'mirrorX' }
  | { kind: 'turnObject' }
  | { kind: 'flipObject' }
  | { kind: 'deletePin' }
  | { kind: 'home' }
  | { kind: 'toggleFly' }
  | { kind: 'fastFly' };

/** One layout for both camera modes (the flying keys are in `flyInput`). */
export function editorKeyAction(code: string): EditorKeyAction | null {
  const m = /^Digit([0-9])$/.exec(code);
  if (m) {
    const digit = Number(m[1]);
    const idx = digit === 0 ? 9 : digit - 1;
    return { kind: 'tool', tool: EDITOR_TOOL_KEYS[idx] };
  }
  switch (code) {
    case 'KeyQ':
      return { kind: 'material', step: -1 };
    case 'KeyE':
      return { kind: 'material', step: 1 };
    case 'BracketLeft':
      return { kind: 'radius', step: -1 };
    case 'BracketRight':
      return { kind: 'radius', step: 1 };
    case 'KeyB':
      return { kind: 'tool', tool: 'box' };
    case 'KeyO':
      return { kind: 'tool', tool: 'objects' };
    case 'KeyG':
      return { kind: 'tool', tool: 'move' };
    case 'KeyR':
      return { kind: 'turnObject' };
    case 'KeyT':
      return { kind: 'flipObject' };
    case 'KeyP':
      return { kind: 'pick' };
    case 'KeyU':
      return { kind: 'xray' };
    case 'KeyL':
      return { kind: 'centreLine' };
    case 'KeyC':
      return { kind: 'squareUp' };
    case 'KeyM':
      return { kind: 'mirrorX' };
    case 'Delete':
    case 'Backspace':
      return { kind: 'deletePin' };
    case 'KeyH':
      return { kind: 'home' };
    case 'KeyV':
      return { kind: 'toggleFly' };
    case 'KeyF':
      return { kind: 'fastFly' };
    default:
      return null;
  }
}

/** Fly mode: WASD flies, Z goes up and X down. Space and Shift do the same as Z and X. */
export function flyInput(held: ReadonlySet<string>): { forward: number; right: number; up: number } {
  const axis = (plus: string[], minus: string[]): number =>
    Number(plus.some((k) => held.has(k))) - Number(minus.some((k) => held.has(k)));
  return {
    forward: axis(['KeyW'], ['KeyS']),
    right: axis(['KeyD'], ['KeyA']),
    up: axis(['KeyZ', 'Space'], ['KeyX', 'ShiftLeft', 'ShiftRight']),
  };
}

/** Key 5: Raise first, then on to Lower, Smooth and round again. */
export function nextHillTool(tool: EditorToolId): EditorToolId {
  return HILL_TOOLS[(HILL_TOOLS.indexOf(tool) + 1) % HILL_TOOLS.length];
}

/** Tools with a brush size. */
export function toolHasSize(tool: EditorToolId): boolean {
  return ['add', 'carve', 'tunnel', 'paint', 'flatten', ...HILL_TOOLS].includes(tool);
}

/** Tools that build with the picked material. */
export function toolUsesMaterial(tool: EditorToolId): boolean {
  return ['add', 'paint', 'raise', 'flatten', 'box'].includes(tool);
}

const OPPOSITES: Partial<Record<EditorToolId, EditorToolId>> = { add: 'carve', carve: 'add', raise: 'lower', lower: 'raise' };

/**
 * Fly mode: what a click does. Left always uses the picked tool, as in the orbit view;
 * right does the opposite of Add and Carve or Raise and Lower, and nothing for the other tools.
 */
export function flyClickTool(tool: EditorToolId, button: 0 | 2): EditorToolId | null {
  if (button === 0) return tool;
  return OPPOSITES[tool] ?? null;
}

/** Scroll distance for one size step. A wheel notch is often 100, but a slow one on a Mac is about 4. */
const WHEEL_STEP_PX = 24;

/** Turns wheel events into size steps: up is bigger, at most one step per event. */
export function createWheelStepper(): (delta: number) => 1 | -1 | 0 {
  let left = 0;
  return (delta) => {
    if (left * delta < 0) left = 0; // turned back
    left += delta;
    if (Math.abs(left) < WHEEL_STEP_PX) return 0;
    const step = left < 0 ? 1 : -1;
    left = 0;
    return step;
  };
}

/** Every key, for the help line's tooltip. */
export function editorControlsHint(fly: boolean, strip = false): string {
  if (strip) {
    return '1 Add · 2 Carve · 4 Paint · 5 Raise, Lower, Smooth · 6 Flatten · 7 Spawn · B Box · O Objects · G Move · Q/E Material · [ ] or Shift+Wheel Size · Left click Use tool · Middle/Shift+Drag Pan · WASD Pan · Wheel Zoom · P Pick · L Centre line · Del Pin · H Home · Ctrl+Z/Y Undo/Redo · Ctrl+S Save';
  }
  if (fly) {
    return '1–7 Tools (5 again: Lower, Smooth) · 8–0 Forts · B Box · Q/E Material · [ ] or Wheel Size or Box height · WASD Fly · W×2 Sprint · Z/X (or Space/Shift) Up/Down · F Fast · Left click Use tool · Right click Opposite of Add, Carve, Raise or Lower · Middle/P Pick · U X-ray · L Centre line · Del Pin · H Home · V Orbit · Esc Cursor · Ctrl+Z/Y Undo/Redo · Ctrl+S Save';
  }
  return '1–7 Tools (5 again: Lower, Smooth) · 8–0 Forts · B Box · O Objects · G Move · Q/E Material · [ ] or Shift+Wheel Size or Box height · Left click Use tool · Right drag Orbit · Middle/Shift+Drag Pan · WASD Pan · Wheel Zoom · P Pick · U X-ray · L Centre line · C Square up · Del Pin · H Home · V Fly · M Mirror Forts · Ctrl+Z/Y Undo/Redo · Ctrl+S Save';
}

const TOOL_HELP: Record<EditorToolId, string> = {
  add: 'Left: add',
  carve: 'Left: dig',
  tunnel: 'Left: bore a tunnel',
  paint: 'Left: paint',
  raise: 'Hold left: raise · 5: lower',
  lower: 'Hold left: lower · 5: smooth',
  smooth: 'Hold left: smooth · 5: raise',
  flatten: 'Left drag: level to where you start',
  spawn: 'Left: place or remove a pin',
  box: 'Left drag: build a box',
  objects: 'Left: stamp · R: turn · T: flip',
  move: 'Left drag: around what to move',
  fort_keep: 'Left: place or remove a Keep · M: mirror',
  fort_slot: 'Left: place or remove a Slot · M: mirror',
  fort_bridge: 'Left: click two ends to link or unlink · M: mirror · Esc: cancel',
};

/** What the picked tool does with the mouse and keys right now. `carrying`: the Move tool holds something. */
export function editorToolHelp(tool: EditorToolId, fly: boolean, strip = false, carrying = false): string {
  if (carrying) return `Left: drop${strip ? '' : ' · R: turn'} · T: flip · Esc: cancel`;
  const parts = [TOOL_HELP[tool]];
  const opposite = fly ? flyClickTool(tool, 2) : null;
  if (opposite) parts.push(`Right: ${opposite === 'carve' ? 'dig' : opposite}`);
  const wheel = fly ? 'Wheel' : 'Shift+Wheel';
  if (toolHasSize(tool)) parts.push(`${wheel}: size`);
  if (tool === 'box' && !strip) parts.push(`${wheel}: height`);
  if (toolUsesMaterial(tool) || (opposite && toolUsesMaterial(opposite))) parts.push('Q/E: material');
  return parts.join(' · ');
}

/** How to move the view. */
export function editorViewHelp(fly: boolean, strip = false): string {
  if (fly) return 'WASD: fly · Z/X: up/down · F: fast · V: orbit view · Esc: cursor';
  if (strip) return 'WASD: move · Wheel: zoom · H: whole map';
  return 'Right drag: turn · C: square up · WASD: move · Wheel: zoom · H: whole map · V: fly';
}
