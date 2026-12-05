import { useState } from 'react';
import { Search } from 'lucide-react';
import { useGeoForgeStore } from '../../stores/useGeoForgeStore';
import type { DataClass } from '../../types/geoforge';

export function DatasetsView() {
  const datasets = useGeoForgeStore((s) => s.datasets);
  const [filterClass, setFilterClass] = useState<'all' | DataClass>('all');
  const [query, setQuery] = useState('');

  const filtered = datasets.filter((ds) => {
    if (filterClass !== 'all' && ds.dataClass !== filterClass) return false;
    if (query.trim()) {
      const q = query.toLowerCase();
      return (
        ds.name.toLowerCase().includes(q) ||
        ds.provider.toLowerCase().includes(q) ||
        ds.category.toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div className="flex-1 overflow-y-auto bg-[#101820] p-6 md:p-8">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="border-b border-white/10 pb-5">
          <h1 className="font-display text-2xl font-semibold text-[#E6EEF2] text-balance">
            Geospatial Dataset & Provenance Catalogue
          </h1>
          <p className="mt-1 text-sm text-[#9CB2BE]">
            GeoForge separates Observed measurements (OBS), Derived computations (DRV), and Estimated features (EST).
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 bg-[#192B35] p-1 rounded-md border border-white/10">
            {(['all', 'observed', 'derived', 'estimated'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setFilterClass(tab)}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors capitalize whitespace-nowrap shrink-0 ${
                  filterClass === tab
                    ? 'bg-[#70D6C4] text-[#101820]'
                    : 'text-[#B8CBD4] hover:text-white'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-[#8DA5B2] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter datasets or providers..."
              aria-label="Filter datasets"
              className="w-full bg-[#192B35] border border-white/12 rounded-md pl-8 pr-3 py-1.5 text-xs text-[#E6EEF2] placeholder-[#68808D]"
            />
          </div>
        </div>

        <div className="bg-[#192B35] border border-white/10 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-white/10 text-[#8DA5B2] bg-[#101820]/60">
                  <th className="py-3 px-4 font-medium">Dataset</th>
                  <th className="py-3 px-4 font-medium">Class</th>
                  <th className="py-3 px-4 font-medium">Coverage & Resolution</th>
                  <th className="py-3 px-4 font-medium">License (SPDX)</th>
                  <th className="py-3 px-4 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/8">
                {filtered.map((ds) => (
                  <tr key={ds.id} className="hover:bg-white/[0.02]">
                    <td className="py-3.5 px-4 align-top max-w-xs">
                      <div className="font-semibold text-[#E6EEF2]">{ds.name}</div>
                      <div className="text-[11px] text-[#8DA5B2] mt-0.5">
                        {ds.provider} · {ds.category}
                      </div>
                      <p className="text-[11px] text-[#B8CBD4] mt-1">{ds.notes}</p>
                    </td>
                    <td className="py-3.5 px-4 align-top font-mono">
                      <span
                        className={
                          ds.dataClass === 'observed'
                            ? 'text-[#70D6C4]'
                            : ds.dataClass === 'derived'
                              ? 'text-[#93C5FD]'
                              : 'text-[#D5A85B]'
                        }
                      >
                        {ds.dataClass === 'observed'
                          ? 'OBS'
                          : ds.dataClass === 'derived'
                            ? 'DRV'
                            : 'EST'}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 align-top">
                      <div className="text-[#E6EEF2]">{ds.coverage}</div>
                      <div className="text-[11px] text-[#8DA5B2] font-mono mt-0.5">
                        {ds.resolution}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 align-top font-mono text-[#B8CBD4]">
                      {ds.licenseSpdx}
                    </td>
                    <td className="py-3.5 px-4 align-top font-mono text-[11px]">
                      <span
                        className={
                          ds.availability === 'ready'
                            ? 'text-[#70D6C4]'
                            : ds.availability === 'regional-adapter'
                              ? 'text-[#D5A85B]'
                              : 'text-[#8DA5B2]'
                        }
                      >
                        {ds.availability === 'ready'
                          ? 'Integrated'
                          : ds.availability === 'regional-adapter'
                            ? 'Regional WFS'
                            : 'Phase 2'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
