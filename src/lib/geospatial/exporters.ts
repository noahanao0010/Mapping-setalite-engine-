import type { FeatureCollection, Geometry } from 'geojson';
import type {
  ExportCreateRequest,
  SiteContextPackage,
} from '../../types/geoforge';
import { projectToLocalMeters, toUtmCoordinates } from './crs';
import {
  buildTerrainGrid,
  buildWatertightTerrainMesh,
  extractContours,
  groundBuildingsToTerrain,
  type GroundedBuildingMeshData,
} from './terrainSynthesis';

export interface GeneratedExportArtifact {
  fileName: string;
  mimeType: string;
  data: Buffer | string;
  isSimulated: boolean;
  warnings: string[];
  attributionText: string;
  georeferenceMeta: {
    epsg: string;
    originLonLat: [number, number];
    originMode: 'local_centroid' | 'georeferenced';
    utmEasting: number;
    utmNorthing: number;
    units: string;
  };
}

function getUnitScale(units: 'meters' | 'millimeters' | 'feet'): number {
  if (units === 'millimeters') return 1000;
  if (units === 'feet') return 3.280839895;
  return 1;
}

function computeBuildingBoxTriangles(
  b: GroundedBuildingMeshData,
  shiftX: number,
  shiftY: number,
  scale: number,
): { positions: [number, number, number][]; triangles: [number, number, number][] } {
  const ring = b.localPolygon;
  // Remove duplicate closing point if present
  const pts =
    ring.length > 1 &&
    ring[0][0] === ring[ring.length - 1][0] &&
    ring[0][1] === ring[ring.length - 1][1]
      ? ring.slice(0, -1)
      : ring;

  if (pts.length < 3) return { positions: [], triangles: [] };

  const positions: [number, number, number][] = [];
  const triangles: [number, number, number][] = [];
  const n = pts.length;

  const bz = b.baseZ * scale;
  const tz = b.eaveZ * scale;

  // Bottom ring (0..n-1) and Top ring (n..2n-1)
  for (const [x, y] of pts) {
    positions.push([(x + shiftX) * scale, (y + shiftY) * scale, bz]);
  }
  for (const [x, y] of pts) {
    positions.push([(x + shiftX) * scale, (y + shiftY) * scale, tz]);
  }

  // Centroids for bottom cap and top/ridge cap
  let cx = 0;
  let cy = 0;
  for (const [x, y] of pts) {
    cx += x;
    cy += y;
  }
  cx = (cx / n + shiftX) * scale;
  cy = (cy / n + shiftY) * scale;

  const bottomCenterIdx = positions.length;
  positions.push([cx, cy, bz]);
  const topCenterIdx = positions.length;
  positions.push([cx, cy, (b.roofShape === 'flat' ? b.eaveZ : b.ridgeZ) * scale]);

  // Side walls
  for (let i = 0; i < n; i++) {
    const next = (i + 1) % n;
    const b0 = i;
    const b1 = next;
    const t0 = n + i;
    const t1 = n + next;
    triangles.push([b0, b1, t1], [b0, t1, t0]);
    // Bottom cap
    triangles.push([bottomCenterIdx, b1, b0]);
    // Roof fan (flat or pitched ridge)
    triangles.push([topCenterIdx, t0, t1]);
  }

  return { positions, triangles };
}

export function buildExportArtifact(
  request: ExportCreateRequest,
  site: SiteContextPackage,
  extraVectors: FeatureCollection<Geometry>[] = [],
): GeneratedExportArtifact {
  const safeSlug = request.projectName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'geoforge-site';

  const origin = site.origin;
  const utm = toUtmCoordinates(origin[0], origin[1]);
  const shiftX = request.originMode === 'georeferenced' ? utm.easting : 0;
  const shiftY = request.originMode === 'georeferenced' ? utm.northing : 0;
  const scale = getUnitScale(request.output.units);

  const georeferenceMeta = {
    epsg: request.targetCrs === 'AUTO_UTM' ? utm.zoneInfo.epsg : request.targetCrs,
    originLonLat: origin,
    originMode: request.originMode,
    utmEasting: Number(utm.easting.toFixed(3)),
    utmNorthing: Number(utm.northing.toFixed(3)),
    units: request.output.units,
  };

  const attributionText = [
    'GeoForge Studio — Data Attribution & License Manifest',
    `Project: ${request.projectName} (${request.projectId})`,
    `CRS: ${georeferenceMeta.epsg} · Origin Mode: ${request.originMode}`,
    `Anchor (WGS84): ${origin[1].toFixed(6)}, ${origin[0].toFixed(6)}`,
    'Sources:',
    '- OpenStreetMap contributors (ODbL-1.0)',
    '- Overture Maps Foundation (CDLA-Permissive-2.0 / ODbL-1.0)',
    '- Copernicus DEM / AWS Terrarium Elevation (CC-BY-4.0)',
    'Notice: Estimated features (EST) are algorithmically synthesized and not survey-grade.',
  ].join('\n');

  const enabledTypes = new Set(
    request.layers.filter((l) => l.enabled).map((l) => l.layerType),
  );
  const warnings: string[] = [...site.warnings];

  const gridSamples =
    request.options.terrainResolutionM <= 1
      ? 36
      : request.options.terrainResolutionM <= 5
        ? 28
        : 20;
  const grid = buildTerrainGrid(
    request.boundary,
    origin,
    gridSamples,
    site.elevationSamples,
    request.options.terrainExaggeration,
  );
  const groundedBuildings = groundBuildingsToTerrain(site, grid);
  const contours = extractContours(grid, request.options.contourIntervalM);

  const format = request.output.format;

  // Demo mode or Tier-2/3 commercial formats -> honest prototype manifest
  const isLiveOpen = ['DXF', 'OBJ', 'STL', 'GLB', 'GEOJSON', 'SVG'].includes(format);
  if (request.mode === 'demo' || !isLiveOpen) {
    if (!isLiveOpen) {
      warnings.push(
        `${format} requires a Phase 2 native worker or commercial SDK license. Generated honest prototype specification manifest instead of a spoofed file.`,
      );
    }
    const manifest = {
      generator: 'GeoForge Studio Export Specification',
      isSimulated: true,
      requestedFormat: format,
      dimension: request.output.dimension,
      georeference: georeferenceMeta,
      boundary: request.boundary,
      options: request.options,
      summary: {
        buildingsCount: enabledTypes.has('building_extrusion') ? groundedBuildings.length : 0,
        roadsCount: enabledTypes.has('vector') ? site.roads.length : 0,
        contoursCount: contours.length,
        treesCount: enabledTypes.has('vegetation') ? site.trees.length : 0,
      },
      attribution: attributionText.split('\n'),
    };
    return {
      fileName: `${safeSlug}-${format.toLowerCase()}-manifest.json`,
      mimeType: 'application/json',
      data: JSON.stringify(manifest, null, 2),
      isSimulated: true,
      warnings,
      attributionText,
      georeferenceMeta,
    };
  }

  // 1. GeoJSON Export
  if (format === 'GEOJSON') {
    const features: GeoJSON.Feature[] = [
      {
        ...request.boundary,
        properties: { layer: 'AOI_BOUNDARY', data_class: 'observed', epsg: georeferenceMeta.epsg },
      },
    ];
    if (enabledTypes.has('building_extrusion')) {
      for (const b of site.buildings) {
        features.push({
          type: 'Feature',
          properties: {
            id: b.id,
            layer: 'BUILDINGS',
            height_m: b.height,
            roof_shape: b.roofShape,
            data_class: b.dataClass,
          },
          geometry: { type: 'Polygon', coordinates: [b.footprint] },
        });
      }
    }
    if (enabledTypes.has('vector')) {
      for (const r of site.roads) {
        features.push({
          type: 'Feature',
          properties: {
            id: r.id,
            layer: 'ROADS',
            road_class: r.roadClass,
            width_m: r.widthMeters,
            data_class: r.dataClass,
          },
          geometry: { type: 'LineString', coordinates: r.coordinates },
        });
      }
    }
    for (const fc of extraVectors) {
      features.push(...fc.features);
    }
    return {
      fileName: `${safeSlug}.geojson`,
      mimeType: 'application/geo+json',
      data: JSON.stringify({ type: 'FeatureCollection', features }, null, 2),
      isSimulated: false,
      warnings,
      attributionText,
      georeferenceMeta,
    };
  }

  // 2. AutoCAD R2000 ASCII DXF Export
  if (format === 'DXF') {
    const out: string[] = [];
    const pushPair = (c: number, v: string | number) => {
      out.push(String(c), String(v));
    };
    const pushLayer = (name: string, aciColor: number) => {
      pushPair(0, 'LAYER');
      pushPair(2, name);
      pushPair(70, 0);
      pushPair(62, aciColor);
      pushPair(6, 'CONTINUOUS');
    };
    const pushPolyline = (layer: string, pts: [number, number][], closed: boolean, z = 0) => {
      if (pts.length < 2) return;
      pushPair(0, 'LWPOLYLINE');
      pushPair(8, layer);
      pushPair(90, pts.length);
      pushPair(70, closed ? 1 : 0);
      pushPair(38, z.toFixed(3));
      for (const [x, y] of pts) {
        pushPair(10, ((x + shiftX) * scale).toFixed(4));
        pushPair(20, ((y + shiftY) * scale).toFixed(4));
      }
    };

    // HEADER
    pushPair(0, 'SECTION');
    pushPair(2, 'HEADER');
    pushPair(9, '$INSUNITS');
    pushPair(70, request.output.units === 'millimeters' ? 4 : request.output.units === 'feet' ? 2 : 6);
    pushPair(0, 'ENDSEC');

    // TABLES
    pushPair(0, 'SECTION');
    pushPair(2, 'TABLES');
    pushPair(0, 'TABLE');
    pushPair(2, 'LAYER');
    pushPair(70, 6);
    pushLayer('AOI_BOUNDARY', 4);
    pushLayer('BLDG_WALLS', 7);
    pushLayer('ROADS_CENTER', 5);
    pushLayer('CONTOUR_MAJOR', 40);
    pushLayer('CONTOUR_MINOR', 8);
    pushLayer('TREES_CANOPY', 3);
    pushPair(0, 'ENDTAB');
    pushPair(0, 'ENDSEC');

    // ENTITIES
    pushPair(0, 'SECTION');
    pushPair(2, 'ENTITIES');

    const aoiLocal = request.boundary.geometry.coordinates[0].map(([lon, lat]) =>
      projectToLocalMeters(lon, lat, origin[0], origin[1]),
    );
    pushPolyline('AOI_BOUNDARY', aoiLocal.slice(0, -1), true, 0);

    if (enabledTypes.has('building_extrusion')) {
      for (const b of groundedBuildings) {
        pushPolyline(
          'BLDG_WALLS',
          b.localPolygon.slice(0, -1),
          true,
          request.output.dimension === '3D' ? b.eaveZ * scale : 0,
        );
      }
    }

    if (enabledTypes.has('vector')) {
      for (const r of site.roads) {
        const pts = r.coordinates.map(([lon, lat]) =>
          projectToLocalMeters(lon, lat, origin[0], origin[1]),
        );
        pushPolyline('ROADS_CENTER', pts, false, 0);
      }
    }

    for (const c of contours) {
      pushPolyline(
        c.isMajor ? 'CONTOUR_MAJOR' : 'CONTOUR_MINOR',
        c.points,
        false,
        request.output.dimension === '3D' ? c.elevation * scale : 0,
      );
    }

    if (enabledTypes.has('vegetation')) {
      for (const t of site.trees) {
        const [tx, ty] = projectToLocalMeters(t.lon, t.lat, origin[0], origin[1]);
        pushPair(0, 'CIRCLE');
        pushPair(8, 'TREES_CANOPY');
        pushPair(10, ((tx + shiftX) * scale).toFixed(4));
        pushPair(20, ((ty + shiftY) * scale).toFixed(4));
        pushPair(30, '0');
        pushPair(40, (t.crownRadiusMeters * scale).toFixed(3));
      }
    }

    pushPair(0, 'ENDSEC');
    pushPair(0, 'EOF');

    return {
      fileName: `${safeSlug}-${request.output.dimension.toLowerCase()}.dxf`,
      mimeType: 'application/dxf',
      data: out.join('\n'),
      isSimulated: false,
      warnings,
      attributionText,
      georeferenceMeta,
    };
  }

  // 3. Architectural SVG Plan
  if (format === 'SVG') {
    const w = 1000;
    const h = 800;
    const pad = 60;
    const spanX = Math.max(1, grid.maxX - grid.minX);
    const spanY = Math.max(1, grid.maxY - grid.minY);
    const fitScale = Math.min((w - pad * 2) / spanX, (h - pad * 2) / spanY);
    const toSvg = (x: number, y: number): [number, number] => [
      pad + (x - grid.minX) * fitScale,
      h - pad - (y - grid.minY) * fitScale,
    ];

    const contourPaths = contours
      .map((c) => {
        const [x1, y1] = toSvg(c.points[0][0], c.points[0][1]);
        const [x2, y2] = toSvg(c.points[1][0], c.points[1][1]);
        return `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${c.isMajor ? '#D5A85B' : '#4B636E'}" stroke-width="${c.isMajor ? '1.3' : '0.6'}" opacity="${c.isMajor ? '0.85' : '0.45'}"/>`;
      })
      .join('\n');

    const roadPaths = enabledTypes.has('vector')
      ? site.roads
          .map((r) => {
            const d = r.coordinates
              .map(([lon, lat], i) => {
                const [lx, ly] = projectToLocalMeters(lon, lat, origin[0], origin[1]);
                const [sx, sy] = toSvg(lx, ly);
                return `${i === 0 ? 'M' : 'L'}${sx.toFixed(1)},${sy.toFixed(1)}`;
              })
              .join(' ');
            return `<path d="${d}" fill="none" stroke="#93C5FD" stroke-width="${Math.max(1.5, r.widthMeters * fitScale * 0.65).toFixed(1)}" opacity="0.7"/>`;
          })
          .join('\n')
      : '';

    const buildingPolys = enabledTypes.has('building_extrusion')
      ? groundedBuildings
          .map((b) => {
            const pts = b.localPolygon
              .map(([lx, ly]) => {
                const [sx, sy] = toSvg(lx, ly);
                return `${sx.toFixed(1)},${sy.toFixed(1)}`;
              })
              .join(' ');
            return `<polygon points="${pts}" fill="#70D6C4" fill-opacity="0.35" stroke="#70D6C4" stroke-width="1.2"/>`;
          })
          .join('\n')
      : '';

    const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">
  <rect width="${w}" height="${h}" fill="#101820"/>
  <g id="contours">${contourPaths}</g>
  <g id="roads">${roadPaths}</g>
  <g id="buildings">${buildingPolys}</g>
  <g transform="translate(${w - 190}, ${h - 45})" fill="#E6EEF2" font-family="monospace" font-size="12">
    <text x="0" y="0">${request.projectName}</text>
    <text x="0" y="16" fill="#70D6C4">${georeferenceMeta.epsg} · ${origin[1].toFixed(4)}, ${origin[0].toFixed(4)}</text>
  </g>
</svg>`;

    return {
      fileName: `${safeSlug}-plan.svg`,
      mimeType: 'image/svg+xml',
      data: svg,
      isSimulated: false,
      warnings,
      attributionText,
      georeferenceMeta,
    };
  }

  // Collect unified 3D mesh for OBJ / STL / GLB (converting Geo Z-up to Y-up for GLB/OBJ or keeping Z-up for STL)
  const terrainMesh = buildWatertightTerrainMesh(grid, 4.0);
  const allObjects: {
    name: string;
    positions: [number, number, number][];
    triangles: [number, number, number][];
  }[] = [];

  if (enabledTypes.has('raster_dem')) {
    allObjects.push({
      name: 'Terrain_Mesh',
      positions: terrainMesh.positions.map(([x, y, z]) => [
        (x + shiftX) * scale,
        (y + shiftY) * scale,
        z * scale,
      ]),
      triangles: terrainMesh.triangles,
    });
  }

  if (enabledTypes.has('building_extrusion')) {
    const bPos: [number, number, number][] = [];
    const bTris: [number, number, number][] = [];
    for (const b of groundedBuildings) {
      const bm = computeBuildingBoxTriangles(b, shiftX, shiftY, scale);
      const offset = bPos.length;
      bPos.push(...bm.positions);
      for (const [i0, i1, i2] of bm.triangles) {
        bTris.push([offset + i0, offset + i1, offset + i2]);
      }
    }
    if (bPos.length > 0) {
      allObjects.push({ name: 'Buildings_LoD1', positions: bPos, triangles: bTris });
    }
  }

  // 4. Wavefront OBJ Export
  if (format === 'OBJ') {
    const lines: string[] = [
      `# GeoForge Studio Wavefront OBJ Export`,
      `# CRS: ${georeferenceMeta.epsg} (${request.originMode})`,
      `# Units: ${request.output.units}`,
    ];
    let vCursor = 1;
    for (const obj of allObjects) {
      lines.push(`o ${obj.name}`);
      for (const [x, y, z] of obj.positions) {
        // Y-up standard for Blender/3D viewers: X=East, Y=Elevation, Z=-North
        lines.push(`v ${x.toFixed(4)} ${z.toFixed(4)} ${(-y).toFixed(4)}`);
      }
      for (const [a, b, c] of obj.triangles) {
        lines.push(`f ${vCursor + a} ${vCursor + b} ${vCursor + c}`);
      }
      vCursor += obj.positions.length;
    }
    return {
      fileName: `${safeSlug}.obj`,
      mimeType: 'text/plain',
      data: lines.join('\n'),
      isSimulated: false,
      warnings,
      attributionText,
      georeferenceMeta,
    };
  }

  // 5. Watertight ASCII STL Export (Z-up CAD/Slicer standard)
  if (format === 'STL') {
    const lines: string[] = [`solid ${safeSlug}`];
    for (const obj of allObjects) {
      for (const [ia, ib, ic] of obj.triangles) {
        const a = obj.positions[ia];
        const b = obj.positions[ib];
        const c = obj.positions[ic];
        const ux = b[0] - a[0];
        const uy = b[1] - a[1];
        const uz = b[2] - a[2];
        const vx = c[0] - a[0];
        const vy = c[1] - a[1];
        const vz = c[2] - a[2];
        let nx = uy * vz - uz * vy;
        let ny = uz * vx - ux * vz;
        let nz = ux * vy - uy * vx;
        const len = Math.hypot(nx, ny, nz) || 1;
        nx /= len;
        ny /= len;
        nz /= len;

        lines.push(
          `  facet normal ${nx.toFixed(6)} ${ny.toFixed(6)} ${nz.toFixed(6)}`,
          `    outer loop`,
          `      vertex ${a[0].toFixed(4)} ${a[1].toFixed(4)} ${a[2].toFixed(4)}`,
          `      vertex ${b[0].toFixed(4)} ${b[1].toFixed(4)} ${b[2].toFixed(4)}`,
          `      vertex ${c[0].toFixed(4)} ${c[1].toFixed(4)} ${c[2].toFixed(4)}`,
          `    endloop`,
          `  endfacet`,
        );
      }
    }
    lines.push(`endsolid ${safeSlug}`);
    return {
      fileName: `${safeSlug}.stl`,
      mimeType: 'model/stl',
      data: lines.join('\n'),
      isSimulated: false,
      warnings,
      attributionText,
      georeferenceMeta,
    };
  }

  // 6. Binary glTF 2.0 (.glb) Packer
  const glbBuffer = packObjectsToGlb(allObjects, safeSlug);
  return {
    fileName: `${safeSlug}.glb`,
    mimeType: 'model/gltf-binary',
    data: glbBuffer,
    isSimulated: false,
    warnings,
    attributionText,
    georeferenceMeta,
  };
}

function packObjectsToGlb(
  objects: {
    name: string;
    positions: [number, number, number][];
    triangles: [number, number, number][];
  }[],
  sceneName: string,
): Buffer {
  // Merge into one clean Y-up indexed mesh
  const flatVerts: number[] = [];
  const flatIndices: number[] = [];
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

  let vOffset = 0;
  for (const obj of objects) {
    for (const [gx, gy, gz] of obj.positions) {
      const x = gx;
      const y = gz;
      const z = -gy;
      flatVerts.push(x, y, z);
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }
    for (const [a, b, c] of obj.triangles) {
      flatIndices.push(vOffset + a, vOffset + b, vOffset + c);
    }
    vOffset += obj.positions.length;
  }

  if (flatVerts.length === 0) {
    flatVerts.push(0, 0, 0, 1, 0, 0, 0, 0, -1);
    flatIndices.push(0, 1, 2);
    minX = 0; minY = 0; minZ = -1;
    maxX = 1; maxY = 0; maxZ = 0;
  }

  const posArray = new Float32Array(flatVerts);
  const idxArray = new Uint32Array(flatIndices);
  const posByteLen = posArray.byteLength;
  const idxByteLen = idxArray.byteLength;
  const binPad = (4 - ((posByteLen + idxByteLen) % 4)) % 4;
  const binTotalLen = posByteLen + idxByteLen + binPad;

  const binBuf = Buffer.alloc(binTotalLen);
  Buffer.from(posArray.buffer).copy(binBuf, 0);
  Buffer.from(idxArray.buffer).copy(binBuf, posByteLen);

  const gltfJson = {
    asset: { version: '2.0', generator: 'GeoForge Studio glTF2 Packer' },
    scene: 0,
    scenes: [{ name: sceneName, nodes: [0] }],
    nodes: [{ name: sceneName, mesh: 0 }],
    meshes: [
      {
        name: sceneName,
        primitives: [
          {
            attributes: { POSITION: 0 },
            indices: 1,
            material: 0,
          },
        ],
      },
    ],
    materials: [
      {
        name: 'GeoForge_Site_Mat',
        pbrMetallicRoughness: {
          baseColorFactor: [0.44, 0.84, 0.77, 1.0],
          metallicFactor: 0.1,
          roughnessFactor: 0.72,
        },
      },
    ],
    buffers: [{ byteLength: binTotalLen }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posByteLen, target: 34962 },
      { buffer: 0, byteOffset: posByteLen, byteLength: idxByteLen, target: 34963 },
    ],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: posArray.length / 3,
        type: 'VEC3',
        min: [minX, minY, minZ],
        max: [maxX, maxY, maxZ],
      },
      {
        bufferView: 1,
        componentType: 5125,
        count: idxArray.length,
        type: 'SCALAR',
      },
    ],
  };

  const jsonRaw = Buffer.from(JSON.stringify(gltfJson), 'utf8');
  const jsonPad = (4 - (jsonRaw.length % 4)) % 4;
  const jsonChunkLen = jsonRaw.length + jsonPad;
  const jsonChunk = Buffer.alloc(jsonChunkLen, 0x20); // pad with spaces
  jsonRaw.copy(jsonChunk, 0);

  const totalLength = 12 + 8 + jsonChunkLen + 8 + binTotalLen;
  const glb = Buffer.alloc(totalLength);

  // Header
  glb.writeUInt32LE(0x46546c67, 0); // 'glTF'
  glb.writeUInt32LE(2, 4); // version 2
  glb.writeUInt32LE(totalLength, 8);

  // JSON chunk
  glb.writeUInt32LE(jsonChunkLen, 12);
  glb.writeUInt32LE(0x4e4f534a, 16); // 'JSON'
  jsonChunk.copy(glb, 20);

  // BIN chunk
  const binHeaderOffset = 20 + jsonChunkLen;
  glb.writeUInt32LE(binTotalLen, binHeaderOffset);
  glb.writeUInt32LE(0x004e4942, binHeaderOffset + 4); // 'BIN\0'
  binBuf.copy(glb, binHeaderOffset + 8);

  return glb;
}
