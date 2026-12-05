import { useEffect, useRef, useState } from 'react';
import {
  AttributionControl,
  GeoJSONSource,
  Map as MapLibreMap,
  Marker,
  NavigationControl,
  ScaleControl,
  setWorkerUrl,
  type MapMouseEvent,
  type StyleSpecification,
} from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { Crosshair, Globe2, Layers, Maximize2, Mountain, Pencil, RotateCcw, Square, Trash2 } from 'lucide-react';
import { useGeoForgeStore } from '../../stores/useGeoForgeStore';
import { createPresetSiteBoundary, createRectanglePolygon } from '../../lib/geospatial/boundary';
import { toUtmCoordinates } from '../../lib/geospatial/crs';
import { buildDeterministicSiteContext } from '../../data/seedProjects';
import { getGeoForgeClient } from '../../services/geoforgeClient';
import { ThreeVegetationLayer } from './ThreeVegetationLayer';
import type { BasemapId } from '../../types/geoforge';

const CAD_FALLBACK_STYLE: StyleSpecification = {
  version: 8,
  name: 'GeoForge CAD Dark',
  sources: {},
  layers: [
    {
      id: 'bg-midnight',
      type: 'background',
      paint: { 'background-color': '#101820' },
    },
  ],
};

function getStyleForBasemap(basemap: BasemapId): string | StyleSpecification {
  if (basemap === 'openfreemap-liberty') {
    return 'https://tiles.openfreemap.org/styles/liberty';
  }
  if (basemap === 'openfreemap-dark') {
    return 'https://tiles.openfreemap.org/styles/fiord';
  }
  return CAD_FALLBACK_STYLE;
}

export function MapEngine() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const vegLayerRef = useRef<ThreeVegetationLayer | null>(null);
  const vertexMarkersRef = useRef<Marker[]>([]);

  // Interactive drawing refs
  const drawPointsRef = useRef<[number, number][]>([]);
  const rectStartRef = useRef<[number, number] | null>(null);

  const [cursorCoords, setCursorCoords] = useState<[number, number] | null>(null);
  const [styleReadyNonce, setStyleReadyNonce] = useState(0);

  const activeProjectId = useGeoForgeStore((s) => s.activeProjectId);
  const basemap = useGeoForgeStore((s) => s.basemap);
  const projectionMode = useGeoForgeStore((s) => s.projectionMode);
  const terrainExaggeration = useGeoForgeStore((s) => s.terrainExaggeration);
  const mapCenter = useGeoForgeStore((s) => s.mapCenter);
  const mapZoom = useGeoForgeStore((s) => s.mapZoom);
  const mapPitch = useGeoForgeStore((s) => s.mapPitch);
  const mapBearing = useGeoForgeStore((s) => s.mapBearing);
  const flyToTarget = useGeoForgeStore((s) => s.flyToTarget);
  const drawMode = useGeoForgeStore((s) => s.drawMode);
  const boundary = useGeoForgeStore((s) => s.boundary);
  const layers = useGeoForgeStore((s) => s.layers);
  const assets3D = useGeoForgeStore((s) => s.assets3D);
  const apiMode = useGeoForgeStore((s) => s.preferences.apiMode);

  const setDrawMode = useGeoForgeStore((s) => s.setDrawMode);
  const setBoundary = useGeoForgeStore((s) => s.setBoundary);
  const setProjectionMode = useGeoForgeStore((s) => s.setProjectionMode);
  const setBasemap = useGeoForgeStore((s) => s.setBasemap);
  const setMapCamera = useGeoForgeStore((s) => s.setMapCamera);

  const styleReadyRef = useRef(false);

  // Sync boundary + site overlays onto MapLibre style
  const syncCustomOverlays = (map: MapLibreMap) => {
    if (!styleReadyRef.current || !map.getStyle()) return;

    const currentState = useGeoForgeStore.getState();
    const curBoundary = currentState.boundary;
    const curLayers = currentState.layers;
    const curCenter = currentState.mapCenter;
    const curProjId = currentState.activeProjectId;

    // 1. Add Terrain DEM source & Sky if missing
    if (!map.getSource('terrain-dem')) {
      try {
        map.addSource('terrain-dem', {
          type: 'raster-dem',
          tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
          encoding: 'terrarium',
          tileSize: 256,
          maxzoom: 14,
        });
      } catch {
        // Ignore if style doesn't allow
      }
    }

    // Configure lighting for 3D buildings
    try {
      map.setLight({
        anchor: 'viewport',
        color: '#fff4e0',
        intensity: 0.45,
        position: [1.35, 210, 38],
      });
    } catch {
      // Ignore
    }

    // 2. Add OpenFreeMap 3D buildings if vector openmaptiles source exists
    const style = map.getStyle();
    const vectorSourceName = Object.keys(style?.sources ?? {}).find(
      (k) => style?.sources[k]?.type === 'vector' && !k.startsWith('gf-mvt-'),
    );
    if (vectorSourceName && !map.getLayer('gf-osm-3d-buildings')) {
      const buildingLayer = currentState.layers.find((l) => l.layerType === 'building_extrusion');
      try {
        map.addLayer({
          id: 'gf-osm-3d-buildings',
          source: vectorSourceName,
          'source-layer': 'building',
          type: 'fill-extrusion',
          minzoom: 13.5,
          paint: {
            'fill-extrusion-color': '#2b4554',
            'fill-extrusion-height': [
              'coalesce',
              ['get', 'render_height'],
              ['get', 'height'],
              10,
            ],
            'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
            'fill-extrusion-opacity': buildingLayer?.visible ? buildingLayer.opacity * 0.85 : 0,
          },
        });
      } catch {
        // Ignore if source-layer 'building' absent in custom style
      }
    }

    // 3. Synthesized site buildings & roads overlay (ensures buildings & roads appear even in CAD Grid or unmapped areas)
    const siteAnchor = curBoundary
      ? (curBoundary.geometry.coordinates[0][0] ? curCenter : curCenter)
      : curCenter;
    const site = buildDeterministicSiteContext(curProjId, siteAnchor[0], siteAnchor[1]);

    const siteBuildingsFc: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: site.buildings.map((b) => ({
        type: 'Feature',
        properties: { id: b.id, height: b.height },
        geometry: { type: 'Polygon', coordinates: [b.footprint] },
      })),
    };

    const siteRoadsFc: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: site.roads.map((r) => ({
        type: 'Feature',
        properties: { id: r.id, roadClass: r.roadClass },
        geometry: { type: 'LineString', coordinates: r.coordinates },
      })),
    };

    if (!map.getSource('gf-site-roads')) {
      map.addSource('gf-site-roads', { type: 'geojson', data: siteRoadsFc });
      map.addLayer({
        id: 'gf-site-roads-line',
        type: 'line',
        source: 'gf-site-roads',
        paint: {
          'line-color': '#93C5FD',
          'line-width': ['match', ['get', 'roadClass'], 'primary', 3.5, 'secondary', 2.2, 1.5],
          'line-opacity': 0.55,
        },
      });
    } else {
      (map.getSource('gf-site-roads') as GeoJSONSource).setData(siteRoadsFc);
    }

    if (!map.getSource('gf-site-buildings')) {
      map.addSource('gf-site-buildings', { type: 'geojson', data: siteBuildingsFc });
      map.addLayer({
        id: 'gf-site-buildings-3d',
        type: 'fill-extrusion',
        source: 'gf-site-buildings',
        paint: {
          'fill-extrusion-color': '#3A5E6E',
          'fill-extrusion-height': ['get', 'height'],
          'fill-extrusion-base': 0,
          'fill-extrusion-opacity': 0.72,
        },
      });
    } else {
      (map.getSource('gf-site-buildings') as GeoJSONSource).setData(siteBuildingsFc);
    }

    // 4. Mount Custom PostGIS/MVT Vector Tile Layers (/api/v1/tiles/{layer_id}/{z}/{x}/{y}.pbf)
    for (const layer of curLayers) {
      if (!layer.isCustomMvt && !layer.geojson) continue;
      const srcId = `gf-custom-${layer.id}`;
      const fillId = `gf-custom-fill-${layer.id}`;
      const lineId = `gf-custom-line-${layer.id}`;

      if (!map.getSource(srcId)) {
        if (layer.isCustomMvt && currentState.preferences.apiMode === 'live') {
          map.addSource(srcId, {
            type: 'vector',
            tiles: [`${window.location.origin}/api/v1/tiles/${layer.id}/{z}/{x}/{y}.pbf`],
            minzoom: 0,
            maxzoom: 20,
          });
        } else if (layer.geojson) {
          map.addSource(srcId, {
            type: 'geojson',
            data: layer.geojson,
          });
        } else {
          continue;
        }

        const isVectorTile = layer.isCustomMvt && currentState.preferences.apiMode === 'live';
        const layerCommon = isVectorTile ? { 'source-layer': 'default' } : {};

        map.addLayer({
          id: fillId,
          type: 'fill',
          source: srcId,
          ...layerCommon,
          filter: ['==', '$type', 'Polygon'],
          paint: {
            'fill-color': layer.color,
            'fill-opacity': layer.visible ? layer.opacity * 0.25 : 0,
          },
        });
        map.addLayer({
          id: lineId,
          type: 'line',
          source: srcId,
          ...layerCommon,
          paint: {
            'line-color': layer.color,
            'line-width': 2,
            'line-opacity': layer.visible ? layer.opacity : 0,
          },
        });
      } else {
        if (map.getLayer(fillId)) {
          map.setPaintProperty(fillId, 'fill-opacity', layer.visible ? layer.opacity * 0.25 : 0);
        }
        if (map.getLayer(lineId)) {
          map.setPaintProperty(lineId, 'line-opacity', layer.visible ? layer.opacity : 0);
        }
      }
    }

    // 5. AOI Selection Boundary + Drawing Preview Source
    const boundaryData: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: curBoundary ? [curBoundary] : [],
    };
    if (!map.getSource('gf-aoi-boundary')) {
      map.addSource('gf-aoi-boundary', { type: 'geojson', data: boundaryData });
      map.addLayer({
        id: 'gf-aoi-fill',
        type: 'fill',
        source: 'gf-aoi-boundary',
        paint: {
          'fill-color': '#70D6C4',
          'fill-opacity': 0.14,
        },
      });
      map.addLayer({
        id: 'gf-aoi-line',
        type: 'line',
        source: 'gf-aoi-boundary',
        paint: {
          'line-color': '#70D6C4',
          'line-width': 2.5,
        },
      });
    } else {
      (map.getSource('gf-aoi-boundary') as GeoJSONSource).setData(boundaryData);
    }

    if (!map.getSource('gf-draw-preview')) {
      map.addSource('gf-draw-preview', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      map.addLayer({
        id: 'gf-draw-preview-line',
        type: 'line',
        source: 'gf-draw-preview',
        paint: {
          'line-color': '#D5A85B',
          'line-width': 2,
          'line-dasharray': [3, 2],
        },
      });
      map.addLayer({
        id: 'gf-draw-preview-pts',
        type: 'circle',
        source: 'gf-draw-preview',
        filter: ['==', '$type', 'Point'],
        paint: {
          'circle-radius': 4.5,
          'circle-color': '#D5A85B',
          'circle-stroke-width': 1.5,
          'circle-stroke-color': '#101820',
        },
      });
    }

    // 6. Three.js Vegetation & GLB Custom Layer
    if (!vegLayerRef.current) {
      vegLayerRef.current = new ThreeVegetationLayer();
    }
    if (!map.getLayer(vegLayerRef.current.id)) {
      try {
        map.addLayer(vegLayerRef.current);
      } catch {
        // Ignore if context unavailable
      }
    }
    vegLayerRef.current.setTrees(site.trees);
    const vegLayer = curLayers.find((l) => l.layerType === 'vegetation');
    vegLayerRef.current.setVisible(vegLayer ? vegLayer.visible : true);
  };

  // Mount MapLibre once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    setWorkerUrl(maplibreWorkerUrl);

    const map = new MapLibreMap({
      container: containerRef.current,
      style: getStyleForBasemap(basemap),
      center: mapCenter,
      zoom: mapZoom,
      pitch: mapPitch,
      bearing: mapBearing,
      maxPitch: 75,
      attributionControl: false,
    });

    map.addControl(new NavigationControl({ visualizePitch: true }), 'top-right');
    map.addControl(new ScaleControl({ maxWidth: 110, unit: 'metric' }), 'bottom-left');
    map.addControl(
      new AttributionControl({
        compact: true,
        customAttribution: '© OpenFreeMap · © OpenStreetMap contributors · AWS Terrarium',
      }),
      'bottom-right',
    );

    map.on('style.load', () => {
      styleReadyRef.current = true;
      syncCustomOverlays(map);
      setStyleReadyNonce((n) => n + 1);
    });

    // If external basemap style fails (e.g. strict offline sandbox), fall back cleanly to CAD grid style
    map.on('error', (ev) => {
      const err = (ev as unknown as { error?: Error }).error;
      if (err && String(err.message || '').includes('Failed to fetch')) {
        if (map.getStyle()?.name !== 'GeoForge CAD Dark') {
          map.setStyle(CAD_FALLBACK_STYLE);
        }
      }
    });

    map.on('mousemove', (e: MapMouseEvent) => {
      setCursorCoords([e.lngLat.lng, e.lngLat.lat]);
    });

    map.on('moveend', () => {
      const c = map.getCenter();
      setMapCamera({
        center: [c.lng, c.lat],
        zoom: map.getZoom(),
        pitch: map.getPitch(),
        bearing: map.getBearing(),
      });

      // Query GLB assets in visible bbox
      const b = map.getBounds();
      const st = useGeoForgeStore.getState();
      if (st.preferences.apiMode === 'live') {
        void getGeoForgeClient('live')
          .queryAssetsInBbox(
            [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()],
            st.activeProjectId,
          )
          .then((list) => {
            vegLayerRef.current?.setGlbAssets(list);
          })
          .catch(() => {});
      }
    });

    mapRef.current = map;

    return () => {
      vertexMarkersRef.current.forEach((m) => m.remove());
      vertexMarkersRef.current = [];
      map.remove();
      mapRef.current = null;
      vegLayerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Basemap switch
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    styleReadyRef.current = false;
    map.setStyle(getStyleForBasemap(basemap));
  }, [basemap]);

  // Projection & Terrain Exaggeration sync
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current || !map.getStyle()) return;

    try {
      if (projectionMode === 'globe') {
        map.setProjection({ type: 'globe' });
        map.setTerrain(null);
      } else {
        map.setProjection({ type: 'mercator' });
        if (projectionMode === '2.5d' && map.getSource('terrain-dem')) {
          const terrainLayer = layers.find((l) => l.layerType === 'raster_dem');
          if (terrainLayer?.visible !== false) {
            map.setTerrain({ source: 'terrain-dem', exaggeration: terrainExaggeration });
          } else {
            map.setTerrain(null);
          }
        } else {
          map.setTerrain(null);
        }
      }

      if (projectionMode === '2d') {
        map.easeTo({ pitch: 0, duration: 350 });
      } else if (projectionMode === '2.5d' && map.getPitch() < 15) {
        map.easeTo({ pitch: 52, duration: 400 });
      }
    } catch {
      // Ignore projection transition edge cases
    }
  }, [projectionMode, terrainExaggeration, layers, styleReadyNonce]);

  // Layer visibility / opacity / custom layers sync
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current || !map.getStyle()) return;
    syncCustomOverlays(map);

    const bldg = layers.find((l) => l.layerType === 'building_extrusion');
    if (map.getLayer('gf-osm-3d-buildings')) {
      map.setPaintProperty(
        'gf-osm-3d-buildings',
        'fill-extrusion-opacity',
        bldg?.visible ? bldg.opacity * 0.85 : 0,
      );
    }
    if (map.getLayer('gf-site-buildings-3d')) {
      map.setPaintProperty(
        'gf-site-buildings-3d',
        'fill-extrusion-opacity',
        bldg?.visible ? bldg.opacity * 0.72 : 0,
      );
    }

    const roads = layers.find((l) => l.id.endsWith('-roads'));
    if (map.getLayer('gf-site-roads-line')) {
      map.setPaintProperty(
        'gf-site-roads-line',
        'line-opacity',
        roads?.visible ? roads.opacity * 0.65 : 0,
      );
    }

    const veg = layers.find((l) => l.layerType === 'vegetation');
    vegLayerRef.current?.setVisible(veg ? veg.visible : true);
    vegLayerRef.current?.setGlbAssets(assets3D);
  }, [layers, boundary, activeProjectId, assets3D, apiMode, styleReadyNonce]);

  // FlyTo handler
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !flyToTarget) return;
    map.flyTo({
      center: [flyToTarget.lon, flyToTarget.lat],
      zoom: flyToTarget.zoom ?? map.getZoom(),
      duration: 850,
    });
  }, [flyToTarget]);

  // Interactive Drawing & Vertex Editing handlers
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    drawPointsRef.current = [];
    rectStartRef.current = null;
    const previewSrc = map.getSource('gf-draw-preview') as GeoJSONSource | undefined;
    previewSrc?.setData({ type: 'FeatureCollection', features: [] });

    // Clear existing vertex markers
    vertexMarkersRef.current.forEach((m) => m.remove());
    vertexMarkersRef.current = [];

    if (drawMode === 'edit' && boundary) {
      const ring = boundary.geometry.coordinates[0];
      const editableCount = ring.length - 1;
      for (let i = 0; i < editableCount; i++) {
        const el = document.createElement('div');
        el.className =
          'w-3.5 h-3.5 rounded-full bg-[#70D6C4] border-2 border-[#101820] cursor-grab shadow-md';
        el.title = `Drag vertex ${i + 1}`;
        const marker = new Marker({ element: el, draggable: true })
          .setLngLat([ring[i][0], ring[i][1]])
          .addTo(map);

        marker.on('drag', () => {
          const lngLat = marker.getLngLat();
          const latest = useGeoForgeStore.getState().boundary;
          if (!latest) return;
          const nextRing = latest.geometry.coordinates[0].map((pt) => [...pt] as [number, number]);
          nextRing[i] = [lngLat.lng, lngLat.lat];
          if (i === 0) {
            nextRing[nextRing.length - 1] = [lngLat.lng, lngLat.lat];
          }
          setBoundary(
            {
              type: 'Feature',
              properties: latest.properties ?? {},
              geometry: { type: 'Polygon', coordinates: [nextRing] },
            },
            false,
          );
        });

        marker.on('dragend', () => {
          const latest = useGeoForgeStore.getState().boundary;
          if (latest) setBoundary(latest, true);
        });

        vertexMarkersRef.current.push(marker);
      }
    }

    const updatePreview = (cursor?: [number, number]) => {
      const src = map.getSource('gf-draw-preview') as GeoJSONSource | undefined;
      if (!src) return;
      const features: GeoJSON.Feature[] = [];

      if (drawMode === 'rectangle' && rectStartRef.current && cursor) {
        features.push(createRectanglePolygon(rectStartRef.current, cursor));
      } else if (drawMode === 'polygon' && drawPointsRef.current.length > 0) {
        const pts = cursor ? [...drawPointsRef.current, cursor] : drawPointsRef.current;
        if (pts.length >= 2) {
          features.push({
            type: 'Feature',
            properties: {},
            geometry: { type: 'LineString', coordinates: pts },
          });
        }
        for (const p of drawPointsRef.current) {
          features.push({
            type: 'Feature',
            properties: {},
            geometry: { type: 'Point', coordinates: p },
          });
        }
      }
      src.setData({ type: 'FeatureCollection', features });
    };

    const onClick = (e: MapMouseEvent) => {
      if (drawMode === 'rectangle') {
        const pt: [number, number] = [e.lngLat.lng, e.lngLat.lat];
        if (!rectStartRef.current) {
          rectStartRef.current = pt;
        } else {
          const poly = createRectanglePolygon(rectStartRef.current, pt);
          rectStartRef.current = null;
          updatePreview();
          setBoundary(poly, true);
          setDrawMode('pan');
        }
      } else if (drawMode === 'polygon') {
        const pt: [number, number] = [e.lngLat.lng, e.lngLat.lat];
        drawPointsRef.current.push(pt);
        updatePreview();
      }
    };

    const onMove = (e: MapMouseEvent) => {
      if (drawMode === 'rectangle' && rectStartRef.current) {
        updatePreview([e.lngLat.lng, e.lngLat.lat]);
      } else if (drawMode === 'polygon' && drawPointsRef.current.length > 0) {
        updatePreview([e.lngLat.lng, e.lngLat.lat]);
      }
    };

    const onDblClick = (e: MapMouseEvent) => {
      if (drawMode !== 'polygon') return;
      e.preventDefault();
      const pts = drawPointsRef.current;
      if (pts.length >= 3) {
        const ring = [...pts, pts[0]];
        drawPointsRef.current = [];
        updatePreview();
        setBoundary(
          {
            type: 'Feature',
            properties: { kind: 'polygon' },
            geometry: { type: 'Polygon', coordinates: [ring] },
          },
          true,
        );
        setDrawMode('pan');
      }
    };

    map.getCanvas().style.cursor =
      drawMode === 'rectangle' || drawMode === 'polygon' ? 'crosshair' : '';

    map.on('click', onClick);
    map.on('mousemove', onMove);
    map.on('dblclick', onDblClick);

    return () => {
      map.off('click', onClick);
      map.off('mousemove', onMove);
      map.off('dblclick', onDblClick);
      if (map.getCanvas()) map.getCanvas().style.cursor = '';
    };
  }, [drawMode, boundary, setBoundary, setDrawMode]);

  const finishPolygonManually = () => {
    const pts = drawPointsRef.current;
    if (pts.length >= 3) {
      const ring = [...pts, pts[0]];
      drawPointsRef.current = [];
      setBoundary(
        {
          type: 'Feature',
          properties: { kind: 'polygon' },
          geometry: { type: 'Polygon', coordinates: [ring] },
        },
        true,
      );
      setDrawMode('pan');
    }
  };

  const cursorUtm = cursorCoords ? toUtmCoordinates(cursorCoords[0], cursorCoords[1]) : null;

  return (
    <div className="relative w-full h-full bg-[#101820] overflow-hidden" data-testid="map-viewport">
      <div ref={containerRef} className="w-full h-full" />

      {/* Top-center floating map toolbar */}
      <div className="absolute top-3 left-1/2 -translate-x-1/2 z-10 flex items-center gap-1.5 bg-[#192B35]/95 border border-white/12 rounded-lg px-2 py-1.5 shadow-lg">
        {/* Projection Switch */}
        <div className="flex items-center bg-[#101820] rounded-md p-0.5">
          <button
            type="button"
            onClick={() => setProjectionMode('2d')}
            className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
              projectionMode === '2d'
                ? 'bg-[#70D6C4] text-[#101820]'
                : 'text-[#B8CBD4] hover:text-white'
            }`}
          >
            2D Plan
          </button>
          <button
            type="button"
            onClick={() => setProjectionMode('2.5d')}
            className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 flex items-center gap-1 ${
              projectionMode === '2.5d'
                ? 'bg-[#70D6C4] text-[#101820]'
                : 'text-[#B8CBD4] hover:text-white'
            }`}
          >
            <Mountain className="w-3.5 h-3.5" />
            <span>2.5D Terrain</span>
          </button>
          <button
            type="button"
            onClick={() => setProjectionMode('globe')}
            className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 flex items-center gap-1 ${
              projectionMode === 'globe'
                ? 'bg-[#70D6C4] text-[#101820]'
                : 'text-[#B8CBD4] hover:text-white'
            }`}
          >
            <Globe2 className="w-3.5 h-3.5" />
            <span>3D Globe</span>
          </button>
        </div>

        <div className="w-px h-5 bg-white/10" aria-hidden="true" />

        {/* Drawing & Selection Tools */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setDrawMode('pan')}
            title="Navigate / Pan"
            aria-label="Pan map"
            className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 flex items-center gap-1 ${
              drawMode === 'pan'
                ? 'bg-[#25404F] text-[#70D6C4] border border-[#70D6C4]/40'
                : 'text-[#B8CBD4] hover:text-white'
            }`}
          >
            <Crosshair className="w-3.5 h-3.5" />
            <span>Pan</span>
          </button>
          <button
            type="button"
            onClick={() => setDrawMode('rectangle')}
            title="Draw Rectangular AOI (2 clicks)"
            aria-label="Draw rectangle boundary"
            className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 flex items-center gap-1 ${
              drawMode === 'rectangle'
                ? 'bg-[#D5A85B] text-[#101820]'
                : 'text-[#B8CBD4] hover:text-white'
            }`}
          >
            <Square className="w-3.5 h-3.5" />
            <span>Rect</span>
          </button>
          <button
            type="button"
            onClick={() => setDrawMode('polygon')}
            title="Draw Polygon AOI (click points, double-click to finish)"
            aria-label="Draw polygon boundary"
            className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 flex items-center gap-1 ${
              drawMode === 'polygon'
                ? 'bg-[#D5A85B] text-[#101820]'
                : 'text-[#B8CBD4] hover:text-white'
            }`}
          >
            <Pencil className="w-3.5 h-3.5" />
            <span>Poly</span>
          </button>
          <button
            type="button"
            disabled={!boundary}
            onClick={() => setDrawMode(drawMode === 'edit' ? 'pan' : 'edit')}
            title="Drag Boundary Vertices"
            aria-label="Edit boundary vertices"
            className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 ${
              drawMode === 'edit'
                ? 'bg-[#70D6C4] text-[#101820]'
                : 'text-[#B8CBD4] hover:text-white'
            }`}
          >
            <span>Edit</span>
          </button>
          {boundary ? (
            <button
              type="button"
              onClick={() => {
                setBoundary(null, true);
                setDrawMode('pan');
              }}
              title="Clear Selection Boundary"
              aria-label="Clear boundary"
              className="p-1.5 text-xs text-[#B8CBD4] hover:text-rose-400 rounded transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                const c = mapRef.current?.getCenter();
                const lon = c ? c.lng : mapCenter[0];
                const lat = c ? c.lat : mapCenter[1];
                setBoundary(createPresetSiteBoundary(lon, lat, 500, 420), true);
              }}
              title="Create 500m x 420m Sample Boundary at Center"
              className="px-2.5 py-1 text-xs font-medium text-[#70D6C4] hover:bg-[#70D6C4]/10 rounded transition-colors whitespace-nowrap shrink-0 flex items-center gap-1"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span>500m Site</span>
            </button>
          )}
        </div>

        <div className="w-px h-5 bg-white/10 hidden sm:block" aria-hidden="true" />

        {/* Basemap Selector */}
        <div className="hidden sm:flex items-center gap-1">
          <Layers className="w-3.5 h-3.5 text-[#70D6C4] ml-1" />
          <select
            aria-label="Basemap style"
            value={basemap}
            onChange={(e) => setBasemap(e.target.value as BasemapId)}
            className="bg-[#101820] text-[#E6EEF2] text-xs rounded px-2 py-1 border border-white/10 focus:outline-none focus:border-[#70D6C4]"
          >
            <option value="openfreemap-dark">OpenFreeMap Fiord</option>
            <option value="openfreemap-liberty">OpenFreeMap 3D Streets</option>
            <option value="cad-grid">CAD Midnight Grid</option>
          </select>
        </div>
      </div>

      {/* Active Drawing Prompt Helper */}
      {(drawMode === 'rectangle' || drawMode === 'polygon' || drawMode === 'edit') && (
        <div className="absolute top-16 left-1/2 -translate-x-1/2 z-10 flex items-center gap-3 bg-[#101820]/95 border border-[#D5A85B]/45 rounded-md px-3 py-1.5 text-xs text-[#E6EEF2] shadow-md">
          <span>
            {drawMode === 'rectangle' && 'Click two opposite corners on the map to define your export rectangle.'}
            {drawMode === 'polygon' && 'Click vertices on the map; double-click or press Finish to close polygon.'}
            {drawMode === 'edit' && 'Drag any teal vertex marker to reshape the export boundary.'}
          </span>
          {drawMode === 'polygon' && (
            <button
              type="button"
              onClick={finishPolygonManually}
              className="px-2 py-0.5 rounded bg-[#70D6C4] text-[#101820] font-semibold whitespace-nowrap shrink-0"
            >
              Finish
            </button>
          )}
          <button
            type="button"
            onClick={() => setDrawMode('pan')}
            className="text-[#9CB2BE] hover:text-white flex items-center gap-1"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Done</span>
          </button>
        </div>
      )}

      {/* Bottom-left Cursor Telemetry Readout (cleanly above ScaleControl, never overlapping attribution) */}
      <div className="absolute bottom-9 left-2.5 z-10 hidden md:flex items-center gap-2.5 bg-[#101820]/90 border border-white/10 rounded-md px-2.5 py-1 text-[11px] font-mono tabular-nums text-[#B8CBD4]">
        <span>
          {cursorCoords
            ? `${cursorCoords[1].toFixed(5)}°, ${cursorCoords[0].toFixed(5)}°`
            : `${mapCenter[1].toFixed(5)}°, ${mapCenter[0].toFixed(5)}°`}
        </span>
        <span className="text-white/25" aria-hidden="true">·</span>
        <span className="text-[#70D6C4]">
          {cursorUtm
            ? `${cursorUtm.zoneInfo.epsg} E:${Math.round(cursorUtm.easting)} N:${Math.round(cursorUtm.northing)}`
            : `Z:${mapZoom.toFixed(1)}`}
        </span>
        <span className="text-white/25" aria-hidden="true">·</span>
        <span>Pitch {Math.round(mapPitch)}°</span>
      </div>
    </div>
  );
}
