import { useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  FileCode2,
  Loader2,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Search,
  SlidersHorizontal,
  Upload,
} from 'lucide-react';
import { FORMAT_SUPPORT_MATRIX } from '../../contracts/schemas';
import { formatArea, formatDistance } from '../../lib/geospatial/crs';
import { getGeoForgeClient } from '../../services/geoforgeClient';
import { useGeoForgeStore } from '../../stores/useGeoForgeStore';
import type { ExportFormat, GeoSearchResult } from '../../types/geoforge';
import { MapEngine } from './MapEngine';

const DATA_CLASS_LABELS: Record<'observed' | 'derived' | 'estimated', { code: string; color: string }> = {
  observed: { code: 'OBS', color: 'text-[#70D6C4]' },
  derived: { code: 'DRV', color: 'text-[#93C5FD]' },
  estimated: { code: 'EST', color: 'text-[#D5A85B]' },
};

const SAMPLE_CAD_DXF = [
  '0', 'SECTION', '2', 'ENTITIES',
  '0', 'LWPOLYLINE', '8', 'BLDG_PROPOSED', '90', '4', '70', '1',
  '10', '-45', '20', '-30',
  '10', '25', '20', '-30',
  '10', '25', '20', '20',
  '10', '-45', '20', '20',
  '0', 'LWPOLYLINE', '8', 'SETBACK_LINE', '90', '4', '70', '1',
  '10', '-65', '20', '-50',
  '10', '45', '20', '-50',
  '10', '45', '20', '40',
  '10', '-65', '20', '40',
  '0', 'ENDSEC', '0', 'EOF',
].join('\n');

export function WorkspaceView() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<GeoSearchResult[]>([]);
  const [searching, setSearching] = useState(false);

  const [bufferRadius, setBufferRadius] = useState(75);
  const [bufferBusy, setBufferBusy] = useState(false);
  const [ingestMessage, setIngestMessage] = useState<string | null>(null);
  const [ingestError, setIngestError] = useState<string | null>(null);

  const activeProjectId = useGeoForgeStore((s) => s.activeProjectId);
  const projects = useGeoForgeStore((s) => s.projects);
  const leftPanelOpen = useGeoForgeStore((s) => s.leftPanelOpen);
  const rightPanelOpen = useGeoForgeStore((s) => s.rightPanelOpen);
  const setLeftPanelOpen = useGeoForgeStore((s) => s.setLeftPanelOpen);
  const setRightPanelOpen = useGeoForgeStore((s) => s.setRightPanelOpen);

  const preferences = useGeoForgeStore((s) => s.preferences);
  const mapCenter = useGeoForgeStore((s) => s.mapCenter);
  const flyTo = useGeoForgeStore((s) => s.flyTo);
  const terrainExaggeration = useGeoForgeStore((s) => s.terrainExaggeration);
  const setTerrainExaggeration = useGeoForgeStore((s) => s.setTerrainExaggeration);

  const boundary = useGeoForgeStore((s) => s.boundary);
  const boundaryValidation = useGeoForgeStore((s) => s.boundaryValidation);

  const layers = useGeoForgeStore((s) => s.layers);
  const toggleLayerVisibility = useGeoForgeStore((s) => s.toggleLayerVisibility);
  const setLayerOpacity = useGeoForgeStore((s) => s.setLayerOpacity);
  const moveLayer = useGeoForgeStore((s) => s.moveLayer);
  const addCustomLayer = useGeoForgeStore((s) => s.addCustomLayer);
  const add3DAsset = useGeoForgeStore((s) => s.add3DAsset);

  const exportFormat = useGeoForgeStore((s) => s.exportFormat);
  const exportDimension = useGeoForgeStore((s) => s.exportDimension);
  const exportUnits = useGeoForgeStore((s) => s.exportUnits);
  const exportOriginMode = useGeoForgeStore((s) => s.exportOriginMode);
  const contourIntervalM = useGeoForgeStore((s) => s.contourIntervalM);
  const setExportConfig = useGeoForgeStore((s) => s.setExportConfig);

  const jobs = useGeoForgeStore((s) => s.jobs);
  const activeExportSubmitting = useGeoForgeStore((s) => s.activeExportSubmitting);
  const startExportJob = useGeoForgeStore((s) => s.startExportJob);

  const activeProject = projects.find((p) => p.id === activeProjectId) ?? projects[0];
  const sortedLayers = [...layers].sort((a, b) => a.order - b.order);
  const latestJob = jobs[0];

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    setSearching(true);
    try {
      const client = getGeoForgeClient(preferences.apiMode);
      const results = await client.searchLocation(searchQuery, mapCenter);
      setSearchResults(results);
      if (results.length === 1 && results[0].source === 'coordinate-parser') {
        flyTo(results[0].lon, results[0].lat, 15.8);
      }
    } finally {
      setSearching(false);
    }
  };

  const handleRunBuffer = async () => {
    if (!boundary) return;
    setBufferBusy(true);
    setIngestError(null);
    try {
      const client = getGeoForgeClient(preferences.apiMode);
      const res = await client.runBufferAnalysis(activeProjectId, boundary, bufferRadius);
      addCustomLayer(res.layer);
      setIngestMessage(`Added ${res.layer.name}`);
    } catch (err) {
      setIngestError(err instanceof Error ? err.message : 'Buffer failed');
    } finally {
      setBufferBusy(false);
    }
  };

  const handleFileUpload = async (file: File) => {
    setIngestError(null);
    setIngestMessage(null);
    const lower = file.name.toLowerCase();
    const client = getGeoForgeClient(preferences.apiMode);
    const anchor = boundaryValidation.metrics?.centroid ?? mapCenter;

    try {
      if (lower.endsWith('.glb')) {
        const buffer = await file.arrayBuffer();
        const res = await client.ingestGlbFile({
          projectId: activeProjectId,
          fileName: file.name,
          buffer,
          lon: anchor[0],
          lat: anchor[1],
        });
        add3DAsset(res.asset);
        addCustomLayer(res.layer);
        setIngestMessage(`3D asset "${file.name}" placed at site centroid`);
      } else if (lower.endsWith('.dxf') || lower.endsWith('.geojson') || lower.endsWith('.json')) {
        const content = await file.text();
        const format = lower.endsWith('.dxf') ? 'dxf' : 'geojson';
        const res = await client.ingestVectorFile({
          projectId: activeProjectId,
          fileName: file.name,
          format,
          content,
          originLonLat: anchor,
        });
        addCustomLayer(res.layer);
        setIngestMessage(`Ingested ${res.layer.featureCount ?? 1} features from ${file.name}`);
      } else {
        setIngestError('Supported upload formats: .geojson, .dxf, or .glb');
      }
    } catch (err) {
      setIngestError(err instanceof Error ? err.message : 'File upload failed');
    }
  };

  const handleLoadSampleDxf = async () => {
    setIngestError(null);
    const client = getGeoForgeClient(preferences.apiMode);
    const anchor = boundaryValidation.metrics?.centroid ?? mapCenter;
    try {
      const res = await client.ingestVectorFile({
        projectId: activeProjectId,
        fileName: 'sample-site-plan.dxf',
        format: 'dxf',
        content: SAMPLE_CAD_DXF,
        originLonLat: anchor,
      });
      addCustomLayer(res.layer);
      setIngestMessage('Ingested sample-site-plan.dxf via MVT engine');
    } catch (err) {
      setIngestError(err instanceof Error ? err.message : 'Sample DXF load failed');
    }
  };

  const selectedFormatSpec =
    FORMAT_SUPPORT_MATRIX.find((f) => f.format === exportFormat) ?? FORMAT_SUPPORT_MATRIX[0];

  return (
    <div className="relative flex flex-1 min-h-0 overflow-hidden bg-[#101820]">
      {/* Left Engineering Panel: Search, Layers, Ingestion */}
      {leftPanelOpen ? (
        <aside className="w-[272px] shrink-0 bg-[#192B35] border-r border-white/10 flex flex-col min-h-0 z-20">
          <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-white/10">
            <div className="min-w-0">
              <p className="text-[11px] font-medium text-[#70D6C4] truncate">
                {activeProject?.regionLabel}
              </p>
              <h2 className="text-sm font-semibold text-[#E6EEF2] truncate">
                {activeProject?.name}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setLeftPanelOpen(false)}
              aria-label="Collapse left panel"
              className="p-1.5 text-[#9CB2BE] hover:text-white rounded hover:bg-white/5"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-4">
            {/* Location Search */}
            <section aria-label="Location search">
              <label
                htmlFor="geo-search-input"
                className="block text-xs font-medium text-[#B8CBD4] mb-1.5"
              >
                Location or Coordinates
              </label>
              <form onSubmit={handleSearch} className="flex gap-1.5">
                <input
                  id="geo-search-input"
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Guwahati or 26.1844, 91.7458"
                  className="flex-1 min-w-0 bg-[#101820] border border-white/12 rounded-md px-2.5 py-1.5 text-xs text-[#E6EEF2] placeholder-[#68808D] focus:outline-none focus:border-[#70D6C4]"
                />
                <button
                  type="submit"
                  aria-label="Search location"
                  className="px-2.5 py-1.5 rounded-md bg-[#25404F] text-[#70D6C4] hover:bg-[#2E5063] transition-colors shrink-0"
                >
                  {searching ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Search className="w-3.5 h-3.5" />
                  )}
                </button>
              </form>

              {searchResults.length > 0 && (
                <ul className="mt-2 bg-[#101820] border border-white/10 rounded-md divide-y divide-white/5 max-h-40 overflow-y-auto">
                  {searchResults.map((r) => (
                    <li key={r.id}>
                      <button
                        type="button"
                        onClick={() => {
                          flyTo(r.lon, r.lat, 15.8);
                          setSearchResults([]);
                        }}
                        className="w-full text-left px-2.5 py-1.5 hover:bg-[#192B35] transition-colors"
                      >
                        <div className="text-xs font-medium text-[#E6EEF2] truncate">{r.name}</div>
                        <div className="text-[11px] text-[#8DA5B2] font-mono truncate">
                          {r.subtitle}
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* Layer Manager */}
            <section aria-label="Layer manager" className="pt-2 border-t border-white/10">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-xs font-semibold text-[#E6EEF2]">
                  Spatial Layers ({sortedLayers.length})
                </h3>
                <span className="text-[11px] font-mono text-[#8DA5B2]">OBS · DRV · EST</span>
              </div>

              <div className="space-y-1.5">
                {sortedLayers.map((layer, index) => {
                  const badge = DATA_CLASS_LABELS[layer.provenance.dataClass];
                  return (
                    <div
                      key={layer.id}
                      className="bg-[#101820]/75 border border-white/8 rounded-md p-2 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-2 h-2 rounded-xs shrink-0"
                            style={{ backgroundColor: layer.color }}
                            aria-hidden="true"
                          />
                          <span className="text-xs font-medium text-[#E6EEF2] truncate">
                            {layer.name}
                          </span>
                        </div>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            disabled={index === 0}
                            onClick={() => moveLayer(layer.id, 'up')}
                            aria-label={`Move ${layer.name} up`}
                            className="p-1 text-[#8DA5B2] hover:text-white disabled:opacity-30"
                          >
                            <ArrowUp className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            disabled={index === sortedLayers.length - 1}
                            onClick={() => moveLayer(layer.id, 'down')}
                            aria-label={`Move ${layer.name} down`}
                            className="p-1 text-[#8DA5B2] hover:text-white disabled:opacity-30"
                          >
                            <ArrowDown className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleLayerVisibility(layer.id)}
                            aria-label={`Toggle ${layer.name} visibility`}
                            className={`p-1 rounded ${
                              layer.visible
                                ? 'text-[#70D6C4]'
                                : 'text-[#68808D] hover:text-[#B8CBD4]'
                            }`}
                          >
                            {layer.visible ? (
                              <Eye className="w-3.5 h-3.5" />
                            ) : (
                              <EyeOff className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 text-[11px] text-[#8DA5B2]">
                        <span className="font-mono">
                          <span className={badge.color}>{badge.code}</span>
                          <span aria-hidden="true"> · </span>
                          <span>{layer.provenance.licenseSpdx}</span>
                        </span>
                        <input
                          type="range"
                          min={0.1}
                          max={1}
                          step={0.05}
                          aria-label={`${layer.name} opacity`}
                          value={layer.opacity}
                          onChange={(e) => setLayerOpacity(layer.id, Number(e.target.value))}
                          className="w-16 accent-[#70D6C4]"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Vector / CAD / GLB Ingestion */}
            <section aria-label="Upload GIS or 3D assets" className="pt-2 border-t border-white/10">
              <h3 className="text-xs font-semibold text-[#E6EEF2] mb-1.5">
                Import GIS / CAD / 3D Asset
              </h3>
              <input
                ref={fileInputRef}
                type="file"
                accept=".geojson,.json,.dxf,.glb"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleFileUpload(file);
                  e.target.value = '';
                }}
              />
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex-1 flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-md bg-[#101820] border border-dashed border-white/20 hover:border-[#70D6C4] text-xs text-[#E6EEF2] transition-colors"
                >
                  <Upload className="w-3.5 h-3.5 text-[#70D6C4]" />
                  <span>.geojson / .dxf / .glb</span>
                </button>
                <button
                  type="button"
                  onClick={handleLoadSampleDxf}
                  title="Ingest sample CAD DXF footprint"
                  className="px-2.5 py-2 rounded-md bg-[#25404F] hover:bg-[#2E5063] text-xs text-[#70D6C4] transition-colors shrink-0"
                >
                  <FileCode2 className="w-3.5 h-3.5" />
                </button>
              </div>
              {ingestMessage && (
                <p className="mt-1.5 text-[11px] text-[#70D6C4]">{ingestMessage}</p>
              )}
              {ingestError && (
                <p className="mt-1.5 text-[11px] text-rose-400">{ingestError}</p>
              )}
            </section>
          </div>
        </aside>
      ) : (
        <button
          type="button"
          onClick={() => setLeftPanelOpen(true)}
          aria-label="Open layers panel"
          className="absolute top-3 left-3 z-20 p-2 rounded-md bg-[#192B35] border border-white/15 text-[#E6EEF2] hover:border-[#70D6C4] shadow-lg"
        >
          <PanelLeftOpen className="w-4 h-4" />
        </button>
      )}

      {/* Center Map Viewport */}
      <div className="flex-1 min-w-0 relative">
        <MapEngine />
      </div>

      {/* Right Properties & Export Configurator Panel */}
      {rightPanelOpen ? (
        <aside className="w-[300px] shrink-0 bg-[#192B35] border-l border-white/10 flex flex-col min-h-0 z-20">
          <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-white/10">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#70D6C4]" />
              <h2 className="text-sm font-semibold text-[#E6EEF2]">Properties & Export</h2>
            </div>
            <button
              type="button"
              onClick={() => setRightPanelOpen(false)}
              aria-label="Collapse right panel"
              className="p-1.5 text-[#9CB2BE] hover:text-white rounded hover:bg-white/5"
            >
              <PanelRightClose className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
            {/* Boundary Metrics */}
            <section aria-label="Selection boundary metrics">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-xs font-semibold text-[#E6EEF2]">Selection Boundary</h3>
                {boundaryValidation.valid ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-mono text-[#70D6C4]">
                    <CheckCircle2 className="w-3 h-3" />
                    <span>Valid</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[11px] font-mono text-[#D5A85B]">
                    <AlertTriangle className="w-3 h-3" />
                    <span>No AOI</span>
                  </span>
                )}
              </div>

              {boundaryValidation.metrics ? (
                <dl className="grid grid-cols-2 gap-x-3 gap-y-2 bg-[#101820]/80 border border-white/8 rounded-md p-2.5 text-xs">
                  <div>
                    <dt className="text-[11px] text-[#8DA5B2]">Area</dt>
                    <dd className="font-mono tabular-nums font-medium text-[#E6EEF2]">
                      {formatArea(boundaryValidation.metrics.areaSqMeters, preferences.units)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-[#8DA5B2]">Perimeter</dt>
                    <dd className="font-mono tabular-nums font-medium text-[#E6EEF2]">
                      {formatDistance(
                        boundaryValidation.metrics.perimeterMeters,
                        preferences.units,
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-[#8DA5B2]">Extent (W × H)</dt>
                    <dd className="font-mono tabular-nums text-[#E6EEF2]">
                      {Math.round(boundaryValidation.metrics.widthMeters)} ×{' '}
                      {Math.round(boundaryValidation.metrics.heightMeters)} m
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-[#8DA5B2]">Target UTM</dt>
                    <dd className="font-mono tabular-nums text-[#70D6C4]">
                      {boundaryValidation.metrics.suggestedEpsg}
                    </dd>
                  </div>
                </dl>
              ) : (
                <div className="bg-[#101820]/70 border border-white/8 rounded-md p-2.5 text-xs text-[#9CB2BE]">
                  Use Rect, Poly, or 500m Site in the map toolbar to define an export area.
                </div>
              )}

              {boundaryValidation.errors.length > 0 && boundary && (
                <p className="mt-1.5 text-[11px] text-rose-400">{boundaryValidation.errors[0]}</p>
              )}
            </section>

            {/* Geodesic Buffer Tool */}
            <section aria-label="Spatial buffer analysis" className="pt-2 border-t border-white/10">
              <div className="flex items-center justify-between mb-1.5">
                <h3 className="text-xs font-semibold text-[#E6EEF2]">Geodesic Buffer Analysis</h3>
                <span className="text-[11px] font-mono text-[#93C5FD]">DRV</span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={5}
                  max={2500}
                  step={5}
                  aria-label="Buffer radius in meters"
                  value={bufferRadius}
                  onChange={(e) => setBufferRadius(Number(e.target.value))}
                  className="w-20 bg-[#101820] border border-white/12 rounded-md px-2 py-1 text-xs font-mono tabular-nums text-[#E6EEF2]"
                />
                <span className="text-xs text-[#8DA5B2]">m</span>
                <button
                  type="button"
                  disabled={!boundary || bufferBusy}
                  onClick={handleRunBuffer}
                  className="flex-1 px-2.5 py-1.5 rounded-md bg-[#25404F] hover:bg-[#2E5063] disabled:opacity-40 text-xs font-medium text-[#E6EEF2] transition-colors whitespace-nowrap shrink-0"
                >
                  {bufferBusy ? 'Computing...' : 'Create Buffer'}
                </button>
              </div>
            </section>

            {/* Export Configurator */}
            <section aria-label="Export configuration" className="pt-2 border-t border-white/10 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-[#E6EEF2]">Export Deliverable</h3>
                <span className="text-[11px] font-mono text-[#70D6C4]">
                  {preferences.apiMode === 'demo' ? 'DEMO MODE' : 'LIVE ENGINE'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="export-format-select" className="block text-[11px] text-[#8DA5B2] mb-1">
                    Format
                  </label>
                  <select
                    id="export-format-select"
                    value={exportFormat}
                    onChange={(e) => setExportConfig({ exportFormat: e.target.value as ExportFormat })}
                    className="w-full bg-[#101820] border border-white/12 rounded-md px-2 py-1.5 text-xs font-mono text-[#E6EEF2]"
                  >
                    <optgroup label="Live Open Engines">
                      {FORMAT_SUPPORT_MATRIX.filter((f) => f.tier === 'live-open').map((f) => (
                        <option key={f.format} value={f.format}>
                          {f.format}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Phase 2 / Manifest">
                      {FORMAT_SUPPORT_MATRIX.filter((f) => f.tier !== 'live-open').map((f) => (
                        <option key={f.format} value={f.format}>
                          {f.format} (Manifest)
                        </option>
                      ))}
                    </optgroup>
                  </select>
                </div>

                <div>
                  <label htmlFor="export-dim-select" className="block text-[11px] text-[#8DA5B2] mb-1">
                    Dimension
                  </label>
                  <select
                    id="export-dim-select"
                    value={exportDimension}
                    onChange={(e) =>
                      setExportConfig({ exportDimension: e.target.value as '2D' | '3D' })
                    }
                    className="w-full bg-[#101820] border border-white/12 rounded-md px-2 py-1.5 text-xs font-mono text-[#E6EEF2]"
                  >
                    <option value="3D">3D Model</option>
                    <option value="2D">2D Plan</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="origin-mode-select" className="block text-[11px] text-[#8DA5B2] mb-1">
                    Origin Mode
                  </label>
                  <select
                    id="origin-mode-select"
                    value={exportOriginMode}
                    onChange={(e) =>
                      setExportConfig({
                        exportOriginMode: e.target.value as 'local_centroid' | 'georeferenced',
                      })
                    }
                    className="w-full bg-[#101820] border border-white/12 rounded-md px-2 py-1.5 text-xs text-[#E6EEF2]"
                  >
                    <option value="local_centroid">Local (0,0)</option>
                    <option value="georeferenced">True UTM</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="units-select" className="block text-[11px] text-[#8DA5B2] mb-1">
                    CAD Units
                  </label>
                  <select
                    id="units-select"
                    value={exportUnits}
                    onChange={(e) =>
                      setExportConfig({
                        exportUnits: e.target.value as 'meters' | 'millimeters' | 'feet',
                      })
                    }
                    className="w-full bg-[#101820] border border-white/12 rounded-md px-2 py-1.5 text-xs text-[#E6EEF2]"
                  >
                    <option value="meters">Meters</option>
                    <option value="millimeters">Millimeters</option>
                    <option value="feet">Feet</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="contour-select" className="block text-[11px] text-[#8DA5B2] mb-1">
                    Contour Step
                  </label>
                  <select
                    id="contour-select"
                    value={contourIntervalM}
                    onChange={(e) =>
                      setExportConfig({
                        contourIntervalM: Number(e.target.value) as 0.5 | 1 | 2 | 5 | 10,
                      })
                    }
                    className="w-full bg-[#101820] border border-white/12 rounded-md px-2 py-1.5 text-xs font-mono text-[#E6EEF2]"
                  >
                    <option value={0.5}>0.5 m</option>
                    <option value={1}>1.0 m</option>
                    <option value={2}>2.0 m</option>
                    <option value={5}>5.0 m</option>
                    <option value={10}>10.0 m</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="terrain-exag-range" className="block text-[11px] text-[#8DA5B2] mb-1">
                    Terrain Relief ({terrainExaggeration.toFixed(1)}×)
                  </label>
                  <input
                    id="terrain-exag-range"
                    type="range"
                    min={0.5}
                    max={2.5}
                    step={0.1}
                    value={terrainExaggeration}
                    onChange={(e) => setTerrainExaggeration(Number(e.target.value))}
                    className="w-full mt-2 accent-[#D5A85B]"
                  />
                </div>
              </div>

              <p className="text-[11px] text-[#9CB2BE] leading-relaxed">
                {selectedFormatSpec.notes}
              </p>

              <button
                type="button"
                disabled={!boundaryValidation.valid || activeExportSubmitting}
                onClick={() => void startExportJob()}
                className="w-full py-2.5 px-4 rounded-md bg-[#70D6C4] hover:bg-[#82E0CF] disabled:opacity-40 text-[#101820] font-semibold text-xs transition-colors flex items-center justify-center gap-2 whitespace-nowrap"
              >
                {activeExportSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Starting Export...</span>
                  </>
                ) : (
                  <span>Generate {exportFormat} Export</span>
                )}
              </button>

              {/* Inline Latest Export Job Card */}
              {latestJob && (
                <div className="bg-[#101820] border border-white/10 rounded-md p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-mono font-medium text-[#E6EEF2]">
                      {latestJob.format} · {latestJob.targetCrs}
                    </span>
                    <span
                      className={`text-[11px] font-mono ${
                        latestJob.status === 'completed'
                          ? 'text-[#70D6C4]'
                          : latestJob.status === 'failed'
                            ? 'text-rose-400'
                            : 'text-[#D5A85B]'
                      }`}
                    >
                      {latestJob.progress}%
                    </span>
                  </div>
                  <div className="w-full h-1.5 bg-[#192B35] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#70D6C4] transition-all duration-200"
                      style={{ width: `${latestJob.progress}%` }}
                    />
                  </div>
                  <p className="text-[11px] text-[#9CB2BE] truncate">{latestJob.currentStep}</p>
                  {latestJob.status === 'completed' && latestJob.downloadUrl && (
                    <a
                      href={latestJob.downloadUrl}
                      download={latestJob.fileName}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-[#70D6C4] hover:underline pt-0.5"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download {latestJob.fileName}</span>
                    </a>
                  )}
                </div>
              )}
            </section>
          </div>
        </aside>
      ) : (
        <button
          type="button"
          onClick={() => setRightPanelOpen(true)}
          aria-label="Open export properties panel"
          className="absolute top-3 right-14 z-20 p-2 rounded-md bg-[#192B35] border border-white/15 text-[#E6EEF2] hover:border-[#70D6C4] shadow-lg"
        >
          <PanelRightOpen className="w-4 h-4" />
        </button>
      )}
    </div>
  );
}
