import { useGeoForgeStore } from '../../stores/useGeoForgeStore';

export function SettingsView() {
  const preferences = useGeoForgeStore((s) => s.preferences);
  const updatePreferences = useGeoForgeStore((s) => s.updatePreferences);

  return (
    <div className="flex-1 overflow-y-auto bg-[#101820] p-6 md:p-8">
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="border-b border-white/10 pb-5">
          <h1 className="font-display text-2xl font-semibold text-[#E6EEF2]">
            Workspace Settings
          </h1>
          <p className="mt-1 text-sm text-[#9CB2BE]">
            Configure measurement units, coordinate origin defaults, and API execution adapter.
          </p>
        </div>

        <div className="bg-[#192B35] border border-white/10 rounded-lg divide-y divide-white/10">
          <div className="p-4 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-medium text-[#E6EEF2]">Measurement Unit System</h2>
              <p className="text-xs text-[#8DA5B2]">
                Applies to area, perimeter, and site extent readouts.
              </p>
            </div>
            <div className="flex items-center gap-1 bg-[#101820] p-1 rounded-md">
              {(['metric', 'imperial'] as const).map((u) => (
                <button
                  key={u}
                  type="button"
                  onClick={() => updatePreferences({ units: u })}
                  className={`px-3 py-1.5 rounded text-xs font-medium capitalize ${
                    preferences.units === u
                      ? 'bg-[#70D6C4] text-[#101820]'
                      : 'text-[#B8CBD4] hover:text-white'
                  }`}
                >
                  {u}
                </button>
              ))}
            </div>
          </div>

          <div className="p-4 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-medium text-[#E6EEF2]">Default Export Coordinate Origin</h2>
              <p className="text-xs text-[#8DA5B2]">
                Local Centroid (0,0) avoids 32-bit float jitter in Blender, Three.js, and SketchUp.
              </p>
            </div>
            <div className="flex items-center gap-1 bg-[#101820] p-1 rounded-md">
              <button
                type="button"
                onClick={() => updatePreferences({ defaultOriginMode: 'local_centroid' })}
                className={`px-3 py-1.5 rounded text-xs font-medium ${
                  preferences.defaultOriginMode === 'local_centroid'
                    ? 'bg-[#70D6C4] text-[#101820]'
                    : 'text-[#B8CBD4] hover:text-white'
                }`}
              >
                Local (0,0)
              </button>
              <button
                type="button"
                onClick={() => updatePreferences({ defaultOriginMode: 'georeferenced' })}
                className={`px-3 py-1.5 rounded text-xs font-medium ${
                  preferences.defaultOriginMode === 'georeferenced'
                    ? 'bg-[#70D6C4] text-[#101820]'
                    : 'text-[#B8CBD4] hover:text-white'
                }`}
              >
                True UTM
              </button>
            </div>
          </div>

          <div className="p-4 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-medium text-[#E6EEF2]">API Adapter Mode</h2>
              <p className="text-xs text-[#8DA5B2]">
                Switch seamlessly between the live Express/MVT geometry backend and client-only Demo Simulator.
              </p>
            </div>
            <div className="flex items-center gap-1 bg-[#101820] p-1 rounded-md">
              <button
                type="button"
                onClick={() => updatePreferences({ apiMode: 'live' })}
                className={`px-3 py-1.5 rounded text-xs font-medium ${
                  preferences.apiMode === 'live'
                    ? 'bg-[#70D6C4] text-[#101820]'
                    : 'text-[#B8CBD4] hover:text-white'
                }`}
              >
                Live Local Engine
              </button>
              <button
                type="button"
                onClick={() => updatePreferences({ apiMode: 'demo' })}
                className={`px-3 py-1.5 rounded text-xs font-medium ${
                  preferences.apiMode === 'demo'
                    ? 'bg-[#D5A85B] text-[#101820]'
                    : 'text-[#B8CBD4] hover:text-white'
                }`}
              >
                Demo Simulator
              </button>
            </div>
          </div>
        </div>

        <div className="bg-[#192B35] border border-white/10 rounded-lg p-4 space-y-2 text-xs text-[#9CB2BE]">
          <h2 className="text-sm font-semibold text-[#E6EEF2]">Open Geospatial Attribution</h2>
          <p>
            Basemaps & Road/Building Vectors: © OpenFreeMap · © OpenMapTiles · © OpenStreetMap contributors (ODbL-1.0).
          </p>
          <p>
            Terrain Elevation Tiles: AWS Open Data / Mapzen Terrarium / Copernicus DEM GLO-30 (CC-BY-4.0).
          </p>
        </div>
      </div>
    </div>
  );
}
