// Builds the world from loaded data and draws it.

import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import type { WorldData } from "./loadWorld";
import { createProps } from "./props";
import {
  ROAD_FRAGMENT,
  ROAD_VERTEX,
  SEA_FRAGMENT,
  SEA_VERTEX,
  SKY_FRAGMENT,
  SKY_VERTEX,
  TERRAIN_FRAGMENT,
  TERRAIN_VERTEX,
} from "./shaders";

const NEAR_M = 0.4;
const FAR_M = 160_000;
/** Vertical field of view, in degrees. */
const FIELD_OF_VIEW = 52;
/** The asphalt mesh is a little wider than the road so its broken edge can be cut in the shader. */
const ROAD_EDGE_MARGIN_M = 0.3;
const CROSSFALL = 0.015;
/** Sun shadows are drawn live within this distance of the camera; beyond it the baked ones serve. */
const SHADOW_RANGE_M = 130;
const SHADOW_MAP_SIZE = 3072;

export interface LookSettings {
  /** Brightness of the final image. */
  exposure: number;
  /** Haze: density at sea level per metre, and the height over which it thins out. */
  hazeDensity: number;
  hazeScaleHeightM: number;
  bloom: number;
}

export const DEFAULT_LOOK: LookSettings = {
  exposure: 1.08,
  hazeDensity: 0.000038,
  hazeScaleHeightM: 1400,
  bloom: 0.035,
};

export interface WorldView {
  readonly camera: THREE.PerspectiveCamera;
  readonly look: LookSettings;
  /** Draws one frame. `timeS` drives the sea. */
  render(timeS: number): void;
  resize(width: number, height: number, pixelRatio: number): void;
  /** Milliseconds the last frame took to submit. */
  readonly triangles: number;
  dispose(): void;
}

/** A strip of asphalt along the centreline, with what the road shader needs at each vertex. */
function buildRoadGeometry(centre: Float32Array, halfWidth: number, spacing: number): THREE.BufferGeometry {
  const count = centre.length / 3;
  const edge = halfWidth + ROAD_EDGE_MARGIN_M;
  const offsets = [-edge, -halfWidth * 0.5, 0, halfWidth * 0.5, edge];
  const across = offsets.length;
  const position = new Float32Array(count * across * 3);
  const normal = new Float32Array(count * across * 3);
  const along = new Float32Array(count * across * 3);
  const uv = new Float32Array(count * across * 2);
  const point = (i: number): THREE.Vector3 => new THREE.Vector3(centre[i * 3], centre[i * 3 + 1], centre[i * 3 + 2]);
  const up = new THREE.Vector3(0, 1, 0);

  for (let i = 0; i < count; i++) {
    const here = point(i);
    const tangent = point(Math.min(i + 1, count - 1)).sub(point(Math.max(i - 1, 0))).normalize();
    const side = new THREE.Vector3().crossVectors(up, tangent).normalize();
    const surface = new THREE.Vector3().crossVectors(tangent, side).normalize();
    offsets.forEach((offset, j) => {
      const k = i * across + j;
      const p = here.clone().addScaledVector(side, offset);
      p.y -= Math.abs(offset) * CROSSFALL;
      position.set([p.x, p.y, p.z], k * 3);
      normal.set([surface.x, surface.y, surface.z], k * 3);
      along.set([tangent.x, tangent.y, tangent.z], k * 3);
      uv.set([offset, i * spacing], k * 2);
    });
  }

  const index: number[] = [];
  for (let i = 0; i < count - 1; i++) {
    for (let j = 0; j < across - 1; j++) {
      const a = i * across + j;
      const b = a + across;
      index.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
  geometry.setAttribute("aAlong", new THREE.BufferAttribute(along, 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  geometry.setIndex(index);
  return geometry;
}

export function createWorldView(canvas: HTMLCanvasElement, data: WorldData, look: LookSettings = { ...DEFAULT_LOOK }): WorldView {
  const { info, sky, textures } = data;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance", stencil: false });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.setClearColor(0x000000, 1);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FIELD_OF_VIEW, 1, NEAR_M, FAR_M);

  // The sky image is turned so that its sun stands where the world's baked shadows expect it.
  const turn = THREE.MathUtils.degToRad(info.sun.azimuthDeg - sky.sunAzimuthInImageDeg);
  const shared = {
    uSunDir: { value: new THREE.Vector3(...info.sun.direction) },
    uSunLight: { value: new THREE.Vector3(...sky.sunIrradiance) },
    uSh: { value: sky.sh9.map((c) => new THREE.Vector3(...c)) },
    uSkyTurn: { value: new THREE.Vector2(Math.cos(turn), Math.sin(turn)) },
    uSky: { value: textures.sky },
    uHaze: { value: new THREE.Vector3(look.hazeDensity, 1 / look.hazeScaleHeightM, 1) },
    uTime: { value: 0 },
    uShadowMap: { value: null as THREE.Texture | null },
    uShadowMatrix: { value: new THREE.Matrix4() },
    uShadowRange: { value: SHADOW_RANGE_M },
    uLight: { value: textures.light },
    uIsland: {
      value: new THREE.Vector4(info.island.minX, info.island.minZ, 1 / info.island.sizeX, 1 / info.island.sizeZ),
    },
  };

  // --- sky: drawn first, behind everything
  const skyMesh = new THREE.Mesh(
    new THREE.SphereGeometry(1, 48, 24),
    new THREE.ShaderMaterial({
      uniforms: shared,
      vertexShader: SKY_VERTEX,
      fragmentShader: SKY_FRAGMENT,
      side: THREE.BackSide,
      depthTest: false,
      depthWrite: false,
    }),
  );
  skyMesh.frustumCulled = false;
  skyMesh.renderOrder = -2;
  scene.add(skyMesh);

  // --- sea: drawn before the land without touching depth. The land hides it wherever it stands
  // above sea level, and the terrain shader drops everything below, so the shoreline is exact at
  // any distance instead of depending on depth precision.
  const seaMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      uniforms: shared,
      vertexShader: SEA_VERTEX,
      fragmentShader: SEA_FRAGMENT,
      depthTest: false,
      depthWrite: false,
    }),
  );
  seaMesh.scale.set(300_000, 1, 300_000);
  seaMesh.position.set(info.island.minX + info.island.sizeX / 2, info.seaLevelM, info.island.minZ + info.island.sizeZ / 2);
  seaMesh.frustumCulled = false;
  seaMesh.renderOrder = -1;
  scene.add(seaMesh);

  // --- terrain
  const terrainGeometry = new THREE.BufferGeometry();
  terrainGeometry.setAttribute("position", new THREE.BufferAttribute(data.terrain.positions, 3));
  terrainGeometry.setAttribute("normal", new THREE.BufferAttribute(data.terrain.normals, 3));
  terrainGeometry.setAttribute("aRoad", new THREE.BufferAttribute(data.terrain.roadDistance, 1));
  terrainGeometry.setIndex(new THREE.BufferAttribute(data.terrain.indices, 1));
  const terrain = new THREE.Mesh(
    terrainGeometry,
    new THREE.ShaderMaterial({
      uniforms: {
        ...shared,
        uGround: { value: textures.ground },
        uAlbedo: { value: textures.groundAlbedo },
        uNormal: { value: textures.groundNormal },
        uArh: { value: textures.groundArh },
        // Scanned colours pulled towards volcanic ground: black basalt, dark scoria, brown ash, red cinder.
        uTint: {
          value: [
            new THREE.Vector3(0.62, 0.59, 0.57),
            new THREE.Vector3(0.19, 0.175, 0.165),
            new THREE.Vector3(0.2, 0.17, 0.145),
            new THREE.Vector3(0.25, 0.125, 0.095),
          ],
        },
      },
      vertexShader: TERRAIN_VERTEX,
      fragmentShader: TERRAIN_FRAGMENT,
      side: THREE.DoubleSide,
    }),
  );
  terrain.frustumCulled = false;
  scene.add(terrain);

  // --- road
  const road = new THREE.Mesh(
    buildRoadGeometry(data.road, info.road.halfWidthM, info.road.spacingM),
    new THREE.ShaderMaterial({
      uniforms: {
        ...shared,
        uRoadAlbedo: { value: textures.asphaltAlbedo },
        uRoadNormal: { value: textures.asphaltNormal },
        uRoadArh: { value: textures.asphaltArh },
        uHalfWidth: { value: info.road.halfWidthM },
      },
      vertexShader: ROAD_VERTEX,
      fragmentShader: ROAD_FRAGMENT,
      side: THREE.DoubleSide,
    }),
  );
  road.frustumCulled = false;
  road.renderOrder = 1;
  scene.add(road);

  // --- rocks and edge blocks. They share the ground's textures and cast into the near shadows.
  const terrainUniforms = (terrain.material as THREE.ShaderMaterial).uniforms;
  const props = createProps(data.rocks, data.blocks, terrainUniforms);
  for (const mesh of props.meshes) scene.add(mesh);

  // --- near shadows: the ground around the camera, seen from the sun
  const shadowTarget = new THREE.WebGLRenderTarget(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
  const shadowDepth = new THREE.DepthTexture(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE, THREE.UnsignedIntType);
  shadowDepth.minFilter = shadowDepth.magFilter = THREE.NearestFilter;
  shadowTarget.depthTexture = shadowDepth;
  shared.uShadowMap.value = shadowDepth;
  const shadowCamera = new THREE.OrthographicCamera(-SHADOW_RANGE_M, SHADOW_RANGE_M, SHADOW_RANGE_M, -SHADOW_RANGE_M, 1, 900);
  const depthOnly = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide });
  const toTexture = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
  const sunDir = shared.uSunDir.value;

  function renderShadows(): void {
    // Move in whole texels, or the shadow edges crawl as the camera moves.
    const texel = (SHADOW_RANGE_M * 2) / SHADOW_MAP_SIZE;
    shadowCamera.position.copy(sunDir).multiplyScalar(450);
    shadowCamera.lookAt(0, 0, 0);
    shadowCamera.updateMatrixWorld();
    const local = camera.position.clone().applyMatrix4(shadowCamera.matrixWorldInverse);
    local.x = Math.round(local.x / texel) * texel;
    local.y = Math.round(local.y / texel) * texel;
    local.z = -450;
    shadowCamera.position.copy(local.applyMatrix4(shadowCamera.matrixWorld)).addScaledVector(sunDir, 450);
    shadowCamera.updateMatrixWorld();
    shadowCamera.updateProjectionMatrix();
    shared.uShadowMatrix.value
      .copy(toTexture)
      .multiply(shadowCamera.projectionMatrix)
      .multiply(shadowCamera.matrixWorldInverse);

    skyMesh.visible = seaMesh.visible = road.visible = false;
    scene.overrideMaterial = depthOnly;
    renderer.setRenderTarget(shadowTarget);
    renderer.clear();
    renderer.render(scene, shadowCamera);
    renderer.setRenderTarget(null);
    scene.overrideMaterial = null;
    skyMesh.visible = seaMesh.visible = road.visible = true;
  }

  // --- finish: render in floating point with multisampling, add a little glare, then tone map.
  const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, target);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), look.bloom, 0.6, 6.0);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  return {
    camera,
    look,
    get triangles() {
      return renderer.info.render.triangles;
    },
    render(timeS) {
      shared.uTime.value = timeS;
      shared.uHaze.value.set(look.hazeDensity, 1 / look.hazeScaleHeightM, 1);
      renderer.toneMappingExposure = look.exposure;
      bloom.strength = look.bloom;
      camera.updateMatrixWorld();
      renderShadows();
      composer.render();
    },
    resize(width, height, pixelRatio) {
      renderer.setPixelRatio(pixelRatio);
      renderer.setSize(width, height, false);
      composer.setPixelRatio(pixelRatio);
      composer.setSize(width, height);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    },
    dispose() {
      // Everything on the GPU, then the context itself: each ride starts with a new canvas, and
      // the browser only allows a handful of live contexts.
      composer.dispose();
      bloom.dispose();
      target.dispose();
      shadowTarget.dispose();
      shadowDepth.dispose();
      depthOnly.dispose();
      props.dispose();
      for (const mesh of [skyMesh, seaMesh, terrain, road]) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
      for (const texture of Object.values(textures)) texture.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
