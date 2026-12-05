import { Settings } from 'lucide-react';
import { useGeoForgeStore } from '../../stores/useGeoForgeStore';
import type { WorkspaceTab } from '../../types/geoforge';

const NAV_ITEMS: { id: WorkspaceTab; label: string }[] = [
  { id: 'workspace', label: 'Map Workspace' },
  { id: 'viewer-3d', label: '3D Inspector' },
  { id: 'projects', label: 'Projects' },
  { id: 'datasets', label: 'Datasets' },
  { id: 'exports', label: 'Exports' },
];

export function TopBar() {
  const activeTab = useGeoForgeStore((s) => s.activeTab);
  const setActiveTab = useGeoForgeStore((s) => s.setActiveTab);

  return (
    <header className="h-13 shrink-0 bg-[#101820] border-b border-white/10 px-4 md:px-6 flex items-center justify-between gap-8 z-30">
      {/* Zone 1: Single-element Brand wordmark */}
      <a
        href="#workspace"
        onClick={(e) => {
          e.preventDefault();
          setActiveTab('workspace');
        }}
        className="font-display text-base font-bold tracking-tight text-[#E6EEF2] whitespace-nowrap shrink-0 hover:text-[#70D6C4] transition-colors"
      >
        GeoForge Studio
      </a>

      {/* Zone 2: Concise single-line navigation links */}
      <nav aria-label="Primary workspace navigation" className="hidden md:flex items-center gap-6">
        {NAV_ITEMS.map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`text-sm font-medium whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
                active
                  ? 'text-[#70D6C4] border-[#70D6C4]'
                  : 'text-[#B8CBD4] border-transparent hover:text-white'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>

      {/* Zone 3: Single primary action + mobile compact nav */}
      <div className="flex items-center gap-2 shrink-0">
        <select
          aria-label="Mobile view navigation"
          value={activeTab}
          onChange={(e) => setActiveTab(e.target.value as WorkspaceTab)}
          className="md:hidden bg-[#192B35] text-xs text-[#E6EEF2] border border-white/15 rounded px-2 py-1.5"
        >
          {NAV_ITEMS.map((i) => (
            <option key={i.id} value={i.id}>
              {i.label}
            </option>
          ))}
          <option value="settings">Settings</option>
        </select>

        <button
          type="button"
          onClick={() => setActiveTab('settings')}
          aria-label="Workspace settings"
          className={`hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            activeTab === 'settings'
              ? 'bg-[#70D6C4] text-[#101820]'
              : 'bg-[#192B35] text-[#E6EEF2] hover:bg-[#233B49] border border-white/10'
          }`}
        >
          <Settings className="w-3.5 h-3.5" />
          <span>Settings</span>
        </button>
      </div>
    </header>
  );
}
