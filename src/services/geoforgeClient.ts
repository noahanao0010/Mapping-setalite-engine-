import type { Feature, Geometry, Polygon } from 'geojson';
import type {
  BoundaryValidationResult,
  DatasetCatalogItem,
  ExportCreateRequest,
  ExportJobRecord,
  GeoSearchResult,
  JobEventPayload,
  Scene3DAsset,
  SiteContextPackage,
  SpatialLayer,
  SpatialProject,
} from '../types/geoforge';
import {
  buildDeterministicSiteContext,
  createDefaultLayersForProject,
  DATASET_CATALOGUE,
  SEED_LANDMARKS,
  SEED_PROJECTS,
} from '../data/seedProjects';
import {
  computeGeodesicBuffer,
  validateAndMeasureBoundary,
} from '../lib/geospatial/boundary';
import { computeUtmZone, parseCoordinateInput } from '../lib/geospatial/crs';
import { buildExportArtifact } from '../lib/geospatial/exporters';
import { parseAsciiDxfToGeoJson } from '../lib/geospatial/dxfParser';

export interface IGeoForgeClient {
  listProjects(): Promise<SpatialProject[]>;
  createProject(payload: {
    name: string;
    description: string;
    regionLabel: string;
    defaultCenter: [number, number];
    defaultZoom?: number;
    boundary?: Feature<Polygon> | null;
  }): Promise<SpatialProject>;
  updateProject(id: string, patch: Partial<SpatialProject>): Promise<SpatialProject>;
  deleteProject(id: string): Promise<void>;
  listLayers(projectId: string): Promise<SpatialLayer[]>;
  listDatasets(): Promise<DatasetCatalogItem[]>;
  searchLocation(query: string, center?: [number, number]): Promise<GeoSearchResult[]>;
  validateBoundary(boundary: Feature<Polygon>): Promise<BoundaryValidationResult>;
  runBufferAnalysis(
    projectId: string,
    boundary: Feature<Polygon>,
    radiusMeters: number,
  ): Promise<{ layer: SpatialLayer }>;
  ingestVectorFile(payload: {
    projectId: string;
    fileName: string;
    format: 'geojson' | 'dxf';
    content: string;
    originLonLat?: [number, number];
  }): Promise<{ layer: SpatialLayer }>;
  ingestGlbFile(payload: {
    projectId: string;
    fileName: string;
    buffer: ArrayBuffer;
    lon: number;
    lat: number;
  }): Promise<{ asset: Scene3DAsset; layer: SpatialLayer }>;
  queryAssetsInBbox(
    bbox: [number, number, number, number],
    projectId: string,
  ): Promise<Scene3DAsset[]>;
  fetchSiteContext(
    projectId: string,
    boundary: Feature<Polygon> | null,
    fallbackCenter: [number, number],
  ): Promise<SiteContextPackage>;
  createExport(req: ExportCreateRequest): Promise<ExportJobRecord>;
  listJobs(): Promise<ExportJobRecord[]>;
  subscribeJobEvents(
    jobId: string,
    onEvent: (event: JobEventPayload) => void,
    onError?: () => void,
  ): () => void;
  cancelJob(jobId: string): Promise<void>;
}

class HttpApiAdapter implements IGeoForgeClient {
  async listProjects(): Promise<SpatialProject[]> {
    const res = await fetch('/api/v1/projects');
    if (!res.ok) throw new Error('Failed to load projects.');
    const data = (await res.json()) as { projects: SpatialProject[] };
    return data.projects;
  }

  async createProject(payload: {
    name: string;
    description: string;
    regionLabel: string;
    defaultCenter: [number, number];
    defaultZoom?: number;
    boundary?: Feature<Polygon> | null;
  }): Promise<SpatialProject> {
    const res = await fetch('/api/v1/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error?.message || 'Failed to create project.');
    }
    const data = (await res.json()) as { project: SpatialProject };
    return data.project;
  }

  async updateProject(id: string, patch: Partial<SpatialProject>): Promise<SpatialProject> {
    const res = await fetch(`/api/v1/projects/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (!res.ok) throw new Error('Failed to update project.');
    const data = (await res.json()) as { project: SpatialProject };
    return data.project;
  }

  async deleteProject(id: string): Promise<void> {
    const res = await fetch(`/api/v1/projects/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if (!res.ok) throw new Error('Failed to delete project.');
  }

  async listLayers(projectId: string): Promise<SpatialLayer[]> {
    const res = await fetch(`/api/v1/layers?projectId=${encodeURIComponent(projectId)}`);
    if (!res.ok) throw new Error('Failed to load layers.');
    const data = (await res.json()) as { layers: SpatialLayer[] };
    return data.layers;
  }

  async listDatasets(): Promise<DatasetCatalogItem[]> {
    const res = await fetch('/api/v1/datasets');
    if (!res.ok) return DATASET_CATALOGUE;
    const data = (await res.json()) as { datasets: DatasetCatalogItem[] };
    return data.datasets;
  }

  async searchLocation(query: string, center?: [number, number]): Promise<GeoSearchResult[]> {
    const params = new URLSearchParams({ q: query });
    if (center) {
      params.set('lon', String(center[0]));
      params.set('lat', String(center[1]));
    }
    const res = await fetch(`/api/v1/geo/search?${params.toString()}`);
    if (!res.ok) return SEED_LANDMARKS;
    const data = (await res.json()) as { results: GeoSearchResult[] };
    return data.results;
  }

  async validateBoundary(boundary: Feature<Polygon>): Promise<BoundaryValidationResult> {
    const res = await fetch('/api/v1/boundaries/validate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ boundary }),
    });
    if (!res.ok) return validateAndMeasureBoundary(boundary);
    return (await res.json()) as BoundaryValidationResult;
  }

  async runBufferAnalysis(
    projectId: string,
    boundary: Feature<Polygon>,
    radiusMeters: number,
  ): Promise<{ layer: SpatialLayer }> {
    const res = await fetch('/api/v1/analysis/buffer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId, boundary, radiusMeters }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error?.message || 'Buffer analysis failed.');
    }
    return (await res.json()) as { layer: SpatialLayer };
  }

  async ingestVectorFile(payload: {
    projectId: string;
    fileName: string;
    format: 'geojson' | 'dxf';
    content: string;
    originLonLat?: [number, number];
  }): Promise<{ layer: SpatialLayer }> {
    const res = await fetch('/api/v1/ingest/vector', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error?.message || 'Vector ingestion failed.');
    }
    return (await res.json()) as { layer: SpatialLayer };
  }

  async ingestGlbFile(payload: {
    projectId: string;
    fileName: string;
    buffer: ArrayBuffer;
    lon: number;
    lat: number;
  }): Promise<{ asset: Scene3DAsset; layer: SpatialLayer }> {
    const params = new URLSearchParams({
      projectId: payload.projectId,
      name: payload.fileName,
      lon: String(payload.lon),
      lat: String(payload.lat),
    });
    const res = await fetch(`/api/v1/ingest/glb?${params.toString()}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: payload.buffer,
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error?.message || 'GLB upload failed.');
    }
    return (await res.json()) as { asset: Scene3DAsset; layer: SpatialLayer };
  }

  async queryAssetsInBbox(
    bbox: [number, number, number, number],
    projectId: string,
  ): Promise<Scene3DAsset[]> {
    const params = new URLSearchParams({
      minLon: String(bbox[0]),
      minLat: String(bbox[1]),
      maxLon: String(bbox[2]),
      maxLat: String(bbox[3]),
      projectId,
    });
    const res = await fetch(`/api/v1/spatial/assets/bbox?${params.toString()}`);
    if (!res.ok) return [];
    const data = (await res.json()) as { assets: Scene3DAsset[] };
    return data.assets;
  }

  async fetchSiteContext(
    projectId: string,
    boundary: Feature<Polygon> | null,
    fallbackCenter: [number, number],
  ): Promise<SiteContextPackage> {
    if (!boundary) {
      return buildDeterministicSiteContext(projectId, fallbackCenter[0], fallbackCenter[1]);
    }
    const res = await fetch('/api/v1/site-context', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId, boundary }),
    });
    if (!res.ok) {
      return buildDeterministicSiteContext(projectId, fallbackCenter[0], fallbackCenter[1]);
    }
    const data = (await res.json()) as { siteContext: SiteContextPackage };
    return data.siteContext;
  }

  async createExport(req: ExportCreateRequest): Promise<ExportJobRecord> {
    const res = await fetch('/api/v1/exports', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error?.message || 'Export request rejected.');
    }
    const data = (await res.json()) as { job: ExportJobRecord };
    return data.job;
  }

  async listJobs(): Promise<ExportJobRecord[]> {
    const res = await fetch('/api/v1/jobs');
    if (!res.ok) return [];
    const data = (await res.json()) as { jobs: ExportJobRecord[] };
    return data.jobs;
  }

  subscribeJobEvents(
    jobId: string,
    onEvent: (event: JobEventPayload) => void,
    onError?: () => void,
  ): () => void {
    const es = new EventSource(`/api/v1/jobs/${encodeURIComponent(jobId)}/events`);
    es.onmessage = (msg) => {
      try {
        const parsed = JSON.parse(msg.data) as JobEventPayload;
        onEvent(parsed);
        if (parsed.type === 'job.completed' || parsed.type === 'job.failed') {
          es.close();
        }
      } catch {
        // ignore malformed chunk
      }
    };
    es.onerror = () => {
      es.close();
      onError?.();
    };
    return () => es.close();
  }

  async cancelJob(jobId: string): Promise<void> {
    await fetch(`/api/v1/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST' });
  }
}

class DemoClientAdapter implements IGeoForgeClient {
  private projects = [...SEED_PROJECTS];
  private layersByProject = new Map<string, SpatialLayer[]>(
    SEED_PROJECTS.map((p) => [p.id, createDefaultLayersForProject(p)]),
  );
  private demoJobs = new Map<string, ExportJobRecord>();
  private demoBlobs = new Map<string, string>();

  async listProjects() {
    return [...this.projects];
  }

  async createProject(payload: {
    name: string;
    description: string;
    regionLabel: string;
    defaultCenter: [number, number];
    defaultZoom?: number;
    boundary?: Feature<Polygon> | null;
  }): Promise<SpatialProject> {
    const utm = computeUtmZone(payload.defaultCenter[0], payload.defaultCenter[1]);
    const now = new Date().toISOString();
    const project: SpatialProject = {
      id: `demo-proj-${Date.now()}`,
      name: payload.name,
      description: payload.description,
      regionLabel: payload.regionLabel,
      defaultCenter: payload.defaultCenter,
      defaultZoom: payload.defaultZoom ?? 15.5,
      targetEpsg: utm.epsg,
      boundary: payload.boundary ?? null,
      createdAt: now,
      updatedAt: now,
    };
    this.projects.unshift(project);
    this.layersByProject.set(project.id, createDefaultLayersForProject(project));
    return project;
  }

  async updateProject(id: string, patch: Partial<SpatialProject>) {
    const idx = this.projects.findIndex((p) => p.id === id);
    if (idx === -1) throw new Error('Project not found');
    this.projects[idx] = { ...this.projects[idx], ...patch, updatedAt: new Date().toISOString() };
    return this.projects[idx];
  }

  async deleteProject(id: string) {
    this.projects = this.projects.filter((p) => p.id !== id);
  }

  async listLayers(projectId: string) {
    return this.layersByProject.get(projectId) ?? [];
  }

  async listDatasets() {
    return DATASET_CATALOGUE;
  }

  async searchLocation(query: string) {
    const coord = parseCoordinateInput(query);
    if (coord) {
      const utm = computeUtmZone(coord.lon, coord.lat);
      return [
        {
          id: 'coord',
          name: `${coord.lat.toFixed(5)}°, ${coord.lon.toFixed(5)}°`,
          subtitle: `Direct Coordinate · ${utm.epsg}`,
          lon: coord.lon,
          lat: coord.lat,
          source: 'coordinate-parser' as const,
        },
      ];
    }
    const q = query.toLowerCase();
    const filtered = SEED_LANDMARKS.filter(
      (l) => l.name.toLowerCase().includes(q) || l.subtitle.toLowerCase().includes(q),
    );
    return filtered.length > 0 ? filtered : SEED_LANDMARKS;
  }

  async validateBoundary(boundary: Feature<Polygon>) {
    return validateAndMeasureBoundary(boundary);
  }

  async runBufferAnalysis(projectId: string, boundary: Feature<Polygon>, radiusMeters: number) {
    const fc = computeGeodesicBuffer(boundary, radiusMeters);
    const layer: SpatialLayer = {
      id: `demo-buf-${Date.now()}`,
      projectId,
      name: `Geodesic Buffer (${radiusMeters} m)`,
      layerType: 'vector',
      sourceCrs: 'EPSG:4326',
      visible: true,
      opacity: 0.65,
      order: 99,
      color: '#D5A85B',
      geojson: fc,
      provenance: {
        dataClass: 'derived',
        sourceProvider: 'Client Turf.js Buffer',
        licenseSpdx: 'CC-BY-4.0',
        attributionRequired: `Derived ${radiusMeters}m geodesic buffer`,
        surveyGrade: false,
      },
      createdAt: new Date().toISOString(),
    };
    const existing = this.layersByProject.get(projectId) ?? [];
    this.layersByProject.set(projectId, [...existing, layer]);
    return { layer };
  }

  async ingestVectorFile(payload: {
    projectId: string;
    fileName: string;
    format: 'geojson' | 'dxf';
    content: string;
    originLonLat?: [number, number];
  }) {
    const fc =
      payload.format === 'dxf'
        ? parseAsciiDxfToGeoJson(payload.content, payload.originLonLat ?? [91.7458, 26.1844])
        : (JSON.parse(payload.content) as GeoJSON.FeatureCollection<Geometry>);
    const layer: SpatialLayer = {
      id: `demo-vec-${Date.now()}`,
      projectId: payload.projectId,
      name: payload.fileName,
      layerType: payload.format === 'dxf' ? 'cad_bim' : 'vector',
      sourceCrs: 'EPSG:4326',
      visible: true,
      opacity: 0.9,
      order: 99,
      color: '#70D6C4',
      geojson: fc,
      featureCount: fc.features.length,
      provenance: {
        dataClass: 'observed',
        sourceProvider: `Local Upload (${payload.fileName})`,
        licenseSpdx: 'User-Supplied',
        attributionRequired: payload.fileName,
        surveyGrade: false,
      },
      createdAt: new Date().toISOString(),
    };
    const existing = this.layersByProject.get(payload.projectId) ?? [];
    this.layersByProject.set(payload.projectId, [...existing, layer]);
    return { layer };
  }

  async ingestGlbFile(payload: {
    projectId: string;
    fileName: string;
    buffer: ArrayBuffer;
    lon: number;
    lat: number;
  }) {
    const url = URL.createObjectURL(new Blob([payload.buffer], { type: 'model/gltf-binary' }));
    const asset: Scene3DAsset = {
      id: `demo-glb-${Date.now()}`,
      layerId: `demo-layer-${Date.now()}`,
      projectId: payload.projectId,
      name: payload.fileName,
      assetUrl: url,
      anchorPoint: [payload.lon, payload.lat, 0],
      scale: [1, 1, 1],
      rotationEuler: [0, 0, 0],
      clampToTerrain: true,
      assetKind: 'glb_model',
      createdAt: new Date().toISOString(),
    };
    const layer: SpatialLayer = {
      id: asset.layerId,
      projectId: payload.projectId,
      name: payload.fileName,
      layerType: 'glb_model',
      sourceCrs: 'EPSG:4326',
      visible: true,
      opacity: 1,
      order: 99,
      color: '#A78BFA',
      provenance: {
        dataClass: 'observed',
        sourceProvider: `Local Upload (${payload.fileName})`,
        licenseSpdx: 'User-Supplied',
        attributionRequired: payload.fileName,
        surveyGrade: false,
      },
      createdAt: asset.createdAt,
    };
    return { asset, layer };
  }

  async queryAssetsInBbox() {
    return [];
  }

  async fetchSiteContext(
    projectId: string,
    boundary: Feature<Polygon> | null,
    fallbackCenter: [number, number],
  ) {
    const metrics = boundary ? validateAndMeasureBoundary(boundary).metrics : null;
    const center = metrics?.centroid ?? fallbackCenter;
    return buildDeterministicSiteContext(projectId, center[0], center[1]);
  }

  async createExport(req: ExportCreateRequest): Promise<ExportJobRecord> {
    const jobId = `demo-job-${Date.now()}`;
    const job: ExportJobRecord = {
      id: jobId,
      projectId: req.projectId,
      projectName: req.projectName,
      format: req.output.format,
      dimension: req.output.dimension,
      targetCrs: req.targetCrs,
      originMode: req.originMode,
      status: 'queued',
      progress: 10,
      currentStep: 'Demo Simulation Queued',
      isSimulated: true,
      warnings: ['Demo Simulator active: generates prototype manifest JSON rather than backend CAD output.'],
      logs: ['[DEMO] Queued simulated export workflow'],
      createdAt: new Date().toISOString(),
    };
    this.demoJobs.set(jobId, job);
    return job;
  }

  async listJobs() {
    return Array.from(this.demoJobs.values());
  }

  subscribeJobEvents(jobId: string, onEvent: (e: JobEventPayload) => void) {
    const job = this.demoJobs.get(jobId);
    if (!job) return () => {};
    let cancelled = false;

    const run = async () => {
      const steps: Array<[Exclude<ExportJobRecord['status'], 'completed' | 'failed' | 'cancelled'>, number, string]> = [
        ['fetching', 30, 'Simulating spatial window fetch...'],
        ['processing', 65, 'Simulating local-origin projection & meshing...'],
        ['validating', 90, 'Writing honest prototype manifest JSON...'],
      ];
      for (const [status, progress, step] of steps) {
        await new Promise((r) => setTimeout(r, 320));
        if (cancelled) return;
        job.status = status;
        job.progress = progress;
        job.currentStep = step;
        onEvent({
          type: 'job.progress',
          jobId,
          status,
          progress,
          currentStep: step,
          mode: 'demo',
          timestamp: new Date().toISOString(),
        });
      }
      await new Promise((r) => setTimeout(r, 250));
      if (cancelled) return;

      const manifest = buildExportArtifact(
        {
          projectId: job.projectId,
          projectName: job.projectName,
          boundary: SEED_PROJECTS[0].boundary!,
          targetCrs: job.targetCrs,
          originMode: job.originMode,
          layers: [],
          output: { format: job.format, dimension: job.dimension, units: 'meters' },
          options: {
            terrainResolutionM: 10,
            contourIntervalM: 2,
            buildingExtrusionMode: 'lod1_flat',
            simplificationToleranceM: 0.5,
            includeAttributes: true,
            terrainExaggeration: 1.2,
          },
          mode: 'demo',
        },
        buildDeterministicSiteContext(job.projectId, 91.7458, 26.1844),
      );
      const blobPart: BlobPart =
        typeof manifest.data === 'string' ? manifest.data : new Uint8Array(manifest.data);
      const blobUrl = URL.createObjectURL(
        new Blob([blobPart], { type: 'application/json' }),
      );
      this.demoBlobs.set(jobId, blobUrl);
      job.status = 'completed';
      job.progress = 100;
      job.downloadUrl = blobUrl;
      job.fileName = manifest.fileName;
      job.fileSizeBytes = typeof manifest.data === 'string' ? manifest.data.length : 512;

      onEvent({
        type: 'job.completed',
        jobId,
        status: 'completed',
        progress: 100,
        downloadUrl: blobUrl,
        fileName: manifest.fileName,
        fileSizeBytes: job.fileSizeBytes,
        isSimulated: true,
        warnings: job.warnings,
        timestamp: new Date().toISOString(),
      });
    };

    void run();
    return () => {
      cancelled = true;
    };
  }

  async cancelJob(jobId: string) {
    const job = this.demoJobs.get(jobId);
    if (job) job.status = 'cancelled';
  }
}

const httpAdapter = new HttpApiAdapter();
const demoAdapter = new DemoClientAdapter();

export function getGeoForgeClient(mode: 'live' | 'demo'): IGeoForgeClient {
  return mode === 'demo' ? demoAdapter : httpAdapter;
}
