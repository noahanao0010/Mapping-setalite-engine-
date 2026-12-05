import { create } from 'zustand';
import type { Feature, Polygon } from 'geojson';
import type {
  BasemapId,
  BoundaryValidationResult,
  DatasetCatalogItem,
  ExportFormat,
  ExportJobRecord,
  MapProjectionMode,
  Scene3DAsset,
  SiteContextPackage,
  SpatialLayer,
  SpatialProject,
  UserPreferences,
  WorkspaceTab,
} from '../types/geoforge';
import {
  createDefaultLayersForProject,
  DATASET_CATALOGUE,
  SEED_PROJECTS,
} from '../data/seedProjects';
import { validateAndMeasureBoundary } from '../lib/geospatial/boundary';
import { getGeoForgeClient } from '../services/geoforgeClient';

export type DrawToolMode = 'pan' | 'rectangle' | 'polygon' | 'edit';

interface GeoForgeState {
  // Navigation & UI
  activeTab: WorkspaceTab;
  leftPanelOpen: boolean;
  rightPanelOpen: boolean;
  setActiveTab: (tab: WorkspaceTab) => void;
  setLeftPanelOpen: (open: boolean) => void;
  setRightPanelOpen: (open: boolean) => void;

  // Preferences
  preferences: UserPreferences;
  updatePreferences: (patch: Partial<UserPreferences>) => void;

  // Projects
  projects: SpatialProject[];
  activeProjectId: string;
  loadingProjects: boolean;
  loadInitialData: () => Promise<void>;
  selectProject: (projectId: string) => Promise<void>;
  createProject: (input: {
    name: string;
    description: string;
    regionLabel: string;
    defaultCenter: [number, number];
  }) => Promise<SpatialProject>;
  deleteProject: (projectId: string) => Promise<void>;

  // Map & Camera
  basemap: BasemapId;
  projectionMode: MapProjectionMode;
  terrainExaggeration: number;
  mapCenter: [number, number];
  mapZoom: number;
  mapPitch: number;
  mapBearing: number;
  flyToTarget: { lon: number; lat: number; zoom?: number; nonce: number } | null;
  setBasemap: (basemap: BasemapId) => void;
  setProjectionMode: (mode: MapProjectionMode) => void;
  setTerrainExaggeration: (ex: number) => void;
  setMapCamera: (cam: {
    center?: [number, number];
    zoom?: number;
    pitch?: number;
    bearing?: number;
  }) => void;
  flyTo: (lon: number, lat: number, zoom?: number) => void;

  // Selection & Boundary
  drawMode: DrawToolMode;
  boundary: Feature<Polygon> | null;
  boundaryValidation: BoundaryValidationResult;
  setDrawMode: (mode: DrawToolMode) => void;
  setBoundary: (polygon: Feature<Polygon> | null, syncToServer?: boolean) => void;

  // Layers & 3D Assets
  layers: SpatialLayer[];
  assets3D: Scene3DAsset[];
  toggleLayerVisibility: (layerId: string) => void;
  setLayerOpacity: (layerId: string, opacity: number) => void;
  moveLayer: (layerId: string, direction: 'up' | 'down') => void;
  addCustomLayer: (layer: SpatialLayer) => void;
  add3DAsset: (asset: Scene3DAsset) => void;

  // Datasets & 3D Site Context
  datasets: DatasetCatalogItem[];
  siteContext: SiteContextPackage | null;
  loadingSiteContext: boolean;
  refreshSiteContext: () => Promise<void>;

  // Export Configuration & Jobs
  exportFormat: ExportFormat;
  exportDimension: '2D' | '3D';
  exportUnits: 'meters' | 'millimeters' | 'feet';
  exportOriginMode: 'local_centroid' | 'georeferenced';
  exportTargetCrs: string;
  terrainResolutionM: 30 | 10 | 5 | 1;
  contourIntervalM: 0.5 | 1 | 2 | 5 | 10;
  buildingExtrusionMode: 'lod1_flat' | 'lod2_roof_estimated';
  setExportConfig: (patch: {
    exportFormat?: ExportFormat;
    exportDimension?: '2D' | '3D';
    exportUnits?: 'meters' | 'millimeters' | 'feet';
    exportOriginMode?: 'local_centroid' | 'georeferenced';
    exportTargetCrs?: string;
    terrainResolutionM?: 30 | 10 | 5 | 1;
    contourIntervalM?: 0.5 | 1 | 2 | 5 | 10;
    buildingExtrusionMode?: 'lod1_flat' | 'lod2_roof_estimated';
  }) => void;

  jobs: ExportJobRecord[];
  activeExportSubmitting: boolean;
  startExportJob: () => Promise<ExportJobRecord | null>;
  cancelJob: (jobId: string) => Promise<void>;
}

const initialProject = SEED_PROJECTS[0];
const initialValidation = validateAndMeasureBoundary(initialProject.boundary);

export const useGeoForgeStore = create<GeoForgeState>((set, get) => ({
  activeTab: 'workspace',
  leftPanelOpen: true,
  rightPanelOpen: true,
  setActiveTab: (activeTab) => set({ activeTab }),
  setLeftPanelOpen: (leftPanelOpen) => set({ leftPanelOpen }),
  setRightPanelOpen: (rightPanelOpen) => set({ rightPanelOpen }),

  preferences: {
    units: 'metric',
    defaultOriginMode: 'local_centroid',
    apiMode: 'live',
    reducedMotion: false,
    defaultTerrainExaggeration: 1.2,
  },
  updatePreferences: (patch) =>
    set((s) => ({
      preferences: { ...s.preferences, ...patch },
      ...(patch.defaultOriginMode ? { exportOriginMode: patch.defaultOriginMode } : {}),
    })),

  projects: SEED_PROJECTS,
  activeProjectId: initialProject.id,
  loadingProjects: false,

  loadInitialData: async () => {
    const mode = get().preferences.apiMode;
    const client = getGeoForgeClient(mode);
    set({ loadingProjects: true });
    try {
      const [projects, datasets, jobs] = await Promise.all([
        client.listProjects(),
        client.listDatasets(),
        client.listJobs(),
      ]);
      const activeId = projects.some((p) => p.id === get().activeProjectId)
        ? get().activeProjectId
        : projects[0]?.id ?? initialProject.id;
      const activeProj = projects.find((p) => p.id === activeId) ?? initialProject;
      const layers = await client.listLayers(activeProj.id);

      set({
        projects,
        datasets,
        jobs,
        activeProjectId: activeProj.id,
        layers,
        boundary: activeProj.boundary,
        boundaryValidation: validateAndMeasureBoundary(activeProj.boundary),
        mapCenter: activeProj.defaultCenter,
        mapZoom: activeProj.defaultZoom,
        loadingProjects: false,
      });
    } catch {
      set({ loadingProjects: false });
    }
  },

  selectProject: async (projectId) => {
    const proj = get().projects.find((p) => p.id === projectId);
    if (!proj) return;
    const client = getGeoForgeClient(get().preferences.apiMode);
    const layers = await client.listLayers(proj.id).catch(() => createDefaultLayersForProject(proj));
    set({
      activeProjectId: proj.id,
      boundary: proj.boundary,
      boundaryValidation: validateAndMeasureBoundary(proj.boundary),
      layers,
      mapCenter: proj.defaultCenter,
      mapZoom: proj.defaultZoom,
      siteContext: null,
      flyToTarget: {
        lon: proj.defaultCenter[0],
        lat: proj.defaultCenter[1],
        zoom: proj.defaultZoom,
        nonce: Date.now(),
      },
      activeTab: 'workspace',
    });
  },

  createProject: async (input) => {
    const client = getGeoForgeClient(get().preferences.apiMode);
    const proj = await client.createProject(input);
    const layers = await client.listLayers(proj.id);
    set((s) => ({
      projects: [proj, ...s.projects],
      activeProjectId: proj.id,
      layers,
      boundary: proj.boundary,
      boundaryValidation: validateAndMeasureBoundary(proj.boundary),
      mapCenter: proj.defaultCenter,
      mapZoom: proj.defaultZoom,
      flyToTarget: {
        lon: proj.defaultCenter[0],
        lat: proj.defaultCenter[1],
        zoom: proj.defaultZoom,
        nonce: Date.now(),
      },
      activeTab: 'workspace',
    }));
    return proj;
  },

  deleteProject: async (projectId) => {
    if (get().projects.length <= 1) return;
    const client = getGeoForgeClient(get().preferences.apiMode);
    await client.deleteProject(projectId);
    const remaining = get().projects.filter((p) => p.id !== projectId);
    set({ projects: remaining });
    if (get().activeProjectId === projectId && remaining[0]) {
      await get().selectProject(remaining[0].id);
    }
  },

  basemap: 'openfreemap-dark',
  projectionMode: '2.5d',
  terrainExaggeration: 1.2,
  mapCenter: initialProject.defaultCenter,
  mapZoom: initialProject.defaultZoom,
  mapPitch: 52,
  mapBearing: -18,
  flyToTarget: null,
  setBasemap: (basemap) => set({ basemap }),
  setProjectionMode: (projectionMode) =>
    set({
      projectionMode,
      mapPitch: projectionMode === '2d' ? 0 : projectionMode === '2.5d' ? 52 : 35,
    }),
  setTerrainExaggeration: (terrainExaggeration) => set({ terrainExaggeration }),
  setMapCamera: (cam) =>
    set((s) => ({
      mapCenter: cam.center ?? s.mapCenter,
      mapZoom: cam.zoom ?? s.mapZoom,
      mapPitch: cam.pitch ?? s.mapPitch,
      mapBearing: cam.bearing ?? s.mapBearing,
    })),
  flyTo: (lon, lat, zoom) =>
    set((s) => ({
      mapCenter: [lon, lat],
      mapZoom: zoom ?? s.mapZoom,
      flyToTarget: { lon, lat, zoom: zoom ?? 15.8, nonce: Date.now() },
    })),

  drawMode: 'pan',
  boundary: initialProject.boundary,
  boundaryValidation: initialValidation,
  setDrawMode: (drawMode) => set({ drawMode }),
  setBoundary: (polygon, syncToServer = true) => {
    const validation = validateAndMeasureBoundary(polygon);
    const activeId = get().activeProjectId;
    set((s) => ({
      boundary: polygon,
      boundaryValidation: validation,
      siteContext: null,
      projects: s.projects.map((p) =>
        p.id === activeId
          ? {
              ...p,
              boundary: polygon,
              targetEpsg: validation.metrics?.suggestedEpsg ?? p.targetEpsg,
              updatedAt: new Date().toISOString(),
            }
          : p,
      ),
    }));
    if (syncToServer) {
      const client = getGeoForgeClient(get().preferences.apiMode);
      void client.updateProject(activeId, { boundary: polygon }).catch(() => {});
    }
  },

  layers: createDefaultLayersForProject(initialProject),
  assets3D: [],
  toggleLayerVisibility: (layerId) =>
    set((s) => ({
      layers: s.layers.map((l) => (l.id === layerId ? { ...l, visible: !l.visible } : l)),
    })),
  setLayerOpacity: (layerId, opacity) =>
    set((s) => ({
      layers: s.layers.map((l) => (l.id === layerId ? { ...l, opacity } : l)),
    })),
  moveLayer: (layerId, direction) =>
    set((s) => {
      const sorted = [...s.layers].sort((a, b) => a.order - b.order);
      const idx = sorted.findIndex((l) => l.id === layerId);
      if (idx === -1) return s;
      const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (swapIdx < 0 || swapIdx >= sorted.length) return s;
      const next = [...sorted];
      const temp = next[idx];
      next[idx] = next[swapIdx];
      next[swapIdx] = temp;
      return {
        layers: next.map((l, order) => ({ ...l, order })),
      };
    }),
  addCustomLayer: (layer) =>
    set((s) => ({
      layers: [...s.layers, { ...layer, order: s.layers.length }],
    })),
  add3DAsset: (asset) =>
    set((s) => ({
      assets3D: [...s.assets3D, asset],
    })),

  datasets: DATASET_CATALOGUE,
  siteContext: null,
  loadingSiteContext: false,
  refreshSiteContext: async () => {
    const s = get();
    set({ loadingSiteContext: true });
    try {
      const client = getGeoForgeClient(s.preferences.apiMode);
      const ctx = await client.fetchSiteContext(s.activeProjectId, s.boundary, s.mapCenter);
      set({ siteContext: ctx, loadingSiteContext: false });
    } catch {
      set({ loadingSiteContext: false });
    }
  },

  exportFormat: 'DXF',
  exportDimension: '3D',
  exportUnits: 'meters',
  exportOriginMode: 'local_centroid',
  exportTargetCrs: 'AUTO_UTM',
  terrainResolutionM: 10,
  contourIntervalM: 2,
  buildingExtrusionMode: 'lod1_flat',
  setExportConfig: (patch) => set((s) => ({ ...s, ...patch })),

  jobs: [],
  activeExportSubmitting: false,
  startExportJob: async () => {
    const s = get();
    if (!s.boundary || !s.boundaryValidation.valid) return null;
    const proj = s.projects.find((p) => p.id === s.activeProjectId) ?? s.projects[0];
    const client = getGeoForgeClient(s.preferences.apiMode);
    set({ activeExportSubmitting: true });

    try {
      const req = {
        projectId: proj.id,
        projectName: proj.name,
        boundary: s.boundary,
        targetCrs: s.exportTargetCrs,
        originMode: s.exportOriginMode,
        layers: s.layers.map((l) => ({
          id: l.id,
          name: l.name,
          layerType: l.layerType,
          enabled: l.visible,
          dataClass: l.provenance.dataClass,
        })),
        output: {
          format: s.exportFormat,
          dimension: s.exportDimension,
          units: s.exportUnits,
        },
        options: {
          terrainResolutionM: s.terrainResolutionM,
          contourIntervalM: s.contourIntervalM,
          buildingExtrusionMode: s.buildingExtrusionMode,
          simplificationToleranceM: 0.5,
          includeAttributes: true,
          terrainExaggeration: s.terrainExaggeration,
        },
        mode: s.preferences.apiMode,
      };

      const job = await client.createExport(req);
      set((curr) => ({
        jobs: [job, ...curr.jobs],
        activeExportSubmitting: false,
      }));

      client.subscribeJobEvents(job.id, (evt) => {
        set((curr) => ({
          jobs: curr.jobs.map((j) => {
            if (j.id !== evt.jobId) return j;
            if (evt.type === 'job.progress') {
              return {
                ...j,
                status: evt.status,
                progress: evt.progress,
                currentStep: evt.currentStep,
                logs: [...j.logs, `[${evt.timestamp.slice(11, 19)}] ${evt.currentStep}`],
              };
            }
            if (evt.type === 'job.completed') {
              return {
                ...j,
                status: 'completed',
                progress: 100,
                currentStep: evt.isSimulated
                  ? 'Completed (Prototype Manifest)'
                  : `Ready (${evt.fileName})`,
                downloadUrl: evt.downloadUrl,
                fileName: evt.fileName,
                fileSizeBytes: evt.fileSizeBytes,
                isSimulated: evt.isSimulated,
                warnings: evt.warnings,
                completedAt: evt.timestamp,
              };
            }
            return {
              ...j,
              status: 'failed',
              currentStep: 'Failed',
              errorMessage: evt.error.message,
            };
          }),
        }));
      });

      return job;
    } catch {
      set({ activeExportSubmitting: false });
      return null;
    }
  },

  cancelJob: async (jobId) => {
    const client = getGeoForgeClient(get().preferences.apiMode);
    await client.cancelJob(jobId);
    set((s) => ({
      jobs: s.jobs.map((j) =>
        j.id === jobId ? { ...j, status: 'cancelled', currentStep: 'Cancelled' } : j,
      ),
    }));
  },
}));
