/**
 * Linear-time O(W × H) scanline polygon rasterizer, Felzenszwalb–Huttenlocher
 * exact 2D Euclidean Distance Transform (EDT), 4-neighbor connected components,
 * and polygon geometry validation helpers.
 *
 * Pure TypeScript — zero DOM, Node, or rendering dependencies.
 */

export type Point2D = readonly [number, number];

const EDT_INF = 1e20;
const EDT_INF_CHECK = 1e19;
const GEOM_EPS = 1e-12;

/**
 * Scanline-fills one or more polygon rings into a row-major `Uint8Array` mask
 * (`index = z * width + x`).
 *
 * Each ring is rasterized independently using even-odd horizontal crossings
 * sampled at pixel row centers `z + 0.5`, so multiple/overlapping rings union
 * cleanly without canceling each other out. Uses a single pre-allocated
 * `Float64Array` crossing buffer with zero per-row heap allocations.
 *
 * @returns Number of distinct mask cells changed to `writeValue`.
 */
export function rasterizePolygonsIntoMask(
  rings: ReadonlyArray<ReadonlyArray<Point2D>>,
  width: number,
  height: number,
  mapX: (x: number) => number,
  mapZ: (z: number) => number,
  outMask: Uint8Array,
  writeValue = 1,
): number {
  if (width <= 0 || height <= 0 || rings.length === 0) return 0;

  let maxRingLen = 0;
  for (let r = 0; r < rings.length; r++) {
    const len = rings[r].length;
    if (len > maxRingLen) maxRingLen = len;
  }
  if (maxRingLen < 3) return 0;

  // Single pre-allocation reused across all rings and scanlines.
  const vx = new Float64Array(maxRingLen);
  const vz = new Float64Array(maxRingLen);
  const crossings = new Float64Array(maxRingLen);

  let written = 0;

  for (let r = 0; r < rings.length; r++) {
    const ring = rings[r];
    const n = ring.length;
    if (n < 3) continue;

    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < n; i++) {
      const pt = ring[i];
      const mx = mapX(pt[0]);
      const mz = mapZ(pt[1]);
      vx[i] = mx;
      vz[i] = mz;
      if (mz < minZ) minZ = mz;
      if (mz > maxZ) maxZ = mz;
    }

    const zStart = Math.max(0, Math.floor(minZ));
    const zEnd = Math.min(height - 1, Math.floor(maxZ));
    if (zStart > zEnd) continue;

    for (let z = zStart; z <= zEnd; z++) {
      const sy = z + 0.5;
      let count = 0;

      for (let i = 0, j = n - 1; i < n; j = i++) {
        const z0 = vz[j];
        const z1 = vz[i];
        if ((z0 <= sy && z1 > sy) || (z1 <= sy && z0 > sy)) {
          crossings[count++] = vx[j] + ((sy - z0) / (z1 - z0)) * (vx[i] - vx[j]);
        }
      }

      if (count < 2) continue;

      // In-place insertion sort (zero allocations; count is typically 2..8).
      for (let i = 1; i < count; i++) {
        const key = crossings[i];
        let k = i - 1;
        while (k >= 0 && crossings[k] > key) {
          crossings[k + 1] = crossings[k];
          k--;
        }
        crossings[k + 1] = key;
      }

      const rowOffset = z * width;
      for (let k = 0; k + 1 < count; k += 2) {
        const x0 = crossings[k];
        const x1 = crossings[k + 1];
        if (x1 <= x0) continue;

        let ix0 = Math.ceil(x0 - 0.5);
        let ix1 = Math.floor(x1 - 0.5);
        if (ix0 < 0) ix0 = 0;
        if (ix1 >= width) ix1 = width - 1;

        for (let x = ix0; x <= ix1; x++) {
          const idx = rowOffset + x;
          if (outMask[idx] !== writeValue) {
            outMask[idx] = writeValue;
            written++;
          }
        }
      }
    }
  }

  return written;
}

/**
 * Exact 1D squared Euclidean Distance Transform (Felzenszwalb & Huttenlocher, 2012).
 * Computes `out[q] = min_p ((q - p)^2 + f[p])` in O(n) time using pre-allocated
 * scratch buffers `v` (length >= n) and `z` (length >= n + 1).
 */
function edt1d(
  f: Float64Array,
  n: number,
  out: Float64Array,
  v: Int32Array,
  z: Float64Array,
): void {
  let k = -1;

  for (let q = 0; q < n; q++) {
    const fq = f[q];
    if (fq >= EDT_INF_CHECK) continue;

    if (k < 0) {
      k = 0;
      v[0] = q;
      z[0] = -Infinity;
      z[1] = Infinity;
      continue;
    }

    const qSq = q * q;
    let vk = v[k];
    let s = (fq + qSq - (f[vk] + vk * vk)) / (2 * (q - vk));
    while (s <= z[k]) {
      k--;
      vk = v[k];
      s = (fq + qSq - (f[vk] + vk * vk)) / (2 * (q - vk));
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = Infinity;
  }

  if (k < 0) {
    for (let q = 0; q < n; q++) {
      out[q] = EDT_INF;
    }
    return;
  }

  let envIdx = 0;
  for (let q = 0; q < n; q++) {
    while (z[envIdx + 1] < q) {
      envIdx++;
    }
    const p = v[envIdx];
    const dq = q - p;
    out[q] = dq * dq + f[p];
  }
}

/**
 * Computes an exact 2D Signed Distance Field in voxel units from a binary mask:
 * - Land (`mask[i] !== 0`): positive Euclidean distance to nearest water cell.
 * - Water (`mask[i] === 0`): negative Euclidean distance to nearest land cell.
 *
 * Edge cases:
 * - All-zero mask fills with `-Math.hypot(width, height)`.
 * - All-non-zero mask fills with `+Math.hypot(width, height)`.
 *
 * Runs in O(W × H) time with zero per-row or per-column heap allocations.
 */
export function computeSignedDistanceField(
  mask: Uint8Array,
  width: number,
  height: number,
  outSdf?: Float32Array,
): Float32Array {
  const len = width * height;
  const sdf = outSdf && outSdf.length >= len ? outSdf : new Float32Array(len);
  if (len === 0) return sdf;

  let hasLand = false;
  let hasWater = false;
  for (let i = 0; i < len; i++) {
    if (mask[i] !== 0) {
      hasLand = true;
    } else {
      hasWater = true;
    }
    if (hasLand && hasWater) break;
  }

  if (!hasLand || !hasWater) {
    const fillVal = hasLand ? Math.hypot(width, height) : -Math.hypot(width, height);
    sdf.fill(fillVal, 0, len);
    return sdf;
  }

  const maxDim = Math.max(width, height);
  const f = new Float64Array(maxDim);
  const d = new Float64Array(maxDim);
  const v = new Int32Array(maxDim);
  const zBuf = new Float64Array(maxDim + 1);
  const passBuf = new Float32Array(len);

  // Pass 1: Inside distance (from land cells to nearest water cell).
  for (let z = 0; z < height; z++) {
    const row = z * width;
    for (let x = 0; x < width; x++) {
      f[x] = mask[row + x] === 0 ? 0 : EDT_INF;
    }
    edt1d(f, width, d, v, zBuf);
    for (let x = 0; x < width; x++) {
      passBuf[row + x] = d[x];
    }
  }
  for (let x = 0; x < width; x++) {
    for (let z = 0; z < height; z++) {
      f[z] = passBuf[z * width + x];
    }
    edt1d(f, height, d, v, zBuf);
    for (let z = 0; z < height; z++) {
      const idx = z * width + x;
      if (mask[idx] !== 0) {
        sdf[idx] = Math.sqrt(d[z]);
      }
    }
  }

  // Pass 2: Outside distance (from water cells to nearest land cell).
  for (let z = 0; z < height; z++) {
    const row = z * width;
    for (let x = 0; x < width; x++) {
      f[x] = mask[row + x] !== 0 ? 0 : EDT_INF;
    }
    edt1d(f, width, d, v, zBuf);
    for (let x = 0; x < width; x++) {
      passBuf[row + x] = d[x];
    }
  }
  for (let x = 0; x < width; x++) {
    for (let z = 0; z < height; z++) {
      f[z] = passBuf[z * width + x];
    }
    edt1d(f, height, d, v, zBuf);
    for (let z = 0; z < height; z++) {
      const idx = z * width + x;
      if (mask[idx] === 0) {
        sdf[idx] = -Math.sqrt(d[z]);
      }
    }
  }

  return sdf;
}

/**
 * Computes exact inside-only Euclidean distance to the nearest water cell
 * restricted to the `[minX..maxX] × [minZ..maxZ]` sub-rectangle.
 *
 * Uses 1-cell zero padding outside the sub-rectangle so land cells touching the
 * tight bounding box edge receive exact coastal interior distances, while water
 * cells (`mask === 0`) inside the box receive `0`.
 */
export function computeTightBboxInteriorDist(
  mask: Uint8Array,
  width: number,
  height: number,
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number,
): { width: number; height: number; minX: number; minZ: number; dist: Float32Array } {
  const cMinX = Math.max(0, Math.floor(minX));
  const cMaxX = Math.min(width - 1, Math.floor(maxX));
  const cMinZ = Math.max(0, Math.floor(minZ));
  const cMaxZ = Math.min(height - 1, Math.floor(maxZ));

  if (cMinX > cMaxX || cMinZ > cMaxZ) {
    return {
      width: 0,
      height: 0,
      minX: cMinX,
      minZ: cMinZ,
      dist: new Float32Array(0),
    };
  }

  const subW = cMaxX - cMinX + 1;
  const subH = cMaxZ - cMinZ + 1;
  const padW = subW + 2;
  const padH = subH + 2;
  const maxDim = Math.max(padW, padH);

  const f = new Float64Array(maxDim);
  const d = new Float64Array(maxDim);
  const v = new Int32Array(maxDim);
  const zBuf = new Float64Array(maxDim + 1);
  const passBuf = new Float32Array(subW * subH);
  const dist = new Float32Array(subW * subH);

  // Horizontal pass with 1-cell zero padding on left & right.
  for (let lz = 0; lz < subH; lz++) {
    const maskRow = (cMinZ + lz) * width + cMinX;
    const subRow = lz * subW;
    f[0] = 0;
    f[padW - 1] = 0;
    for (let lx = 0; lx < subW; lx++) {
      f[lx + 1] = mask[maskRow + lx] !== 0 ? EDT_INF : 0;
    }
    edt1d(f, padW, d, v, zBuf);
    for (let lx = 0; lx < subW; lx++) {
      passBuf[subRow + lx] = d[lx + 1];
    }
  }

  // Vertical pass with 1-cell zero padding on top & bottom.
  for (let lx = 0; lx < subW; lx++) {
    f[0] = 0;
    f[padH - 1] = 0;
    for (let lz = 0; lz < subH; lz++) {
      f[lz + 1] = passBuf[lz * subW + lx];
    }
    edt1d(f, padH, d, v, zBuf);
    for (let lz = 0; lz < subH; lz++) {
      dist[lz * subW + lx] = Math.sqrt(d[lz + 1]);
    }
  }

  return { width: subW, height: subH, minX: cMinX, minZ: cMinZ, dist };
}

/**
 * Labels 4-neighbor connected components of non-zero cells in `mask`.
 * `labels[i] = 0` for background/water and `1..count` for land components.
 */
export function labelConnectedComponents(
  mask: Uint8Array,
  width: number,
  height: number,
): { count: number; labels: Int32Array } {
  const len = width * height;
  const labels = new Int32Array(len);
  if (len <= 0) return { count: 0, labels };

  const queue = new Int32Array(len);
  let count = 0;

  for (let start = 0; start < len; start++) {
    if (mask[start] === 0 || labels[start] !== 0) continue;

    count++;
    labels[start] = count;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;

    while (head < tail) {
      const idx = queue[head++];
      const x = idx % width;
      const z = (idx - x) / width;

      if (x > 0) {
        const nIdx = idx - 1;
        if (mask[nIdx] !== 0 && labels[nIdx] === 0) {
          labels[nIdx] = count;
          queue[tail++] = nIdx;
        }
      }
      if (x + 1 < width) {
        const nIdx = idx + 1;
        if (mask[nIdx] !== 0 && labels[nIdx] === 0) {
          labels[nIdx] = count;
          queue[tail++] = nIdx;
        }
      }
      if (z > 0) {
        const nIdx = idx - width;
        if (mask[nIdx] !== 0 && labels[nIdx] === 0) {
          labels[nIdx] = count;
          queue[tail++] = nIdx;
        }
      }
      if (z + 1 < height) {
        const nIdx = idx + width;
        if (mask[nIdx] !== 0 && labels[nIdx] === 0) {
          labels[nIdx] = count;
          queue[tail++] = nIdx;
        }
      }
    }
  }

  return { count, labels };
}

/**
 * Counts 4-neighbor connected components of non-zero cells in `mask`.
 */
export function countConnectedComponents(
  mask: Uint8Array,
  width: number,
  height: number,
): number {
  return labelConnectedComponents(mask, width, height).count;
}

/**
 * Signed area of a polygon ring via the shoelace formula.
 * Positive for CCW rings in standard Cartesian (+x right, +y up) coordinates.
 */
export function polygonSignedArea(ring: ReadonlyArray<Point2D>): number {
  const n = ring.length;
  if (n < 3) return 0;

  let sum = 0;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    sum += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  }
  return sum * 0.5;
}

function orient2D(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
): number {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

function pointOnSegment(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  px: number,
  py: number,
): boolean {
  return (
    px >= Math.min(ax, bx) - GEOM_EPS &&
    px <= Math.max(ax, bx) + GEOM_EPS &&
    py >= Math.min(ay, by) - GEOM_EPS &&
    py <= Math.max(ay, by) + GEOM_EPS
  );
}

function segmentsIntersect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): boolean {
  if (
    Math.max(ax, bx) < Math.min(cx, dx) - GEOM_EPS ||
    Math.max(cx, dx) < Math.min(ax, bx) - GEOM_EPS ||
    Math.max(ay, by) < Math.min(cy, dy) - GEOM_EPS ||
    Math.max(cy, dy) < Math.min(ay, by) - GEOM_EPS
  ) {
    return false;
  }

  const d1 = orient2D(ax, ay, bx, by, cx, cy);
  const d2 = orient2D(ax, ay, bx, by, dx, dy);
  const d3 = orient2D(cx, cy, dx, dy, ax, ay);
  const d4 = orient2D(cx, cy, dx, dy, bx, by);

  if (
    ((d1 > GEOM_EPS && d2 < -GEOM_EPS) || (d1 < -GEOM_EPS && d2 > GEOM_EPS)) &&
    ((d3 > GEOM_EPS && d4 < -GEOM_EPS) || (d3 < -GEOM_EPS && d4 > GEOM_EPS))
  ) {
    return true;
  }

  if (Math.abs(d1) <= GEOM_EPS && pointOnSegment(ax, ay, bx, by, cx, cy)) return true;
  if (Math.abs(d2) <= GEOM_EPS && pointOnSegment(ax, ay, bx, by, dx, dy)) return true;
  if (Math.abs(d3) <= GEOM_EPS && pointOnSegment(cx, cy, dx, dy, ax, ay)) return true;
  if (Math.abs(d4) <= GEOM_EPS && pointOnSegment(cx, cy, dx, dy, bx, by)) return true;

  return false;
}

/**
 * Checks whether any two non-adjacent edges of a polygon ring intersect
 * (proper crossing, touching vertex, or collinear overlap), handling closed
 * loop wrap-around and optional repeated closing vertex cleanly.
 */
export function hasSelfIntersection(ring: ReadonlyArray<Point2D>): boolean {
  let n = ring.length;
  while (
    n > 1 &&
    ring[n - 1][0] === ring[0][0] &&
    ring[n - 1][1] === ring[0][1]
  ) {
    n--;
  }
  if (n < 4) return false;

  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];

    for (let j = i + 2; j < n; j++) {
      // Edge 0 and edge (n - 1) share vertex 0 and are adjacent.
      if (i === 0 && j === n - 1) continue;

      const c = ring[j];
      const d = ring[(j + 1) % n];
      if (segmentsIntersect(a[0], a[1], b[0], b[1], c[0], c[1], d[0], d[1])) {
        return true;
      }
    }
  }

  return false;
}
