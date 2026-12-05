import * as turf from '@turf/turf';
import type { Feature, FeatureCollection, Geometry, Polygon } from 'geojson';
import type { BoundaryMetrics, BoundaryValidationResult } from '../../types/geoforge';
import { computeUtmZone, projectToLocalMeters, unprojectFromLocalMeters } from './crs';

export const DEFAULT_MAX_AREA_KM2 = 25;

/**
 * Validates polygon geometry (ring closure, vertex count, self-intersection via turf.kinks,
 * and area bounds) and computes geodetic measurements.
 */
export function validateAndMeasureBoundary(
  polygon: Feature<Polygon> | null,
  maxAreaKm2: number = DEFAULT_MAX_AREA_KM2,
): BoundaryValidationResult {
  if (!polygon || polygon.geometry?.type !== 'Polygon') {
    return {
      valid: false,
      errors: ['No selection boundary polygon defined.'],
      warnings: [],
      metrics: null,
    };
  }

  const ring = polygon.geometry.coordinates[0];
  if (!ring || ring.length < 4) {
    return {
      valid: false,
      errors: ['Boundary polygon must contain at least 3 distinct vertices.'],
      warnings: [],
      metrics: null,
    };
  }

  const errors: string[] = [];
  const warnings: string[] = [];

  // Check self-intersections
  const kinks = turf.kinks(polygon);
  if (kinks.features.length > 0) {
    errors.push(`Self-intersecting boundary detected (${kinks.features.length} crossing).`);
  }

  const areaSqMeters = turf.area(polygon);
  const areaSqKm = areaSqMeters / 1_000_000;
  const areaHectares = areaSqMeters / 10_000;

  if (areaSqMeters < 100) {
    errors.push('Selected area is too small (minimum 100 m²).');
  }
  if (areaSqKm > maxAreaKm2) {
    errors.push(`Selected area (${areaSqKm.toFixed(2)} km²) exceeds workspace limit (${maxAreaKm2} km²).`);
  } else if (areaSqKm > 4) {
    warnings.push('Large AOI (> 4 km²): mesh decimation will be applied for smooth browser 3D preview.');
  }

  const line = turf.polygonToLine(polygon);
  const perimeterKm = turf.length(line, { units: 'kilometers' });
  const perimeterMeters = perimeterKm * 1000;

  const bbox = turf.bbox(polygon) as [number, number, number, number];
  const centerFeature = turf.centroid(polygon);
  const centroid = centerFeature.geometry.coordinates as [number, number];

  const utm = computeUtmZone(centroid[0], centroid[1]);
  const [minX, minY] = projectToLocalMeters(bbox[0], bbox[1], centroid[0], centroid[1]);
  const [maxX, maxY] = projectToLocalMeters(bbox[2], bbox[3], centroid[0], centroid[1]);

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    metrics: {
      areaSqMeters,
      areaSqKm,
      areaHectares,
      perimeterMeters,
      bbox,
      centroid,
      suggestedEpsg: utm.epsg,
      utmZoneLabel: utm.name,
      vertexCount: Math.max(0, ring.length - 1),
      widthMeters: Math.abs(maxX - minX),
      heightMeters: Math.abs(maxY - minY),
    },
  };
}

/**
 * Builds an axis-aligned GeoJSON Polygon from two opposite corners [lon, lat].
 */
export function createRectanglePolygon(
  cornerA: [number, number],
  cornerB: [number, number],
): Feature<Polygon> {
  const minLon = Math.min(cornerA[0], cornerB[0]);
  const maxLon = Math.max(cornerA[0], cornerB[0]);
  const minLat = Math.min(cornerA[1], cornerB[1]);
  const maxLat = Math.max(cornerA[1], cornerB[1]);

  return {
    type: 'Feature',
    properties: { kind: 'rectangle' },
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [minLon, minLat],
          [maxLon, minLat],
          [maxLon, maxLat],
          [minLon, maxLat],
          [minLon, minLat],
        ],
      ],
    },
  };
}

/**
 * Creates a clean rectangular site boundary centered at [lon, lat] with exact metric dimensions.
 */
export function createPresetSiteBoundary(
  centerLon: number,
  centerLat: number,
  widthMeters: number,
  heightMeters: number,
): Feature<Polygon> {
  const halfW = widthMeters / 2;
  const halfH = heightMeters / 2;
  const sw = unprojectFromLocalMeters(-halfW, -halfH, centerLon, centerLat);
  const ne = unprojectFromLocalMeters(halfW, halfH, centerLon, centerLat);
  return createRectanglePolygon(sw, ne);
}

/**
 * Executes a geodesic buffer operation around the boundary polygon (or any geometry).
 */
export function computeGeodesicBuffer(
  feature: Feature<Geometry>,
  radiusMeters: number,
): FeatureCollection<Geometry> {
  const buffered = turf.buffer(feature, radiusMeters / 1000, {
    units: 'kilometers',
    steps: 32,
  });
  if (!buffered) {
    throw new Error('Buffer calculation produced empty geometry.');
  }
  return {
    type: 'FeatureCollection',
    features: [
      {
        ...buffered,
        properties: {
          ...(buffered.properties ?? {}),
          buffer_radius_m: radiusMeters,
          data_class: 'derived',
        },
      },
    ],
  };
}

export function computeMetricsSummary(polygon: Feature<Polygon>): BoundaryMetrics | null {
  return validateAndMeasureBoundary(polygon).metrics;
}
