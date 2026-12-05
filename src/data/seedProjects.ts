import type {
  DatasetCatalogItem,
  GeoSearchResult,
  SiteBuildingFeature,
  SiteContextPackage,
  SiteRoadFeature,
  SiteTreeFeature,
  SpatialLayer,
  SpatialProject,
} from '../types/geoforge';
import { createPresetSiteBoundary } from '../lib/geospatial/boundary';
import { computeUtmZone, unprojectFromLocalMeters } from '../lib/geospatial/crs';

export const SEED_PROJECTS: SpatialProject[] = [
  {
    id: 'proj-guwahati-pilot',
    name: 'Guwahati Riverfront & Nilachal Slope',
    description:
      'Assam pilot AOI spanning Brahmaputra terrace and sloped foothills for terrain grounding, contours, and CAD export verification.',
    regionLabel: 'Guwahati, Assam, India',
    defaultCenter: [91.7458, 26.1844],
    defaultZoom: 15.8,
    targetEpsg: 'EPSG:32646',
    boundary: createPresetSiteBoundary(91.7458, 26.1844, 520, 440),
    createdAt: '2026-11-18T09:00:00Z',
    updatedAt: '2026-12-01T14:20:00Z',
  },
  {
    id: 'proj-zurich-limmat',
    name: 'Zurich Limmat Urban Corridor',
    description:
      'High-density European river corridor combining heritage block massing, tramways, and stepped valley relief.',
    regionLabel: 'Zurich, Switzerland',
    defaultCenter: [8.5417, 47.3769],
    defaultZoom: 15.6,
    targetEpsg: 'EPSG:32632',
    boundary: createPresetSiteBoundary(8.5417, 47.3769, 480, 400),
    createdAt: '2026-11-22T11:30:00Z',
    updatedAt: '2026-12-02T16:45:00Z',
  },
  {
    id: 'proj-tokyo-shibuya',
    name: 'Tokyo Shibuya Transit Basin',
    description:
      'Multi-height commercial towers, dense arterial grid, and valley topography for BIM/3D massing studies.',
    regionLabel: 'Shibuya, Tokyo, Japan',
    defaultCenter: [139.7016, 35.658],
    defaultZoom: 15.9,
    targetEpsg: 'EPSG:32654',
    boundary: createPresetSiteBoundary(139.7016, 35.658, 460, 420),
    createdAt: '2026-11-26T08:15:00Z',
    updatedAt: '2026-12-04T10:05:00Z',
  },
];

export function createDefaultLayersForProject(project: SpatialProject): SpatialLayer[] {
  const now = new Date().toISOString();
  return [
    {
      id: `${project.id}-buildings`,
      projectId: project.id,
      name: '3D Buildings (Extruded)',
      layerType: 'building_extrusion',
      sourceCrs: 'EPSG:4326',
      visible: true,
      opacity: 0.9,
      order: 0,
      color: '#70D6C4',
      provenance: {
        dataClass: 'observed',
        sourceProvider: 'OpenStreetMap + Overture Buildings',
        licenseSpdx: 'ODbL-1.0',
        attributionRequired: '© OpenStreetMap contributors · © Overture Maps Foundation',
        surveyGrade: false,
      },
      createdAt: now,
    },
    {
      id: `${project.id}-roads`,
      projectId: project.id,
      name: 'Roads & Rail Network',
      layerType: 'vector',
      sourceCrs: 'EPSG:4326',
      visible: true,
      opacity: 0.95,
      order: 1,
      color: '#93C5FD',
      provenance: {
        dataClass: 'observed',
        sourceProvider: 'OpenFreeMap / OpenStreetMap',
        licenseSpdx: 'ODbL-1.0',
        attributionRequired: '© OpenStreetMap contributors',
        surveyGrade: false,
      },
      createdAt: now,
    },
    {
      id: `${project.id}-terrain`,
      projectId: project.id,
      name: 'Terrain Elevation Mesh (DEM)',
      layerType: 'raster_dem',
      sourceCrs: 'EPSG:4326',
      visible: true,
      opacity: 1.0,
      order: 2,
      color: '#D5A85B',
      provenance: {
        dataClass: 'derived',
        sourceProvider: 'AWS Terrain Tiles / Copernicus GLO-30',
        licenseSpdx: 'CC-BY-4.0',
        attributionRequired: 'Contains Copernicus DEM data · Mapzen Terrarium',
        surveyGrade: false,
      },
      createdAt: now,
    },
    {
      id: `${project.id}-contours`,
      projectId: project.id,
      name: 'Topographic Contours',
      layerType: 'vector',
      sourceCrs: project.targetEpsg,
      visible: true,
      opacity: 0.85,
      order: 3,
      color: '#D5A85B',
      provenance: {
        dataClass: 'derived',
        sourceProvider: 'GeoForge Marching-Squares Kernel',
        licenseSpdx: 'CC-BY-4.0',
        attributionRequired: 'Derived from DEM elevation grid',
        surveyGrade: false,
      },
      createdAt: now,
    },
    {
      id: `${project.id}-vegetation`,
      projectId: project.id,
      name: '3D Trees & Canopy Clusters',
      layerType: 'vegetation',
      sourceCrs: 'EPSG:4326',
      visible: true,
      opacity: 0.95,
      order: 4,
      color: '#4ADE80',
      provenance: {
        dataClass: 'estimated',
        sourceProvider: 'OSM Vegetation + Procedural Canopy Placement',
        licenseSpdx: 'ODbL-1.0',
        attributionRequired: '© OpenStreetMap contributors (canopy heights estimated)',
        surveyGrade: false,
      },
      createdAt: now,
    },
  ];
}

export const DATASET_CATALOGUE: DatasetCatalogItem[] = [
  {
    id: 'ds-overture-buildings',
    name: 'Overture Maps Buildings (GERS Release)',
    category: 'Vector',
    provider: 'Overture Maps Foundation',
    coverage: 'Global',
    resolution: 'Footprint + Height / Floor Count',
    dataClass: 'observed',
    licenseSpdx: 'CDLA-Permissive-2.0 / ODbL-1.0',
    attribution: '© Overture Maps Foundation · © OpenStreetMap contributors',
    formats: ['GeoParquet', 'GeoJSON', 'DXF', 'OBJ', 'GLB'],
    availability: 'ready',
    notes: 'Primary global building footprint source with height attributes where surveyed or lidar-derived.',
  },
  {
    id: 'ds-osm-transport',
    name: 'OpenStreetMap Transportation & Waterways',
    category: 'Vector',
    provider: 'OpenStreetMap / OpenFreeMap',
    coverage: 'Global',
    resolution: 'Vector Centerlines & Polygons',
    dataClass: 'observed',
    licenseSpdx: 'ODbL-1.0',
    attribution: '© OpenStreetMap contributors · © OpenFreeMap',
    formats: ['MVT (.pbf)', 'GeoJSON', 'DXF', 'SVG'],
    availability: 'ready',
    notes: 'Powers interactive road networks, rail corridors, rivers, and park boundaries.',
  },
  {
    id: 'ds-copernicus-dem',
    name: 'Copernicus DEM GLO-30 & Mapzen Terrarium',
    category: 'Elevation',
    provider: 'ESA / Copernicus / AWS Open Data',
    coverage: 'Global (30 m grid)',
    resolution: '30 m horizontal · ~2 m vertical',
    dataClass: 'derived',
    licenseSpdx: 'CC-BY-4.0',
    attribution: 'Contains modified Copernicus Earth observation data',
    formats: ['Terrarium PNG', 'GeoTIFF', 'STL', 'OBJ', 'DXF Contours'],
    availability: 'ready',
    notes: 'Global digital surface model used for 3D terrain relief, contour extraction, and sloped foundation grounding.',
  },
  {
    id: 'ds-fabdem',
    name: 'FABDEM Bare-Earth Terrain',
    category: 'Elevation',
    provider: 'University of Bristol / Fathom',
    coverage: 'Global (60°S – 80°N)',
    resolution: '30 m bare-earth DTM',
    dataClass: 'derived',
    licenseSpdx: 'CC-BY-4.0',
    attribution: 'Hawker et al. FABDEM (CC-BY-4.0)',
    formats: ['COG', 'OBJ', 'STL'],
    availability: 'regional-adapter',
    notes: 'Removes forest and building bias from Copernicus DEM for cleaner hydrological and civil grading.',
  },
  {
    id: 'ds-canopy-estimated',
    name: 'Estimated Tree Canopy & Green Space Models',
    category: 'Vector',
    provider: 'OSM Landuse + GeoForge Canopy Estimator',
    coverage: 'Global',
    resolution: 'Procedural 3D Instanced Canopies',
    dataClass: 'estimated',
    licenseSpdx: 'ODbL-1.0',
    attribution: '© OpenStreetMap contributors (individual crown dimensions estimated)',
    formats: ['GLB', 'OBJ', 'DXF'],
    availability: 'ready',
    notes: 'Places composite 3D trees on observed park/wood polygons when LiDAR point clouds are absent.',
  },
  {
    id: 'ds-regional-cadastral',
    name: 'Regional Cadastral Parcel Connectors (WFS / OGC API)',
    category: 'Cadastral',
    provider: 'National Mapping Agencies (France, Spain, UK, US)',
    coverage: 'Selected National Portals',
    resolution: 'Parcel-grade polygons',
    dataClass: 'observed',
    licenseSpdx: 'Varies by jurisdiction (Etalab / OGL)',
    attribution: 'Per national agency license',
    formats: ['GeoJSON', 'DXF'],
    availability: 'regional-adapter',
    notes: 'Cadastral parcels are not globally uniform; national adapters plug in when available.',
  },
  {
    id: 'ds-copc-lidar',
    name: 'OpenTopography & National LiDAR (COPC / EPT)',
    category: 'Point Cloud',
    provider: 'OpenTopography / USGS 3DEP / IGN LiDAR HD',
    coverage: 'Regional (US, EU, selected basins)',
    resolution: '0.5 m – 1.0 m point density',
    dataClass: 'observed',
    licenseSpdx: 'CC0 / Public Domain / Etalab',
    attribution: 'Source agency credit',
    formats: ['COPC', 'LAZ', 'LoD2 Roofs'],
    availability: 'planned',
    notes: 'Scheduled for Phase 2 PDAL worker integration.',
  },
];

export const SEED_LANDMARKS: GeoSearchResult[] = [
  {
    id: 'lm-guwahati',
    name: 'Guwahati, Assam, India',
    subtitle: 'Brahmaputra Riverfront · EPSG:32646 (UTM 46N)',
    lon: 91.7458,
    lat: 26.1844,
    source: 'preset-landmark',
  },
  {
    id: 'lm-shillong',
    name: 'Shillong, Meghalaya, India',
    subtitle: 'Khasi Hills Plateau · EPSG:32646 (UTM 46N)',
    lon: 91.8933,
    lat: 25.5788,
    source: 'preset-landmark',
  },
  {
    id: 'lm-zurich',
    name: 'Zurich, Switzerland',
    subtitle: 'Limmat Corridor · EPSG:32632 (UTM 32N)',
    lon: 8.5417,
    lat: 47.3769,
    source: 'preset-landmark',
  },
  {
    id: 'lm-tokyo',
    name: 'Shibuya, Tokyo, Japan',
    subtitle: 'Transit Urban Core · EPSG:32654 (UTM 54N)',
    lon: 139.7016,
    lat: 35.658,
    source: 'preset-landmark',
  },
  {
    id: 'lm-sanfrancisco',
    name: 'San Francisco, California, USA',
    subtitle: 'Embarcadero & Telegraph Hill · EPSG:32610 (UTM 10N)',
    lon: -122.404,
    lat: 37.7955,
    source: 'preset-landmark',
  },
  {
    id: 'lm-london',
    name: 'London, United Kingdom',
    subtitle: 'Thames South Bank · EPSG:32630 (UTM 30N)',
    lon: -0.1095,
    lat: 51.5074,
    source: 'preset-landmark',
  },
];

function seededRandom(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

/**
 * Generates deterministic, geographically grounded urban blocks, roads, and vegetation
 * inside any AOI centroid when external Overpass/OSM queries are offline or rate-limited.
 */
export function buildDeterministicSiteContext(
  projectId: string,
  centerLon: number,
  centerLat: number,
  widthMeters = 420,
  heightMeters = 360,
): SiteContextPackage {
  const seed = Math.abs(Math.round(centerLon * 10000 + centerLat * 10000)) + 42;
  const rand = seededRandom(seed);
  const utm = computeUtmZone(centerLon, centerLat);

  const halfW = Math.min(260, widthMeters * 0.44);
  const halfH = Math.min(240, heightMeters * 0.44);

  const roads: SiteRoadFeature[] = [];
  // Primary N-S and E-W arterial axes + secondary grid streets
  const xLines = [-halfW * 0.6, 0, halfW * 0.6];
  const yLines = [-halfH * 0.55, 0, halfH * 0.55];

  xLines.forEach((xPos, idx) => {
    const p1 = unprojectFromLocalMeters(xPos, -halfH, centerLon, centerLat);
    const p2 = unprojectFromLocalMeters(xPos + (idx === 1 ? 14 : 0), halfH, centerLon, centerLat);
    roads.push({
      id: `road-ns-${idx}`,
      coordinates: [p1, p2],
      roadClass: idx === 1 ? 'primary' : 'secondary',
      widthMeters: idx === 1 ? 14 : 9,
      dataClass: 'estimated',
    });
  });

  yLines.forEach((yPos, idx) => {
    const p1 = unprojectFromLocalMeters(-halfW, yPos, centerLon, centerLat);
    const p2 = unprojectFromLocalMeters(halfW, yPos + (idx === 1 ? -10 : 0), centerLon, centerLat);
    roads.push({
      id: `road-ew-${idx}`,
      coordinates: [p1, p2],
      roadClass: idx === 1 ? 'primary' : 'residential',
      widthMeters: idx === 1 ? 13 : 8,
      dataClass: 'estimated',
    });
  });

  const buildings: SiteBuildingFeature[] = [];
  const blockCentersX = [-halfW * 0.82, -halfW * 0.3, halfW * 0.3, halfW * 0.82];
  const blockCentersY = [-halfH * 0.78, -halfH * 0.28, halfH * 0.28, halfH * 0.78];

  let bIdx = 0;
  for (const bx of blockCentersX) {
    for (const by of blockCentersY) {
      // Leave one quadrant as a green park pocket
      if (bx > 0 && by < 0 && rand() > 0.35) continue;

      const countInBlock = 1 + Math.floor(rand() * 2);
      for (let k = 0; k < countInBlock; k++) {
        const cx = bx + (rand() - 0.5) * 32;
        const cy = by + (rand() - 0.5) * 28;
        const bw = 18 + rand() * 26;
        const bd = 14 + rand() * 22;
        const angle = (rand() - 0.5) * 0.25;
        const cosA = Math.cos(angle);
        const sinA = Math.sin(angle);

        const cornersLocal: [number, number][] = [
          [-bw / 2, -bd / 2],
          [bw / 2, -bd / 2],
          [bw / 2, bd / 2],
          [-bw / 2, bd / 2],
          [-bw / 2, -bd / 2],
        ];

        const footprint: [number, number][] = cornersLocal.map(([lx, ly]) => {
          const rx = cx + lx * cosA - ly * sinA;
          const ry = cy + lx * sinA + ly * cosA;
          return unprojectFromLocalMeters(rx, ry, centerLon, centerLat);
        });

        const height = Math.round(7 + rand() * 28);
        const roofOptions: SiteBuildingFeature['roofShape'][] = ['flat', 'gabled', 'hipped'];
        buildings.push({
          id: `bldg-${bIdx++}`,
          footprint,
          height,
          roofShape: roofOptions[bIdx % roofOptions.length],
          name: `Structure ${bIdx}`,
          dataClass: 'estimated',
        });
      }
    }
  }

  const trees: SiteTreeFeature[] = [];
  for (let t = 0; t < 38; t++) {
    // Cluster trees along streets and in park quadrant
    const inPark = t < 18;
    const tx = inPark
      ? 25 + rand() * (halfW * 0.85)
      : (rand() - 0.5) * (halfW * 1.9);
    const ty = inPark
      ? -25 - rand() * (halfH * 0.85)
      : (rand() - 0.5) * (halfH * 1.9);

    const [lon, lat] = unprojectFromLocalMeters(tx, ty, centerLon, centerLat);
    trees.push({
      id: `tree-${t}`,
      lon,
      lat,
      heightMeters: 5.5 + rand() * 7.5,
      crownRadiusMeters: 2.2 + rand() * 2.6,
      dataClass: 'estimated',
    });
  }

  return {
    projectId,
    origin: [centerLon, centerLat],
    epsg: utm.epsg,
    sourceMode: 'synthesized-pilot-context',
    buildings,
    roads,
    trees,
    warnings: [
      'Displaying deterministic pilot context geometry (EST) until live Overpass/DEM extraction completes.',
    ],
    fetchedAt: new Date().toISOString(),
  };
}
