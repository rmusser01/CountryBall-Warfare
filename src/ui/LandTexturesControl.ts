import { GRASS_OVERLAY_TILE, GRASS_SIDE_TILE, TILE_BYTES, TILE_PX, paintTiles, type LandPack } from '../render/LandTiles';
import { VoxelMaterial, type BiomeId } from '../sim/game/Types';
import type { SavedLandPack } from '../storage/LandPackStore';

export interface LandTexturesDeps {
  get(): SavedLandPack;
  /** Shows the pack in the game and remembers it; false when it could not be remembered. */
  set(next: SavedLandPack): boolean;
  readPack(file: File): Promise<LandPack>;
  readPicture(file: File): Promise<Uint8Array>;
}

const TILES: ReadonlyArray<[tile: number, label: string]> = [
  [VoxelMaterial.GRASS, 'Grass top'],
  [GRASS_SIDE_TILE, 'Grass side'],
  [VoxelMaterial.DIRT, 'Dirt'],
  [VoxelMaterial.ROCK, 'Rock'],
  [VoxelMaterial.SAND, 'Sand'],
  [VoxelMaterial.SNOW, 'Snow'],
  [VoxelMaterial.CHARRED, 'Charred'],
  [VoxelMaterial.BEDROCK, 'Bedrock'],
  [VoxelMaterial.STEEL, 'Steel'],
  [VoxelMaterial.BRICK, 'Brick'],
  [VoxelMaterial.CONCRETE, 'Concrete'],
  [VoxelMaterial.GLASS, 'Glass'],
  [VoxelMaterial.WOOD, 'Wood'],
  [VoxelMaterial.ICE, 'Ice'],
  [VoxelMaterial.OIL, 'Oil'],
];

/** Previews of the land's textures, with ways to bring your own. `show` repaints them for a biome. */
export function buildLandTexturesControl(deps: LandTexturesDeps): { el: HTMLElement; show(biome: BiomeId): void } {
  const el = document.createElement('div');
  el.className = 'land-textures';
  const label = document.createElement('span');
  label.className = 'setup-label';
  label.textContent = 'Land textures';
  const status = document.createElement('div');
  status.className = 'land-textures-status';
  status.setAttribute('role', 'status');

  let biome: BiomeId = 'temperate';
  let painted: BiomeId | null = null;
  let target = 0; // the tile the picture picker was opened for
  const canvases: HTMLCanvasElement[] = [];
  const buttons: HTMLButtonElement[] = [];

  const paint = (): void => {
    painted = biome;
    const pixels = paintTiles(biome, deps.get().pack);
    TILES.forEach(([tile], i) => {
      const ctx = canvases[i].getContext('2d');
      if (!ctx) return;
      const image = ctx.createImageData(TILE_PX, TILE_PX);
      image.data.set(pixels.subarray(tile * TILE_BYTES, (tile + 1) * TILE_BYTES));
      ctx.putImageData(image, 0, 0);
    });
  };
  const describe = (): string => {
    const { name, pack } = deps.get();
    if (Object.keys(pack).length === 0) return 'Click a tile to use your own picture. Yours stay on this device; only you see them.';
    return `${name || 'Your own pictures'} · only you see these.`;
  };
  const sync = (message = describe()): void => {
    status.textContent = message;
    reset.disabled = Object.keys(deps.get().pack).length === 0;
    paint();
  };
  const apply = (next: SavedLandPack): void => {
    const kept = deps.set(next);
    sync(kept || Object.keys(next.pack).length === 0 ? undefined : 'In use until you close the game: this browser has no room to remember them.');
  };
  /** Runs a pick with every button off; its error message goes to the status line and nothing changes. */
  const run = async (job: () => Promise<SavedLandPack>): Promise<void> => {
    for (const b of buttons) b.disabled = true;
    status.textContent = 'Reading…';
    let next: SavedLandPack | null = null;
    let problem = '';
    try {
      next = await job();
    } catch (e) {
      problem = e instanceof Error ? e.message : 'That file could not be read.';
    }
    for (const b of buttons) b.disabled = false;
    if (next) apply(next);
    else sync(problem);
  };

  const button = (text: string, onClick: () => void): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn btn-sm';
    b.textContent = text;
    b.addEventListener('click', onClick);
    buttons.push(b);
    return b;
  };
  const picker = (accept: string, onFile: (f: File) => void): HTMLInputElement => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.style.display = 'none';
    input.addEventListener('change', () => {
      const f = input.files?.[0];
      input.value = '';
      if (f) onFile(f);
    });
    return input;
  };

  const packInput = picker('.zip,application/zip', (f) =>
    void run(async () => ({ name: f.name.replace(/\.zip$/i, '').slice(0, 60), pack: await deps.readPack(f) })),
  );
  const pictureInput = picker('image/*', (f) => {
    const tile = target;
    void run(async () => {
      const picture = await deps.readPicture(f);
      const { name, pack } = deps.get();
      const next: LandPack = { ...pack, [tile]: picture };
      if (tile === GRASS_SIDE_TILE) delete next[GRASS_OVERLAY_TILE]; // it belongs to the pack's own side
      return { name, pack: next };
    });
  });

  const swatches = document.createElement('div');
  swatches.className = 'land-textures-tiles';
  for (const [tile, name] of TILES) {
    const b = button('', () => {
      target = tile;
      pictureInput.click();
    });
    b.className = 'land-tile';
    b.title = `${name}: choose a picture`;
    b.setAttribute('aria-label', b.title);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = TILE_PX;
    canvases.push(canvas);
    b.appendChild(canvas);
    swatches.appendChild(b);
  }

  const row = document.createElement('div');
  row.className = 'land-textures-row';
  row.appendChild(button('Import pack…', () => packInput.click()));
  const reset = button('Reset', () => apply({ name: '', pack: {} }));
  row.appendChild(reset);
  for (const part of [label, swatches, row, status, packInput, pictureInput]) el.appendChild(part);
  sync();

  return {
    el,
    show(next) {
      biome = next;
      if (painted !== biome) paint();
    },
  };
}
