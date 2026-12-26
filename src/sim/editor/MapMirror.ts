/** Copying one half of a map (split across x) over the other: blocks, spawn pins and Fort markers. */
import type { CustomSpawnPin, FortSlotDef } from '../game/Types';
import type { VoxelGrid } from '../voxel/VoxelGrid';
import { MAX_CUSTOM_SPAWNS } from './CustomMapFormat';
import {
  getFortMaxBridgeSpan,
  MAX_CUSTOM_FORT_SLOTS,
  mirrorSlotAcrossX,
  swapMirroredTeamIndex,
} from '../voxel/FortSlotGraph';

/** Which half of x is kept. */
export type MirrorKeep = 'low' | 'high';

/** Overwrites the other half with the kept one, row by row. */
export function mirrorVoxels(grid: VoxelGrid, keep: MirrorKeep): void {
  const { sizeX } = grid;
  // The structure marks go with their blocks
  for (const data of [grid.rawData(), grid.structureColumns]) {
    if (!data) continue;
    for (let row = 0; row < data.length; row += sizeX) {
      for (let x = 0; x < sizeX / 2; x++) {
        const low = row + x;
        const high = row + sizeX - 1 - x;
        if (keep === 'low') data[high] = data[low];
        else data[low] = data[high];
      }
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
  // Noted before the copies exist: a copy can take the id and spot of a slot being removed
  const keptIds = new Set(slots.map((s) => s.id));
  const sharedIds = new Set(slots.filter(sharedSlot).map((s) => s.id));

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
  const hasKeep = (list: readonly FortSlotDef[], team: number): boolean =>
    list.some((s) => s.isKeep && s.ownerTeamIndex === team);
  if (hasKeep(fortSlots, 0) && slotCopies.some((c) => c.isKeep) && !hasKeep(slots, 0) && !hasKeep(slotCopies, 0)) {
    return { ok: false, reason: 'Copying that half would leave Teams 1 and 2 without Keeps.' };
  }
  if (pinClash || slotClash) return { ok: false, reason: TOO_CLOSE };
  if (pins.length + pinCopies.length > MAX_CUSTOM_SPAWNS) {
    return { ok: false, reason: `Mirroring would pass the limit of ${MAX_CUSTOM_SPAWNS} spawn pins.` };
  }
  if (slots.length + slotCopies.length > MAX_CUSTOM_FORT_SLOTS) {
    return { ok: false, reason: `Mirroring would pass the limit of ${MAX_CUSTOM_FORT_SLOTS} Fort slots.` };
  }

  const all = [...slots, ...slotCopies];
  if (!relink(fortSlots, all, { pair, keptIds, sharedIds, maxSpan: getFortMaxBridgeSpan(sizeX) })) {
    return { ok: false, reason: 'Those bridges cannot all be copied: a slot would need more than it can hold.' };
  }
  return { ok: true, spawns: [...pins, ...pinCopies], fortSlots: all };
}

/** Rebuilds bridge links on `next` from the links the map had. False if one of them does not fit. */
function relink(
  old: readonly FortSlotDef[],
  next: FortSlotDef[],
  from: {
    pair: ReadonlyMap<string, string>;
    keptIds: ReadonlySet<string>;
    sharedIds: ReadonlySet<string>;
    maxSpan: number;
  },
): boolean {
  const { pair, keptIds, sharedIds, maxSpan } = from;
  const byId = new Map(next.map((s) => [s.id, s]));
  const oldById = new Map(old.map((s) => [s.id, s]));
  // A link lives on an end that is not a Keep, one per slot. To free an end, hand its link to the other end.
  const free = (s: FortSlotDef, seen: Set<FortSlotDef>): boolean => {
    if (s.isKeep) return false;
    if (s.bridgeTargetSlotId === undefined) return true;
    const t = byId.get(s.bridgeTargetSlotId)!;
    if (seen.has(t)) return false;
    seen.add(t);
    if (!free(t, seen)) return false;
    t.bridgeTargetSlotId = s.id;
    delete s.bridgeTargetSlotId;
    return true;
  };
  const link = (aId: string, bId: string): boolean => {
    const a = byId.get(aId)!;
    const b = byId.get(bId)!;
    if (a === b || a.bridgeTargetSlotId === b.id || b.bridgeTargetSlotId === a.id) return true;
    // No bridge can run between two Keeps (a crossing link can point there after the copy)
    if (a.isKeep && b.isKeep) return true;
    if (free(a, new Set([a]))) a.bridgeTargetSlotId = b.id;
    else if (free(b, new Set([b]))) b.bridgeTargetSlotId = a.id;
    else return false;
    return true;
  };

  const internal: Array<[string, string]> = [];
  const crossing: Array<[FortSlotDef, FortSlotDef]> = [];
  for (const s of old) {
    const t = s.bridgeTargetSlotId === undefined ? undefined : oldById.get(s.bridgeTargetSlotId);
    if (!t) continue;
    if (keptIds.has(s.id) && keptIds.has(t.id)) internal.push([s.id, t.id]);
    // From a shared slot to a removed one, the link belongs to the replaced half and goes with it
    else if (keptIds.has(s.id) && !sharedIds.has(s.id)) crossing.push([s, t]);
    else if (keptIds.has(t.id) && !sharedIds.has(t.id)) crossing.push([t, s]);
  }
  let fits = true;
  for (const [a, b] of internal) fits = link(a, b) && fits;
  for (const [a, b] of internal) fits = link(pair.get(a)!, pair.get(b)!) && fits;
  for (const [k, removed] of crossing) {
    const c = next.find((s) => s.id !== k.id && Math.hypot(s.x - removed.x, s.z - removed.z) <= BRIDGE_SNAP_RADIUS);
    if (!c || Math.hypot(k.x - c.x, k.z - c.z) > maxSpan) continue;
    fits = link(k.id, c.id) && fits;
    fits = link(pair.get(k.id)!, pair.get(c.id)!) && fits;
  }
  return fits;
}
