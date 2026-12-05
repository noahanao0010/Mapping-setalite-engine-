import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { createServer as createViteServer } from 'vite';
import GeoJSONVT from 'geojson-vt';
import vtPbf from 'vt-pbf';
import type { FeatureCollection, Geometry } from 'geojson';
import {
  BufferAnalysisRequestSchema,
  ExportCreateRequestSchema,
  IngestVectorSchema,
  PolygonFeatureSchema,
  ProjectCreateSchema,
} from './src/contracts/schemas';
import {
  buildDeterministicSiteContext,
  createDefaultLayersForProject,
  DATASET_CATALOGUE,
  SEED_LANDMARKS,
  SEED_PROJECTS,
} from './src/data/seedProjects';
import {
  computeGeodesicBuffer,
  validateAndMeasureBoundary,
} from './src/lib/geospatial/boundary';
import { computeUtmZone, parseCoordinateInput, unprojectFromLocalMeters } from './src/lib/geospatial/crs';
import { parseAsciiDxfToGeoJson } from './src/lib/geospatial/dxfParser';
import { buildExportArtifact, type GeneratedExportArtifact } from './src/lib/geospatial/exporters';
import type {
  ExportCreateRequest,
  ExportJobRecord,
  GeoSearchResult,
  JobEventPayload,
  Scene3DAsset,
  SiteBuildingFeature,
  SiteContextPackage,
  SiteRoadFeature,
  SiteTreeFeature,
  SpatialLayer,
  SpatialProject,
} from './src/types/geoforge';

const PORT = 3000;
const isProd = process.env.NODE_ENV === 'production';

// In-memory spatial store (PostgreSQL/PostGIS contract mirror for standalone local execution)
const projects = new Map<string, SpatialProject>();
const layers = new Map<string, SpatialLayer>();
const tileIndexes = new Map<string, GeoJSONVT>();
const mvtTileCache = new Map<string, Buffer | null>();
const assets3D = new Map<string, Scene3DAsset>();
const glbBinaries = new Map<string, Buffer>();
const jobs = new Map<string, ExportJobRecord>();
const artifacts = new Map<string, GeneratedExportArtifact>();
const jobSubscribers = new Map<string, Set<express.Response>>();

function indexLayerForMvt(layerId: string, fc: FeatureCollection<Geometry>) {
  // Invalidate cached tiles for this layer
  for (const key of mvtTileCache.keys()) {
    if (key.startsWith(`${layerId}:`)) {
      mvtTileCache.delete(key);
    }
  }
  const index = new GeoJSONVT(fc, {
    maxZoom: 20,
    indexMaxZoom: 14,
    tolerance: 3,
    extent: 4096,
    buffer: 256,
    generateId: true,
  });
  tileIndexes.set(layerId, index);
}

function seedInitialData() {
  for (const proj of SEED_PROJECTS) {
    projects.set(proj.id, proj);
    const defaultLayers = createDefaultLayersForProject(proj);
    for (const layer of defaultLayers) {
      layers.set(layer.id, layer);
    }

    // Seed a real PostGIS-style custom vector parcel layer per pilot project served via MVT .pbf
    const [cx, cy] = proj.defaultCenter;
    const parcelFeatures: GeoJSON.Feature<Geometry>[] = [];
    const offsets: [number, number, number, number, string][] = [
      [-140, -110, -30, -20, 'Parcel A-101 (Riverfront)'],
      [-20, -110, 95, -20, 'Parcel A-102 (Civic Plaza)'],
      [-140, 10, -25, 110, 'Parcel B-201 (Mixed Use)'],
      [15, 15, 135, 115, 'Parcel B-202 (Slope Terrace)'],
    ];
    for (const [x0, y0, x1, y1, label] of offsets) {
      const sw = unprojectFromLocalMeters(x0, y0, cx, cy);
      const se = unprojectFromLocalMeters(x1, y0, cx, cy);
      const ne = unprojectFromLocalMeters(x1, y1, cx, cy);
      const nw = unprojectFromLocalMeters(x0, y1, cx, cy);
      parcelFeatures.push({
        type: 'Feature',
        properties: { name: label, parcel_id: label.slice(7, 12), data_class: 'derived' },
        geometry: { type: 'Polygon', coordinates: [[sw, se, ne, nw, sw]] },
      });
    }

    const parcelLayerId = `${proj.id}-parcels-mvt`;
    const parcelFc: FeatureCollection<Geometry> = {
      type: 'FeatureCollection',
      features: parcelFeatures,
    };
    layers.set(parcelLayerId, {
      id: parcelLayerId,
      projectId: proj.id,
      name: 'Site Reference Parcels (MVT)',
      layerType: 'cad_bim',
      sourceCrs: 'EPSG:4326',
      visible: true,
      opacity: 0.75,
      order: 5,
      color: '#F59E0B',
      isCustomMvt: true,
      featureCount: parcelFeatures.length,
      geojson: parcelFc,
      provenance: {
        dataClass: 'derived',
        sourceProvider: 'GeoForge MVT Tile Engine',
        licenseSpdx: 'CC-BY-4.0',
        attributionRequired: 'Derived site reference grid',
        surveyGrade: false,
      },
      createdAt: proj.createdAt,
    });
    indexLayerForMvt(parcelLayerId, parcelFc);

    // Seed procedural 3D tree anchors for MapLibre spatial/assets/bbox queries
    const site = buildDeterministicSiteContext(proj.id, cx, cy);
    site.trees.slice(0, 14).forEach((t, idx) => {
      const assetId = `${proj.id}-tree-${idx}`;
      assets3D.set(assetId, {
        id: assetId,
        layerId: `${proj.id}-vegetation`,
        projectId: proj.id,
        name: `Canopy Cluster ${idx + 1}`,
        assetUrl: 'procedural://tree-deciduous',
        anchorPoint: [t.lon, t.lat, 0],
        scale: [t.crownRadiusMeters / 2.5, t.heightMeters / 7.5, t.crownRadiusMeters / 2.5],
        rotationEuler: [0, (idx * 0.7) % (Math.PI * 2), 0],
        clampToTerrain: true,
        assetKind: 'tree_cluster',
        createdAt: proj.createdAt,
      });
    });
  }
}

seedInitialData();

async function fetchLiveSiteContext(
  projectId: string,
  boundary: GeoJSON.Feature<GeoJSON.Polygon>,
): Promise<SiteContextPackage> {
  const validation = validateAndMeasureBoundary(boundary);
  const metrics = validation.metrics;
  const origin = metrics?.centroid ?? [91.7458, 26.1844];
  const bbox = metrics?.bbox ?? [
    origin[0] - 0.0025,
    origin[1] - 0.0025,
    origin[0] + 0.0025,
    origin[1] + 0.0025,
  ];
  const epsg = metrics?.suggestedEpsg ?? computeUtmZone(origin[0], origin[1]).epsg;
  const fallback = buildDeterministicSiteContext(
    projectId,
    origin[0],
    origin[1],
    metrics?.widthMeters ?? 420,
    metrics?.heightMeters ?? 360,
  );

  // Guard bbox size before hitting Overpass
  if ((metrics?.areaSqKm ?? 0) > 2.5) {
    return {
      ...fallback,
      warnings: ['AOI > 2.5 km²: using synthesized urban context to respect Overpass fair-use limits.'],
    };
  }

  const [minLon, minLat, maxLon, maxLat] = bbox;
  const overpassQuery = `[out:json][timeout:4];(way["building"](${minLat},${minLon},${maxLat},${maxLon});way["highway"](${minLat},${minLon},${maxLat},${maxLon});node["natural"="tree"](${minLat},${minLon},${maxLat},${maxLon}););out body;>;out skel qt;`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4200);
    const [osmRes, elevRes] = await Promise.allSettled([
      fetch('https://overpass-api.de/api/interpreter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(overpassQuery)}`,
        signal: controller.signal,
      }),
      // Sample 5x5 Open-Meteo elevation points across bbox
      (async () => {
        const lats: string[] = [];
        const lons: string[] = [];
        const gridN = 5;
        for (let iy = 0; iy < gridN; iy++) {
          const lat = minLat + (iy / (gridN - 1)) * (maxLat - minLat);
          for (let ix = 0; ix < gridN; ix++) {
            const lon = minLon + (ix / (gridN - 1)) * (maxLon - minLon);
            lats.push(lat.toFixed(5));
            lons.push(lon.toFixed(5));
          }
        }
        return fetch(
          `https://api.open-meteo.com/v1/elevation?latitude=${lats.join(',')}&longitude=${lons.join(',')}`,
          { signal: controller.signal },
        );
      })(),
    ]);
    clearTimeout(timer);

    let buildings: SiteBuildingFeature[] = [];
    let roads: SiteRoadFeature[] = [];
    let trees: SiteTreeFeature[] = [];
    let elevationSamples: number[][] | undefined;
    const warnings: string[] = [];

    if (osmRes.status === 'fulfilled' && osmRes.value.ok) {
      const osmData = (await osmRes.value.json()) as {
        elements?: Array<{
          type: 'node' | 'way' | 'relation';
          id: number;
          lat?: number;
          lon?: number;
          nodes?: number[];
          tags?: Record<string, string>;
        }>;
      };
      const nodes = new Map<number, [number, number]>();
      for (const el of osmData.elements ?? []) {
        if (el.type === 'node' && typeof el.lon === 'number' && typeof el.lat === 'number') {
          nodes.set(el.id, [el.lon, el.lat]);
          if (el.tags?.natural === 'tree') {
            trees.push({
              id: `osm-tree-${el.id}`,
              lon: el.lon,
              lat: el.lat,
              heightMeters: Number(el.tags.height) || 8,
              crownRadiusMeters: 2.8,
              dataClass: 'observed',
            });
          }
        }
      }

      for (const el of osmData.elements ?? []) {
        if (el.type !== 'way' || !el.nodes || !el.tags) continue;
        const coords = el.nodes
          .map((nid) => nodes.get(nid))
          .filter((c): c is [number, number] => Boolean(c));
        if (coords.length < 2) continue;

        if (el.tags.building && coords.length >= 4) {
          const levels = Number(el.tags['building:levels']);
          const rawH = Number(el.tags.height);
          const height = Number.isFinite(rawH) && rawH > 0
            ? rawH
            : Number.isFinite(levels) && levels > 0
              ? levels * 3.3
              : 10;
          const roofShape =
            el.tags['roof:shape'] === 'gabled' || el.tags['roof:shape'] === 'hipped'
              ? el.tags['roof:shape']
              : 'flat';
          buildings.push({
            id: `osm-bldg-${el.id}`,
            footprint: coords,
            height,
            roofShape,
            name: el.tags.name,
            dataClass: 'observed',
          });
        } else if (el.tags.highway) {
          const hw = el.tags.highway;
          const roadClass: SiteRoadFeature['roadClass'] =
            hw === 'motorway' || hw === 'trunk'
              ? 'motorway'
              : hw === 'primary'
                ? 'primary'
                : hw === 'secondary' || hw === 'tertiary'
                  ? 'secondary'
                  : hw === 'footway' || hw === 'path'
                    ? 'path'
                    : 'residential';
          roads.push({
            id: `osm-road-${el.id}`,
            coordinates: coords,
            roadClass,
            widthMeters:
              roadClass === 'motorway'
                ? 16
                : roadClass === 'primary'
                  ? 12
                  : roadClass === 'secondary'
                    ? 9
                    : 6,
            dataClass: 'observed',
          });
        }
      }
    }

    if (elevRes.status === 'fulfilled' && elevRes.value.ok) {
      const elevJson = (await elevRes.value.json()) as { elevation?: number[] };
      if (Array.isArray(elevJson.elevation) && elevJson.elevation.length === 25) {
        elevationSamples = [];
        for (let r = 0; r < 5; r++) {
          elevationSamples.push(elevJson.elevation.slice(r * 5, (r + 1) * 5));
        }
      }
    }

    if (buildings.length === 0 && roads.length === 0) {
      return {
        ...fallback,
        elevationSamples,
        warnings: [
          'Overpass returned no mapped buildings/roads for this extent; using synthesized site context (EST).',
        ],
      };
    }

    if (trees.length === 0) {
      trees = fallback.trees;
      warnings.push('No individual OSM tree nodes mapped in extent; displaying estimated canopy positions (EST).');
    }

    return {
      projectId,
      origin,
      epsg,
      sourceMode: 'live-osm-elevation',
      buildings,
      roads,
      trees,
      elevationSamples,
      warnings,
      fetchedAt: new Date().toISOString(),
    };
  } catch {
    return fallback;
  }
}

function broadcastJobEvent(jobId: string, payload: JobEventPayload) {
  const subs = jobSubscribers.get(jobId);
  if (!subs) return;
  const serialized = `data: ${JSON.stringify(payload)}\n\n`;
  for (const res of subs) {
    res.write(serialized);
  }
}

async function runExportPipeline(job: ExportJobRecord, reqBody: ExportCreateRequest) {
  const updateStep = (
    status: Exclude<ExportJobRecord['status'], 'completed' | 'failed' | 'cancelled'>,
    progress: number,
    step: string,
  ) => {
    const current = jobs.get(job.id);
    if (!current || current.status === 'cancelled') return false;
    current.status = status;
    current.progress = progress;
    current.currentStep = step;
    current.logs.push(`[${new Date().toISOString().slice(11, 19)}] ${step}`);
    broadcastJobEvent(job.id, {
      type: 'job.progress',
      jobId: job.id,
      status,
      progress,
      currentStep: step,
      mode: reqBody.mode,
      timestamp: new Date().toISOString(),
    });
    return true;
  };

  const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

  try {
    if (!updateStep('fetching', 18, 'Fetching OSM vectors & DEM elevation window...')) return;
    const site =
      reqBody.mode === 'live'
        ? await fetchLiveSiteContext(reqBody.projectId, reqBody.boundary as GeoJSON.Feature<GeoJSON.Polygon>)
        : buildDeterministicSiteContext(
            reqBody.projectId,
            validateAndMeasureBoundary(reqBody.boundary as GeoJSON.Feature<GeoJSON.Polygon>).metrics
              ?.centroid[0] ?? 91.7458,
            validateAndMeasureBoundary(reqBody.boundary as GeoJSON.Feature<GeoJSON.Polygon>).metrics
              ?.centroid[1] ?? 26.1844,
          );

    await delay(260);
    if (!updateStep('processing', 54, `Reprojecting to ${job.targetCrs} (${job.originMode}) & grounding terrain...`)) {
      return;
    }
    await delay(280);

    if (!updateStep('validating', 84, `Synthesizing ${job.format} (${job.dimension}) geometry & provenance manifest...`)) {
      return;
    }

    const extraVectors: FeatureCollection<Geometry>[] = [];
    for (const layer of layers.values()) {
      if (layer.projectId === reqBody.projectId && layer.isCustomMvt && layer.visible && layer.geojson) {
        extraVectors.push(layer.geojson);
      }
    }

    const artifact = buildExportArtifact(reqBody, site, extraVectors);
    artifacts.set(job.id, artifact);

    await delay(220);
    const current = jobs.get(job.id);
    if (!current || current.status === 'cancelled') return;

    const sizeBytes = Buffer.isBuffer(artifact.data)
      ? artifact.data.byteLength
      : Buffer.byteLength(artifact.data, 'utf8');

    current.status = 'completed';
    current.progress = 100;
    current.currentStep = artifact.isSimulated
      ? 'Completed (Prototype Manifest)'
      : `Completed (${artifact.fileName})`;
    current.isSimulated = artifact.isSimulated;
    current.warnings = artifact.warnings;
    current.fileName = artifact.fileName;
    current.fileSizeBytes = sizeBytes;
    current.mimeType = artifact.mimeType;
    current.downloadUrl = `/api/v1/downloads/${job.id}`;
    current.completedAt = new Date().toISOString();
    current.logs.push(
      `[${new Date().toISOString().slice(11, 19)}] Ready: ${artifact.fileName} (${sizeBytes.toLocaleString()} bytes)`,
    );

    broadcastJobEvent(job.id, {
      type: 'job.completed',
      jobId: job.id,
      status: 'completed',
      progress: 100,
      downloadUrl: current.downloadUrl,
      fileName: artifact.fileName,
      fileSizeBytes: sizeBytes,
      isSimulated: artifact.isSimulated,
      warnings: artifact.warnings,
      timestamp: current.completedAt,
    });
  } catch (err) {
    const current = jobs.get(job.id);
    if (!current) return;
    const message = err instanceof Error ? err.message : 'Export synthesis failed.';
    current.status = 'failed';
    current.errorMessage = message;
    current.currentStep = 'Failed';
    current.logs.push(`[ERROR] ${message}`);
    broadcastJobEvent(job.id, {
      type: 'job.failed',
      jobId: job.id,
      status: 'failed',
      error: { code: 'EXPORT_FAILED', message, recoverable: true },
      timestamp: new Date().toISOString(),
    });
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));

  // Health
  app.get('/api/v1/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'geoforge-studio-api',
      mvtEngine: 'geojson-vt+vt-pbf',
      projectsCount: projects.size,
      layersCount: layers.size,
    });
  });

  // Projects CRUD
  app.get('/api/v1/projects', (_req, res) => {
    res.json({ projects: Array.from(projects.values()) });
  });

  app.post('/api/v1/projects', (req, res) => {
    const parsed = ProjectCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(422).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid project payload.',
          details: parsed.error.flatten(),
        },
      });
    }
    const now = new Date().toISOString();
    const utm = computeUtmZone(parsed.data.defaultCenter[0], parsed.data.defaultCenter[1]);
    const id = `proj-${crypto.randomUUID().slice(0, 8)}`;
    const project: SpatialProject = {
      id,
      name: parsed.data.name,
      description: parsed.data.description,
      regionLabel: parsed.data.regionLabel,
      defaultCenter: parsed.data.defaultCenter,
      defaultZoom: parsed.data.defaultZoom,
      targetEpsg: utm.epsg,
      boundary: (parsed.data.boundary as GeoJSON.Feature<GeoJSON.Polygon> | null) ?? null,
      createdAt: now,
      updatedAt: now,
    };
    projects.set(id, project);
    for (const l of createDefaultLayersForProject(project)) {
      layers.set(l.id, l);
    }
    res.status(201).json({ project });
  });

  app.patch('/api/v1/projects/:id', (req, res) => {
    const existing = projects.get(req.params.id);
    if (!existing) {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Project not found.' } });
    }
    const updated: SpatialProject = {
      ...existing,
      name: typeof req.body.name === 'string' ? req.body.name : existing.name,
      description: typeof req.body.description === 'string' ? req.body.description : existing.description,
      boundary: req.body.boundary !== undefined ? req.body.boundary : existing.boundary,
      targetEpsg: typeof req.body.targetEpsg === 'string' ? req.body.targetEpsg : existing.targetEpsg,
      updatedAt: new Date().toISOString(),
    };
    projects.set(existing.id, updated);
    res.json({ project: updated });
  });

  app.delete('/api/v1/projects/:id', (req, res) => {
    if (!projects.has(req.params.id)) {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Project not found.' } });
    }
    projects.delete(req.params.id);
    for (const [lid, l] of layers.entries()) {
      if (l.projectId === req.params.id) {
        layers.delete(lid);
        tileIndexes.delete(lid);
      }
    }
    res.json({ deleted: true });
  });

  // Layers
  app.get('/api/v1/layers', (req, res) => {
    const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
    const list = Array.from(layers.values())
      .filter((l) => !projectId || l.projectId === projectId)
      .sort((a, b) => a.order - b.order);
    res.json({ layers: list });
  });

  // Datasets Catalogue
  app.get('/api/v1/datasets', (_req, res) => {
    res.json({ datasets: DATASET_CATALOGUE });
  });

  // Geo Search (Coordinate Parser + Photon API + Landmark Fallback)
  app.get('/api/v1/geo/search', async (req, res) => {
    const q = String(req.query.q ?? '').trim();
    if (!q) {
      return res.json({ results: SEED_LANDMARKS });
    }

    const coord = parseCoordinateInput(q);
    if (coord) {
      const utm = computeUtmZone(coord.lon, coord.lat);
      const result: GeoSearchResult = {
        id: `coord-${coord.lat.toFixed(4)}-${coord.lon.toFixed(4)}`,
        name: `${coord.lat.toFixed(5)}°, ${coord.lon.toFixed(5)}°`,
        subtitle: `Direct Coordinate · ${utm.epsg} (${utm.name})`,
        lon: coord.lon,
        lat: coord.lat,
        source: 'coordinate-parser',
      };
      return res.json({ results: [result] });
    }

    const localMatches = SEED_LANDMARKS.filter(
      (l) =>
        l.name.toLowerCase().includes(q.toLowerCase()) ||
        l.subtitle.toLowerCase().includes(q.toLowerCase()),
    );

    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 3200);
      const latParam = req.query.lat ? `&lat=${Number(req.query.lat)}` : '';
      const lonParam = req.query.lon ? `&lon=${Number(req.query.lon)}` : '';
      const response = await fetch(
        `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=6${latParam}${lonParam}`,
        { signal: controller.signal },
      );
      clearTimeout(t);
      if (response.ok) {
        const data = (await response.json()) as {
          features?: Array<{
            geometry: { coordinates: [number, number] };
            properties: {
              osm_id?: number;
              name?: string;
              city?: string;
              state?: string;
              country?: string;
              osm_value?: string;
            };
          }>;
        };
        const photonResults: GeoSearchResult[] = (data.features ?? []).map((f, idx) => {
          const [lon, lat] = f.geometry.coordinates;
          const p = f.properties;
          const utm = computeUtmZone(lon, lat);
          const subtitleParts = [p.city, p.state, p.country, utm.epsg].filter(Boolean);
          return {
            id: `photon-${p.osm_id ?? idx}`,
            name: p.name || p.city || q,
            subtitle: subtitleParts.join(' · ') || utm.epsg,
            lon,
            lat,
            source: 'photon',
          };
        });
        if (photonResults.length > 0) {
          return res.json({ results: photonResults });
        }
      }
    } catch {
      // Fall back cleanly to local landmarks
    }

    res.json({ results: localMatches.length > 0 ? localMatches : SEED_LANDMARKS.slice(0, 4) });
  });

  // Boundary Validation & Measurement
  app.post('/api/v1/boundaries/validate', (req, res) => {
    const parsed = PolygonFeatureSchema.safeParse(req.body?.boundary);
    if (!parsed.success) {
      return res.status(422).json({
        error: { code: 'INVALID_GEOMETRY', message: 'Invalid GeoJSON Polygon boundary.' },
      });
    }
    const result = validateAndMeasureBoundary(parsed.data as GeoJSON.Feature<GeoJSON.Polygon>);
    res.json(result);
  });

  app.post('/api/v1/boundaries/measure', (req, res) => {
    const parsed = PolygonFeatureSchema.safeParse(req.body?.boundary);
    if (!parsed.success) {
      return res.status(422).json({
        error: { code: 'INVALID_GEOMETRY', message: 'Invalid GeoJSON Polygon boundary.' },
      });
    }
    const result = validateAndMeasureBoundary(parsed.data as GeoJSON.Feature<GeoJSON.Polygon>);
    res.json({ metrics: result.metrics });
  });

  // Geodesic Buffer Spatial Analysis
  app.post('/api/v1/analysis/buffer', (req, res) => {
    const parsed = BufferAnalysisRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(422).json({
        error: {
          code: 'INVALID_REQUEST',
          message: 'Buffer request requires a valid polygon and radius (5-2500m).',
        },
      });
    }
    const { projectId, boundary, radiusMeters, layerName } = parsed.data;
    const fc = computeGeodesicBuffer(boundary as GeoJSON.Feature<Geometry>, radiusMeters);
    const layerId = `layer-buf-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();

    const newLayer: SpatialLayer = {
      id: layerId,
      projectId,
      name: layerName || `Geodesic Buffer (${radiusMeters} m)`,
      layerType: 'vector',
      sourceCrs: 'EPSG:4326',
      visible: true,
      opacity: 0.65,
      order: layers.size,
      color: '#D5A85B',
      isCustomMvt: true,
      featureCount: fc.features.length,
      geojson: fc,
      provenance: {
        dataClass: 'derived',
        sourceProvider: 'GeoForge Spatial Analysis (Geodesic Buffer)',
        licenseSpdx: 'CC-BY-4.0',
        attributionRequired: `Derived ${radiusMeters}m geodesic buffer`,
        surveyGrade: false,
      },
      createdAt: now,
    };

    layers.set(layerId, newLayer);
    indexLayerForMvt(layerId, fc);

    res.status(201).json({ layer: newLayer, geojson: fc });
  });

  // Vector / CAD Ingestion (.geojson & .dxf) -> MVT Tile Layer
  app.post('/api/v1/ingest/vector', (req, res) => {
    const parsed = IngestVectorSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(422).json({
        error: { code: 'INVALID_VECTOR', message: 'Invalid vector ingestion payload.' },
      });
    }

    const { projectId, fileName, format, content, originLonLat, layerName } = parsed.data;
    const proj = projects.get(projectId);
    const fallbackOrigin: [number, number] =
      originLonLat ?? proj?.defaultCenter ?? [91.7458, 26.1844];

    let fc: FeatureCollection<Geometry>;
    try {
      if (format === 'geojson') {
        const raw = JSON.parse(content) as GeoJSON.GeoJSON;
        if (raw.type === 'FeatureCollection') {
          fc = raw as FeatureCollection<Geometry>;
        } else if (raw.type === 'Feature') {
          fc = { type: 'FeatureCollection', features: [raw as GeoJSON.Feature<Geometry>] };
        } else {
          fc = {
            type: 'FeatureCollection',
            features: [{ type: 'Feature', properties: {}, geometry: raw as Geometry }],
          };
        }
      } else {
        fc = parseAsciiDxfToGeoJson(content, fallbackOrigin);
      }
    } catch (err) {
      return res.status(422).json({
        error: {
          code: 'PARSE_ERROR',
          message: err instanceof Error ? err.message : 'Unable to parse uploaded vector file.',
        },
      });
    }

    if (fc.features.length === 0) {
      return res.status(422).json({
        error: { code: 'EMPTY_FEATURES', message: 'No valid vector features found in file.' },
      });
    }

    const layerId = `layer-ing-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const newLayer: SpatialLayer = {
      id: layerId,
      projectId,
      name: layerName || fileName,
      layerType: format === 'dxf' ? 'cad_bim' : 'vector',
      sourceCrs: 'EPSG:4326',
      visible: true,
      opacity: 0.9,
      order: layers.size,
      color: format === 'dxf' ? '#70D6C4' : '#38BDF8',
      isCustomMvt: true,
      featureCount: fc.features.length,
      geojson: fc,
      provenance: {
        dataClass: 'observed',
        sourceProvider: `User Upload (${fileName})`,
        licenseSpdx: 'User-Supplied',
        attributionRequired: `Uploaded file: ${fileName}`,
        surveyGrade: false,
      },
      createdAt: now,
    };

    layers.set(layerId, newLayer);
    indexLayerForMvt(layerId, fc);

    res.status(201).json({ layer: newLayer });
  });

  // GLB 3D Model Ingestion
  app.post(
    '/api/v1/ingest/glb',
    express.raw({ type: 'application/octet-stream', limit: '15mb' }),
    (req, res) => {
      const buf = req.body as Buffer;
      if (!Buffer.isBuffer(buf) || buf.byteLength < 12) {
        return res.status(422).json({
          error: { code: 'INVALID_GLB', message: 'Expected valid binary .glb stream.' },
        });
      }
      // Verify glTF binary magic 0x46546C67 ('glTF')
      if (buf.readUInt32LE(0) !== 0x46546c67) {
        return res.status(422).json({
          error: { code: 'INVALID_GLB_MAGIC', message: 'File header is not a valid glTF 2.0 binary (.glb).' },
        });
      }

      const projectId = String(req.query.projectId ?? 'proj-guwahati-pilot');
      const name = String(req.query.name ?? 'Uploaded Model.glb');
      const lon = Number(req.query.lon ?? 91.7458);
      const lat = Number(req.query.lat ?? 26.1844);
      const z = Number(req.query.z ?? 0);

      const assetId = `glb-${crypto.randomUUID().slice(0, 8)}`;
      const layerId = `layer-${assetId}`;
      const now = new Date().toISOString();

      glbBinaries.set(assetId, buf);
      const asset: Scene3DAsset = {
        id: assetId,
        layerId,
        projectId,
        name,
        assetUrl: `/api/v1/assets/${assetId}.glb`,
        anchorPoint: [lon, lat, z],
        scale: [1, 1, 1],
        rotationEuler: [0, 0, 0],
        clampToTerrain: true,
        assetKind: 'glb_model',
        createdAt: now,
      };
      assets3D.set(assetId, asset);

      const layer: SpatialLayer = {
        id: layerId,
        projectId,
        name,
        layerType: 'glb_model',
        sourceCrs: 'EPSG:4326',
        visible: true,
        opacity: 1,
        order: layers.size,
        color: '#A78BFA',
        provenance: {
          dataClass: 'observed',
          sourceProvider: `User 3D Asset (${name})`,
          licenseSpdx: 'User-Supplied',
          attributionRequired: `Uploaded GLB: ${name}`,
          surveyGrade: false,
        },
        createdAt: now,
      };
      layers.set(layerId, layer);

      res.status(201).json({ asset, layer });
    },
  );

  app.get('/api/v1/assets/:assetId.glb', (req, res) => {
    const buf = glbBinaries.get(req.params.assetId);
    if (!buf) {
      return res.status(404).end();
    }
    res.setHeader('Content-Type', 'model/gltf-binary');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.send(buf);
  });

  // BBOX query for 3D scene assets
  app.get('/api/v1/spatial/assets/bbox', (req, res) => {
    const minLon = Number(req.query.minLon ?? -180);
    const minLat = Number(req.query.minLat ?? -90);
    const maxLon = Number(req.query.maxLon ?? 180);
    const maxLat = Number(req.query.maxLat ?? 90);
    const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;

    const matching = Array.from(assets3D.values()).filter((a) => {
      if (projectId && a.projectId !== projectId) return false;
      const [lon, lat] = a.anchorPoint;
      return lon >= minLon && lon <= maxLon && lat >= minLat && lat <= maxLat;
    });

    res.json({ assets: matching });
  });

  // Dynamic Vector Tile (.pbf) Endpoint (MVT Protobuf via geojson-vt + vt-pbf)
  app.get('/api/v1/tiles/:layerId/:z/:x/:y.pbf', (req, res) => {
    const { layerId } = req.params;
    const z = Number(req.params.z);
    const x = Number(req.params.x);
    const y = Number(req.params.y);

    res.setHeader('Access-Control-Allow-Origin', '*');

    if (!Number.isInteger(z) || !Number.isInteger(x) || !Number.isInteger(y)) {
      return res.status(400).end();
    }

    const cacheKey = `${layerId}:${z}:${x}:${y}`;
    if (mvtTileCache.has(cacheKey)) {
      const cached = mvtTileCache.get(cacheKey);
      if (!cached) return res.status(204).end();
      res.setHeader('Content-Type', 'application/vnd.mapbox-vector-tile');
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Cache-Control', 'public, max-age=300');
      return res.send(cached);
    }

    const index = tileIndexes.get(layerId);
    if (!index) {
      return res.status(204).end();
    }

    const tile = index.getTile(z, x, y);
    if (!tile || tile.features.length === 0) {
      mvtTileCache.set(cacheKey, null);
      return res.status(204).end();
    }

    const pbf = vtPbf.fromGeojsonVt({ default: tile }, { version: 2, extent: 4096 });
    const gz = zlib.gzipSync(Buffer.from(pbf));
    mvtTileCache.set(cacheKey, gz);

    res.setHeader('Content-Type', 'application/vnd.mapbox-vector-tile');
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.send(gz);
  });

  // Fetch Site Context for 3D Inspector
  app.post('/api/v1/site-context', async (req, res) => {
    const projectId = String(req.body?.projectId ?? 'proj-guwahati-pilot');
    const parsed = PolygonFeatureSchema.safeParse(req.body?.boundary);
    if (!parsed.success) {
      const proj = projects.get(projectId) ?? SEED_PROJECTS[0];
      const fallback = buildDeterministicSiteContext(
        proj.id,
        proj.defaultCenter[0],
        proj.defaultCenter[1],
      );
      return res.json({ siteContext: fallback });
    }
    const siteContext = await fetchLiveSiteContext(
      projectId,
      parsed.data as GeoJSON.Feature<GeoJSON.Polygon>,
    );
    res.json({ siteContext });
  });

  // Export Jobs & SSE Progress Streaming
  app.get('/api/v1/jobs', (_req, res) => {
    const list = Array.from(jobs.values()).sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    );
    res.json({ jobs: list });
  });

  app.get('/api/v1/jobs/:id', (req, res) => {
    const job = jobs.get(req.params.id);
    if (!job) {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Job not found.' } });
    }
    res.json({ job });
  });

  app.post('/api/v1/exports', (req, res) => {
    const parsed = ExportCreateRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(422).json({
        error: {
          code: 'INVALID_EXPORT_CONFIG',
          message: 'Export configuration failed validation.',
          details: parsed.error.flatten(),
        },
      });
    }

    const reqBody = parsed.data as ExportCreateRequest;
    const validation = validateAndMeasureBoundary(
      reqBody.boundary as GeoJSON.Feature<GeoJSON.Polygon>,
    );
    if (!validation.valid) {
      return res.status(422).json({
        error: {
          code: 'INVALID_GEOMETRY',
          message: validation.errors[0] || 'Boundary geometry is invalid.',
        },
      });
    }

    const resolvedEpsg =
      reqBody.targetCrs === 'AUTO_UTM'
        ? validation.metrics?.suggestedEpsg ?? 'EPSG:32646'
        : reqBody.targetCrs;

    const jobId = `job-${crypto.randomUUID().slice(0, 8)}`;
    const job: ExportJobRecord = {
      id: jobId,
      projectId: reqBody.projectId,
      projectName: reqBody.projectName,
      format: reqBody.output.format,
      dimension: reqBody.output.dimension,
      targetCrs: resolvedEpsg,
      originMode: reqBody.originMode,
      status: 'queued',
      progress: 5,
      currentStep: 'Queued for geospatial synthesis...',
      isSimulated: reqBody.mode === 'demo',
      warnings: [],
      logs: [`[${new Date().toISOString().slice(11, 19)}] Job queued (${reqBody.output.format} · ${resolvedEpsg})`],
      createdAt: new Date().toISOString(),
    };
    jobs.set(jobId, job);

    // Kick off async worker execution
    void runExportPipeline(job, reqBody);

    res.status(202).json({ job });
  });

  app.get('/api/v1/jobs/:id/events', (req, res) => {
    const job = jobs.get(req.params.id);
    if (!job) {
      return res.status(404).end();
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    if (!jobSubscribers.has(job.id)) {
      jobSubscribers.set(job.id, new Set());
    }
    jobSubscribers.get(job.id)!.add(res);

    // Send immediate current state snapshot
    if (job.status === 'completed' && job.downloadUrl && job.fileName) {
      const payload: JobEventPayload = {
        type: 'job.completed',
        jobId: job.id,
        status: 'completed',
        progress: 100,
        downloadUrl: job.downloadUrl,
        fileName: job.fileName,
        fileSizeBytes: job.fileSizeBytes ?? 0,
        isSimulated: job.isSimulated,
        warnings: job.warnings,
        timestamp: job.completedAt ?? new Date().toISOString(),
      };
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    } else if (job.status === 'failed') {
      const payload: JobEventPayload = {
        type: 'job.failed',
        jobId: job.id,
        status: 'failed',
        error: { code: 'EXPORT_FAILED', message: job.errorMessage || 'Failed', recoverable: true },
        timestamp: new Date().toISOString(),
      };
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    } else {
      const progressStatus =
        job.status === 'fetching' ||
        job.status === 'validating' ||
        job.status === 'processing'
          ? job.status
          : 'queued';
      const payload: JobEventPayload = {
        type: 'job.progress',
        jobId: job.id,
        status: progressStatus,
        progress: job.progress,
        currentStep: job.currentStep,
        mode: job.isSimulated ? 'demo' : 'live',
        timestamp: new Date().toISOString(),
      };
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    }

    req.on('close', () => {
      jobSubscribers.get(job.id)?.delete(res);
    });
  });

  app.post('/api/v1/jobs/:id/cancel', (req, res) => {
    const job = jobs.get(req.params.id);
    if (!job) {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Job not found.' } });
    }
    if (job.status !== 'completed' && job.status !== 'failed') {
      job.status = 'cancelled';
      job.currentStep = 'Cancelled by user';
      job.logs.push(`[${new Date().toISOString().slice(11, 19)}] Cancelled by user`);
    }
    res.json({ job });
  });

  app.get('/api/v1/downloads/:id', (req, res) => {
    const artifact = artifacts.get(req.params.id);
    if (!artifact) {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Export artifact expired or missing.' } });
    }
    res.setHeader('Content-Type', artifact.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${artifact.fileName}"`);
    res.send(artifact.data);
  });

  // Vite dev middleware or static dist serving
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found. Run npm run build.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`GeoForge Studio server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
