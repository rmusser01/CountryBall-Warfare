# Side View map styles: plan

**Spec:** `docs/superpowers/specs/2026-12-25-side-view-map-styles-design.md`. Built in one session, test first.

**Constraints:** the four existing styles build byte-identical maps (their recorded hashes stay); every z slice of
a strip is identical; no new dependency.

1. **Shapes** — `src/sim/voxel/StripShapes.ts`: `drawShape(style, W, H, water, seed): Uint8Array` (1 = solid,
   `[y * W + x]`), or a material for built parts. `generateStrip` colours it and uses it for the four new ids.
   Tests in `tests/sim/strip-styles.test.ts`: identical slices, same seed same map, 24 starts in every size, sea
   at both ends (not the Grotto), a trait per style (islands counted, overhang above open ground, mirrored forts,
   sealed Grotto), every sea depth, rope anchors.
2. **Roofs** — `VoxelGrid.roofed`; `getSurfaceY` sees past a strip's roof; `skyAir` uses the largest cave when
   roofed; crates start below the roof; the two computer-player teleports use `getSurfaceY`.
3. **Sky weapons** — `SKY_WEAPONS` in `Weapons.ts`; zeroed after the ammo rules, left out of crates (super ones too).
4. **Screens** — labels, protocol list, setup and lobby notes, weapon panel reason, editor resize keeps the roof.
5. **Check** — full tests, build, look at each style in the game, computer players finish a Grotto match.

**Review focus:** ammo rules that hand out Airstrikes on a Grotto; a Grotto with a deep sea (the board is taller,
the roof must still reach the top); a crate when every spot is under the roof; an edited Grotto played as a saved
map; a resized Grotto in the editor.
