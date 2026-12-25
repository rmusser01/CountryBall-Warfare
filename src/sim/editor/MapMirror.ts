/** Copying one half of a map (split across x) over the other: blocks, spawn pins and Fort markers. */
import type { CustomSpawnPin, FortSlotDef } from '../game/Types';
import type { VoxelGrid } from '../voxel/VoxelGrid';
import { MAX_CUSTOM_SPAWNS } from './CustomMapFormat';
import {
  getFortMaxBridgeSpan,
  MAX_CUSTOM_FORT_SLOTS,
  mirrorSlotAcrossX,
  swapMirroredTeamIndex,
} from './FortSlotGraph';

/** Which half of x is kept. */
export type MirrorKeep = 'low' | 'high';

/** Overwrites the other half with the kept one, row by row. */
export function mirrorVoxels(grid: VoxelGrid, keep: MirrorKeep): void {
  const raw = grid.rawData();
  const { sizeX } = grid;
  for (let row = 0; row < raw.length; row += sizeX) {
    for (let x = 0; x < sizeX / 2; x++) {
      const low = row + x;
      const high = row + sizeX - 1 - x;
      if (keep === 'low') raw[high] = raw[low];
      else raw[low] = raw[high];
    }
  }
  grid.markAllDirty();
}

// Same spacing the editor enforces when placing pins and markers
const PIN_MIN_SPACING = 2.5;
const KEEP_MIN_SEPARATION = 11;
const SLOT_MIN_SEPARATION = 8;
/** How close a copy must land to a removed slot to take over its bridge. */
const BRIDGE_SNAP_RADIUS = 2.5;

type Markers =
  | { ok: true; spawns: CustomSpawnPin[]; fortSlots: FortSlotDef[] }
  | { ok: false; reason: string };

const TOO_CLOSE = 'A marker is too close to the middle to copy.';

/** The markers a mirrored map would have, or why it cannot have them. Changes nothing. */
export function mirrorMarkers(args: {
  keep: MirrorKeep;
  sizeX: number;
  spawns: readonly CustomSpawnPin[];
  fortSlots: readonly FortSlotDef[];
  nextSpawnId: () => string;
}): Markers {
  const { keep, sizeX, spawns, fortSlots, nextSpawnId } = args;
  const onKeptHalf = (x: number): boolean => (Math.floor(x) < sizeX / 2) === (keep === 'low');

  // A neutral marker on the middle line is shared: it stays whichever half it is on, uncopied
  const sharedPin = (p: CustomSpawnPin): boolean => p.teamIndex === null && Math.abs(sizeX - 2 * p.x) < PIN_MIN_SPACING;
  const pins = spawns.filter((p) => sharedPin(p) || onKeptHalf(p.x));
  const pinIds = new Set(pins.map((p) => p.id));
  const freshPinId = (): string => {
    let id = nextSpawnId();
    while (pinIds.has(id)) id = nextSpawnId();
    return id;
  };
  const pinCopies = pins
    .filter((p) => !sharedPin(p))
    .map((p) => ({ ...p, id: freshPinId(), x: sizeX - p.x, teamIndex: swapMirroredTeamIndex(p.teamIndex) }));

  const sharedSlot = (s: FortSlotDef): boolean =>
    !s.isKeep && s.ownerTeamIndex === null && Math.abs(2 * s.x - (sizeX - 1)) < SLOT_MIN_SEPARATION;
  const slots: FortSlotDef[] = fortSlots
    .filter((s) => sharedSlot(s) || onKeptHalf(s.x))
    .map(({ bridgeTargetSlotId: _, ...s }) => ({ ...s, neighbors: [] }));

  // A slot and its mirror image, by id both ways; a shared slot is its own
  const pair = new Map<string, string>();
  const usedIds = new Set(slots.map((s) => s.id));
  const slotCopies: FortSlotDef[] = [];
  let n = 1;
  for (const s of slots) {
    if (sharedSlot(s)) {
      pair.set(s.id, s.id);
      continue;
    }
    const copy = mirrorSlotAcrossX(s, sizeX);
    const team = copy.ownerTeamIndex;
    if (copy.isKeep) copy.id = `t${team}_keep`;
    else {
      do copy.id = `${team === null ? 'neutral_' : `t${team}_s`}${n++}`;
      while (usedIds.has(copy.id));
    }
    usedIds.add(copy.id);
    pair.set(s.id, copy.id);
    pair.set(copy.id, s.id);
    slotCopies.push(copy);
  }

  if (slotCopies.some((c) => c.isKeep && slots.some((s) => s.isKeep && s.ownerTeamIndex === c.ownerTeamIndex))) {
    return { ok: false, reason: 'Copying that half would give a team two Keeps.' };
  }
  const pinClash = pinCopies.some((c) => pins.some((p) => Math.hypot(p.x - c.x, p.y - c.y, p.z - c.z) < PIN_MIN_SPACING));
  const slotClash = slotCopies.some((c) =>
    slots.some(
      (s) =>
        Math.max(Math.abs(s.x - c.x), Math.abs(s.z - c.z)) <
        (s.isKeep || c.isKeep ? KEEP_MIN_SEPARATION : SLOT_MIN_SEPARATION),
    ),
  );
  if (pinClash || slotClash) return { ok: false, reason: TOO_CLOSE };
  if (pins.length + pinCopies.length > MAX_CUSTOM_SPAWNS) {
    return { ok: false, reason: `Mirroring would pass the limit of ${MAX_CUSTOM_SPAWNS} spawn pins.` };
  }
  if (slots.length + slotCopies.length > MAX_CUSTOM_FORT_SLOTS) {
    return { ok: false, reason: `Mirroring would pass the limit of ${MAX_CUSTOM_FORT_SLOTS} Fort slots.` };
  }

  const all = [...slots, ...slotCopies];
  relink(fortSlots, all, pair, getFortMaxBridgeSpan(sizeX));
  return { ok: true, spawns: [...pins, ...pinCopies], fortSlots: all };
}

/** Rebuilds bridge links on `next` from the links the map had. */
function relink(
  old: readonly FortSlotDef[],
  next: FortSlotDef[],
  pair: ReadonlyMap<string, string>,
  maxSpan: number,
): void {
  const byId = new Map(next.map((s) => [s.id, s]));
  const oldById = new Map(old.map((s) => [s.id, s]));
  // A link lives on an end that is not a Keep and has no outgoing link yet
  const link = (aId: string, bId: string): void => {
    const a = byId.get(aId)!;
    const b = byId.get(bId)!;
    if (a === b || a.bridgeTargetSlotId === b.id || b.bridgeTargetSlotId === a.id) return;
    if (!a.isKeep && a.bridgeTargetSlotId === undefined) a.bridgeTargetSlotId = b.id;
    else if (!b.isKeep && b.bridgeTargetSlotId === undefined) b.bridgeTargetSlotId = a.id;
  };
  // pair only holds surviving slots and their copies; old ids of removed slots are not in it
  const survives = (s: FortSlotDef): boolean => pair.has(s.id) && onSameSpot(s, byId.get(s.id));

  const internal: Array<[string, string]> = [];
  const crossing: Array<[FortSlotDef, FortSlotDef]> = [];
  for (const s of old) {
    const t = s.bridgeTargetSlotId === undefined ? undefined : oldById.get(s.bridgeTargetSlotId);
    if (!t) continue;
    if (survives(s) && survives(t)) internal.push([s.id, t.id]);
    else if (survives(s)) crossing.push([s, t]);
    else if (survives(t)) crossing.push([t, s]);
  }
  for (const [a, b] of internal) link(a, b);
  for (const [a, b] of internal) link(pair.get(a)!, pair.get(b)!);
  for (const [k, removed] of crossing) {
    const c = next.find((s) => s.id !== k.id && Math.hypot(s.x - removed.x, s.z - removed.z) <= BRIDGE_SNAP_RADIUS);
    if (!c || Math.hypot(k.x - c.x, k.z - c.z) > maxSpan) continue;
    link(k.id, c.id);
    link(pair.get(k.id)!, pair.get(c.id)!);
  }
}

function onSameSpot(a: FortSlotDef, b: FortSlotDef | undefined): boolean {
  return b !== undefined && a.x === b.x && a.z === b.z;
}
