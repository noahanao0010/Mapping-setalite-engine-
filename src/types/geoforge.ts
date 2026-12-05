import type { Feature, FeatureCollection, Geometry, Polygon } from 'geojson';

export type DataClass = 'observed' | 'derived' | 'estimated';

export type LayerType =
  | 'vector'
  | 'building_extrusion'
  | 'vegetation'
  | 'cad_bim'
  | 'raster_dem'
  | 'glb_model';

export type BasemapId = 'openfreemap-dark' | 'openfreemap-liberty' | 'cad-grid';

export type MapProjectionMode = '2d' | '2.5d' | 'globe';

export type WorkspaceTab =
  | 'workspace'
  | 'viewer-3d'
  | 'projects'
  | 'datasets'
  | 'exports'
  | 'settings';

export type ExportFormat =
  | 'DXF'
  | 'GLB'
  | 'OBJ'
  | 'STL'
  | 'GEOJSON'
  | 'SVG'
  | 'IFC'
  | '3DM'
  | 'PDF'
  | 'GPKG'
  | 'DWG'
  | 'RVT'
  | 'SKP'
  | 'VWX';

export type FormatTier = 'live-open' | 'phase2-bim' | 'commercial-sdk';

export interface FormatSupportSpec {
  format: ExportFormat;
  label: string;
  extension: string;
  tier: FormatTier;
  dimensions: ('2D' | '3D')[];
  engineName: string;
  notes: string;
}

export interface LayerProvenance {
  dataClass: DataClass;
  sourceProvider: string;
  licenseSpdx: string;
  attributionRequired: string;
  surveyGrade: boolean;
}

export interface SpatialLayer {
  id: string;
  projectId: string;
  name: string;
  layerType: LayerType;
  sourceCrs: string;
  visible: boolean;
  opacity: number;
  order: number;
  color: string;
  provenance: LayerProvenance;
  isCustomMvt?: boolean;
  featureCount?: number;
  geojson?: FeatureCollection<Geometry>;
  createdAt: string;
}

export interface Scene3DAsset {
  id: string;
  layerId: string;
  projectId: string;
  name: string;
  assetUrl: string;
  anchorPoint: [number, number, number]; // [lon, lat, zOffset]
  scale: [number, number, number];
  rotationEuler: [number, number, number];
  clampToTerrain: boolean;
  assetKind: 'tree_cluster' | 'glb_model';
  createdAt: string;
}

export interface BoundaryMetrics {
  areaSqMeters: number;
  areaSqKm: number;
  areaHectares: number;
  perimeterMeters: number;
  bbox: [number, number, number, number]; // [minLon, minLat, maxLon, maxLat]
  centroid: [number, number]; // [lon, lat]
  suggestedEpsg: string;
  utmZoneLabel: string;
  vertexCount: number;
  widthMeters: number;
  heightMeters: number;
}

export interface BoundaryValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  metrics: BoundaryMetrics | null;
}

export interface SpatialProject {
  id: string;
  name: string;
  description: string;
  regionLabel: string;
  defaultCenter: [number, number]; // [lon, lat]
  defaultZoom: number;
  targetEpsg: string;
  boundary: Feature<Polygon> | null;
  updatedAt: string;
  createdAt: string;
}

export interface DatasetCatalogItem {
  id: string;
  name: string;
  category: 'Vector' | 'Elevation' | 'Imagery' | 'Cadastral' | 'Point Cloud';
  provider: string;
  coverage: string;
  resolution: string;
  dataClass: DataClass;
  licenseSpdx: string;
  attribution: string;
  formats: string[];
  availability: 'ready' | 'regional-adapter' | 'planned';
  notes: string;
}

export interface GeoSearchResult {
  id: string;
  name: string;
  subtitle: string;
  lon: number;
  lat: number;
  source: 'coordinate-parser' | 'photon' | 'preset-landmark';
  bbox?: [number, number, number, number];
}

export interface ExportCreateRequest {
  projectId: string;
  projectName: string;
  boundary: Feature<Polygon>;
  targetCrs: string;
  originMode: 'local_centroid' | 'georeferenced';
  layers: Array<{
    id: string;
    name: string;
    layerType: LayerType;
    enabled: boolean;
    dataClass: DataClass;
  }>;
  output: {
    format: ExportFormat;
    dimension: '2D' | '3D';
    units: 'meters' | 'millimeters' | 'feet';
  };
  options: {
    terrainResolutionM: 30 | 10 | 5 | 1;
    contourIntervalM: 0.5 | 1 | 2 | 5 | 10;
    buildingExtrusionMode: 'lod1_flat' | 'lod2_roof_estimated';
    simplificationToleranceM: number;
    includeAttributes: boolean;
    terrainExaggeration: number;
  };
  mode: 'live' | 'demo';
}

export type JobStatus =
  | 'queued'
  | 'fetching'
  | 'processing'
  | 'validating'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface ExportJobRecord {
  id: string;
  projectId: string;
  projectName: string;
  format: ExportFormat;
  dimension: '2D' | '3D';
  targetCrs: string;
  originMode: 'local_centroid' | 'georeferenced';
  status: JobStatus;
  progress: number;
  currentStep: string;
  isSimulated: boolean;
  warnings: string[];
  logs: string[];
  downloadUrl?: string;
  fileName?: string;
  fileSizeBytes?: number;
  mimeType?: string;
  errorMessage?: string;
  createdAt: string;
  completedAt?: string;
}

export type JobEventPayload =
  | {
      type: 'job.progress';
      jobId: string;
      status: Exclude<JobStatus, 'completed' | 'failed' | 'cancelled'>;
      progress: number;
      currentStep: string;
      mode: 'live' | 'demo';
      timestamp: string;
    }
  | {
      type: 'job.completed';
      jobId: string;
      status: 'completed';
      progress: 100;
      downloadUrl: string;
      fileName: string;
      fileSizeBytes: number;
      isSimulated: boolean;
      warnings: string[];
      timestamp: string;
    }
  | {
      type: 'job.failed';
      jobId: string;
      status: 'failed';
      error: { code: string; message: string; recoverable: boolean };
      timestamp: string;
    };

export interface SiteBuildingFeature {
  id: string;
  footprint: [number, number][]; // [lon, lat][]
  height: number;
  roofShape: 'flat' | 'gabled' | 'hipped';
  name?: string;
  dataClass: DataClass;
}

export interface SiteRoadFeature {
  id: string;
  coordinates: [number, number][]; // [lon, lat][]
  roadClass: 'motorway' | 'primary' | 'secondary' | 'residential' | 'path';
  widthMeters: number;
  dataClass: DataClass;
}

export interface SiteTreeFeature {
  id: string;
  lon: number;
  lat: number;
  heightMeters: number;
  crownRadiusMeters: number;
  dataClass: DataClass;
}

export interface SiteContextPackage {
  projectId: string;
  origin: [number, number]; // [lon, lat]
  epsg: string;
  sourceMode: 'live-osm-elevation' | 'synthesized-pilot-context';
  buildings: SiteBuildingFeature[];
  roads: SiteRoadFeature[];
  trees: SiteTreeFeature[];
  elevationSamples?: number[][]; // ny x nx grid in meters if fetched
  warnings: string[];
  fetchedAt: string;
}

export interface UserPreferences {
  units: 'metric' | 'imperial';
  defaultOriginMode: 'local_centroid' | 'georeferenced';
  apiMode: 'live' | 'demo';
  reducedMotion: boolean;
  defaultTerrainExaggeration: number;
}
