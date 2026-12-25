import type { EditorToolId } from '../sim/editor/VoxelBrush';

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
  | { kind: 'mirrorX' }
  | { kind: 'turnObject' }
  | { kind: 'flipObject' }
  | { kind: 'deletePin' }
  | { kind: 'home' }
  | { kind: 'toggleFly' }
  | { kind: 'fastFly' };

/** One layout for both camera modes (mode-only keys like WASD/Space are handled elsewhere). */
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
    case 'KeyR':
      return { kind: 'turnObject' };
    case 'KeyT':
      return { kind: 'flipObject' };
    case 'KeyP':
      return { kind: 'pick' };
    case 'KeyX':
      return { kind: 'xray' };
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

export function editorControlsHint(fly: boolean, isFortTool = false, strip = false): string {
  if (strip) {
    return '1 Add · 2 Carve · 4 Paint · 5 Raise · 6 Flatten · 7 Spawn · B Box · O Objects · Q/E Material · [ ] Size · LMB Sculpt · MMB/Shift+Drag Pan · WASD Pan · Wheel Zoom · P Pick · Del Pin · H Home · Ctrl+Z/Y Undo/Redo · Ctrl+S Save';
  }
  if (fly) {
    return '1–7 Tools · 8–0 Forts · Q/E Material · [ ] Size · WASD Fly · W×2 Sprint · Space/Shift Up/Down · F Fast · Wheel Forward/Back · LMB Break · RMB Place · MMB/P Pick · X X-ray · Del Pin · H Home · V Orbit · Esc Cursor · Ctrl+Z/Y Undo/Redo · Ctrl+S Save';
  }
  if (isFortTool) {
    return 'LMB Place/Toggle · 8 Keep · 9 Slot · 0 Bridge · M Mirror X · Esc Cancel Bridge · RMB Orbit · MMB/Shift+Drag Pan · WASD Pan · Wheel Zoom · H Home · Ctrl+Z/Y Undo/Redo · Ctrl+S Save';
  }
  return '1–7 Tools · 8–0 Forts · B Box · O Objects · Q/E Material · [ ] Size · LMB Sculpt · RMB Orbit · MMB/Shift+Drag Pan · WASD Pan · Wheel Zoom · P Pick · X X-ray · Del Pin · H Home · V Fly · Ctrl+Z/Y Undo/Redo · Ctrl+S Save';
}

export function editorControlsHintShort(fly: boolean, isFortTool = false, strip = false): string {
  if (strip) {
    return 'B Box · O Objects · LMB Sculpt · Shift+Drag / WASD Pan · Wheel Zoom · Ctrl+Z Undo';
  }
  if (fly) {
    return '1–7 Tools · WASD Fly · Space/Shift Up/Down · LMB Break · RMB Place · V Orbit · Esc Cursor · Ctrl+Z Undo';
  }
  if (isFortTool) {
    return 'LMB Place · 8 Keep · 9 Slot · 0 Bridge · M Mirror · RMB Orbit · Ctrl+Z Undo';
  }
  return '1–7 Tools · B Box · O Objects · LMB Sculpt · RMB Orbit · WASD Pan · Wheel Zoom · V Fly · Ctrl+Z Undo';
}
