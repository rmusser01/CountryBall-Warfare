import type { EditorToolId } from '../sim/editor/VoxelBrush';

export const EDITOR_TOOL_KEYS: readonly EditorToolId[] = [
  'add',
  'carve',
  'tunnel',
  'paint',
  'raise',
  'flatten',
  'spawn',
];

export type EditorKeyAction =
  | { kind: 'tool'; tool: EditorToolId }
  | { kind: 'material'; step: 1 | -1 }
  | { kind: 'radius'; step: 1 | -1 }
  | { kind: 'pick' }
  | { kind: 'xray' }
  | { kind: 'deletePin' }
  | { kind: 'home' }
  | { kind: 'toggleFly' }
  | { kind: 'fastFly' };

/** One layout for both camera modes (mode-only keys like WASD/Space are handled elsewhere). */
export function editorKeyAction(code: string): EditorKeyAction | null {
  const m = /^Digit([1-7])$/.exec(code);
  if (m) return { kind: 'tool', tool: EDITOR_TOOL_KEYS[Number(m[1]) - 1] };
  switch (code) {
    case 'KeyQ':
      return { kind: 'material', step: -1 };
    case 'KeyE':
      return { kind: 'material', step: 1 };
    case 'BracketLeft':
      return { kind: 'radius', step: -1 };
    case 'BracketRight':
      return { kind: 'radius', step: 1 };
    case 'KeyP':
      return { kind: 'pick' };
    case 'KeyX':
      return { kind: 'xray' };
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

export function editorControlsHint(fly: boolean): string {
  return fly
    ? '1–7 Tools · Q/E Material · [ ] Size · WASD Fly · W×2 Sprint · Space/Shift Up/Down · F Fast · Wheel Forward/Back · LMB Break · RMB Place · MMB/P Pick · X X-ray · Del Pin · H Home · V Orbit · Esc Cursor · Ctrl+Z/Y Undo/Redo · Ctrl+S Save'
    : '1–7 Tools · Q/E Material · [ ] Size · LMB Sculpt · RMB Orbit · MMB/Shift+Drag Pan · WASD Pan · Wheel Zoom · P Pick · X X-ray · Del Pin · H Home · V Fly · Ctrl+Z/Y Undo/Redo · Ctrl+S Save';
}
