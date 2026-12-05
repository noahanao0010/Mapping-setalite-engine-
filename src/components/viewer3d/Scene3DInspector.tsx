import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { ChevronDown, ChevronUp, Eye, Layers, Mountain, RefreshCw } from 'lucide-react';
import { useGeoForgeStore } from '../../stores/useGeoForgeStore';
import { buildDeterministicSiteContext } from '../../data/seedProjects';
import { projectToLocalMeters } from '../../lib/geospatial/crs';
import {
  buildTerrainGrid,
  extractContours,
  groundBuildingsToTerrain,
  sampleGridElevation,
} from '../../lib/geospatial/terrainSynthesis';

type CameraPreset = 'isometric' | 'top' | 'street';

function createMetricGridTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#0f171f';
  ctx.fillRect(0, 0, 512, 512);

  // Minor grid
  ctx.strokeStyle = 'rgba(112, 214, 196, 0.12)';
  ctx.lineWidth = 1;
  const step = 64;
  for (let i = 0; i <= 512; i += step) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 512);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(512, i);
    ctx.stroke();
  }

  // Major border
  ctx.strokeStyle = 'rgba(112, 214, 196, 0.32)';
  ctx.lineWidth = 2;
  ctx.strokeRect(0, 0, 512, 512);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(16, 16);
  return tex;
}

export function Scene3DInspector() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const requestRenderRef = useRef<() => void>(() => {});
  const cameraPresetTargetRef = useRef<{
    pos: THREE.Vector3;
    target: THREE.Vector3;
    active: boolean;
  }>({
    pos: new THREE.Vector3(240, 190, 260),
    target: new THREE.Vector3(0, 12, 0),
    active: false,
  });

  const [wireframe, setWireframe] = useState(false);
  const [showContours, setShowContours] = useState(true);
  const [showTrees, setShowTrees] = useState(true);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [localExaggeration, setLocalExaggeration] = useState(1.3);
  const [contextError, setContextError] = useState(false);

  const activeProjectId = useGeoForgeStore((s) => s.activeProjectId);
  const projects = useGeoForgeStore((s) => s.projects);
  const boundary = useGeoForgeStore((s) => s.boundary);
  const boundaryValidation = useGeoForgeStore((s) => s.boundaryValidation);
  const mapCenter = useGeoForgeStore((s) => s.mapCenter);
  const siteContext = useGeoForgeStore((s) => s.siteContext);
  const loadingSiteContext = useGeoForgeStore((s) => s.loadingSiteContext);
  const refreshSiteContext = useGeoForgeStore((s) => s.refreshSiteContext);
  const contourIntervalM = useGeoForgeStore((s) => s.contourIntervalM);

  const activeProject = projects.find((p) => p.id === activeProjectId) ?? projects[0];
  const activeBoundary = boundary ?? activeProject?.boundary;

  // Fetch live/fallback site context when entering 3D Inspector if not loaded
  useEffect(() => {
    if (!siteContext && !loadingSiteContext) {
      void refreshSiteContext().catch(() => setContextError(true));
    }
  }, [siteContext, loadingSiteContext, refreshSiteContext]);

  const effectiveSite =
    siteContext ??
    buildDeterministicSiteContext(
      activeProjectId,
      boundaryValidation.metrics?.centroid[0] ?? mapCenter[0],
      boundaryValidation.metrics?.centroid[1] ?? mapCenter[1],
    );

  // Refs for runtime Three.js state updates without recreating WebGLRenderer
  const sceneObjectsRef = useRef<{
    terrainMesh: THREE.Mesh | null;
    terrainMat: THREE.MeshStandardMaterial | null;
    contourGroup: THREE.Group | null;
    treeGroup: THREE.Group | null;
    siteGroup: THREE.Group | null;
  }>({
    terrainMesh: null,
    terrainMat: null,
    contourGroup: null,
    treeGroup: null,
    siteGroup: null,
  });

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    // Software WebGL detection per threejs skill
    const isSoftwareGl = (() => {
      const probe = document.createElement('canvas').getContext('webgl2');
      if (!probe) return true;
      const ext = probe.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : probe.RENDERER;
      const gpu = String(probe.getParameter(param));
      probe.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    const width = Math.max(320, container.clientWidth);
    const height = Math.max(240, container.clientHeight);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setSize(width, height);
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x101820);
    scene.fog = new THREE.FogExp2(0x101820, 0.0011);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    scene.environment = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(45, width / height, 1, 4500);
    camera.position.set(240, 190, 260);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.maxPolarAngle = Math.PI / 2 - 0.04;
    controls.minDistance = 40;
    controls.maxDistance = 1400;
    controls.target.set(0, 12, 0);

    // Warm key light + cool HemisphereLight fill
    const keyLight = new THREE.DirectionalLight(0xfff1d6, 2.2);
    keyLight.position.set(180, 260, 140);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      const d = 320;
      keyLight.shadow.camera.left = -d;
      keyLight.shadow.camera.right = d;
      keyLight.shadow.camera.top = d;
      keyLight.shadow.camera.bottom = -d;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
    }
    scene.add(keyLight);

    const hemi = new THREE.HemisphereLight(0x88c5d9, 0x192b35, 0.9);
    scene.add(hemi);

    // Base metric reference plane with CanvasTexture
    const gridTex = createMetricGridTexture();
    gridTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    const basePlaneGeo = new THREE.PlaneGeometry(1600, 1600, 1, 1);
    basePlaneGeo.rotateX(-Math.PI / 2);
    const basePlaneMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: gridTex,
      roughness: 0.92,
      metalness: 0.05,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    const basePlane = new THREE.Mesh(basePlaneGeo, basePlaneMat);
    basePlane.position.y = -4.2;
    basePlane.receiveShadow = true;
    scene.add(basePlane);

    const siteGroup = new THREE.Group();
    scene.add(siteGroup);
    sceneObjectsRef.current.siteGroup = siteGroup;

    // Coalesced on-demand render loop with software-WebGL afterDraw fenceSync pacing
    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let disposed = false;

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (!gl || typeof gl.fenceSync !== 'function') {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function requestRender() {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        if (disposed) return;
        renderDirty = false;

        // Smooth camera preset interpolation
        const preset = cameraPresetTargetRef.current;
        if (preset.active) {
          camera.position.lerp(preset.pos, isSoftwareGl ? 1 : 0.16);
          controls.target.lerp(preset.target, isSoftwareGl ? 1 : 0.16);
          if (
            camera.position.distanceTo(preset.pos) < 0.8 &&
            controls.target.distanceTo(preset.target) < 0.8
          ) {
            preset.active = false;
          } else {
            renderDirty = true;
          }
        }

        controls.update();
        renderer.render(scene, camera);
        const done = () => {
          renderBusy = false;
          if (renderDirty && !disposed) requestRender();
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    }

    requestRenderRef.current = requestRender;

    controls.addEventListener('change', () => {
      requestRender();
    });
    controls.addEventListener('start', () => {
      cameraPresetTargetRef.current.active = false;
    });

    const handleResize = () => {
      if (!container || disposed) return;
      const w = Math.max(320, container.clientWidth);
      const h = Math.max(240, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    };
    window.addEventListener('resize', handleResize);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }
    requestRender();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('resize', handleResize);
      controls.dispose();
      gridTex.dispose();
      basePlaneGeo.dispose();
      basePlaneMat.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  // Rebuild 3D site geometry when project, boundary, site context, or exaggeration changes
  useEffect(() => {
    const siteGroup = sceneObjectsRef.current.siteGroup;
    if (!siteGroup || !activeBoundary) return;

    // Clear previous site meshes
    while (siteGroup.children.length > 0) {
      const child = siteGroup.children[0];
      siteGroup.remove(child);
      child.traverse((obj) => {
        if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
        const mat = (obj as THREE.Mesh).material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else if (mat) mat.dispose();
      });
    }

    const grid = buildTerrainGrid(
      activeBoundary,
      effectiveSite.origin,
      28,
      effectiveSite.elevationSamples,
      localExaggeration,
    );

    // 1. Terrain Surface + Vertex Colors (Geo coordinate X=East, Y=North -> Three.js X=East, Y=Elev, Z=-North)
    const terrainGeo = new THREE.BufferGeometry();
    const { nx, ny, minX, maxX, minY, maxY, minZ, maxZ, elevations } = grid;
    const dx = (maxX - minX) / (nx - 1);
    const dy = (maxY - minY) / (ny - 1);
    const zSpan = Math.max(1, maxZ - minZ);

    const posArr = new Float32Array(nx * ny * 3);
    const colArr = new Float32Array(nx * ny * 3);
    const cLow = new THREE.Color(0x1f3a44);
    const cMid = new THREE.Color(0x3a645a);
    const cHigh = new THREE.Color(0xd5a85b);
    const cTemp = new THREE.Color();

    for (let iy = 0; iy < ny; iy++) {
      const yGeo = minY + iy * dy;
      for (let ix = 0; ix < nx; ix++) {
        const xGeo = minX + ix * dx;
        const zElev = elevations[iy * nx + ix];
        const idx = iy * nx + ix;
        posArr[idx * 3] = xGeo;
        posArr[idx * 3 + 1] = zElev;
        posArr[idx * 3 + 2] = -yGeo;

        const t = (zElev - minZ) / zSpan;
        if (t < 0.5) {
          cTemp.copy(cLow).lerp(cMid, t * 2);
        } else {
          cTemp.copy(cMid).lerp(cHigh, (t - 0.5) * 2);
        }
        colArr[idx * 3] = cTemp.r;
        colArr[idx * 3 + 1] = cTemp.g;
        colArr[idx * 3 + 2] = cTemp.b;
      }
    }

    const triIndices: number[] = [];
    for (let iy = 0; iy < ny - 1; iy++) {
      for (let ix = 0; ix < nx - 1; ix++) {
        const a = iy * nx + ix;
        const b = a + 1;
        const c = (iy + 1) * nx + ix + 1;
        const d = (iy + 1) * nx + ix;
        triIndices.push(a, b, c, a, c, d);
      }
    }

    terrainGeo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
    terrainGeo.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
    terrainGeo.setIndex(triIndices);
    terrainGeo.computeVertexNormals();

    const terrainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.85,
      metalness: 0.05,
      wireframe,
      side: THREE.DoubleSide,
    });
    const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
    terrainMesh.receiveShadow = true;
    siteGroup.add(terrainMesh);
    sceneObjectsRef.current.terrainMesh = terrainMesh;
    sceneObjectsRef.current.terrainMat = terrainMat;

    // 2. Topographic Contour Lines
    const contourGroup = new THREE.Group();
    const contours = extractContours(grid, contourIntervalM);
    const majorPts: number[] = [];
    const minorPts: number[] = [];
    for (const seg of contours) {
      const target = seg.isMajor ? majorPts : minorPts;
      target.push(
        seg.points[0][0],
        seg.elevation + 0.18,
        -seg.points[0][1],
        seg.points[1][0],
        seg.elevation + 0.18,
        -seg.points[1][1],
      );
    }
    if (majorPts.length > 0) {
      const geoMaj = new THREE.BufferGeometry();
      geoMaj.setAttribute('position', new THREE.Float32BufferAttribute(majorPts, 3));
      contourGroup.add(
        new THREE.LineSegments(geoMaj, new THREE.LineBasicMaterial({ color: 0xd5a85b })),
      );
    }
    if (minorPts.length > 0) {
      const geoMin = new THREE.BufferGeometry();
      geoMin.setAttribute('position', new THREE.Float32BufferAttribute(minorPts, 3));
      contourGroup.add(
        new THREE.LineSegments(
          geoMin,
          new THREE.LineBasicMaterial({ color: 0x70d6c4, transparent: true, opacity: 0.35 }),
        ),
      );
    }
    contourGroup.visible = showContours;
    siteGroup.add(contourGroup);
    sceneObjectsRef.current.contourGroup = contourGroup;

    // 3. Road Ribbons draped cleanly above terrain
    const roadMat = new THREE.LineBasicMaterial({ color: 0x93c5fd });
    for (const road of effectiveSite.roads) {
      const pts: THREE.Vector3[] = road.coordinates.map(([lon, lat]) => {
        const [lx, ly] = projectToLocalMeters(
          lon,
          lat,
          effectiveSite.origin[0],
          effectiveSite.origin[1],
        );
        const z = sampleGridElevation(grid, lx, ly) + 0.45;
        return new THREE.Vector3(lx, z, -ly);
      });
      if (pts.length >= 2) {
        const roadGeo = new THREE.BufferGeometry().setFromPoints(pts);
        siteGroup.add(new THREE.Line(roadGeo, roadMat));
      }
    }

    // 4. Composite Sloped-Grounded Buildings (Plinth + Extruded Mass + Roof Parapet)
    const grounded = groundBuildingsToTerrain(effectiveSite, grid, 1.5);
    const wallMat = new THREE.MeshStandardMaterial({
      color: 0xcbd8df,
      roughness: 0.72,
      metalness: 0.08,
    });
    const plinthMat = new THREE.MeshStandardMaterial({
      color: 0x2a3b45,
      roughness: 0.9,
      metalness: 0.12,
    });
    const roofMat = new THREE.MeshStandardMaterial({
      color: 0x70d6c4,
      roughness: 0.42,
      metalness: 0.25,
    });

    for (const b of grounded) {
      if (b.localPolygon.length < 3) continue;
      const bGroup = new THREE.Group();

      const shape = new THREE.Shape();
      b.localPolygon.forEach(([x, y], idx) => {
        if (idx === 0) shape.moveTo(x, y);
        else shape.lineTo(x, y);
      });

      const totalH = Math.max(2, b.eaveZ - b.baseZ);
      const bodyGeo = new THREE.ExtrudeGeometry(shape, {
        depth: totalH,
        bevelEnabled: false,
      });
      bodyGeo.rotateX(-Math.PI / 2);

      const bodyMesh = new THREE.Mesh(bodyGeo, wallMat);
      bodyMesh.position.y = b.baseZ;
      bodyMesh.castShadow = true;
      bodyMesh.receiveShadow = true;
      bGroup.add(bodyMesh);

      // Foundation plinth band
      const plinthGeo = new THREE.ExtrudeGeometry(shape, {
        depth: 2.0,
        bevelEnabled: false,
      });
      plinthGeo.rotateX(-Math.PI / 2);
      const plinthMesh = new THREE.Mesh(plinthGeo, plinthMat);
      plinthMesh.position.y = b.baseZ;
      bGroup.add(plinthMesh);

      // Roof cap / parapet slab
      const roofGeo = new THREE.ExtrudeGeometry(shape, {
        depth: 0.55,
        bevelEnabled: true,
        bevelThickness: 0.2,
        bevelSize: 0.2,
        bevelSegments: 1,
      });
      roofGeo.rotateX(-Math.PI / 2);
      const roofMesh = new THREE.Mesh(roofGeo, roofMat);
      roofMesh.position.y = b.baseZ + totalH;
      roofMesh.castShadow = true;
      bGroup.add(roofMesh);

      siteGroup.add(bGroup);
    }

    // 5. Composite Instanced 3D Trees (Trunks + Dual-Tier Foliage Crowns)
    const treeGroup = new THREE.Group();
    const trees = effectiveSite.trees;
    if (trees.length > 0) {
      const trunkGeo = new THREE.CylinderGeometry(0.18, 0.28, 1, 7);
      trunkGeo.translate(0, 0.5, 0);
      const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5c4433, roughness: 0.92 });

      const crownGeo = new THREE.IcosahedronGeometry(1, 1);
      const crownMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.88,
        metalness: 0.0,
        flatShading: true,
      });

      const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, trees.length);
      const crownsLower = new THREE.InstancedMesh(crownGeo, crownMat, trees.length);
      const crownsUpper = new THREE.InstancedMesh(crownGeo, crownMat, trees.length);
      trunks.castShadow = true;
      crownsLower.castShadow = true;

      const dummy = new THREE.Object3D();
      const tint = new THREE.Color();

      trees.forEach((t, i) => {
        const [lx, ly] = projectToLocalMeters(
          t.lon,
          t.lat,
          effectiveSite.origin[0],
          effectiveSite.origin[1],
        );
        const groundZ = sampleGridElevation(grid, lx, ly);
        const trunkH = t.heightMeters * 0.45;
        const r = t.crownRadiusMeters;

        dummy.position.set(lx, groundZ, -ly);
        dummy.rotation.set(0, (i * 0.9) % Math.PI, 0);
        dummy.scale.set(r * 0.4, trunkH, r * 0.4);
        dummy.updateMatrix();
        trunks.setMatrixAt(i, dummy.matrix);

        dummy.position.set(lx, groundZ + trunkH + r * 0.45, -ly);
        dummy.scale.set(r, r * 0.9, r);
        dummy.updateMatrix();
        crownsLower.setMatrixAt(i, dummy.matrix);

        dummy.position.set(lx + r * 0.15, groundZ + trunkH + r * 1.05, -ly - r * 0.1);
        dummy.scale.set(r * 0.72, r * 0.75, r * 0.72);
        dummy.updateMatrix();
        crownsUpper.setMatrixAt(i, dummy.matrix);

        const shade = 0.78 + ((i * 29) % 24) / 100;
        tint.setRGB(0.18 * shade, 0.44 * shade, 0.27 * shade);
        crownsLower.setColorAt(i, tint);
        tint.setRGB(0.24 * shade, 0.54 * shade, 0.33 * shade);
        crownsUpper.setColorAt(i, tint);
      });

      trunks.instanceMatrix.needsUpdate = true;
      crownsLower.instanceMatrix.needsUpdate = true;
      crownsUpper.instanceMatrix.needsUpdate = true;
      if (crownsLower.instanceColor) crownsLower.instanceColor.needsUpdate = true;
      if (crownsUpper.instanceColor) crownsUpper.instanceColor.needsUpdate = true;
      trunks.computeBoundingSphere();
      crownsLower.computeBoundingSphere();
      crownsUpper.computeBoundingSphere();

      treeGroup.add(trunks, crownsLower, crownsUpper);
    }
    treeGroup.visible = showTrees;
    siteGroup.add(treeGroup);
    sceneObjectsRef.current.treeGroup = treeGroup;

    requestRenderRef.current();
  }, [activeBoundary, effectiveSite, localExaggeration, contourIntervalM, wireframe, showContours, showTrees]);

  const applyCameraPreset = (preset: CameraPreset) => {
    if (preset === 'isometric') {
      cameraPresetTargetRef.current = {
        pos: new THREE.Vector3(240, 190, 260),
        target: new THREE.Vector3(0, 12, 0),
        active: true,
      };
    } else if (preset === 'top') {
      cameraPresetTargetRef.current = {
        pos: new THREE.Vector3(0, 440, 15),
        target: new THREE.Vector3(0, 0, 0),
        active: true,
      };
    } else {
      cameraPresetTargetRef.current = {
        pos: new THREE.Vector3(110, 32, 130),
        target: new THREE.Vector3(-20, 16, -10),
        active: true,
      };
    }
    requestRenderRef.current();
  };

  return (
    <div className="relative flex-1 min-h-0 bg-[#101820] overflow-hidden" data-testid="three-inspector">
      {/* Isolated WebGL mount container */}
      <div ref={mountRef} className="w-full h-full" />

      {/* Minimal Top-Left Spec Header (no backdrop-blur over WebGL) */}
      <div className="absolute top-3 left-3 z-10 bg-[#192B35]/95 border border-white/12 rounded-md px-3 py-2 pointer-events-auto max-w-md">
        <div className="flex items-center gap-2 text-xs">
          <Mountain className="w-3.5 h-3.5 text-[#70D6C4] shrink-0" />
          <span className="font-semibold text-[#E6EEF2] truncate">{activeProject?.name}</span>
        </div>
        <div className="mt-1 flex items-center gap-2 text-[11px] font-mono text-[#9CB2BE] tabular-nums">
          <span>Local Origin (0, 0, Z)</span>
          <span aria-hidden="true">·</span>
          <span className="text-[#70D6C4]">{effectiveSite.epsg}</span>
          <span aria-hidden="true">·</span>
          <span>
            {effectiveSite.buildings.length} bldgs / {effectiveSite.trees.length} trees
          </span>
        </div>
        <p className="mt-1 text-[11px] text-[#D5A85B]">
          {effectiveSite.sourceMode === 'live-osm-elevation'
            ? 'Live OSM + Elevation Grid (OBS/DRV)'
            : 'Pilot Context Synthesis (EST) — Drag to orbit, scroll to zoom'}
        </p>
        {contextError && (
          <p className="mt-0.5 text-[11px] text-rose-400">Using offline fallback terrain.</p>
        )}
      </div>

      {/* Unified Collapsible Bottom Control Dock (Zero Viewport Occlusion) */}
      <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-10 flex flex-col items-center max-w-[94vw]">
        <button
          type="button"
          onClick={() => setDockCollapsed((c) => !c)}
          className="mb-1.5 px-3 py-1 rounded-t-md bg-[#192B35] border border-white/12 text-[11px] font-medium text-[#E6EEF2] hover:text-[#70D6C4] flex items-center gap-1.5 shadow"
        >
          {dockCollapsed ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          <span>{dockCollapsed ? 'Show Controls' : 'Hide Controls'}</span>
        </button>

        {!dockCollapsed && (
          <div className="bg-[#192B35] border border-white/15 rounded-lg px-3 py-2 shadow-xl flex flex-wrap md:flex-nowrap items-center gap-2 text-[11px]">
            {/* Camera Presets */}
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => applyCameraPreset('isometric')}
                className="px-2.5 py-1 rounded bg-[#101820] hover:bg-[#25404F] text-[#E6EEF2] whitespace-nowrap shrink-0"
              >
                Isometric
              </button>
              <button
                type="button"
                onClick={() => applyCameraPreset('top')}
                className="px-2.5 py-1 rounded bg-[#101820] hover:bg-[#25404F] text-[#E6EEF2] whitespace-nowrap shrink-0"
              >
                Top Plan
              </button>
              <button
                type="button"
                onClick={() => applyCameraPreset('street')}
                className="px-2.5 py-1 rounded bg-[#101820] hover:bg-[#25404F] text-[#E6EEF2] whitespace-nowrap shrink-0"
              >
                Eye Level
              </button>
            </div>

            <div className="w-px h-5 bg-white/10 hidden sm:block" aria-hidden="true" />

            {/* Visibility Toggles */}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setWireframe((w) => !w)}
                className={`px-2.5 py-1 rounded flex items-center gap-1 whitespace-nowrap shrink-0 ${
                  wireframe
                    ? 'bg-[#70D6C4] text-[#101820] font-medium'
                    : 'bg-[#101820] text-[#B8CBD4] hover:text-white'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Wireframe</span>
              </button>
              <button
                type="button"
                onClick={() => setShowContours((c) => !c)}
                className={`px-2.5 py-1 rounded flex items-center gap-1 whitespace-nowrap shrink-0 ${
                  showContours
                    ? 'bg-[#D5A85B] text-[#101820] font-medium'
                    : 'bg-[#101820] text-[#B8CBD4] hover:text-white'
                }`}
              >
                <span>Contours</span>
              </button>
              <button
                type="button"
                onClick={() => setShowTrees((t) => !t)}
                className={`px-2.5 py-1 rounded flex items-center gap-1 whitespace-nowrap shrink-0 ${
                  showTrees
                    ? 'bg-[#25404F] text-[#70D6C4] border border-[#70D6C4]/40'
                    : 'bg-[#101820] text-[#B8CBD4] hover:text-white'
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
                <span>Trees</span>
              </button>
            </div>

            <div className="w-px h-5 bg-white/10 hidden sm:block" aria-hidden="true" />

            {/* Terrain Exaggeration Slider */}
            <label className="flex items-center gap-2 text-[#B8CBD4] whitespace-nowrap">
              <span>Relief {localExaggeration.toFixed(1)}×</span>
              <input
                type="range"
                min={0.5}
                max={2.5}
                step={0.1}
                value={localExaggeration}
                onChange={(e) => setLocalExaggeration(Number(e.target.value))}
                className="w-20 accent-[#D5A85B]"
              />
            </label>

            <button
              type="button"
              onClick={() => void refreshSiteContext()}
              disabled={loadingSiteContext}
              className="px-2.5 py-1 rounded bg-[#25404F] hover:bg-[#2E5063] text-[#70D6C4] flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingSiteContext ? 'animate-spin' : ''}`} />
              <span>{loadingSiteContext ? 'Syncing...' : 'Sync OSM'}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
