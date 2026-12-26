// Every window, document and canvas listener, and the controller and touch buttons. Each one looks
// at which screen is up and calls whoever owns it.
import { connectGamepad, type PadMode } from '../ui/gamepad';
import { dragAction } from '../ui/targetPan';
import { TouchControls } from '../ui/TouchControls';
import { type App, isEditableElementFocused, PLACEMENT_CLICK_DRAG_PX, wheelPixels, wheelZoomStep } from './App';

/** A finger tapping wanders further than a mouse clicking. */
const PLACEMENT_TAP_DRAG_PX = 14;

const GAME_PREVENT_DEFAULT_CODES = new Set<string>([
  'Space',
  'Tab',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Backspace',
]);

/** Registers them all. Returns what each frame reads: the controller, and whether the touch buttons show. */
export function installListeners(app: App): (frameDt: number) => void {
  let touching = false;

  // Leaving the page or the tab
  window.addEventListener('beforeunload', (e) => {
    if (!app.editor.session?.dirty) return;
    app.editorFiles.saveDraft();
    e.preventDefault();
    e.returnValue = '';
  });
  window.addEventListener('pagehide', () => {
    app.fortRenderer.dispose();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') app.editorFiles.saveDraft();
    // The warning raised while hidden has expired unseen: show it again.
    else app.editorFiles.repeatDraftWarning();
  });
  window.addEventListener('pagehide', () => app.lobby.client.keepSeat());

  // Input listeners (Pointer Lock: the Level Editor's Creative Fly mode, and free look in matches)
  document.addEventListener('pointerlockchange', () => {
    if (app.controls.isPointerLocked()) {
      app.controls.noteLocked();
      // The lock arrives late: free look may have been switched off again meanwhile
      if (app.modes.mode !== 'editor' && !app.camera.freeLook) app.controls.exitPointerLockSafe();
    } else {
      app.controls.setFreeLook(false); // Esc, or the window lost focus
      app.editor.pointerLockLost();
    }
  });

  app.diorama.canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
  });

  app.diorama.canvas.addEventListener('pointerenter', () => {
    app.pointer.over = true;
  });

  app.diorama.canvas.addEventListener('pointerleave', () => {
    app.pointer.over = false;
    if (app.modes.mode === 'editor') app.editor.pointerLeave();
  });

  app.diorama.canvas.addEventListener('pointerdown', (e) => {
    app.sound.unlock();
    app.pointer.over = true;
    app.pointer.at = { x: e.clientX, y: e.clientY };

    if (app.modes.mode === 'editor' && app.editor.session) {
      app.editor.pointerDown(e);
      return;
    }

    const view = app.modes.session?.view ?? null;
    if (!app.modes.session || !view || app.modes.paused || app.endOverlay.isOpen()) return;

    // Right-click while charging cancels charge safely
    if (e.button === 2 && view.isCharging && app.controls.isHumanControlling()) {
      app.controls.cancelCharge();
    }
    if (app.camera.freeLook) return; // no pointer to click with

    // a second finger (a pinch) is not a tap, and neither is the drag it joins
    if (e.pointerType === 'touch' && app.drag.active) {
      app.drag.totalDist = Infinity;
      return;
    }

    app.drag.active = true;
    app.drag.pointerId = e.pointerId;
    app.drag.button = e.button;
    app.drag.startX = e.clientX;
    app.drag.startY = e.clientY;
    app.drag.lastX = e.clientX;
    app.drag.lastY = e.clientY;
    app.drag.totalDist = 0;
    app.drag.shift = e.shiftKey;
    app.placement.hoverAt(e.clientX, e.clientY);
  });

  window.addEventListener('pointermove', (e) => {
    app.pointer.at = { x: e.clientX, y: e.clientY };
    app.controls.resumePointing();
    if (app.modes.mode !== 'editor') app.pointer.over = e.target === app.diorama.canvas;

    if (app.modes.mode === 'editor' && app.editor.session) {
      app.editor.pointerMove(e);
      return;
    }

    const view = app.modes.session?.view ?? null;
    if (!app.modes.session || !view || app.modes.paused || app.endOverlay.isOpen()) return;

    if (app.camera.freeLook) {
      const { dx, dy } = app.controls.lookDelta(e);
      app.camera.look(dx, dy);
      return;
    }

    app.placement.hoverAt(e.clientX, e.clientY);

    const placementMode = app.placement.mode();

    if (!app.drag.active || (app.drag.pointerId !== -1 && e.pointerId !== app.drag.pointerId)) {
      return;
    }

    const dx = e.clientX - app.drag.lastX;
    const dy = e.clientY - app.drag.lastY;
    app.drag.lastX = e.clientX;
    app.drag.lastY = e.clientY;
    app.drag.totalDist += Math.hypot(dx, dy);

    const sideAimDrag =
      app.camera.mode === 'side' &&
      placementMode === null &&
      !app.controls.isAwaitingPick() &&
      app.placement.fort === null &&
      !app.drag.shift &&
      !e.shiftKey &&
      app.drag.button === 2;
    if (app.camera.mode === 'behind' || app.camera.mode === 'fps' || sideAimDrag) {
      // Behind-the-Ball & FPS Aim: Left-drag or Right-drag directly steers aim yaw & pitch (no Pointer Lock)
      if ((app.drag.button === 0 || app.drag.button === 2) && app.controls.isHumanControlling()) {
        app.controls.look(dx, dy);
      }
      return;
    }

    // Tabletop and Side View. While a spot is being picked a drag this short is still a click
    const picking = app.placement.fort !== null || app.controls.isAwaitingPick();
    const clickPx = e.pointerType === 'touch' ? PLACEMENT_TAP_DRAG_PX : PLACEMENT_CLICK_DRAG_PX;
    if (picking && app.drag.button === 0 && app.drag.totalDist <= clickPx) return;
    const shift = app.drag.shift || e.shiftKey;
    if (dragAction(app.camera.mode, app.drag.button, shift, picking) === 'orbit') {
      app.camera.orbit(dx, dy);
    } else {
      app.camera.pan(dx, dy);
    }
  });

  window.addEventListener('pointerup', (e) => {
    if (app.modes.mode === 'editor' && app.editor.session) {
      app.editor.pointerUp(e);
      return;
    }

    if (!app.drag.active || (app.drag.pointerId !== -1 && e.pointerId !== app.drag.pointerId)) {
      return;
    }

    const wasShortLeftClick =
      app.drag.button === 0 &&
      !app.drag.shift &&
      app.drag.totalDist <= (e.pointerType === 'touch' ? PLACEMENT_TAP_DRAG_PX : PLACEMENT_CLICK_DRAG_PX);
    // a lifted finger is nowhere: left set, a tap near the edge would scroll the view for ever
    if (e.pointerType === 'touch') app.pointer.over = false;

    app.drag.active = false;
    app.drag.pointerId = -1;
    app.drag.button = -1;

    if (wasShortLeftClick) app.placement.click(e.clientX, e.clientY);
  });

  window.addEventListener('pointercancel', () => {
    if (app.modes.mode === 'editor') app.editor.pointerCancel();
    app.drag.active = false;
    app.drag.pointerId = -1;
    app.drag.button = -1;
  });

  app.diorama.canvas.addEventListener(
    'wheel',
    (e) => {
      const canZoomMatch =
        app.modes.mode === 'match' && app.modes.session !== null && !app.modes.paused && !app.endOverlay.isOpen();
      const canZoomEditor = app.modes.mode === 'editor' && app.editor.session !== null;
      if (!canZoomMatch && !canZoomEditor) return;
      e.preventDefault();

      if (canZoomEditor) {
        app.editor.wheel(e);
        return;
      }
      app.controls.wheel(wheelZoomStep(wheelPixels(e, e.deltaY), e.ctrlKey));
    },
    { passive: false },
  );

  window.addEventListener('keydown', (e) => {
    app.sound.unlock();

    // Never hijack or preventDefault keys while typing in <input>/<select>/<textarea>
    if (isEditableElementFocused(e.target)) {
      if (e.code === 'Escape' && !e.repeat) {
        if (app.modes.session && app.endOverlay.isPauseOpen()) {
          if (document.activeElement instanceof HTMLElement) {
            document.activeElement.blur();
          }
          app.modes.resume();
        } else if (app.modes.mode === 'editor' && document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
      }
      return;
    }

    // Level Editor hotkeys & camera movement keys
    if (app.modes.mode === 'editor' && app.editor.session) {
      app.editor.keyDown(e);
      return;
    }

    const view = app.modes.session?.view ?? null;
    if (!app.modes.session || !view) {
      return;
    }

    if (GAME_PREVENT_DEFAULT_CODES.has(e.code)) {
      e.preventDefault();
    }

    // Handle Escape: cancel Fort placement -> close Fort Build Tray -> close Arsenal drawer -> cancel active charge -> toggle pause menu (NEVER detaches Jetpack)
    if (e.code === 'Escape' && !e.repeat) {
      if (app.camera.freeLook) {
        app.controls.setFreeLook(false);
      } else if (app.placement.fort !== null) {
        app.placement.clearFort();
      } else if (app.matchHud.closePhrases()) {
        // the list is shut: nothing else
      } else if (app.matchHud.isFortBuildTrayOpen()) {
        app.matchHud.closeFortBuildTray();
      } else if (app.matchHud.isArsenalDrawerOpen()) {
        app.matchHud.closeArsenalDrawer();
      } else if (view.isCharging && app.controls.isHumanControlling()) {
        app.controls.cancelCharge();
      } else if (app.endOverlay.isPauseOpen()) {
        app.modes.resume();
      } else if (!app.endOverlay.isOpen() && view.phase !== 'MATCH_OVER') {
        app.modes.pause();
      }
      return;
    }

    if (e.code === 'KeyM' && !e.repeat && !e.metaKey && !e.ctrlKey && app.modes.inTestMatch()) {
      app.modes.toEditor();
      return;
    }

    if (app.modes.paused || app.endOverlay.isOpen() || view.phase === 'MATCH_OVER') {
      return;
    }

    app.controls.keyDown(e);
  });

  window.addEventListener('keyup', (e) => {
    app.controls.keyUp(e);
    app.editor.keyUp(e);
  });

  window.addEventListener('blur', () => {
    app.editor.blur();
    app.controls.blur();
  });

  /** What the game controller's buttons mean right now, and whether the touch buttons show. */
  const padMode = (): PadMode | null => {
    // no editing by controller, but its buttons can be reached, so it is possible to get out
    if (app.modes.mode === 'editor') return 'menu';
    const view = app.modes.session?.view ?? null;
    if (app.modes.mode !== 'match' || !view || app.modes.paused || app.endOverlay.isOpen() || view.phase === 'MATCH_OVER') return 'menu';
    if (app.matchHud.isArsenalDrawerOpen()) return 'menu';
    return app.controls.isAwaitingPick() || app.placement.fort !== null ? 'pick' : 'play';
  };
  const pollGamepad = connectGamepad(
    app.diorama.canvas,
    padMode,
    () => Boolean(app.modes.session?.view.isCharging) && app.controls.isHumanControlling(),
    () => {
      const view = app.modes.session?.view;
      if (!app.modes.session || !view || !app.controls.isHumanActing() || view.activeTool !== null || !view.homingTarget) return false;
      if (view.selectedWeapon !== 'homing' && view.selectedWeapon !== 'falcon') return false;
      app.modes.session.clearHomingTarget();
      return true;
    },
    app.controls.skipOwnTurn,
  );

  // Phones and tablets: a coarse pointer, or the first real touch on a hybrid screen
  const touchControls = new TouchControls(app.diorama.canvas.parentElement!, {
    key: (type, code) => window.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true })),
    cancelShot: () => {
      if (!app.modes.session?.view.isCharging || !app.controls.isHumanControlling()) return false;
      app.controls.cancelCharge();
      return true;
    },
  });
  const useTouch = (on: boolean): void => {
    touching = on;
    document.documentElement.classList.toggle('touch', on);
  };
  const touchFirst = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  if (touchFirst) useTouch(true);
  window.addEventListener(
    'pointerdown',
    (e) => {
      if (e.pointerType === 'touch') useTouch(true);
      // a touch laptop goes back to its own screen as soon as the mouse is used
      else if (e.pointerType === 'mouse' && !touchFirst) useTouch(false);
    },
    true,
  );

  return (frameDt: number): void => {
    pollGamepad(frameDt);
    const controls = padMode();
    touchControls.show(touching && (controls === 'play' || controls === 'pick'));
  };
}
