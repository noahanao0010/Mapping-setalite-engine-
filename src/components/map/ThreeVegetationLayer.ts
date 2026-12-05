import {
  MercatorCoordinate,
  type CustomLayerInterface,
  type CustomRenderMethodInput,
  type Map as MapLibreMap,
} from 'maplibre-gl';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { Scene3DAsset, SiteTreeFeature } from '../../types/geoforge';

interface TreeAnchor {
  lon: number;
  lat: number;
  heightMeters: number;
  crownRadiusMeters: number;
}

/**
 * MapLibre CustomLayerInterface rendering instanced 3D procedural trees
 * and georeferenced GLB models clamped to terrain elevation.
 */
export class ThreeVegetationLayer implements CustomLayerInterface {
  id = 'geoforge-3d-vegetation';
  type: 'custom' = 'custom';
  renderingMode: '3d' = '3d';

  private map: MapLibreMap | null = null;
  private camera = new THREE.Camera();
  private scene = new THREE.Scene();
  private renderer: THREE.WebGLRenderer | null = null;
  private visible = true;

  private trunkMesh: THREE.InstancedMesh | null = null;
  private canopyMesh: THREE.InstancedMesh | null = null;
  private glbGroup = new THREE.Group();
  private loadedAssetIds = new Set<string>();
  private gltfLoader = new GLTFLoader();

  private treeAnchors: TreeAnchor[] = [];
  private glbAssets: Scene3DAsset[] = [];

  private readonly dummy = new THREE.Object3D();
  private readonly tempColor = new THREE.Color();
  private readonly matrix4 = new THREE.Matrix4();

  setVisible(visible: boolean) {
    this.visible = visible;
    this.map?.triggerRepaint();
  }

  setTrees(trees: SiteTreeFeature[]) {
    this.treeAnchors = trees.map((t) => ({
      lon: t.lon,
      lat: t.lat,
      heightMeters: t.heightMeters,
      crownRadiusMeters: t.crownRadiusMeters,
    }));
    this.rebuildTreeInstances();
  }

  setGlbAssets(assets: Scene3DAsset[]) {
    this.glbAssets = assets.filter((a) => a.assetKind === 'glb_model');
    this.syncGlbAssets();
  }

  onAdd(map: MapLibreMap, gl: WebGL2RenderingContext) {
    this.map = map;

    const dirLight = new THREE.DirectionalLight(0xfff1dc, 1.8);
    dirLight.position.set(0.6, 0.8, 1.0).normalize();
    this.scene.add(dirLight);

    const hemiLight = new THREE.HemisphereLight(0x88c5d9, 0x263842, 0.9);
    this.scene.add(hemiLight);

    // Trunk geometry (unit cylinder 1m tall, pivoted at bottom y=0)
    const trunkGeo = new THREE.CylinderGeometry(0.14, 0.22, 1, 7);
    trunkGeo.translate(0, 0.5, 0);
    trunkGeo.rotateX(Math.PI / 2); // Z-up in MapLibre Mercator space
    const trunkMat = new THREE.MeshStandardMaterial({
      color: 0x5d4534,
      roughness: 0.9,
      metalness: 0.0,
    });

    // Layered deciduous canopy geometry (merged icosahedron crown)
    const canopyGeo = new THREE.IcosahedronGeometry(1, 1);
    canopyGeo.scale(1, 1, 1.15);
    const canopyMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.82,
      metalness: 0.02,
      flatShading: true,
    });

    const maxInstances = 250;
    this.trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, maxInstances);
    this.trunkMesh.count = 0;
    this.trunkMesh.frustumCulled = false;

    this.canopyMesh = new THREE.InstancedMesh(canopyGeo, canopyMat, maxInstances);
    this.canopyMesh.count = 0;
    this.canopyMesh.frustumCulled = false;

    this.scene.add(this.trunkMesh);
    this.scene.add(this.canopyMesh);
    this.scene.add(this.glbGroup);

    this.renderer = new THREE.WebGLRenderer({
      canvas: map.getCanvas(),
      context: gl,
      antialias: true,
    });
    this.renderer.autoClear = false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.rebuildTreeInstances();
    this.syncGlbAssets();
  }

  private rebuildTreeInstances() {
    if (!this.map || !this.trunkMesh || !this.canopyMesh) return;

    const count = Math.min(this.treeAnchors.length, 250);
    this.trunkMesh.count = count;
    this.canopyMesh.count = count;

    for (let i = 0; i < count; i++) {
      const t = this.treeAnchors[i];
      const elev = this.map.queryTerrainElevation({ lng: t.lon, lat: t.lat }) ?? 0;
      const merc = MercatorCoordinate.fromLngLat([t.lon, t.lat], elev);
      const meterScale = merc.meterInMercatorCoordinateUnits();

      // Trunk transform
      const trunkH = t.heightMeters * 0.48 * meterScale;
      const trunkR = Math.max(0.6, t.crownRadiusMeters * 0.35) * meterScale;
      this.dummy.position.set(merc.x, merc.y, merc.z ?? 0);
      this.dummy.rotation.set(0, 0, (i * 1.1) % (Math.PI * 2));
      this.dummy.scale.set(trunkR, trunkR, trunkH);
      this.dummy.updateMatrix();
      this.trunkMesh.setMatrixAt(i, this.dummy.matrix);

      // Canopy transform
      const canopyZ = (merc.z ?? 0) + trunkH * 0.95 + t.crownRadiusMeters * 0.55 * meterScale;
      const crownR = t.crownRadiusMeters * meterScale;
      this.dummy.position.set(merc.x, merc.y, canopyZ);
      this.dummy.rotation.set(0, 0, (i * 0.73) % (Math.PI * 2));
      this.dummy.scale.set(crownR, crownR, crownR * 1.25);
      this.dummy.updateMatrix();
      this.canopyMesh.setMatrixAt(i, this.dummy.matrix);

      // Subtle olive/emerald tint variation
      const shade = 0.78 + ((i * 37) % 22) / 100;
      this.tempColor.setRGB(0.22 * shade, 0.58 * shade, 0.34 * shade);
      this.canopyMesh.setColorAt(i, this.tempColor);
    }

    this.trunkMesh.instanceMatrix.needsUpdate = true;
    this.canopyMesh.instanceMatrix.needsUpdate = true;
    if (this.canopyMesh.instanceColor) {
      this.canopyMesh.instanceColor.needsUpdate = true;
    }
    this.map.triggerRepaint();
  }

  private syncGlbAssets() {
    if (!this.map) return;

    for (const asset of this.glbAssets) {
      if (this.loadedAssetIds.has(asset.id)) continue;
      this.loadedAssetIds.add(asset.id);

      this.gltfLoader.load(
        asset.assetUrl,
        (gltf) => {
          if (!this.map) return;
          const [lon, lat, zOff] = asset.anchorPoint;
          const terrainZ = asset.clampToTerrain
            ? this.map.queryTerrainElevation({ lng: lon, lat }) ?? 0
            : 0;
          const merc = MercatorCoordinate.fromLngLat([lon, lat], terrainZ + zOff);
          const meterScale = merc.meterInMercatorCoordinateUnits();

          const wrapper = new THREE.Group();
          wrapper.position.set(merc.x, merc.y, merc.z ?? 0);
          wrapper.scale.set(
            meterScale * asset.scale[0],
            -meterScale * asset.scale[1],
            meterScale * asset.scale[2],
          );
          wrapper.rotation.set(Math.PI / 2, asset.rotationEuler[1], 0);
          wrapper.add(gltf.scene);
          this.glbGroup.add(wrapper);
          this.map.triggerRepaint();
        },
        undefined,
        () => {
          // Ignore malformed uploaded glb gracefully
        },
      );
    }
  }

  render(_gl: WebGL2RenderingContext, options: CustomRenderMethodInput) {
    if (!this.visible || !this.renderer || !this.map) return;
    // Skip custom Mercator matrices when map is in spherical globe projection
    const proj = this.map.getProjection();
    if (proj && proj.type === 'globe') return;

    const rawMatrix =
      options.defaultProjectionData?.mainMatrix ?? options.modelViewProjectionMatrix;
    if (!rawMatrix) return;

    this.camera.projectionMatrix = this.matrix4.fromArray(rawMatrix as number[]);
    this.renderer.resetState();
    this.renderer.render(this.scene, this.camera);
  }

  onRemove() {
    if (this.trunkMesh) {
      this.trunkMesh.geometry.dispose();
      (this.trunkMesh.material as THREE.Material).dispose();
    }
    if (this.canopyMesh) {
      this.canopyMesh.geometry.dispose();
      (this.canopyMesh.material as THREE.Material).dispose();
    }
    this.renderer?.dispose();
    this.renderer = null;
    this.map = null;
  }
}
