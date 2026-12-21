import {
  COUNTRY_MAP_IDS,
  type BiomeId,
  type CountryMapConfig,
  type CountryMapId,
  type ResolvedCountryMap,
} from '../game/Types';
import { createRng } from './Prng';

export type Point2D = readonly [number, number];

export type ReliefFeature =
  | {
      readonly kind: 'ridge';
      readonly points: ReadonlyArray<Point2D>;
      readonly width: number;
      readonly height: number;
    }
  | {
      readonly kind: 'peak';
      readonly x: number;
      readonly z: number;
      readonly radius: number;
      readonly height: number;
    }
  | {
      readonly kind: 'plateau';
      readonly x: number;
      readonly z: number;
      readonly rx: number;
      readonly rz: number;
      readonly height: number;
    }
  | {
      readonly kind: 'basin';
      readonly x: number;
      readonly z: number;
      readonly rx: number;
      readonly rz: number;
      readonly depth: number;
    };

export interface CountryShapeDef {
  readonly id: CountryMapId;
  readonly name: string;
  readonly defaultBiome: BiomeId;
  /** Simplified geographic (lon, lat) degree rings, ordered largest mainland first. */
  readonly geoRings: ReadonlyArray<ReadonlyArray<Point2D>>;
  /** Optional [scaleX, scaleZ] broadening multiplier for narrow/elongated countries. */
  readonly aspectPad?: readonly [number, number];
  /** 1–4 geography-inspired relief features in normalized [-1, 1] × [-1, 1] country space. */
  readonly relief: ReadonlyArray<ReliefFeature>;
}

export interface ProjectedCountryShape {
  readonly id: CountryMapId;
  readonly name: string;
  readonly defaultBiome: BiomeId;
  /** Projected polygons normalized into [-1, 1] × [-1, 1], centered at (0, 0), +x = East, -z = North. */
  readonly polygons: ReadonlyArray<ReadonlyArray<Point2D>>;
  /** Combined normalized bounding box (max half-extent = 1.0). */
  readonly bounds: {
    readonly minX: number;
    readonly maxX: number;
    readonly minZ: number;
    readonly maxZ: number;
  };
  /** Width / height ratio of the projected combined bounding box. */
  readonly aspectRatio: number;
  /** Unsigned area of each ring in normalized space (parallel to polygons). */
  readonly ringAreas: readonly number[];
  readonly relief: ReadonlyArray<ReliefFeature>;
}

const VALID_COUNTRY_ID_SET = new Set<string>(COUNTRY_MAP_IDS);

export function isCountryMapId(value: string): value is CountryMapId {
  return VALID_COUNTRY_ID_SET.has(value);
}

/**
 * Geographic (lon, lat) polygon definitions for all 25 real roster nations.
 * Rings are ordered largest primary mainland first (`geoRings[0]`), with iconic
 * secondary islands following where applicable.
 */
export const COUNTRY_SHAPES: Readonly<Record<CountryMapId, CountryShapeDef>> = {
  poland: {
    id: 'poland',
    name: 'Poland',
    defaultBiome: 'temperate',
    geoRings: [
      [
        [14.2, 53.9],
        [15.6, 54.2],
        [16.8, 54.55],
        [18.35, 54.83],
        [18.9, 54.35],
        [19.65, 54.45],
        [21.2, 54.35],
        [22.8, 54.35],
        [23.5, 53.95],
        [23.95, 52.85],
        [23.6, 52.05],
        [24.15, 50.85],
        [23.2, 50.0],
        [22.85, 49.05],
        [21.4, 49.4],
        [20.0, 49.15],
        [18.9, 49.5],
        [17.7, 50.2],
        [16.6, 50.15],
        [15.8, 50.75],
        [14.85, 50.88],
        [14.65, 51.65],
        [14.55, 52.4],
        [14.15, 52.85],
        [14.4, 53.45],
      ],
    ],
    relief: [
      {
        kind: 'ridge',
        points: [
          [-0.25, 0.72],
          [0.18, 0.82],
          [0.68, 0.76],
        ],
        width: 0.24,
        height: 0.85,
      },
      {
        kind: 'ridge',
        points: [
          [-0.82, 0.3],
          [-0.42, 0.56],
        ],
        width: 0.2,
        height: 0.55,
      },
      { kind: 'basin', x: -0.05, z: -0.32, rx: 0.58, rz: 0.34, depth: 0.22 },
    ],
  },

  usa: {
    id: 'usa',
    name: 'USA',
    defaultBiome: 'temperate',
    geoRings: [
      [
        [-124.7, 48.4],
        [-122.8, 49.0],
        [-114.0, 49.0],
        [-104.0, 49.0],
        [-95.2, 49.0],
        [-92.0, 48.1],
        [-89.5, 47.9],
        [-92.1, 46.8],
        [-87.8, 46.5],
        [-87.7, 43.0],
        [-87.2, 41.7],
        [-86.3, 43.2],
        [-85.1, 45.7],
        [-83.4, 45.4],
        [-82.4, 43.0],
        [-83.1, 41.7],
        [-80.5, 42.2],
        [-78.9, 43.3],
        [-76.2, 44.1],
        [-74.8, 45.0],
        [-71.5, 45.0],
        [-69.2, 47.4],
        [-67.0, 45.0],
        [-70.0, 43.5],
        [-70.0, 41.7],
        [-72.0, 41.3],
        [-74.0, 40.5],
        [-75.5, 38.0],
        [-75.5, 35.3],
        [-78.0, 33.9],
        [-81.1, 32.0],
        [-81.4, 30.6],
        [-80.0, 25.8],
        [-81.2, 25.1],
        [-82.8, 27.6],
        [-84.2, 30.0],
        [-87.5, 30.3],
        [-89.3, 29.2],
        [-93.8, 29.7],
        [-97.2, 27.8],
        [-97.2, 25.9],
        [-99.5, 27.5],
        [-101.5, 29.8],
        [-103.3, 29.0],
        [-106.5, 31.8],
        [-109.0, 31.3],
        [-111.1, 31.3],
        [-114.7, 32.7],
        [-117.1, 32.5],
        [-118.5, 34.0],
        [-120.6, 34.5],
        [-122.4, 37.8],
        [-124.3, 40.4],
        [-124.5, 42.8],
        [-124.0, 46.2],
      ],
    ],
    relief: [
      {
        kind: 'ridge',
        points: [
          [-0.6, -0.45],
          [-0.44, -0.1],
          [-0.32, 0.22],
        ],
        width: 0.22,
        height: 0.92,
      },
      {
        kind: 'ridge',
        points: [
          [-0.86, -0.42],
          [-0.84, -0.08],
          [-0.74, 0.16],
        ],
        width: 0.14,
        height: 0.68,
      },
      {
        kind: 'ridge',
        points: [
          [0.72, -0.22],
          [0.54, 0.02],
          [0.38, 0.18],
        ],
        width: 0.16,
        height: 0.58,
      },
      { kind: 'basin', x: 0.02, z: 0.02, rx: 0.34, rz: 0.3, depth: 0.28 },
    ],
  },

  uk: {
    id: 'uk',
    name: 'UK',
    defaultBiome: 'temperate',
    geoRings: [
      // Great Britain
      [
        [-5.0, 58.6],
        [-3.1, 58.65],
        [-3.8, 57.65],
        [-1.8, 57.6],
        [-2.1, 56.9],
        [-2.7, 56.0],
        [-1.6, 55.5],
        [-0.1, 53.7],
        [0.3, 52.9],
        [1.75, 52.6],
        [1.4, 51.9],
        [0.7, 51.5],
        [1.4, 51.1],
        [0.2, 50.75],
        [-1.4, 50.7],
        [-3.5, 50.3],
        [-5.7, 50.07],
        [-4.9, 50.5],
        [-3.1, 51.3],
        [-5.25, 51.8],
        [-4.1, 52.5],
        [-4.7, 53.3],
        [-3.1, 53.4],
        [-3.6, 54.5],
        [-4.8, 54.9],
        [-5.6, 55.4],
        [-5.4, 56.4],
        [-6.2, 57.4],
        [-5.4, 58.1],
      ],
      // Northern Ireland
      [
        [-7.3, 55.2],
        [-6.1, 55.25],
        [-5.5, 54.5],
        [-6.0, 54.05],
        [-7.5, 54.15],
        [-8.1, 54.45],
        [-7.4, 54.8],
      ],
    ],
    relief: [
      { kind: 'peak', x: -0.05, z: -0.62, radius: 0.28, height: 0.85 },
      {
        kind: 'ridge',
        points: [
          [0.12, -0.15],
          [0.18, 0.25],
        ],
        width: 0.16,
        height: 0.55,
      },
      { kind: 'peak', x: -0.08, z: 0.42, radius: 0.2, height: 0.6 },
    ],
  },

  france: {
    id: 'france',
    name: 'France',
    defaultBiome: 'temperate',
    geoRings: [
      // Mainland L'Hexagone
      [
        [1.8, 51.0],
        [2.55, 51.1],
        [4.2, 50.2],
        [6.0, 49.5],
        [8.2, 49.0],
        [7.6, 47.6],
        [6.1, 46.2],
        [7.0, 45.8],
        [6.8, 44.8],
        [7.5, 43.8],
        [5.4, 43.3],
        [3.2, 43.25],
        [3.15, 42.45],
        [0.5, 42.7],
        [-1.75, 43.35],
        [-1.2, 44.7],
        [-1.2, 46.2],
        [-2.2, 47.2],
        [-4.75, 48.35],
        [-3.9, 48.7],
        [-1.6, 48.65],
        [-1.9, 49.65],
        [-1.1, 49.4],
        [0.1, 49.5],
        [1.55, 50.2],
      ],
      // Corsica
      [
        [9.4, 43.0],
        [9.55, 42.1],
        [9.25, 41.38],
        [8.65, 41.9],
        [8.6, 42.55],
        [8.95, 42.75],
      ],
    ],
    relief: [
      { kind: 'peak', x: 0.38, z: 0.12, radius: 0.26, height: 0.95 },
      {
        kind: 'ridge',
        points: [
          [-0.48, 0.62],
          [0.05, 0.72],
        ],
        width: 0.18,
        height: 0.8,
      },
      { kind: 'plateau', x: 0.04, z: 0.16, rx: 0.28, rz: 0.24, height: 0.52 },
    ],
  },

  germany: {
    id: 'germany',
    name: 'Germany',
    defaultBiome: 'temperate',
    geoRings: [
      [
        [8.6, 54.9],
        [9.5, 54.85],
        [10.8, 54.4],
        [11.9, 54.15],
        [13.5, 54.55],
        [14.25, 53.9],
        [14.4, 52.8],
        [14.7, 51.8],
        [14.95, 51.15],
        [13.8, 50.7],
        [12.2, 50.25],
        [13.8, 48.8],
        [13.0, 47.6],
        [11.0, 47.4],
        [9.6, 47.55],
        [7.6, 47.6],
        [7.7, 48.6],
        [8.2, 49.0],
        [6.4, 49.5],
        [6.1, 50.75],
        [5.9, 51.1],
        [6.7, 52.2],
        [7.1, 53.3],
        [8.5, 53.85],
      ],
    ],
    relief: [
      {
        kind: 'ridge',
        points: [
          [-0.22, 0.88],
          [0.45, 0.85],
        ],
        width: 0.22,
        height: 0.92,
      },
      { kind: 'plateau', x: -0.15, z: 0.35, rx: 0.34, rz: 0.28, height: 0.45 },
      { kind: 'basin', x: 0.05, z: -0.42, rx: 0.5, rz: 0.32, depth: 0.24 },
    ],
  },

  russia: {
    id: 'russia',
    name: 'Russia',
    defaultBiome: 'alpine',
    aspectPad: [1, 1.35],
    geoRings: [
      // Mainland Eurasia (continuous positive longitudes through Chukotka)
      [
        [28.0, 60.5],
        [30.8, 62.0],
        [29.5, 66.5],
        [31.2, 69.7],
        [40.5, 67.5],
        [37.0, 65.5],
        [41.0, 65.0],
        [44.5, 68.5],
        [53.0, 68.3],
        [64.0, 69.5],
        [71.5, 72.5],
        [74.0, 68.0],
        [84.0, 72.5],
        [104.0, 77.2],
        [113.0, 73.5],
        [127.0, 73.0],
        [142.0, 72.0],
        [160.0, 70.0],
        [179.0, 68.8],
        [189.5, 66.0],
        [178.0, 64.5],
        [172.0, 60.5],
        [163.5, 56.0],
        [157.5, 51.0],
        [155.2, 56.0],
        [162.5, 61.5],
        [151.0, 59.5],
        [141.0, 58.0],
        [138.0, 54.0],
        [140.5, 51.0],
        [135.5, 44.0],
        [131.0, 42.5],
        [133.5, 48.0],
        [127.5, 50.0],
        [120.5, 53.0],
        [116.0, 49.8],
        [104.0, 50.5],
        [93.0, 50.2],
        [86.5, 49.2],
        [79.5, 51.0],
        [73.5, 54.0],
        [63.0, 54.0],
        [55.0, 51.0],
        [48.0, 46.0],
        [47.5, 41.5],
        [40.0, 43.4],
        [37.0, 45.2],
        [39.5, 47.5],
        [39.0, 50.0],
        [32.0, 52.2],
        [31.0, 55.5],
        [27.8, 57.8],
        [28.5, 59.8],
      ],
      // Sakhalin (slightly offset east so Tatar Strait stays cleanly open on 64x64)
      [
        [145.6, 54.4],
        [146.5, 51.0],
        [146.1, 46.8],
        [144.6, 45.8],
        [144.3, 49.5],
        [144.6, 53.3],
      ],
    ],
    relief: [
      {
        kind: 'ridge',
        points: [
          [-0.58, -0.25],
          [-0.6, 0.25],
        ],
        width: 0.14,
        height: 0.72,
      },
      {
        kind: 'ridge',
        points: [
          [-0.82, 0.4],
          [-0.68, 0.48],
        ],
        width: 0.14,
        height: 0.85,
      },
      {
        kind: 'ridge',
        points: [
          [0.28, -0.14],
          [0.54, 0.04],
        ],
        width: 0.18,
        height: 0.78,
      },
      { kind: 'basin', x: -0.35, z: -0.05, rx: 0.24, rz: 0.25, depth: 0.24 },
    ],
  },

  japan: {
    id: 'japan',
    name: 'Japan',
    defaultBiome: 'volcanic',
    geoRings: [
      // Honshu (primary mainland)
      [
        [140.2, 41.2],
        [141.5, 41.4],
        [142.2, 39.6],
        [141.2, 38.2],
        [141.0, 36.2],
        [140.9, 35.6],
        [139.9, 34.8],
        [139.7, 35.4],
        [138.8, 34.5],
        [137.0, 34.5],
        [135.8, 33.4],
        [135.0, 34.4],
        [133.5, 34.35],
        [130.9, 33.9],
        [131.4, 34.7],
        [132.9, 35.75],
        [135.2, 35.95],
        [136.7, 37.45],
        [137.2, 36.9],
        [138.9, 38.0],
        [139.7, 39.8],
      ],
      // Hokkaido
      [
        [141.7, 45.45],
        [144.3, 44.0],
        [145.6, 43.35],
        [143.2, 42.0],
        [141.0, 42.4],
        [140.7, 41.75],
        [139.9, 42.1],
        [141.3, 43.3],
      ],
      // Kyushu
      [
        [130.8, 33.8],
        [131.9, 33.1],
        [131.4, 31.7],
        [130.6, 30.9],
        [130.0, 32.0],
        [129.5, 33.1],
        [130.2, 33.65],
      ],
      // Shikoku
      [
        [134.0, 34.15],
        [134.75, 33.75],
        [134.2, 33.05],
        [133.4, 33.25],
        [132.85, 32.6],
        [132.2, 33.3],
        [132.95, 33.95],
      ],
    ],
    relief: [
      { kind: 'peak', x: 0.14, z: 0.28, radius: 0.18, height: 1.0 },
      {
        kind: 'ridge',
        points: [
          [0.34, -0.2],
          [0.14, 0.22],
          [-0.25, 0.42],
        ],
        width: 0.15,
        height: 0.72,
      },
      { kind: 'peak', x: 0.56, z: -0.72, radius: 0.22, height: 0.75 },
    ],
  },

  italy: {
    id: 'italy',
    name: 'Italy',
    defaultBiome: 'temperate',
    geoRings: [
      // Mainland peninsula boot
      [
        [6.7, 45.1],
        [7.6, 46.0],
        [9.2, 46.5],
        [11.4, 47.0],
        [12.5, 46.7],
        [13.7, 46.5],
        [13.8, 45.65],
        [12.3, 45.45],
        [12.5, 44.4],
        [13.55, 43.6],
        [14.5, 42.3],
        [16.15, 41.88],
        [15.85, 41.45],
        [17.2, 41.1],
        [18.5, 40.15],
        [18.35, 39.8],
        [17.2, 40.45],
        [16.5, 39.8],
        [17.15, 39.0],
        [16.2, 38.0],
        [15.65, 37.92],
        [15.85, 38.7],
        [15.75, 39.9],
        [14.9, 40.6],
        [14.1, 40.85],
        [12.4, 41.7],
        [11.1, 42.4],
        [10.3, 43.7],
        [8.9, 44.4],
        [7.6, 43.8],
      ],
      // Sicily (clean Strait of Messina separation)
      [
        [15.25, 37.85],
        [14.8, 36.35],
        [13.3, 36.88],
        [12.15, 37.42],
        [13.05, 37.8],
        [14.4, 37.8],
      ],
      // Sardinia
      [
        [9.45, 41.25],
        [9.85, 40.2],
        [9.58, 39.1],
        [8.6, 38.85],
        [8.3, 39.9],
        [8.12, 40.95],
      ],
    ],
    relief: [
      {
        kind: 'ridge',
        points: [
          [-0.65, -0.78],
          [-0.14, -0.94],
          [0.2, -0.84],
        ],
        width: 0.2,
        height: 0.95,
      },
      {
        kind: 'ridge',
        points: [
          [-0.3, -0.45],
          [0.08, -0.05],
          [0.44, 0.38],
          [0.46, 0.65],
        ],
        width: 0.16,
        height: 0.68,
      },
      { kind: 'basin', x: -0.22, z: -0.66, rx: 0.32, rz: 0.15, depth: 0.28 },
      { kind: 'peak', x: 0.22, z: 0.86, radius: 0.16, height: 0.78 },
    ],
  },

  brazil: {
    id: 'brazil',
    name: 'Brazil',
    defaultBiome: 'temperate',
    geoRings: [
      [
        [-67.0, 2.0],
        [-60.5, 5.2],
        [-56.0, 2.0],
        [-51.5, 4.3],
        [-50.0, 1.5],
        [-49.5, -0.5],
        [-44.2, -2.5],
        [-41.0, -2.9],
        [-38.5, -3.7],
        [-35.2, -5.8],
        [-34.8, -7.2],
        [-35.7, -9.6],
        [-38.5, -13.0],
        [-39.2, -17.5],
        [-40.9, -21.5],
        [-43.2, -23.0],
        [-46.3, -24.0],
        [-48.5, -27.6],
        [-50.0, -30.0],
        [-53.4, -33.7],
        [-57.6, -30.2],
        [-54.6, -25.5],
        [-57.8, -20.0],
        [-60.0, -16.0],
        [-65.4, -10.5],
        [-69.5, -11.0],
        [-73.9, -7.5],
        [-70.0, -4.2],
        [-69.5, 0.5],
      ],
    ],
    relief: [
      {
        kind: 'ridge',
        points: [
          [0.58, 0.05],
          [0.38, 0.42],
          [0.14, 0.7],
        ],
        width: 0.24,
        height: 0.7,
      },
      { kind: 'basin', x: -0.35, z: -0.45, rx: 0.46, rz: 0.34, depth: 0.32 },
      { kind: 'peak', x: -0.24, z: -0.78, radius: 0.2, height: 0.65 },
    ],
  },

  canada: {
    id: 'canada',
    name: 'Canada',
    defaultBiome: 'alpine',
    geoRings: [
      // Mainland with deep iconic Hudson Bay scoop
      [
        [-141.0, 69.6],
        [-133.0, 69.4],
        [-124.0, 70.0],
        [-115.0, 68.8],
        [-105.0, 68.5],
        [-95.0, 71.0],
        [-86.0, 68.5],
        [-89.0, 64.0],
        [-94.5, 62.5],
        [-94.0, 58.8],
        [-88.0, 56.5],
        [-82.0, 55.0],
        [-79.5, 51.5],
        [-78.5, 55.2],
        [-77.5, 62.3],
        [-70.0, 61.0],
        [-64.5, 60.2],
        [-55.7, 52.3],
        [-60.0, 50.2],
        [-66.0, 49.5],
        [-64.2, 48.8],
        [-64.8, 46.5],
        [-60.5, 45.8],
        [-66.0, 43.5],
        [-67.2, 45.2],
        [-71.5, 45.0],
        [-75.5, 44.8],
        [-79.2, 43.0],
        [-82.8, 42.0],
        [-82.2, 45.5],
        [-84.5, 46.5],
        [-89.5, 48.0],
        [-95.1, 49.0],
        [-104.0, 49.0],
        [-114.0, 49.0],
        [-123.0, 49.0],
        [-128.0, 52.0],
        [-130.5, 54.5],
        [-135.0, 59.5],
        [-141.0, 60.3],
      ],
      // Baffin Island
      [
        [-84.0, 73.2],
        [-76.0, 72.5],
        [-67.0, 69.0],
        [-62.0, 66.5],
        [-66.0, 62.5],
        [-76.0, 64.5],
        [-73.5, 67.5],
        [-81.0, 70.5],
      ],
      // Newfoundland
      [
        [-55.5, 51.6],
        [-53.5, 49.0],
        [-52.7, 47.5],
        [-54.5, 46.7],
        [-59.3, 47.6],
        [-58.0, 49.5],
      ],
      // Vancouver Island (clean Strait of Georgia separation)
      [
        [-130.5, 50.8],
        [-127.6, 50.0],
        [-125.4, 48.1],
        [-128.0, 48.8],
        [-129.8, 49.9],
        [-130.3, 50.4],
      ],
    ],
    relief: [
      {
        kind: 'ridge',
        points: [
          [-0.86, -0.32],
          [-0.68, 0.08],
          [-0.5, 0.36],
        ],
        width: 0.2,
        height: 0.92,
      },
      { kind: 'plateau', x: 0.06, z: 0.16, rx: 0.38, rz: 0.22, height: 0.48 },
      {
        kind: 'ridge',
        points: [
          [0.44, -0.04],
          [0.64, 0.24],
        ],
        width: 0.18,
        height: 0.58,
      },
    ],
  },

  sweden: {
    id: 'sweden',
    name: 'Sweden',
    defaultBiome: 'alpine',
    aspectPad: [1.22, 1],
    geoRings: [
      [
        [20.55, 69.05],
        [23.5, 68.4],
        [24.15, 65.85],
        [21.6, 65.3],
        [21.3, 64.5],
        [20.3, 63.7],
        [18.6, 62.9],
        [17.2, 62.2],
        [17.3, 60.7],
        [18.8, 60.1],
        [18.6, 59.3],
        [16.9, 58.6],
        [16.6, 57.5],
        [16.4, 56.2],
        [14.3, 55.4],
        [12.85, 55.38],
        [12.6, 56.1],
        [12.0, 57.5],
        [11.15, 58.9],
        [12.3, 59.9],
        [12.3, 61.5],
        [12.5, 63.3],
        [14.5, 64.8],
        [15.5, 66.2],
        [16.5, 67.4],
        [18.1, 68.4],
      ],
    ],
    relief: [
      {
        kind: 'ridge',
        points: [
          [0.16, -0.86],
          [-0.12, -0.35],
          [-0.36, 0.14],
        ],
        width: 0.2,
        height: 0.88,
      },
      { kind: 'peak', x: 0.16, z: -0.76, radius: 0.2, height: 0.85 },
      { kind: 'basin', x: -0.18, z: 0.68, rx: 0.2, rz: 0.22, depth: 0.2 },
    ],
  },

  ukraine: {
    id: 'ukraine',
    name: 'Ukraine',
    defaultBiome: 'temperate',
    geoRings: [
      [
        [23.6, 51.55],
        [26.5, 51.9],
        [29.5, 51.5],
        [31.8, 52.1],
        [33.2, 52.35],
        [35.2, 51.2],
        [38.2, 50.0],
        [40.2, 49.25],
        [39.8, 48.0],
        [38.2, 47.1],
        [35.5, 46.6],
        [34.9, 46.1],
        [36.6, 45.35],
        [34.1, 44.4],
        [32.5, 45.35],
        [33.6, 46.1],
        [32.0, 46.6],
        [30.7, 46.4],
        [29.6, 45.3],
        [28.4, 46.2],
        [29.8, 47.4],
        [27.5, 48.4],
        [25.0, 48.0],
        [23.8, 47.9],
        [22.15, 48.45],
        [22.7, 49.5],
        [24.0, 50.6],
      ],
    ],
    relief: [
      {
        kind: 'ridge',
        points: [
          [-0.82, -0.02],
          [-0.58, 0.12],
        ],
        width: 0.2,
        height: 0.85,
      },
      { kind: 'peak', x: 0.28, z: 0.52, radius: 0.16, height: 0.72 },
      { kind: 'basin', x: 0.05, z: -0.08, rx: 0.52, rz: 0.32, depth: 0.22 },
    ],
  },

  israel: {
    id: 'israel',
    name: 'Israel',
    defaultBiome: 'desert',
    aspectPad: [1.45, 1],
    geoRings: [
      [
        [35.1, 33.08],
        [35.58, 33.28],
        [35.88, 33.1],
        [35.75, 32.72],
        [35.56, 32.4],
        [35.52, 31.8],
        [35.42, 31.35],
        [35.38, 30.85],
        [35.18, 30.2],
        [34.95, 29.5],
        [34.82, 29.68],
        [34.55, 30.3],
        [34.35, 30.9],
        [34.26, 31.35],
        [34.55, 31.68],
        [34.76, 32.08],
        [34.88, 32.55],
        [34.97, 32.83],
      ],
    ],
    relief: [
      {
        kind: 'ridge',
        points: [
          [0.24, -0.8],
          [0.14, -0.25],
          [0.08, 0.12],
        ],
        width: 0.18,
        height: 0.72,
      },
      { kind: 'plateau', x: -0.1, z: 0.38, rx: 0.26, rz: 0.28, height: 0.55 },
      { kind: 'basin', x: 0.18, z: -0.04, rx: 0.1, rz: 0.28, depth: 0.35 },
    ],
  },

  kazakhstan: {
    id: 'kazakhstan',
    name: 'Kazakhstan',
    defaultBiome: 'desert',
    geoRings: [
      [
        [47.5, 50.0],
        [51.5, 51.6],
        [57.0, 51.3],
        [61.5, 54.0],
        [69.0, 55.45],
        [76.5, 54.0],
        [82.0, 51.2],
        [87.3, 49.2],
        [85.5, 47.0],
        [82.5, 45.2],
        [80.2, 42.2],
        [74.5, 43.2],
        [69.0, 41.0],
        [66.0, 42.0],
        [62.0, 43.8],
        [60.5, 45.5],
        [58.5, 45.0],
        [56.0, 41.3],
        [52.5, 42.2],
        [50.2, 44.5],
        [53.0, 45.5],
        [52.5, 47.1],
        [49.0, 46.6],
        [46.5, 48.5],
      ],
    ],
    relief: [
      {
        kind: 'ridge',
        points: [
          [0.38, 0.34],
          [0.68, 0.18],
          [0.88, -0.04],
        ],
        width: 0.2,
        height: 0.92,
      },
      { kind: 'plateau', x: 0.12, z: -0.08, rx: 0.44, rz: 0.26, height: 0.45 },
      { kind: 'basin', x: -0.62, z: 0.06, rx: 0.2, rz: 0.18, depth: 0.28 },
    ],
  },

  nepal: {
    id: 'nepal',
    name: 'Nepal',
    defaultBiome: 'alpine',
    aspectPad: [1, 1.32],
    geoRings: [
      [
        [80.08, 29.9],
        [81.0, 30.45],
        [82.5, 29.8],
        [84.0, 29.3],
        [85.6, 28.4],
        [86.92, 27.98],
        [88.15, 27.8],
        [88.15, 26.4],
        [86.8, 26.5],
        [85.0, 26.95],
        [83.4, 27.45],
        [81.6, 28.05],
        [80.1, 28.85],
      ],
    ],
    relief: [
      {
        kind: 'ridge',
        points: [
          [-0.75, -0.42],
          [-0.05, -0.1],
          [0.75, 0.22],
        ],
        width: 0.24,
        height: 1.0,
      },
      { kind: 'peak', x: 0.58, z: 0.16, radius: 0.2, height: 1.0 },
      { kind: 'basin', x: -0.12, z: 0.16, rx: 0.44, rz: 0.15, depth: 0.25 },
    ],
  },

  spain: {
    id: 'spain',
    name: 'Spain',
    defaultBiome: 'temperate',
    geoRings: [
      [
        [-9.25, 43.0],
        [-8.3, 43.75],
        [-5.6, 43.6],
        [-3.8, 43.45],
        [-1.8, 43.35],
        [0.6, 42.7],
        [3.3, 42.32],
        [2.2, 41.35],
        [0.7, 40.7],
        [-0.35, 39.45],
        [0.15, 38.75],
        [-0.75, 37.6],
        [-2.1, 36.75],
        [-4.4, 36.7],
        [-5.6, 36.0],
        [-6.3, 36.5],
        [-7.4, 37.2],
        [-7.0, 38.2],
        [-7.3, 39.0],
        [-6.8, 40.3],
        [-6.2, 41.3],
        [-7.0, 41.9],
        [-8.85, 41.88],
      ],
    ],
    relief: [
      {
        kind: 'ridge',
        points: [
          [0.24, -0.62],
          [0.82, -0.45],
        ],
        width: 0.18,
        height: 0.88,
      },
      { kind: 'plateau', x: -0.06, z: -0.06, rx: 0.44, rz: 0.36, height: 0.56 },
      {
        kind: 'ridge',
        points: [
          [-0.22, 0.64],
          [0.26, 0.58],
        ],
        width: 0.16,
        height: 0.72,
      },
    ],
  },

  mexico: {
    id: 'mexico',
    name: 'Mexico',
    defaultBiome: 'desert',
    geoRings: [
      [
        [-117.1, 32.53],
        [-114.7, 32.72],
        [-111.1, 31.33],
        [-106.5, 31.78],
        [-103.3, 29.0],
        [-100.5, 28.7],
        [-97.2, 25.95],
        [-97.8, 22.2],
        [-96.1, 19.2],
        [-93.2, 18.4],
        [-90.6, 19.8],
        [-89.7, 21.3],
        [-86.75, 21.2],
        [-87.5, 19.5],
        [-88.3, 18.5],
        [-89.2, 17.8],
        [-91.0, 17.2],
        [-92.2, 14.55],
        [-94.5, 16.1],
        [-96.5, 15.7],
        [-99.9, 16.85],
        [-103.5, 18.5],
        [-105.7, 20.4],
        [-106.4, 23.2],
        [-109.1, 25.6],
        [-111.0, 27.9],
        [-113.5, 31.2],
        [-114.8, 31.5],
        [-113.5, 28.5],
        [-111.2, 25.5],
        [-109.5, 23.2],
        [-109.9, 22.88],
        [-111.2, 24.0],
        [-112.2, 25.8],
        [-114.6, 27.8],
        [-116.0, 30.2],
        [-116.6, 31.8],
      ],
    ],
    relief: [
      {
        kind: 'ridge',
        points: [
          [-0.45, -0.45],
          [-0.22, -0.02],
          [0.02, 0.34],
        ],
        width: 0.18,
        height: 0.85,
      },
      {
        kind: 'ridge',
        points: [
          [-0.02, -0.25],
          [0.16, 0.22],
          [0.36, 0.48],
        ],
        width: 0.16,
        height: 0.78,
      },
      { kind: 'plateau', x: -0.06, z: -0.02, rx: 0.28, rz: 0.26, height: 0.52 },
    ],
  },

  netherlands: {
    id: 'netherlands',
    name: 'Netherlands',
    defaultBiome: 'temperate',
    geoRings: [
      [
        [4.75, 52.96],
        [5.4, 53.25],
        [6.2, 53.4],
        [6.85, 53.45],
        [7.22, 53.15],
        [7.05, 52.65],
        [7.05, 52.2],
        [6.75, 51.9],
        [6.0, 51.85],
        [6.22, 51.35],
        [6.05, 50.85],
        [5.72, 50.75],
        [5.78, 51.2],
        [5.45, 51.25],
        [4.8, 51.45],
        [4.3, 51.35],
        [3.38, 51.35],
        [3.7, 51.75],
        [4.08, 51.98],
        [4.55, 52.45],
      ],
    ],
    relief: [
      { kind: 'basin', x: -0.02, z: -0.1, rx: 0.42, rz: 0.36, depth: 0.34 },
      {
        kind: 'ridge',
        points: [
          [-0.56, 0.3],
          [-0.28, -0.15],
          [-0.12, -0.62],
          [0.42, -0.82],
        ],
        width: 0.14,
        height: 0.28,
      },
      { kind: 'peak', x: 0.24, z: 0.8, radius: 0.2, height: 0.35 },
    ],
  },

  switzerland: {
    id: 'switzerland',
    name: 'Switzerland',
    defaultBiome: 'alpine',
    geoRings: [
      [
        [5.96, 46.15],
        [6.15, 46.55],
        [6.9, 47.25],
        [7.58, 47.58],
        [8.55, 47.8],
        [9.55, 47.5],
        [9.52, 47.05],
        [10.49, 46.88],
        [10.42, 46.55],
        [9.5, 46.32],
        [9.15, 46.18],
        [9.0, 45.82],
        [8.42, 46.12],
        [8.4, 46.48],
        [7.95, 46.0],
        [7.1, 45.88],
        [6.8, 46.38],
        [6.18, 46.22],
      ],
    ],
    relief: [
      {
        kind: 'ridge',
        points: [
          [-0.45, 0.42],
          [0.08, 0.22],
          [0.75, 0.02],
        ],
        width: 0.26,
        height: 1.0,
      },
      { kind: 'peak', x: -0.16, z: 0.36, radius: 0.22, height: 0.95 },
      { kind: 'basin', x: -0.16, z: -0.25, rx: 0.44, rz: 0.22, depth: 0.28 },
    ],
  },

  greece: {
    id: 'greece',
    name: 'Greece',
    defaultBiome: 'volcanic',
    geoRings: [
      // Mainland + Peloponnese
      [
        [20.0, 39.7],
        [21.1, 40.85],
        [22.8, 41.3],
        [24.5, 41.5],
        [26.5, 41.65],
        [26.0, 40.8],
        [24.4, 40.9],
        [24.0, 40.2],
        [23.4, 39.95],
        [22.6, 40.5],
        [22.9, 39.4],
        [22.8, 38.9],
        [23.95, 37.9],
        [23.0, 37.9],
        [23.5, 37.45],
        [22.95, 36.45],
        [22.45, 36.4],
        [21.9, 36.8],
        [21.3, 37.9],
        [22.2, 38.3],
        [20.9, 38.9],
        [20.2, 39.3],
      ],
      // Crete
      [
        [23.55, 35.5],
        [24.8, 35.4],
        [25.7, 35.25],
        [26.3, 35.2],
        [25.8, 34.98],
        [24.7, 34.95],
        [23.55, 35.22],
      ],
      // Evia (clean Euripus Strait separation)
      [
        [23.4, 39.15],
        [23.95, 38.95],
        [24.55, 38.65],
        [24.9, 38.15],
        [24.55, 38.2],
        [24.05, 38.55],
        [23.6, 38.85],
      ],
    ],
    relief: [
      {
        kind: 'ridge',
        points: [
          [-0.55, -0.58],
          [-0.36, -0.1],
          [-0.25, 0.35],
        ],
        width: 0.2,
        height: 0.85,
      },
      { kind: 'peak', x: -0.28, z: -0.52, radius: 0.2, height: 0.88 },
      {
        kind: 'ridge',
        points: [
          [0.14, 0.87],
          [0.64, 0.9],
        ],
        width: 0.14,
        height: 0.72,
      },
    ],
  },

  turkey: {
    id: 'turkey',
    name: 'Turkey',
    defaultBiome: 'temperate',
    geoRings: [
      [
        [26.4, 41.7],
        [28.0, 41.95],
        [29.1, 41.2],
        [31.2, 41.25],
        [35.1, 42.05],
        [36.6, 41.3],
        [39.7, 41.0],
        [41.6, 41.55],
        [43.5, 41.1],
        [44.8, 39.65],
        [44.5, 37.3],
        [41.5, 37.1],
        [38.5, 36.8],
        [36.7, 36.6],
        [36.1, 35.85],
        [35.5, 36.8],
        [33.2, 36.1],
        [30.7, 36.85],
        [29.5, 36.2],
        [27.4, 36.7],
        [27.0, 38.4],
        [26.15, 39.5],
        [26.8, 40.4],
        [26.05, 40.7],
      ],
    ],
    relief: [
      {
        kind: 'ridge',
        points: [
          [-0.25, -0.22],
          [0.35, -0.2],
          [0.72, -0.16],
        ],
        width: 0.16,
        height: 0.75,
      },
      {
        kind: 'ridge',
        points: [
          [-0.4, 0.2],
          [0.12, 0.2],
          [0.62, 0.16],
        ],
        width: 0.16,
        height: 0.78,
      },
      { kind: 'plateau', x: -0.08, z: 0.0, rx: 0.45, rz: 0.18, height: 0.5 },
      { kind: 'peak', x: 0.84, z: -0.02, radius: 0.18, height: 0.95 },
    ],
  },

  egypt: {
    id: 'egypt',
    name: 'Egypt',
    defaultBiome: 'desert',
    geoRings: [
      [
        [25.15, 31.6],
        [27.2, 31.35],
        [29.9, 31.2],
        [31.1, 31.58],
        [32.3, 31.25],
        [34.22, 31.3],
        [34.9, 29.5],
        [34.25, 27.75],
        [33.1, 29.1],
        [32.55, 29.9],
        [32.5, 28.5],
        [33.6, 27.0],
        [35.2, 24.5],
        [36.88, 22.0],
        [33.5, 22.0],
        [29.0, 22.0],
        [25.0, 22.0],
        [25.0, 26.0],
        [25.0, 29.5],
      ],
    ],
    relief: [
      { kind: 'peak', x: 0.56, z: -0.35, radius: 0.2, height: 0.85 },
      {
        kind: 'ridge',
        points: [
          [0.36, 0.02],
          [0.54, 0.42],
          [0.7, 0.78],
        ],
        width: 0.18,
        height: 0.68,
      },
      { kind: 'basin', x: 0.08, z: -0.25, rx: 0.16, rz: 0.58, depth: 0.34 },
    ],
  },

  india: {
    id: 'india',
    name: 'India',
    defaultBiome: 'temperate',
    geoRings: [
      [
        [73.5, 34.5],
        [75.0, 35.5],
        [78.5, 35.2],
        [79.0, 32.5],
        [80.8, 30.2],
        [81.8, 28.0],
        [85.0, 26.8],
        [88.1, 26.5],
        [88.7, 27.6],
        [91.8, 27.2],
        [94.5, 28.8],
        [97.3, 28.1],
        [95.0, 25.5],
        [92.8, 22.8],
        [91.5, 23.8],
        [90.0, 25.4],
        [88.6, 25.2],
        [88.8, 21.7],
        [86.9, 21.4],
        [85.0, 19.3],
        [83.3, 17.7],
        [80.3, 15.8],
        [80.25, 13.0],
        [79.8, 10.3],
        [77.55, 8.08],
        [76.2, 10.0],
        [74.8, 12.9],
        [73.8, 15.5],
        [72.8, 19.0],
        [72.6, 21.5],
        [70.8, 20.7],
        [68.9, 22.3],
        [70.2, 22.8],
        [68.5, 23.8],
        [71.0, 24.8],
        [69.6, 27.0],
        [73.8, 30.0],
        [74.5, 32.5],
      ],
    ],
    relief: [
      {
        kind: 'ridge',
        points: [
          [-0.42, -0.84],
          [-0.22, -0.58],
          [-0.08, -0.42],
        ],
        width: 0.2,
        height: 1.0,
      },
      {
        kind: 'ridge',
        points: [
          [-0.56, 0.22],
          [-0.42, 0.62],
          [-0.32, 0.86],
        ],
        width: 0.14,
        height: 0.65,
      },
      { kind: 'plateau', x: -0.26, z: 0.32, rx: 0.2, rz: 0.28, height: 0.52 },
      { kind: 'basin', x: -0.08, z: -0.28, rx: 0.34, rz: 0.15, depth: 0.24 },
    ],
  },

  australia: {
    id: 'australia',
    name: 'Australia',
    defaultBiome: 'desert',
    geoRings: [
      // Mainland
      [
        [142.5, -10.7],
        [145.5, -15.5],
        [148.9, -20.4],
        [153.2, -25.0],
        [153.6, -28.6],
        [151.3, -33.9],
        [150.0, -37.5],
        [146.4, -39.0],
        [143.5, -38.8],
        [139.8, -36.5],
        [138.5, -35.0],
        [135.6, -34.9],
        [131.0, -31.5],
        [125.0, -32.4],
        [121.9, -33.9],
        [115.0, -34.4],
        [115.7, -31.9],
        [113.2, -25.5],
        [114.1, -21.8],
        [118.6, -20.3],
        [122.2, -18.0],
        [123.5, -16.4],
        [126.7, -13.9],
        [129.8, -14.8],
        [130.8, -12.4],
        [133.5, -11.5],
        [136.8, -12.2],
        [135.7, -14.5],
        [138.0, -16.8],
        [141.0, -17.5],
        [141.7, -13.5],
      ],
      // Tasmania
      [
        [144.7, -40.7],
        [147.0, -41.0],
        [148.3, -40.9],
        [148.0, -42.9],
        [146.8, -43.6],
        [145.4, -42.5],
      ],
    ],
    relief: [
      {
        kind: 'ridge',
        points: [
          [0.64, -0.45],
          [0.84, 0.02],
          [0.64, 0.52],
        ],
        width: 0.18,
        height: 0.72,
      },
      { kind: 'peak', x: -0.02, z: -0.1, radius: 0.16, height: 0.8 },
      { kind: 'plateau', x: -0.58, z: -0.1, rx: 0.32, rz: 0.32, height: 0.44 },
    ],
  },

  south_korea: {
    id: 'south_korea',
    name: 'South Korea',
    defaultBiome: 'temperate',
    geoRings: [
      // Mainland peninsula
      [
        [126.5, 37.75],
        [127.3, 38.25],
        [128.35, 38.6],
        [129.0, 37.8],
        [129.4, 36.7],
        [129.58, 36.05],
        [129.4, 35.5],
        [129.05, 35.08],
        [128.0, 34.85],
        [127.2, 34.65],
        [126.5, 34.3],
        [126.3, 34.9],
        [126.5, 35.8],
        [126.15, 36.75],
        [126.65, 37.45],
      ],
      // Jeju Island
      [
        [126.55, 33.55],
        [126.95, 33.48],
        [126.85, 33.25],
        [126.5, 33.22],
        [126.18, 33.3],
        [126.25, 33.48],
      ],
    ],
    relief: [
      {
        kind: 'ridge',
        points: [
          [0.16, -0.78],
          [0.34, -0.22],
          [0.32, 0.24],
        ],
        width: 0.18,
        height: 0.85,
      },
      {
        kind: 'ridge',
        points: [
          [0.3, -0.1],
          [-0.14, 0.3],
        ],
        width: 0.16,
        height: 0.62,
      },
      { kind: 'peak', x: -0.32, z: 0.92, radius: 0.14, height: 0.75 },
    ],
  },
};

function ringUnsignedArea(ring: ReadonlyArray<Point2D>): number {
  const n = ring.length;
  if (n < 3) return 0;
  let sum = 0;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    sum += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  }
  return Math.abs(sum) * 0.5;
}

/**
 * Local equirectangular projection normalized into `[-1, 1] × [-1, 1]`, centered on `(0, 0)`,
 * with `+x = East` and `-z = North` (matching Three.js diorama orientation without mirroring).
 */
function projectCountryDef(def: CountryShapeDef): ProjectedCountryShape {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;

  for (let r = 0; r < def.geoRings.length; r++) {
    const ring = def.geoRings[r];
    for (let i = 0; i < ring.length; i++) {
      const [lon, lat] = ring[i];
      if (lon < minLon) minLon = lon;
      if (lon > maxLon) maxLon = lon;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
  }

  const lonCenter = (minLon + maxLon) * 0.5;
  const latCenter = (minLat + maxLat) * 0.5;
  const cosLat = Math.cos((latCenter * Math.PI) / 180);
  const padX = def.aspectPad ? def.aspectPad[0] : 1;
  const padZ = def.aspectPad ? def.aspectPad[1] : 1;

  let rawMinX = Infinity;
  let rawMaxX = -Infinity;
  let rawMinZ = Infinity;
  let rawMaxZ = -Infinity;

  const rawRings: Array<Array<[number, number]>> = [];
  for (let r = 0; r < def.geoRings.length; r++) {
    const ring = def.geoRings[r];
    const projected: Array<[number, number]> = new Array(ring.length);
    for (let i = 0; i < ring.length; i++) {
      const [lon, lat] = ring[i];
      const x = (lon - lonCenter) * cosLat * padX;
      const z = -(lat - latCenter) * padZ;
      projected[i] = [x, z];
      if (x < rawMinX) rawMinX = x;
      if (x > rawMaxX) rawMaxX = x;
      if (z < rawMinZ) rawMinZ = z;
      if (z > rawMaxZ) rawMaxZ = z;
    }
    rawRings.push(projected);
  }

  const cx = (rawMinX + rawMaxX) * 0.5;
  const cz = (rawMinZ + rawMaxZ) * 0.5;
  const halfW = Math.max(1e-6, (rawMaxX - rawMinX) * 0.5);
  const halfH = Math.max(1e-6, (rawMaxZ - rawMinZ) * 0.5);
  const maxHalf = Math.max(halfW, halfH);

  const polygons: Point2D[][] = rawRings.map((ring) =>
    ring.map(([x, z]) => [(x - cx) / maxHalf, (z - cz) / maxHalf] as const),
  );
  const ringAreas = polygons.map(ringUnsignedArea);

  const normHalfW = halfW / maxHalf;
  const normHalfH = halfH / maxHalf;

  return {
    id: def.id,
    name: def.name,
    defaultBiome: def.defaultBiome,
    polygons,
    bounds: {
      minX: -normHalfW,
      maxX: normHalfW,
      minZ: -normHalfH,
      maxZ: normHalfH,
    },
    aspectRatio: halfW / halfH,
    ringAreas,
    relief: def.relief,
  };
}

const projectedCache = new Map<CountryMapId, ProjectedCountryShape>();

export function getCountryShapeDef(id: CountryMapId): CountryShapeDef {
  return COUNTRY_SHAPES[id];
}

export function getProjectedCountryShape(id: CountryMapId): ProjectedCountryShape {
  let cached = projectedCache.get(id);
  if (!cached) {
    cached = projectCountryDef(COUNTRY_SHAPES[id]);
    projectedCache.set(id, cached);
  }
  return cached;
}

function pickSeededCountry(rng: () => number, exclude?: ReadonlySet<CountryMapId>): CountryMapId {
  if (exclude && exclude.size > 0 && exclude.size < COUNTRY_MAP_IDS.length) {
    const candidates: CountryMapId[] = [];
    for (let i = 0; i < COUNTRY_MAP_IDS.length; i++) {
      const id = COUNTRY_MAP_IDS[i];
      if (!exclude.has(id)) candidates.push(id);
    }
    const idx = Math.min(candidates.length - 1, Math.floor(rng() * candidates.length));
    return candidates[idx];
  }
  const idx = Math.min(COUNTRY_MAP_IDS.length - 1, Math.floor(rng() * COUNTRY_MAP_IDS.length));
  return COUNTRY_MAP_IDS[idx];
}

/**
 * Deterministically resolves any `CountryMapConfig` (including `undefined` or
 * `useTeamCountries: true`) into a concrete, unambiguous `ResolvedCountryMap`.
 */
export function resolveCountryMap(
  countryMap: CountryMapConfig | undefined,
  teams: ReadonlyArray<{ nations: readonly string[] }>,
  seed: string,
): ResolvedCountryMap {
  if (!countryMap) {
    const rng = createRng(seed);
    return {
      layout: 'single',
      countries: [pickSeededCountry(rng)],
    };
  }

  if (countryMap.layout === 'single') {
    const first = countryMap.countries[0];
    if (first && isCountryMapId(first)) {
      return { layout: 'single', countries: [first] };
    }
    const rng = createRng(seed);
    return {
      layout: 'single',
      countries: [pickSeededCountry(rng)],
    };
  }

  const layout = countryMap.layout === 'joined' ? 'joined' : 'islands';

  if (countryMap.useTeamCountries) {
    const targetCount = Math.min(4, Math.max(2, teams.length));
    const claimed = new Set<CountryMapId>();
    const countries: CountryMapId[] = [];

    for (let teamIndex = 0; teamIndex < targetCount; teamIndex++) {
      let chosen: CountryMapId | null = null;
      if (teamIndex < teams.length) {
        const nations = teams[teamIndex].nations;
        // First pass: first valid CountryMapId not yet claimed by an earlier team.
        for (let i = 0; i < nations.length; i++) {
          const candidate = nations[i];
          if (isCountryMapId(candidate) && !claimed.has(candidate)) {
            chosen = candidate;
            break;
          }
        }
        // Second pass: allow mirror country if every valid nation in roster is already claimed.
        if (!chosen) {
          for (let i = 0; i < nations.length; i++) {
            const candidate = nations[i];
            if (isCountryMapId(candidate)) {
              chosen = candidate;
              break;
            }
          }
        }
      }

      // Fallback for meme-only teams (e.g. all-reichtangle) or < 2 teams padding.
      if (!chosen) {
        const teamRng = createRng(`${seed}:team-country:${teamIndex}`);
        chosen = pickSeededCountry(teamRng, claimed);
      }

      claimed.add(chosen);
      countries.push(chosen);
    }

    return { layout, countries };
  }

  // Manual 'islands' or 'joined' selection: keep valid IDs (duplicates preserved), clamp to 4, pad < 2.
  const valid: CountryMapId[] = [];
  for (let i = 0; i < countryMap.countries.length && valid.length < 4; i++) {
    const id = countryMap.countries[i];
    if (isCountryMapId(id)) {
      valid.push(id);
    }
  }

  if (valid.length < 2) {
    const padRng = createRng(`${seed}:country-pad`);
    const used = new Set<CountryMapId>(valid);
    while (valid.length < 2) {
      const next = pickSeededCountry(padRng, used);
      used.add(next);
      valid.push(next);
    }
  }

  return { layout, countries: valid };
}

/**
 * Canonical serialization key for preview deduplication and cache matching.
 */
export function countryMapKey(resolved: ResolvedCountryMap | null | undefined): string {
  if (!resolved) return '';
  return `${resolved.layout}:${resolved.countries.join(',')}`;
}
