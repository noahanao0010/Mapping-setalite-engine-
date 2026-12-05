import type { Feature, Polygon } from 'geojson';
import type { SiteBuildingFeature, SiteContextPackage } from '../../types/geoforge';
import { projectToLocalMeters } from './crs';

export interface TerrainGrid {
  nx: number;
  ny: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  elevations: Float32Array; // row-major: iy * nx + ix
}

export interface ContourSegment {
  elevation: number;
  isMajor: boolean;
  points: [number, number][]; // local [x, y] meters
}

export interface GroundedBuildingMeshData {
  id: string;
  localPolygon: [number, number][]; // [x, y] meters
  baseZ: number; // minVertexZ - foundationAnchor
  eaveZ: number; // maxVertexZ + height
  ridgeZ: number;
  roofShape: SiteBuildingFeature['roofShape'];
  height: number;
}

export interface WatertightMeshData {
  positions: Float32Array; // x, y (up=Z in Geo, converted cleanly as needed)
  indices: Uint32Array;
}

/**
 * Deterministic topographic elevation surface seeded by geographic coordinate
 * or interpolated from real Open-Meteo elevation samples when provided.
 */
export function sampleAnalyticalElevation(
  xMeters: number,
  yMeters: number,
  originLon: number,
  originLat: number,
): number {
  const phase = (originLon * 17.3 + originLat * 31.7) % (Math.PI * 2);
  const slope = xMeters * 0.022 + yMeters * 0.015;
  const ridge =
    Math.sin(xMeters * 0.014 + phase) * 5.5 +
    Math.cos(yMeters * 0.018 - phase * 0.5) * 4.2;
  const micro =
    Math.sin((xMeters + yMeters) * 0.035) * 1.4 +
    Math.cos((xMeters - yMeters) * 0.028) * 1.1;
  return 18 + slope + ridge + micro;
}

export function buildTerrainGrid(
  boundary: Feature<Polygon>,
  origin: [number, number],
  resolutionSamples = 28,
  externalSamples?: number[][],
  exaggeration = 1.0,
): TerrainGrid {
  const ring = boundary.geometry.coordinates[0];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const [lon, lat] of ring) {
    const [x, y] = projectToLocalMeters(lon, lat, origin[0], origin[1]);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }

  // Pad slightly so buildings on edge never overhang grid
  const padX = Math.max(10, (maxX - minX) * 0.05);
  const padY = Math.max(10, (maxY - minY) * 0.05);
  minX -= padX;
  maxX += padX;
  minY -= padY;
  maxY += padY;

  const nx = Math.max(8, resolutionSamples);
  const ny = Math.max(8, resolutionSamples);
  const elevations = new Float32Array(nx * ny);

  let minZ = Infinity;
  let maxZ = -Infinity;

  for (let iy = 0; iy < ny; iy++) {
    const ty = iy / (ny - 1);
    const y = minY + ty * (maxY - minY);
    for (let ix = 0; ix < nx; ix++) {
      const tx = ix / (nx - 1);
      const x = minX + tx * (maxX - minX);

      let z: number;
      if (externalSamples && externalSamples.length >= 2 && externalSamples[0].length >= 2) {
        const sy = ty * (externalSamples.length - 1);
        const sx = tx * (externalSamples[0].length - 1);
        const y0 = Math.floor(sy);
        const y1 = Math.min(externalSamples.length - 1, y0 + 1);
        const x0 = Math.floor(sx);
        const x1 = Math.min(externalSamples[0].length - 1, x0 + 1);
        const fy = sy - y0;
        const fx = sx - x0;
        const z00 = externalSamples[y0][x0];
        const z10 = externalSamples[y0][x1];
        const z01 = externalSamples[y1][x0];
        const z11 = externalSamples[y1][x1];
        z = (z00 * (1 - fx) + z10 * fx) * (1 - fy) + (z01 * (1 - fx) + z11 * fx) * fy;
      } else {
        z = sampleAnalyticalElevation(x, y, origin[0], origin[1]);
      }

      const idx = iy * nx + ix;
      elevations[idx] = z;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
  }

  // Normalize base elevation cleanly near 0..relief * exaggeration
  const baseOffset = minZ;
  minZ = Infinity;
  maxZ = -Infinity;
  for (let i = 0; i < elevations.length; i++) {
    const rel = (elevations[i] - baseOffset) * exaggeration;
    elevations[i] = rel;
    if (rel < minZ) minZ = rel;
    if (rel > maxZ) maxZ = rel;
  }

  return { nx, ny, minX, maxX, minY, maxY, minZ, maxZ, elevations };
}

export function sampleGridElevation(grid: TerrainGrid, x: number, y: number): number {
  const tx = Math.max(0, Math.min(1, (x - grid.minX) / Math.max(1e-6, grid.maxX - grid.minX)));
  const ty = Math.max(0, Math.min(1, (y - grid.minY) / Math.max(1e-6, grid.maxY - grid.minY)));
  const sx = tx * (grid.nx - 1);
  const sy = ty * (grid.ny - 1);
  const x0 = Math.floor(sx);
  const y0 = Math.floor(sy);
  const x1 = Math.min(grid.nx - 1, x0 + 1);
  const y1 = Math.min(grid.ny - 1, y0 + 1);
  const fx = sx - x0;
  const fy = sy - y0;

  const z00 = grid.elevations[y0 * grid.nx + x0];
  const z10 = grid.elevations[y0 * grid.nx + x1];
  const z01 = grid.elevations[y1 * grid.nx + x0];
  const z11 = grid.elevations[y1 * grid.nx + x1];

  return (z00 * (1 - fx) + z10 * fx) * (1 - fy) + (z01 * (1 - fx) + z11 * fx) * fy;
}

/**
 * Grounds building footprints on sloped terrain by sampling every vertex and extending
 * a 1.5m foundation skirt below the lowest vertex elevation so nothing ever floats.
 */
export function groundBuildingsToTerrain(
  site: SiteContextPackage,
  grid: TerrainGrid,
  foundationMarginM = 1.5,
): GroundedBuildingMeshData[] {
  return site.buildings.map((b) => {
    const localPolygon: [number, number][] = b.footprint.map(([lon, lat]) =>
      projectToLocalMeters(lon, lat, site.origin[0], site.origin[1]),
    );

    let minVertZ = Infinity;
    let maxVertZ = -Infinity;
    for (const [lx, ly] of localPolygon) {
      const z = sampleGridElevation(grid, lx, ly);
      if (z < minVertZ) minVertZ = z;
      if (z > maxVertZ) maxVertZ = z;
    }

    if (!Number.isFinite(minVertZ)) {
      minVertZ = 0;
      maxVertZ = 0;
    }

    const baseZ = minVertZ - foundationMarginM;
    const eaveZ = maxVertZ + b.height;
    const ridgeExtra = b.roofShape === 'gabled' ? 2.8 : b.roofShape === 'hipped' ? 2.2 : 0;

    return {
      id: b.id,
      localPolygon,
      baseZ,
      eaveZ,
      ridgeZ: eaveZ + ridgeExtra,
      roofShape: b.roofShape,
      height: b.height,
    };
  });
}

/**
 * Extracts topographic contour line segments via Marching Squares on the elevation grid.
 */
export function extractContours(
  grid: TerrainGrid,
  intervalMeters: number,
): ContourSegment[] {
  const segments: ContourSegment[] = [];
  const step = Math.max(0.5, intervalMeters);
  const startLevel = Math.ceil(grid.minZ / step) * step;
  const endLevel = Math.floor(grid.maxZ / step) * step;

  const dx = (grid.maxX - grid.minX) / (grid.nx - 1);
  const dy = (grid.maxY - grid.minY) / (grid.ny - 1);

  const interp = (
    x1: number,
    y1: number,
    v1: number,
    x2: number,
    y2: number,
    v2: number,
    level: number,
  ): [number, number] => {
    const denom = v2 - v1;
    const t = Math.abs(denom) < 1e-6 ? 0.5 : (level - v1) / denom;
    return [x1 + t * (x2 - x1), y1 + t * (y2 - y1)];
  };

  for (let level = startLevel; level <= endLevel + 1e-6; level += step) {
    const isMajor = Math.round(level / step) % 5 === 0;

    for (let iy = 0; iy < grid.ny - 1; iy++) {
      const y0 = grid.minY + iy * dy;
      const y1 = y0 + dy;
      for (let ix = 0; ix < grid.nx - 1; ix++) {
        const x0 = grid.minX + ix * dx;
        const x1 = x0 + dx;

        const v0 = grid.elevations[iy * grid.nx + ix]; // BL
        const v1 = grid.elevations[iy * grid.nx + (ix + 1)]; // BR
        const v2 = grid.elevations[(iy + 1) * grid.nx + (ix + 1)]; // TR
        const v3 = grid.elevations[(iy + 1) * grid.nx + ix]; // TL

        let mask = 0;
        if (v0 >= level) mask |= 1;
        if (v1 >= level) mask |= 2;
        if (v2 >= level) mask |= 4;
        if (v3 >= level) mask |= 8;

        if (mask === 0 || mask === 15) continue;

        const eBottom = () => interp(x0, y0, v0, x1, y0, v1, level);
        const eRight = () => interp(x1, y0, v1, x1, y1, v2, level);
        const eTop = () => interp(x1, y1, v2, x0, y1, v3, level);
        const eLeft = () => interp(x0, y1, v3, x0, y0, v0, level);

        const pairs: [[number, number], [number, number]][] = [];
        switch (mask) {
          case 1:
          case 14:
            pairs.push([eLeft(), eBottom()]);
            break;
          case 2:
          case 13:
            pairs.push([eBottom(), eRight()]);
            break;
          case 3:
          case 12:
            pairs.push([eLeft(), eRight()]);
            break;
          case 4:
          case 11:
            pairs.push([eRight(), eTop()]);
            break;
          case 5:
            pairs.push([eLeft(), eTop()], [eBottom(), eRight()]);
            break;
          case 6:
          case 9:
            pairs.push([eBottom(), eTop()]);
            break;
          case 7:
          case 8:
            pairs.push([eLeft(), eTop()]);
            break;
          case 10:
            pairs.push([eLeft(), eBottom()], [eRight(), eTop()]);
            break;
        }

        for (const [pA, pB] of pairs) {
          segments.push({
            elevation: level,
            isMajor,
            points: [pA, pB],
          });
        }
      }
    }
  }

  return segments;
}

/**
 * Generates a watertight closed manifold mesh for the terrain block (top surface +
 * 4 vertical perimeter skirt walls + flat bottom cap) suitable for STL 3D printing.
 * Coordinates are in Geo convention (X=East, Y=North, Z=Elevation).
 */
export function buildWatertightTerrainMesh(
  grid: TerrainGrid,
  baseDepthBelowMinM = 4.0,
): { positions: [number, number, number][]; triangles: [number, number, number][] } {
  const { nx, ny, minX, maxX, minY, maxY, minZ, elevations } = grid;
  const dx = (maxX - minX) / (nx - 1);
  const dy = (maxY - minY) / (ny - 1);
  const bottomZ = minZ - baseDepthBelowMinM;

  const positions: [number, number, number][] = [];
  const triangles: [number, number, number][] = [];

  // Top vertices: 0 .. nx*ny - 1
  for (let iy = 0; iy < ny; iy++) {
    const y = minY + iy * dy;
    for (let ix = 0; ix < nx; ix++) {
      const x = minX + ix * dx;
      const z = elevations[iy * nx + ix];
      positions.push([x, y, z]);
    }
  }

  // Bottom vertices (mirrored grid so skirt edges align 1:1): nx*ny .. 2*nx*ny - 1
  const bottomOffset = nx * ny;
  for (let iy = 0; iy < ny; iy++) {
    const y = minY + iy * dy;
    for (let ix = 0; ix < nx; ix++) {
      const x = minX + ix * dx;
      positions.push([x, y, bottomZ]);
    }
  }

  // Top faces (CCW upward +Z)
  for (let iy = 0; iy < ny - 1; iy++) {
    for (let ix = 0; ix < nx - 1; ix++) {
      const a = iy * nx + ix;
      const b = a + 1;
      const c = (iy + 1) * nx + ix + 1;
      const d = (iy + 1) * nx + ix;
      triangles.push([a, b, c], [a, c, d]);
    }
  }

  // Bottom faces (CCW downward -Z)
  for (let iy = 0; iy < ny - 1; iy++) {
    for (let ix = 0; ix < nx - 1; ix++) {
      const a = bottomOffset + iy * nx + ix;
      const b = a + 1;
      const c = bottomOffset + (iy + 1) * nx + ix + 1;
      const d = bottomOffset + (iy + 1) * nx + ix;
      triangles.push([a, c, b], [a, d, c]);
    }
  }

  // South wall (iy = 0, outward normal -Y)
  for (let ix = 0; ix < nx - 1; ix++) {
    const t0 = ix;
    const t1 = ix + 1;
    const b0 = bottomOffset + t0;
    const b1 = bottomOffset + t1;
    triangles.push([t0, b1, t1], [t0, b0, b1]);
  }

  // North wall (iy = ny - 1, outward normal +Y)
  const northRow = (ny - 1) * nx;
  for (let ix = 0; ix < nx - 1; ix++) {
    const t0 = northRow + ix;
    const t1 = northRow + ix + 1;
    const b0 = bottomOffset + t0;
    const b1 = bottomOffset + t1;
    triangles.push([t0, t1, b1], [t0, b1, b0]);
  }

  // West wall (ix = 0, outward normal -X)
  for (let iy = 0; iy < ny - 1; iy++) {
    const t0 = iy * nx;
    const t1 = (iy + 1) * nx;
    const b0 = bottomOffset + t0;
    const b1 = bottomOffset + t1;
    triangles.push([t0, t1, b1], [t0, b1, b0]);
  }

  // East wall (ix = nx - 1, outward normal +X)
  for (let iy = 0; iy < ny - 1; iy++) {
    const t0 = iy * nx + (nx - 1);
    const t1 = (iy + 1) * nx + (nx - 1);
    const b0 = bottomOffset + t0;
    const b1 = bottomOffset + t1;
    triangles.push([t0, b1, t1], [t0, b0, b1]);
  }

  return { positions, triangles };
}
