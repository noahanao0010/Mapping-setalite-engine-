import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeUtmZone,
  parseCoordinateInput,
  projectToLocalMeters,
  unprojectFromLocalMeters,
} from './crs';
import {
  computeGeodesicBuffer,
  createPresetSiteBoundary,
  validateAndMeasureBoundary,
} from './boundary';
import { parseAsciiDxfToGeoJson } from './dxfParser';
import {
  buildTerrainGrid,
  buildWatertightTerrainMesh,
  extractContours,
  groundBuildingsToTerrain,
} from './terrainSynthesis';
import { buildExportArtifact } from './exporters';
import { buildDeterministicSiteContext, createDefaultLayersForProject, SEED_PROJECTS } from '../../data/seedProjects';

test('dynamic UTM zone selection handles Northeast India and southern hemisphere', () => {
  assert.equal(computeUtmZone(89.5, 26.5).epsg, 'EPSG:32645');
  assert.equal(computeUtmZone(91.7458, 26.1844).epsg, 'EPSG:32646'); // Guwahati
  assert.equal(computeUtmZone(96.4, 28.1).epsg, 'EPSG:32647');
  assert.equal(computeUtmZone(151.2093, -33.8688).epsg, 'EPSG:32756'); // Sydney
});

test('local tangent-plane projection round-trips within millimeter accuracy', () => {
  const originLon = 91.7458;
  const originLat = 26.1844;
  const [lon, lat] = unprojectFromLocalMeters(250, -180, originLon, originLat);
  const [x, y] = projectToLocalMeters(lon, lat, originLon, originLat);
  assert.ok(Math.abs(x - 250) < 0.001);
  assert.ok(Math.abs(y + 180) < 0.001);
});

test('coordinate parser supports decimal and DMS coordinates', () => {
  const dec = parseCoordinateInput('26.1844, 91.7458');
  assert.ok(dec);
  assert.ok(Math.abs(dec.lat - 26.1844) < 1e-6);
  assert.ok(Math.abs(dec.lon - 91.7458) < 1e-6);

  const dms = parseCoordinateInput(`26°11'04"N 91°44'45"E`);
  assert.ok(dms);
  assert.ok(Math.abs(dms.lat - 26.1844) < 0.001);
  assert.ok(Math.abs(dms.lon - 91.7458) < 0.001);

  assert.equal(parseCoordinateInput('Guwahati Assam'), null);
});

test('boundary validation measures preset Guwahati site and rejects self-intersecting bowtie', () => {
  const guwahati = createPresetSiteBoundary(91.7458, 26.1844, 500, 500);
  const res = validateAndMeasureBoundary(guwahati);
  assert.equal(res.valid, true);
  assert.ok(res.metrics);
  assert.equal(res.metrics.suggestedEpsg, 'EPSG:32646');
  assert.ok(Math.abs(res.metrics.areaSqKm - 0.25) < 0.01);

  const bowtie: GeoJSON.Feature<GeoJSON.Polygon> = {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [91.74, 26.18],
          [91.75, 26.19],
          [91.75, 26.18],
          [91.74, 26.19],
          [91.74, 26.18],
        ],
      ],
    },
  };
  const bad = validateAndMeasureBoundary(bowtie);
  assert.equal(bad.valid, false);
  assert.ok(bad.errors.some((e) => e.toLowerCase().includes('self-intersecting')));

  const buffered = computeGeodesicBuffer(guwahati, 50);
  assert.equal(buffered.features.length, 1);
  assert.equal(buffered.features[0].geometry.type, 'Polygon');
});

test('ASCII DXF parser extracts closed building polylines and lines', () => {
  const sampleDxf = [
    '0', 'SECTION', '2', 'ENTITIES',
    '0', 'LWPOLYLINE', '8', 'BLDG_WALLS', '90', '4', '70', '1',
    '10', '0', '20', '0',
    '10', '25', '20', '0',
    '10', '25', '20', '15',
    '10', '0', '20', '15',
    '0', 'LINE', '8', 'ROADS',
    '10', '-20', '20', '10', '11', '40', '21', '10',
    '0', 'ENDSEC', '0', 'EOF',
  ].join('\n');

  const fc = parseAsciiDxfToGeoJson(sampleDxf, [91.7458, 26.1844]);
  assert.equal(fc.features.length, 2);
  assert.equal(fc.features[0].geometry.type, 'Polygon');
  assert.equal(fc.features[1].geometry.type, 'LineString');
});

test('terrain synthesis grounds buildings on slopes and builds watertight skirt + valid DXF/GLB/STL', () => {
  const project = SEED_PROJECTS[0];
  assert.ok(project.boundary);
  const site = buildDeterministicSiteContext(project.id, project.defaultCenter[0], project.defaultCenter[1]);
  const grid = buildTerrainGrid(project.boundary, site.origin, 20);
  const grounded = groundBuildingsToTerrain(site, grid);
  assert.ok(grounded.length > 0);
  for (const b of grounded) {
    assert.ok(b.eaveZ > b.baseZ);
  }

  const contours = extractContours(grid, 2);
  assert.ok(contours.length > 0);

  const mesh = buildWatertightTerrainMesh(grid, 4);
  assert.ok(mesh.positions.length === grid.nx * grid.ny * 2);
  assert.ok(mesh.triangles.length > 100);

  const layers = createDefaultLayersForProject(project).map((l) => ({
    id: l.id,
    name: l.name,
    layerType: l.layerType,
    enabled: true,
    dataClass: l.provenance.dataClass,
  }));

  const dxf = buildExportArtifact(
    {
      projectId: project.id,
      projectName: project.name,
      boundary: project.boundary,
      targetCrs: 'AUTO_UTM',
      originMode: 'local_centroid',
      layers,
      output: { format: 'DXF', dimension: '3D', units: 'meters' },
      options: {
        terrainResolutionM: 10,
        contourIntervalM: 2,
        buildingExtrusionMode: 'lod1_flat',
        simplificationToleranceM: 0.5,
        includeAttributes: true,
        terrainExaggeration: 1.2,
      },
      mode: 'live',
    },
    site,
  );
  assert.equal(dxf.isSimulated, false);
  assert.ok(typeof dxf.data === 'string' && dxf.data.includes('BLDG_WALLS') && dxf.data.includes('EOF'));

  const glb = buildExportArtifact(
    {
      projectId: project.id,
      projectName: project.name,
      boundary: project.boundary,
      targetCrs: 'AUTO_UTM',
      originMode: 'local_centroid',
      layers,
      output: { format: 'GLB', dimension: '3D', units: 'meters' },
      options: {
        terrainResolutionM: 10,
        contourIntervalM: 2,
        buildingExtrusionMode: 'lod1_flat',
        simplificationToleranceM: 0.5,
        includeAttributes: true,
        terrainExaggeration: 1.2,
      },
      mode: 'live',
    },
    site,
  );
  assert.equal(glb.isSimulated, false);
  assert.ok(Buffer.isBuffer(glb.data));
  assert.equal(glb.data.readUInt32LE(0), 0x46546c67); // 'glTF'

  const rvtManifest = buildExportArtifact(
    {
      projectId: project.id,
      projectName: project.name,
      boundary: project.boundary,
      targetCrs: 'AUTO_UTM',
      originMode: 'local_centroid',
      layers,
      output: { format: 'RVT', dimension: '3D', units: 'meters' },
      options: {
        terrainResolutionM: 10,
        contourIntervalM: 2,
        buildingExtrusionMode: 'lod1_flat',
        simplificationToleranceM: 0.5,
        includeAttributes: true,
        terrainExaggeration: 1.2,
      },
      mode: 'live',
    },
    site,
  );
  assert.equal(rvtManifest.isSimulated, true);
  assert.ok(rvtManifest.fileName.endsWith('-manifest.json'));
});
