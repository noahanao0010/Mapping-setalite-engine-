import { z } from 'zod';
import type { FormatSupportSpec } from '../types/geoforge';

export const LonLatSchema = z.tuple([
  z.number().min(-180).max(180),
  z.number().min(-90).max(90),
]);

export const PolygonFeatureSchema = z.object({
  type: z.literal('Feature'),
  properties: z.record(z.string(), z.unknown()).nullable().optional(),
  geometry: z.object({
    type: z.literal('Polygon'),
    coordinates: z.array(z.array(LonLatSchema).min(4)).min(1),
  }),
});

export const ProjectCreateSchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(280).default(''),
  regionLabel: z.string().trim().min(2).max(80).default('Global Site'),
  defaultCenter: LonLatSchema,
  defaultZoom: z.number().min(1).max(20).default(15),
  boundary: PolygonFeatureSchema.nullable().optional(),
});

export const ExportFormatSchema = z.enum([
  'DXF',
  'GLB',
  'OBJ',
  'STL',
  'GEOJSON',
  'SVG',
  'IFC',
  '3DM',
  'PDF',
  'GPKG',
  'DWG',
  'RVT',
  'SKP',
  'VWX',
]);

export const ExportCreateRequestSchema = z.object({
  projectId: z.string().min(1),
  projectName: z.string().min(1),
  boundary: PolygonFeatureSchema,
  targetCrs: z.string().min(4),
  originMode: z.enum(['local_centroid', 'georeferenced']),
  layers: z
    .array(
      z.object({
        id: z.string().min(1),
        name: z.string().min(1),
        layerType: z.enum([
          'vector',
          'building_extrusion',
          'vegetation',
          'cad_bim',
          'raster_dem',
          'glb_model',
        ]),
        enabled: z.boolean(),
        dataClass: z.enum(['observed', 'derived', 'estimated']),
      }),
    )
    .min(1),
  output: z.object({
    format: ExportFormatSchema,
    dimension: z.enum(['2D', '3D']),
    units: z.enum(['meters', 'millimeters', 'feet']),
  }),
  options: z.object({
    terrainResolutionM: z.union([z.literal(30), z.literal(10), z.literal(5), z.literal(1)]),
    contourIntervalM: z.union([
      z.literal(0.5),
      z.literal(1),
      z.literal(2),
      z.literal(5),
      z.literal(10),
    ]),
    buildingExtrusionMode: z.enum(['lod1_flat', 'lod2_roof_estimated']),
    simplificationToleranceM: z.number().min(0).max(25),
    includeAttributes: z.boolean(),
    terrainExaggeration: z.number().min(0.5).max(3).default(1.2),
  }),
  mode: z.enum(['live', 'demo']),
});

export const BufferAnalysisRequestSchema = z.object({
  projectId: z.string().min(1),
  boundary: PolygonFeatureSchema,
  radiusMeters: z.number().min(5).max(2500),
  layerName: z.string().trim().min(1).max(60).optional(),
});

export const IngestVectorSchema = z.object({
  projectId: z.string().min(1),
  fileName: z.string().min(1),
  format: z.enum(['geojson', 'dxf']),
  content: z.string().min(1),
  originLonLat: LonLatSchema.optional(),
  layerName: z.string().trim().min(1).max(80).optional(),
});

export const FORMAT_SUPPORT_MATRIX: FormatSupportSpec[] = [
  {
    format: 'DXF',
    label: 'AutoCAD DXF (R2000 ASCII)',
    extension: '.dxf',
    tier: 'live-open',
    dimensions: ['2D', '3D'],
    engineName: 'GeoForge Native DXF Synthesizer',
    notes: 'Generates structured CAD layers (BLDG_WALLS, ROADS_CENTER, CONTOUR_MAJOR/MINOR, AOI_BOUNDARY) in local-origin or projected meters.',
  },
  {
    format: 'OBJ',
    label: 'Wavefront OBJ Mesh',
    extension: '.obj',
    tier: 'live-open',
    dimensions: ['3D'],
    engineName: 'GeoForge Mesh Kernel',
    notes: 'Multi-object 3D mesh grouping terrain TIN, grounded LoD1/LoD2 buildings, and tree canopies.',
  },
  {
    format: 'STL',
    label: 'STL 3D Print Manifold',
    extension: '.stl',
    tier: 'live-open',
    dimensions: ['3D'],
    engineName: 'GeoForge Watertight Skirt Kernel',
    notes: 'Produces watertight terrain base skirt + grounded building solids suitable for slicing.',
  },
  {
    format: 'GLB',
    label: 'glTF 2.0 Binary (.glb)',
    extension: '.glb',
    tier: 'live-open',
    dimensions: ['3D'],
    engineName: 'GeoForge glTF2 Packer',
    notes: 'Compact binary 3D scene inspectable in Blender, Three.js, or re-importable into GeoForge.',
  },
  {
    format: 'GEOJSON',
    label: 'GeoJSON FeatureCollection',
    extension: '.geojson',
    tier: 'live-open',
    dimensions: ['2D', '3D'],
    engineName: 'GeoForge Vector Serializer',
    notes: 'WGS84 EPSG:4326 geospatial features with full OBS/DRV/EST provenance metadata.',
  },
  {
    format: 'SVG',
    label: 'Architectural SVG Plan',
    extension: '.svg',
    tier: 'live-open',
    dimensions: ['2D'],
    engineName: 'GeoForge Vector Plotter',
    notes: 'Scalable vector site plan with north arrow, scale bar, building footprints, roads, and contours.',
  },
  {
    format: 'IFC',
    label: 'IFC4 Open BIM',
    extension: '.ifc',
    tier: 'phase2-bim',
    dimensions: ['3D'],
    engineName: 'IfcOpenShell (Phase 2 Worker)',
    notes: 'Requires Python IfcOpenShell worker for IfcSite + IfcMapConversion; produces prototype manifest in current build.',
  },
  {
    format: '3DM',
    label: 'Rhino 3DM (openNURBS)',
    extension: '.3dm',
    tier: 'phase2-bim',
    dimensions: ['2D', '3D'],
    engineName: 'rhino3dm (Phase 2 Worker)',
    notes: 'Requires rhino3dm native worker; produces prototype manifest in current build.',
  },
  {
    format: 'GPKG',
    label: 'OGC GeoPackage',
    extension: '.gpkg',
    tier: 'phase2-bim',
    dimensions: ['2D', '3D'],
    engineName: 'GDAL / pyogrio (Phase 2 Worker)',
    notes: 'Requires SQLite/GDAL spatial container; produces prototype manifest in current build.',
  },
  {
    format: 'PDF',
    label: 'Scaled Print PDF',
    extension: '.pdf',
    tier: 'phase2-bim',
    dimensions: ['2D'],
    engineName: 'Cairo / ReportLab (Phase 2 Worker)',
    notes: 'Use SVG export in current build or prototype manifest for PDF layout preview.',
  },
  {
    format: 'DWG',
    label: 'AutoCAD Native DWG',
    extension: '.dwg',
    tier: 'commercial-sdk',
    dimensions: ['2D', '3D'],
    engineName: 'ODA Drawings SDK (Commercial License)',
    notes: 'Proprietary format. Use native DXF output or license ODA Drawings SDK; prototype manifest only in zero-budget mode.',
  },
  {
    format: 'RVT',
    label: 'Autodesk Revit (.rvt)',
    extension: '.rvt',
    tier: 'commercial-sdk',
    dimensions: ['3D'],
    engineName: 'Autodesk APS Design Automation',
    notes: 'Strictly proprietary. Requires Autodesk Platform Services cloud tokens or Revit IFC4 import.',
  },
  {
    format: 'SKP',
    label: 'Trimble SketchUp (.skp)',
    extension: '.skp',
    tier: 'commercial-sdk',
    dimensions: ['3D'],
    engineName: 'Trimble SketchUp SDK / OpenSKP',
    notes: 'Proprietary format. Import GeoForge OBJ or DXF into SketchUp directly, or preview prototype manifest.',
  },
  {
    format: 'VWX',
    label: 'Vectorworks (.vwx)',
    extension: '.vwx',
    tier: 'commercial-sdk',
    dimensions: ['2D', '3D'],
    engineName: 'Vectorworks Partner SDK',
    notes: 'Proprietary format. Use GeoForge DXF or GeoJSON for Vectorworks Landmark import.',
  },
];
