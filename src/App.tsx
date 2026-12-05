import { useEffect } from 'react';
import { TopBar } from './components/shell/TopBar';
import { WorkspaceView } from './components/map/WorkspaceView';
import { Scene3DInspector } from './components/viewer3d/Scene3DInspector';
import { ProjectsView } from './components/views/ProjectsView';
import { DatasetsView } from './components/views/DatasetsView';
import { ExportsView } from './components/views/ExportsView';
import { SettingsView } from './components/views/SettingsView';
import { useGeoForgeStore } from './stores/useGeoForgeStore';

export default function App() {
  const activeTab = useGeoForgeStore((s) => s.activeTab);
  const loadInitialData = useGeoForgeStore((s) => s.loadInitialData);

  useEffect(() => {
    void loadInitialData();
  }, [loadInitialData]);

  return (
    <div className="h-screen w-screen flex flex-col bg-[#101820] text-[#E6EEF2] overflow-hidden">
      <TopBar />
      <main className="flex-1 flex flex-col min-h-0 overflow-hidden">
        {activeTab === 'workspace' && <WorkspaceView />}
        {activeTab === 'viewer-3d' && <Scene3DInspector />}
        {activeTab === 'projects' && <ProjectsView />}
        {activeTab === 'datasets' && <DatasetsView />}
        {activeTab === 'exports' && <ExportsView />}
        {activeTab === 'settings' && <SettingsView />}
      </main>
    </div>
  );
}
