import * as THREE from 'three';
import type { UnitState, Vec3 } from '../sim/game/Types';

const MAX_CONCURRENT_BUBBLES = 3;
const BUBBLE_LIFETIME_SECONDS = 2.2;
const POP_IN_SECONDS = 0.16;
const FADE_OUT_SECONDS = 0.45;
const VIEWPORT_MARGIN_PX = 16;
const HEAD_OFFSET_Y = 1.2;

interface ActiveBubble {
  unitId: string;
  el: HTMLDivElement;
  age: number;
  lastWorldPos: Vec3 | null;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export class SpeechBubbles {
  private readonly parent: HTMLElement;
  private readonly layer: HTMLDivElement;
  private readonly bubbles: ActiveBubble[] = [];
  private readonly projVec = new THREE.Vector3();

  constructor(parent: HTMLElement) {
    this.parent = parent;
    this.layer = document.createElement('div');
    this.layer.className = 'speech-layer';
    this.parent.appendChild(this.layer);
  }

  push(unitId: string, text: string, teamColor: string): void {
    const trimmed = text.trim();
    if (!trimmed) return;

    // Deduplicate: replace text, color, and reset timer for the same unit
    const existingIdx = this.bubbles.findIndex((b) => b.unitId === unitId);
    if (existingIdx >= 0) {
      const [existing] = this.bubbles.splice(existingIdx, 1);
      existing.el.textContent = trimmed;
      this.applyTeamAccent(existing.el, teamColor);
      existing.age = 0;
      this.layer.appendChild(existing.el);
      this.bubbles.push(existing);
      return;
    }

    // Cap at 3 concurrent bubbles, evicting oldest first
    while (this.bubbles.length >= MAX_CONCURRENT_BUBBLES) {
      const oldest = this.bubbles.shift();
      if (oldest && oldest.el.parentNode) {
        oldest.el.parentNode.removeChild(oldest.el);
      }
    }

    const el = document.createElement('div');
    el.className = 'speech-bubble';
    el.textContent = trimmed;
    el.style.display = 'none';
    this.applyTeamAccent(el, teamColor);
    this.layer.appendChild(el);

    this.bubbles.push({
      unitId,
      el,
      age: 0,
      lastWorldPos: null,
    });
  }

  private applyTeamAccent(el: HTMLDivElement, teamColor: string): void {
    el.style.borderColor = teamColor || '#111827';
    el.style.boxShadow = '0 0 0 1.5px #111827, 0 4px 12px rgba(0, 0, 0, 0.38)';
  }

  update(
    dt: number,
    units: readonly UnitState[],
    camera: THREE.PerspectiveCamera,
    width: number,
    height: number,
    isUnitVisible?: (unit: UnitState) => boolean,
  ): void {
    const safeDt = Math.max(0, dt);

    for (let i = this.bubbles.length - 1; i >= 0; i--) {
      const bubble = this.bubbles[i];
      bubble.age += safeDt;

      if (bubble.age >= BUBBLE_LIFETIME_SECONDS) {
        if (bubble.el.parentNode) {
          bubble.el.parentNode.removeChild(bubble.el);
        }
        this.bubbles.splice(i, 1);
        continue;
      }

      const unit = units.find((u) => u.id === bubble.unitId);
      if (unit && isUnitVisible && !isUnitVisible(unit)) {
        bubble.el.style.display = 'none';
        continue;
      }
      if (unit) {
        bubble.lastWorldPos = {
          x: unit.pos.x,
          y: unit.pos.y + unit.capsuleHeight + HEAD_OFFSET_Y,
          z: unit.pos.z,
        };
      }

      if (!bubble.lastWorldPos) {
        bubble.el.style.display = 'none';
        continue;
      }

      this.projVec
        .set(bubble.lastWorldPos.x, bubble.lastWorldPos.y, bubble.lastWorldPos.z)
        .project(camera);

      // Hide when behind camera (ndc.z > 1) or before near plane (ndc.z < -1)
      if (this.projVec.z > 1 || this.projVec.z < -1) {
        bubble.el.style.display = 'none';
        continue;
      }

      bubble.el.style.display = 'block';

      const rawX = (this.projVec.x * 0.5 + 0.5) * width;
      const rawY = (-this.projVec.y * 0.5 + 0.5) * height;

      const halfW = Math.min(
        (bubble.el.offsetWidth || 0) * 0.5,
        Math.max(0, width * 0.5 - VIEWPORT_MARGIN_PX),
      );
      const bubbleH = Math.min(
        bubble.el.offsetHeight || 0,
        Math.max(0, height - VIEWPORT_MARGIN_PX * 2),
      );

      const minX = VIEWPORT_MARGIN_PX + halfW;
      const maxX = Math.max(minX, width - VIEWPORT_MARGIN_PX - halfW);
      const minY = VIEWPORT_MARGIN_PX + bubbleH;
      const maxY = Math.max(minY, height - VIEWPORT_MARGIN_PX);

      const sx = clamp(rawX, minX, maxX);
      const sy = clamp(rawY, minY, maxY);

      let opacity = 1;
      let scale = 1;
      let floatY = 0;

      if (bubble.age < POP_IN_SECONDS) {
        const t = clamp(bubble.age / POP_IN_SECONDS, 0, 1);
        opacity = t;
        scale = 0.72 + 0.28 * t;
      } else if (bubble.age > BUBBLE_LIFETIME_SECONDS - FADE_OUT_SECONDS) {
        const remaining = BUBBLE_LIFETIME_SECONDS - bubble.age;
        const t = clamp(remaining / FADE_OUT_SECONDS, 0, 1);
        opacity = t;
        floatY = -8 * (1 - t);
      }

      bubble.el.style.left = `${sx.toFixed(1)}px`;
      bubble.el.style.top = `${sy.toFixed(1)}px`;
      bubble.el.style.opacity = opacity.toFixed(3);
      bubble.el.style.transform = `translate(-50%, calc(-100% + ${floatY.toFixed(1)}px)) scale(${scale.toFixed(3)})`;
    }
  }

  clear(): void {
    for (const bubble of this.bubbles) {
      if (bubble.el.parentNode) {
        bubble.el.parentNode.removeChild(bubble.el);
      }
    }
    this.bubbles.length = 0;
  }

  dispose(): void {
    this.clear();
    if (this.layer.parentNode) {
      this.layer.parentNode.removeChild(this.layer);
    }
  }
}
