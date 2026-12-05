import { useState } from 'react';
import { FolderOpen, MapPin, Plus, Trash2 } from 'lucide-react';
import { createPresetSiteBoundary, validateAndMeasureBoundary } from '../../lib/geospatial/boundary';
import { formatArea } from '../../lib/geospatial/crs';
import { useGeoForgeStore } from '../../stores/useGeoForgeStore';

export function ProjectsView() {
  const projects = useGeoForgeStore((s) => s.projects);
  const activeProjectId = useGeoForgeStore((s) => s.activeProjectId);
  const preferences = useGeoForgeStore((s) => s.preferences);
  const selectProject = useGeoForgeStore((s) => s.selectProject);
  const createProject = useGeoForgeStore((s) => s.createProject);
  const deleteProject = useGeoForgeStore((s) => s.deleteProject);

  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [regionLabel, setRegionLabel] = useState('');
  const [description, setDescription] = useState('');
  const [lat, setLat] = useState('26.1844');
  const [lon, setLon] = useState('91.7458');
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const latNum = Number(lat);
    const lonNum = Number(lon);
    if (!name.trim() || name.trim().length < 2) {
      setError('Project name must be at least 2 characters.');
      return;
    }
    if (!Number.isFinite(latNum) || !Number.isFinite(lonNum) || Math.abs(latNum) > 90 || Math.abs(lonNum) > 180) {
      setError('Enter valid WGS84 latitude (-90..90) and longitude (-180..180).');
      return;
    }

    setCreating(true);
    try {
      const boundary = createPresetSiteBoundary(lonNum, latNum, 500, 420);
      await createProject({
        name: name.trim(),
        regionLabel: regionLabel.trim() || 'Custom Site',
        description: description.trim(),
        defaultCenter: [lonNum, latNum],
        // @ts-expect-error boundary forwarded to server/client
        boundary,
      });
      setName('');
      setRegionLabel('');
      setDescription('');
      setShowForm(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create project.');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto bg-[#101820] p-6 md:p-8">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-5">
          <div>
            <h1 className="font-display text-2xl font-semibold text-[#E6EEF2] text-balance">
              Spatial Engineering Projects
            </h1>
            <p className="mt-1 text-sm text-[#9CB2BE]">
              Manage regional sites, CRS projections, and persistent export boundaries.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowForm((s) => !s)}
            className="px-4 py-2 rounded-md bg-[#70D6C4] hover:bg-[#82E0CF] text-[#101820] text-xs font-semibold flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>{showForm ? 'Cancel' : 'New Project'}</span>
          </button>
        </div>

        {showForm && (
          <form
            onSubmit={handleCreate}
            className="bg-[#192B35] border border-white/12 rounded-lg p-5 space-y-4"
          >
            <h2 className="text-sm font-semibold text-[#E6EEF2]">Create Geospatial Project</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label htmlFor="proj-name" className="block text-xs text-[#B8CBD4] mb-1">
                  Project Name
                </label>
                <input
                  id="proj-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Brahmaputra Bridge Approach"
                  className="w-full bg-[#101820] border border-white/12 rounded-md px-3 py-2 text-xs text-[#E6EEF2]"
                />
              </div>
              <div>
                <label htmlFor="proj-region" className="block text-xs text-[#B8CBD4] mb-1">
                  Region / City
                </label>
                <input
                  id="proj-region"
                  type="text"
                  value={regionLabel}
                  onChange={(e) => setRegionLabel(e.target.value)}
                  placeholder="e.g. Guwahati, Assam"
                  className="w-full bg-[#101820] border border-white/12 rounded-md px-3 py-2 text-xs text-[#E6EEF2]"
                />
              </div>
              <div>
                <label htmlFor="proj-lat" className="block text-xs text-[#B8CBD4] mb-1">
                  Center Latitude (WGS84)
                </label>
                <input
                  id="proj-lat"
                  type="text"
                  value={lat}
                  onChange={(e) => setLat(e.target.value)}
                  className="w-full bg-[#101820] border border-white/12 rounded-md px-3 py-2 text-xs font-mono text-[#E6EEF2]"
                />
              </div>
              <div>
                <label htmlFor="proj-lon" className="block text-xs text-[#B8CBD4] mb-1">
                  Center Longitude (WGS84)
                </label>
                <input
                  id="proj-lon"
                  type="text"
                  value={lon}
                  onChange={(e) => setLon(e.target.value)}
                  className="w-full bg-[#101820] border border-white/12 rounded-md px-3 py-2 text-xs font-mono text-[#E6EEF2]"
                />
              </div>
            </div>
            <div>
              <label htmlFor="proj-desc" className="block text-xs text-[#B8CBD4] mb-1">
                Engineering Notes
              </label>
              <input
                id="proj-desc"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Terrain, drainage, or CAD deliverable notes"
                className="w-full bg-[#101820] border border-white/12 rounded-md px-3 py-2 text-xs text-[#E6EEF2]"
              />
            </div>
            {error && <p className="text-xs text-rose-400">{error}</p>}
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={creating}
                className="px-4 py-2 rounded-md bg-[#70D6C4] hover:bg-[#82E0CF] text-[#101820] text-xs font-semibold"
              >
                {creating ? 'Creating...' : 'Create & Open Workspace'}
              </button>
            </div>
          </form>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {projects.map((proj) => {
            const isActive = proj.id === activeProjectId;
            const metrics = proj.boundary
              ? validateAndMeasureBoundary(proj.boundary).metrics
              : null;
            return (
              <article
                key={proj.id}
                className={`bg-[#192B35] border rounded-lg p-4 flex flex-col justify-between gap-4 transition-colors ${
                  isActive ? 'border-[#70D6C4]' : 'border-white/10 hover:border-white/25'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <h2 className="text-sm font-semibold text-[#E6EEF2] leading-snug">
                      {proj.name}
                    </h2>
                    {projects.length > 1 && (
                      <button
                        type="button"
                        onClick={() => void deleteProject(proj.id)}
                        aria-label={`Delete project ${proj.name}`}
                        className="p-1 text-[#8DA5B2] hover:text-rose-400 rounded shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 text-xs text-[#9CB2BE]">
                    <MapPin className="w-3.5 h-3.5 text-[#70D6C4] shrink-0" />
                    <span className="truncate">{proj.regionLabel}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-[#70D6C4]">{proj.targetEpsg}</span>
                  </div>

                  <p className="text-xs text-[#B8CBD4] line-clamp-2">{proj.description}</p>
                </div>

                <div className="pt-3 border-t border-white/10 flex items-center justify-between gap-2">
                  <div className="text-[11px] font-mono tabular-nums text-[#8DA5B2]">
                    {metrics
                      ? `${formatArea(metrics.areaSqMeters, preferences.units)} · ${proj.defaultCenter[1].toFixed(3)}, ${proj.defaultCenter[0].toFixed(3)}`
                      : `${proj.defaultCenter[1].toFixed(4)}, ${proj.defaultCenter[0].toFixed(4)}`}
                  </div>
                  <button
                    type="button"
                    onClick={() => void selectProject(proj.id)}
                    className={`px-3 py-1.5 rounded text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                      isActive
                        ? 'bg-[#25404F] text-[#70D6C4]'
                        : 'bg-[#70D6C4] text-[#101820] hover:bg-[#82E0CF]'
                    }`}
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    <span>{isActive ? 'Active' : 'Open'}</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </div>
  );
}
