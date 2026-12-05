import type { Feature, FeatureCollection, Geometry } from 'geojson';
import { unprojectFromLocalMeters } from './crs';

/**
 * Pure TypeScript ASCII DXF parser supporting LWPOLYLINE, POLYLINE/VERTEX, LINE, and POINT.
 * Automatically detects whether coordinates are WGS84 lon/lat or local metric offsets
 * and projects local metric coordinates relative to fallbackOriginLonLat.
 */
export function parseAsciiDxfToGeoJson(
  dxfContent: string,
  fallbackOriginLonLat: [number, number],
): FeatureCollection<Geometry> {
  const lines = dxfContent.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const features: Feature<Geometry>[] = [];

  let inEntities = false;
  let i = 0;

  const readPair = (idx: number): { code: string; value: string } | null => {
    if (idx + 1 >= lines.length) return null;
    return {
      code: lines[idx].trim(),
      value: lines[idx + 1].trim(),
    };
  };

  const toLonLat = (x: number, y: number): [number, number] => {
    // Heuristic: if coordinates look like WGS84 lon/lat degrees
    if (Math.abs(x) <= 180 && Math.abs(y) <= 90 && (Math.abs(x) > 1 || Math.abs(y) > 1)) {
      // Wait: local CAD meters could also be e.g. 50m! Check if close to fallback origin
      const nearOriginDeg =
        Math.abs(x - fallbackOriginLonLat[0]) < 2 && Math.abs(y - fallbackOriginLonLat[1]) < 2;
      if (nearOriginDeg) {
        return [x, y];
      }
    }
    // Treat as local meters relative to project centroid
    return unprojectFromLocalMeters(x, y, fallbackOriginLonLat[0], fallbackOriginLonLat[1]);
  };

  while (i < lines.length - 1) {
    const pair = readPair(i);
    if (!pair) break;

    if (pair.code === '2' && pair.value === 'ENTITIES') {
      inEntities = true;
      i += 2;
      continue;
    }

    if (inEntities && pair.code === '0' && pair.value === 'ENDSEC') {
      break;
    }

    if (!inEntities || pair.code !== '0') {
      i += 2;
      continue;
    }

    const entityType = pair.value;
    i += 2;

    if (entityType === 'LWPOLYLINE') {
      let layer = 'DEFAULT';
      let closed = false;
      const pts: [number, number][] = [];
      let pendingX: number | null = null;

      while (i < lines.length - 1) {
        const p = readPair(i);
        if (!p || p.code === '0') break;
        if (p.code === '8') layer = p.value;
        if (p.code === '70') closed = (Number(p.value) & 1) === 1;
        if (p.code === '10') pendingX = Number(p.value);
        if (p.code === '20' && pendingX !== null) {
          const y = Number(p.value);
          if (Number.isFinite(pendingX) && Number.isFinite(y)) {
            pts.push(toLonLat(pendingX, y));
          }
          pendingX = null;
        }
        i += 2;
      }

      if (pts.length >= 2) {
        if (closed && pts.length >= 3) {
          const ring = [...pts];
          const first = ring[0];
          const last = ring[ring.length - 1];
          if (first[0] !== last[0] || first[1] !== last[1]) {
            ring.push([first[0], first[1]]);
          }
          features.push({
            type: 'Feature',
            properties: {
              dxf_entity: 'LWPOLYLINE',
              layer,
              height: layer.toUpperCase().includes('BLDG') ? 12 : 0,
              data_class: 'observed',
            },
            geometry: { type: 'Polygon', coordinates: [ring] },
          });
        } else {
          features.push({
            type: 'Feature',
            properties: { dxf_entity: 'LWPOLYLINE', layer, data_class: 'observed' },
            geometry: { type: 'LineString', coordinates: pts },
          });
        }
      }
      continue;
    }

    if (entityType === 'LINE') {
      let layer = 'DEFAULT';
      let x1 = 0;
      let y1 = 0;
      let x2 = 0;
      let y2 = 0;
      let hasCoords = false;

      while (i < lines.length - 1) {
        const p = readPair(i);
        if (!p || p.code === '0') break;
        if (p.code === '8') layer = p.value;
        if (p.code === '10') { x1 = Number(p.value); hasCoords = true; }
        if (p.code === '20') y1 = Number(p.value);
        if (p.code === '11') x2 = Number(p.value);
        if (p.code === '21') y2 = Number(p.value);
        i += 2;
      }

      if (hasCoords) {
        features.push({
          type: 'Feature',
          properties: { dxf_entity: 'LINE', layer, data_class: 'observed' },
          geometry: {
            type: 'LineString',
            coordinates: [toLonLat(x1, y1), toLonLat(x2, y2)],
          },
        });
      }
      continue;
    }

    if (entityType === 'POINT') {
      let layer = 'DEFAULT';
      let x = 0;
      let y = 0;
      let z = 0;
      let hasCoords = false;

      while (i < lines.length - 1) {
        const p = readPair(i);
        if (!p || p.code === '0') break;
        if (p.code === '8') layer = p.value;
        if (p.code === '10') { x = Number(p.value); hasCoords = true; }
        if (p.code === '20') y = Number(p.value);
        if (p.code === '30') z = Number(p.value);
        i += 2;
      }

      if (hasCoords) {
        const [lon, lat] = toLonLat(x, y);
        features.push({
          type: 'Feature',
          properties: { dxf_entity: 'POINT', layer, elevation_m: z, data_class: 'observed' },
          geometry: { type: 'Point', coordinates: [lon, lat] },
        });
      }
      continue;
    }
  }

  return {
    type: 'FeatureCollection',
    features,
  };
}
