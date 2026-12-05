export interface UtmZoneInfo {
  zone: number;
  hemisphere: 'N' | 'S';
  epsg: string;
  name: string;
  centralMeridian: number;
}

const WGS84_A = 6378137.0;
const WGS84_E2 = 0.00669437999014;

/**
 * Automatically selects the metric WGS84 UTM EPSG code for any lon/lat centroid.
 * Handles special Norway/Svalbard exceptions minimally while covering global zones 1-60.
 */
export function computeUtmZone(lon: number, lat: number): UtmZoneInfo {
  const clampedLon = Math.max(-180, Math.min(179.999999, lon));
  let zone = Math.floor((clampedLon + 180) / 6) + 1;

  if (lat >= 56.0 && lat < 64.0 && clampedLon >= 3.0 && clampedLon < 12.0) {
    zone = 32;
  }

  const hemisphere: 'N' | 'S' = lat >= 0 ? 'N' : 'S';
  const epsgCode = (hemisphere === 'N' ? 32600 : 32700) + zone;
  const centralMeridian = (zone - 1) * 6 - 180 + 3;

  return {
    zone,
    hemisphere,
    epsg: `EPSG:${epsgCode}`,
    name: `WGS 84 / UTM zone ${zone}${hemisphere}`,
    centralMeridian,
  };
}

/**
 * Computes WGS84 ellipsoidal meters per degree of longitude and latitude at a given latitude.
 */
export function metersPerDegreeAtLat(latDeg: number): {
  metersPerDegLon: number;
  metersPerDegLat: number;
} {
  const latRad = (latDeg * Math.PI) / 180;
  const sinLat = Math.sin(latRad);
  const cosLat = Math.cos(latRad);
  const denom = Math.sqrt(1 - WGS84_E2 * sinLat * sinLat);
  const nu = WGS84_A / denom; // prime vertical radius of curvature
  const rho = (WGS84_A * (1 - WGS84_E2)) / Math.pow(denom, 3); // meridional radius

  return {
    metersPerDegLon: (Math.PI / 180) * nu * cosLat,
    metersPerDegLat: (Math.PI / 180) * rho,
  };
}

/**
 * Projects a WGS84 [lon, lat] point into local tangent-plane meters (X=East, Y=North)
 * centered around [originLon, originLat] to eliminate 32-bit float jitter in CAD/3D.
 */
export function projectToLocalMeters(
  lon: number,
  lat: number,
  originLon: number,
  originLat: number,
): [number, number] {
  const { metersPerDegLon, metersPerDegLat } = metersPerDegreeAtLat(originLat);
  const x = (lon - originLon) * metersPerDegLon;
  const y = (lat - originLat) * metersPerDegLat;
  return [x, y];
}

/**
 * Inverse projection from local tangent-plane meters (X=East, Y=North) back to WGS84 [lon, lat].
 */
export function unprojectFromLocalMeters(
  xMeters: number,
  yMeters: number,
  originLon: number,
  originLat: number,
): [number, number] {
  const { metersPerDegLon, metersPerDegLat } = metersPerDegreeAtLat(originLat);
  const lon = originLon + xMeters / Math.max(1e-6, metersPerDegLon);
  const lat = originLat + yMeters / Math.max(1e-6, metersPerDegLat);
  return [lon, lat];
}

/**
 * Computes approximate UTM Easting and Northing in meters for display and georeferenced DXF export.
 */
export function toUtmCoordinates(
  lon: number,
  lat: number,
): { easting: number; northing: number; zoneInfo: UtmZoneInfo } {
  const zoneInfo = computeUtmZone(lon, lat);
  const latRad = (lat * Math.PI) / 180;
  const lonRad = (lon * Math.PI) / 180;
  const lon0Rad = (zoneInfo.centralMeridian * Math.PI) / 180;
  const k0 = 0.9996;
  const ep2 = WGS84_E2 / (1 - WGS84_E2);

  const sinLat = Math.sin(latRad);
  const cosLat = Math.cos(latRad);
  const tanLat = Math.tan(latRad);

  const N = WGS84_A / Math.sqrt(1 - WGS84_E2 * sinLat * sinLat);
  const T = tanLat * tanLat;
  const C = ep2 * cosLat * cosLat;
  const A = cosLat * (lonRad - lon0Rad);

  const e4 = WGS84_E2 * WGS84_E2;
  const e6 = e4 * WGS84_E2;
  const M =
    WGS84_A *
    ((1 - WGS84_E2 / 4 - (3 * e4) / 64 - (5 * e6) / 256) * latRad -
      ((3 * WGS84_E2) / 8 + (3 * e4) / 32 + (45 * e6) / 1024) * Math.sin(2 * latRad) +
      ((15 * e4) / 256 + (45 * e6) / 1024) * Math.sin(4 * latRad) -
      ((35 * e6) / 3072) * Math.sin(6 * latRad));

  const easting =
    500000 +
    k0 *
      N *
      (A +
        ((1 - T + C) * Math.pow(A, 3)) / 6 +
        ((5 - 18 * T + T * T + 72 * C - 58 * ep2) * Math.pow(A, 5)) / 120);

  let northing =
    k0 *
    (M +
      N *
        tanLat *
        ((A * A) / 2 +
          ((5 - T + 9 * C + 4 * C * C) * Math.pow(A, 4)) / 24 +
          ((61 - 58 * T + T * T + 600 * C - 330 * ep2) * Math.pow(A, 6)) / 720));

  if (lat < 0) {
    northing += 10000000;
  }

  return { easting, northing, zoneInfo };
}

/**
 * Parses direct decimal ("26.1844, 91.7458"), space-separated, or DMS coordinate inputs.
 */
export function parseCoordinateInput(input: string): { lat: number; lon: number } | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  // Decimal lat, lon (e.g. "26.1844, 91.7458" or "26.1844 91.7458")
  const decimalMatch = trimmed.match(
    /^(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)$/,
  );
  if (decimalMatch) {
    const lat = Number(decimalMatch[1]);
    const lon = Number(decimalMatch[2]);
    if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
      return { lat, lon };
    }
  }

  // DMS format e.g. 26°11'04"N 91°44'45"E
  const dmsRegex =
    /(\d{1,3})[°\s]+(\d{1,2})['′\s]+(\d{1,2}(?:\.\d+)?)["″]?\s*([NSns])[\s,;]+(\d{1,3})[°\s]+(\d{1,2})['′\s]+(\d{1,2}(?:\.\d+)?)["″]?\s*([EWew])/;
  const dmsMatch = trimmed.match(dmsRegex);
  if (dmsMatch) {
    const latDeg =
      Number(dmsMatch[1]) + Number(dmsMatch[2]) / 60 + Number(dmsMatch[3]) / 3600;
    const latSign = dmsMatch[4].toUpperCase() === 'S' ? -1 : 1;
    const lonDeg =
      Number(dmsMatch[5]) + Number(dmsMatch[6]) / 60 + Number(dmsMatch[7]) / 3600;
    const lonSign = dmsMatch[8].toUpperCase() === 'W' ? -1 : 1;

    const lat = latDeg * latSign;
    const lon = lonDeg * lonSign;
    if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
      return { lat, lon };
    }
  }

  return null;
}

export function formatArea(areaSqMeters: number, unitSystem: 'metric' | 'imperial'): string {
  if (unitSystem === 'imperial') {
    const sqFeet = areaSqMeters * 10.7639104;
    if (sqFeet >= 27878400 * 0.1) {
      return `${(areaSqMeters / 2589988.11).toFixed(3)} mi²`;
    }
    const acres = areaSqMeters / 4046.85642;
    return acres >= 1 ? `${acres.toFixed(2)} ac` : `${Math.round(sqFeet).toLocaleString()} ft²`;
  }
  if (areaSqMeters >= 1_000_000) {
    return `${(areaSqMeters / 1_000_000).toFixed(3)} km²`;
  }
  if (areaSqMeters >= 10_000) {
    return `${(areaSqMeters / 10_000).toFixed(2)} ha`;
  }
  return `${Math.round(areaSqMeters).toLocaleString()} m²`;
}

export function formatDistance(meters: number, unitSystem: 'metric' | 'imperial'): string {
  if (unitSystem === 'imperial') {
    const feet = meters * 3.2808399;
    return feet >= 5280 ? `${(feet / 5280).toFixed(2)} mi` : `${Math.round(feet).toLocaleString()} ft`;
  }
  return meters >= 1000 ? `${(meters / 1000).toFixed(2)} km` : `${Math.round(meters).toLocaleString()} m`;
}
