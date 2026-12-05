import { Download, Play, XCircle } from 'lucide-react';
import { FORMAT_SUPPORT_MATRIX } from '../../contracts/schemas';
import { useGeoForgeStore } from '../../stores/useGeoForgeStore';

export function ExportsView() {
  const jobs = useGeoForgeStore((s) => s.jobs);
  const boundaryValidation = useGeoForgeStore((s) => s.boundaryValidation);
  const startExportJob = useGeoForgeStore((s) => s.startExportJob);
  const cancelJob = useGeoForgeStore((s) => s.cancelJob);
  const setActiveTab = useGeoForgeStore((s) => s.setActiveTab);

  return (
    <div className="flex-1 overflow-y-auto bg-[#101820] p-6 md:p-8">
      <div className="max-w-5xl mx-auto space-y-8">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-5">
          <div>
            <h1 className="font-display text-2xl font-semibold text-[#E6EEF2] text-balance">
              Export Center & Format Readiness
            </h1>
            <p className="mt-1 text-sm text-[#9CB2BE]">
              Real-time SSE export queue and honest CAD/BIM format implementation status.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('workspace')}
              className="px-3.5 py-2 rounded-md bg-[#192B35] border border-white/12 text-xs font-medium text-[#E6EEF2] hover:border-[#70D6C4] whitespace-nowrap"
            >
              Adjust Boundary
            </button>
            <button
              type="button"
              disabled={!boundaryValidation.valid}
              onClick={() => void startExportJob()}
              className="px-4 py-2 rounded-md bg-[#70D6C4] hover:bg-[#82E0CF] disabled:opacity-40 text-[#101820] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Run Active Export</span>
            </button>
          </div>
        </div>

        {/* Job History */}
        <section aria-label="Export jobs" className="space-y-3">
          <h2 className="text-sm font-semibold text-[#E6EEF2]">Recent Export Jobs ({jobs.length})</h2>
          {jobs.length === 0 ? (
            <div className="bg-[#192B35] border border-white/10 rounded-lg p-6 text-center space-y-2">
              <p className="text-sm text-[#B8CBD4]">No export jobs run in this session yet.</p>
              <p className="text-xs text-[#8DA5B2]">
                Select a site boundary in Map Workspace and click Generate Export to synthesize DXF, OBJ, STL, GLB, SVG, or GeoJSON.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {jobs.map((job) => (
                <article
                  key={job.id}
                  className="bg-[#192B35] border border-white/10 rounded-lg p-4 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold text-[#E6EEF2]">
                        {job.projectName} · {job.format} ({job.dimension})
                      </div>
                      <div className="text-xs font-mono text-[#8DA5B2] tabular-nums">
                        {job.targetCrs} · {job.originMode} ·{' '}
                        {job.isSimulated ? 'Prototype Manifest' : 'Live Open Engine'}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <span
                        className={`text-xs font-mono tabular-nums ${
                          job.status === 'completed'
                            ? 'text-[#70D6C4]'
                            : job.status === 'failed'
                              ? 'text-rose-400'
                              : 'text-[#D5A85B]'
                        }`}
                      >
                        {job.status.toUpperCase()} ({job.progress}%)
                      </span>

                      {job.status !== 'completed' &&
                        job.status !== 'failed' &&
                        job.status !== 'cancelled' && (
                          <button
                            type="button"
                            onClick={() => void cancelJob(job.id)}
                            aria-label={`Cancel job ${job.id}`}
                            className="p-1 text-[#8DA5B2] hover:text-rose-400"
                          >
                            <XCircle className="w-4 h-4" />
                          </button>
                        )}

                      {job.status === 'completed' && job.downloadUrl && (
                        <a
                          href={job.downloadUrl}
                          download={job.fileName}
                          className="px-3 py-1.5 rounded bg-[#70D6C4] text-[#101820] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>
                            Download{' '}
                            {job.fileSizeBytes
                              ? `(${(job.fileSizeBytes / 1024).toFixed(1)} KB)`
                              : ''}
                          </span>
                        </a>
                      )}
                    </div>
                  </div>

                  <div className="w-full h-1.5 bg-[#101820] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#70D6C4] transition-all duration-200"
                      style={{ width: `${job.progress}%` }}
                    />
                  </div>

                  {job.warnings.length > 0 && (
                    <p className="text-xs text-[#D5A85B]">{job.warnings.join(' ')}</p>
                  )}
                </article>
              ))}
            </div>
          )}
        </section>

        {/* Format Readiness Matrix */}
        <section aria-label="Format readiness matrix" className="space-y-3">
          <h2 className="text-sm font-semibold text-[#E6EEF2]">CAD / BIM / 3D Format Readiness Matrix</h2>
          <div className="bg-[#192B35] border border-white/10 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-white/10 text-[#8DA5B2] bg-[#101820]/60">
                    <th className="py-2.5 px-4 font-medium">Format</th>
                    <th className="py-2.5 px-4 font-medium">Synthesis Engine</th>
                    <th className="py-2.5 px-4 font-medium">Status</th>
                    <th className="py-2.5 px-4 font-medium">Engineering Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/8">
                  {FORMAT_SUPPORT_MATRIX.map((item) => (
                    <tr key={item.format}>
                      <td className="py-3 px-4 font-mono font-semibold text-[#E6EEF2] whitespace-nowrap">
                        {item.format} ({item.dimensions.join('/')})
                      </td>
                      <td className="py-3 px-4 text-[#B8CBD4] whitespace-nowrap">
                        {item.engineName}
                      </td>
                      <td className="py-3 px-4 font-mono whitespace-nowrap">
                        <span
                          className={
                            item.tier === 'live-open'
                              ? 'text-[#70D6C4]'
                              : item.tier === 'phase2-bim'
                                ? 'text-[#93C5FD]'
                                : 'text-[#D5A85B]'
                          }
                        >
                          {item.tier === 'live-open'
                            ? 'Live Native'
                            : item.tier === 'phase2-bim'
                              ? 'Phase 2 Worker'
                              : 'Commercial SDK'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-[#9CB2BE]">{item.notes}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
