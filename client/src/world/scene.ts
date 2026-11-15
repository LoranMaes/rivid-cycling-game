// Builds the world from loaded data and draws it.

import * as THREE from "three";
import { skyHarmonics, sunLight } from "./atmosphere";
import type { WorldData } from "./loadWorld";
import { createFinish } from "./post";
import { createProps } from "./props";
import { tileTriangles } from "./tiles";
import { type SunPosition, sunDirection } from "./sun";
import {
  ROAD_FRAGMENT,
  ROAD_VERTEX,
  SEA_FRAGMENT,
  SEA_VERTEX,
  SKY_BAKE_FRAGMENT,
  SKY_BAKE_VERTEX,
  SKY_FRAGMENT,
  SKY_VERTEX,
  TERRAIN_FRAGMENT,
  TERRAIN_VERTEX,
} from "./shaders";

const NEAR_M = 0.4;
const FAR_M = 160_000;
/** Vertical field of view, in degrees. */
const FIELD_OF_VIEW = 58;
/** The asphalt mesh is a little wider than the road so its broken edge can be cut in the shader. */
const ROAD_EDGE_MARGIN_M = 0.3;
const CROSSFALL = 0.015;
/** Sun shadows are drawn live within this distance of the camera; beyond it the baked ones serve. */
const SHADOW_RANGE_M = 130;
const DEFAULT_SHADOW_MAP_SIZE = 3072;
/** The shadow camera stands this far towards the sun and sees this deep a slab of the world. */
const SHADOW_DISTANCE_M = 450;
const SHADOW_DEPTH_M = 400;
/** The picture of the sky is worked out again once the sun has moved this far, in degrees. */
const SKY_REFRESH_DEG = 0.1;
const SKY_SIZE = { width: 1024, height: 512 };
/** The light the look was tuned under, used until the ride sets the sun. */
const FIRST_SUN: SunPosition = { azimuthDeg: 258, elevationDeg: 19.1 };

export interface LookSettings {
  /** Haze: density at sea level per metre, and the height over which it thins out. */
  hazeDensity: number;
  hazeScaleHeightM: number;
}

export const DEFAULT_LOOK: LookSettings = {
  hazeDensity: 0.000038,
  hazeScaleHeightM: 1400,
};

/**
 * Smooth noise for the shaders, as a texture: four octaves, repeating every 64 units.
 * Each channel is an independent pattern. Values run 0 to about 0.94, like the sum they replace.
 */
function noiseTexture(): THREE.DataTexture {
  const size = 512;
  const data = new Uint8Array(size * size * 4);
  let seed = 20261115;
  const random = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const sums = new Float32Array(size * size * 4);
  for (let channel = 0; channel < 4; channel++) {
    let amplitude = 0.5;
    for (let cells = 64; cells <= size; cells *= 2) {
      const lattice = Float32Array.from({ length: cells * cells }, random);
      const scale = cells / size;
      for (let y = 0; y < size; y++) {
        const fy = y * scale;
        const y0 = Math.floor(fy);
        const ty = fy - y0;
        const sy = ty * ty * (3 - 2 * ty);
        for (let x = 0; x < size; x++) {
          const fx = x * scale;
          const x0 = Math.floor(fx);
          const tx = fx - x0;
          const sx = tx * tx * (3 - 2 * tx);
          const at = (i: number, j: number): number => lattice[(j % cells) * cells + (i % cells)] ?? 0;
          const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * sx;
          const bottom = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * sx;
          const index = (y * size + x) * 4 + channel;
          sums[index] = (sums[index] ?? 0) + (top + (bottom - top) * sy) * amplitude;
        }
      }
      amplitude *= 0.5;
    }
  }
  for (let i = 0; i < sums.length; i++) data[i] = Math.round(Math.min((sums[i] ?? 0) * 255, 255));
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

export interface WorldView {
  readonly camera: THREE.PerspectiveCamera;
  readonly look: LookSettings;
  /** Puts the sun somewhere in the sky. Light, shadows and the sky itself follow. */
  setSun(sun: SunPosition): void;
  /** Draws one frame. `timeS` drives the sea. */
  render(timeS: number): void;
  resize(width: number, height: number, pixelRatio: number): void;
  /** Milliseconds the last frame took to submit. */
  readonly triangles: number;
  dispose(): void;
}

/**
 * A strip of asphalt along the centreline, with what the road shader needs at each vertex.
 * A loop gets one more row of vertices, on top of the first, to close it.
 */
function buildRoadGeometry(centre: Float32Array, halfWidth: number, spacing: number, closed: boolean): THREE.BufferGeometry {
  const points = Math.floor(centre.length / 3);
  const count = closed ? points + 1 : points;
  const edge = halfWidth + ROAD_EDGE_MARGIN_M;
  const offsets = [-edge, -halfWidth * 0.5, 0, halfWidth * 0.5, edge];
  const across = offsets.length;
  const position = new Float32Array(count * across * 3);
  const normal = new Float32Array(count * across * 3);
  const along = new Float32Array(count * across * 3);
  const uv = new Float32Array(count * across * 2);
  const point = (i: number): THREE.Vector3 => {
    const k = closed ? ((i % points) + points) % points : Math.min(Math.max(i, 0), points - 1);
    return new THREE.Vector3(centre[k * 3], centre[k * 3 + 1], centre[k * 3 + 2]);
  };
  const up = new THREE.Vector3(0, 1, 0);

  for (let i = 0; i < count; i++) {
    const here = point(i);
    const tangent = point(i + 1).sub(point(i - 1)).normalize();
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

export interface WorldViewOptions {
  /** Width and height of the near-shadow map, in texels. Larger is crisper and costs more. */
  shadowMapSize?: number;
}

export function createWorldView(
  canvas: HTMLCanvasElement,
  data: WorldData,
  look: LookSettings = { ...DEFAULT_LOOK },
  options: WorldViewOptions = {},
): WorldView {
  const SHADOW_MAP_SIZE = options.shadowMapSize ?? DEFAULT_SHADOW_MAP_SIZE;
  const { info, textures } = data;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance", stencil: false });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setClearColor(0x000000, 1);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FIELD_OF_VIEW, 1, NEAR_M, FAR_M);

  // The sky is a picture worked out for where the sun stands (see atmosphere.ts), kept in a
  // texture with blurred copies for haze and reflections.
  const skyTarget = new THREE.WebGLRenderTarget(SKY_SIZE.width, SKY_SIZE.height, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: true,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
    depthBuffer: false,
  });
  const shared = {
    uSunDir: { value: new THREE.Vector3() },
    uSunLight: { value: new THREE.Vector3() },
    uSh: { value: Array.from({ length: 9 }, () => new THREE.Vector3()) },
    uSky: { value: skyTarget.texture as THREE.Texture },
    uHorizonA: { value: textures.horizon[0] ?? null },
    uHorizonB: { value: textures.horizon[0] ?? null },
    uHorizonPickA: { value: new THREE.Vector4(1, 0, 0, 0) },
    uHorizonPickB: { value: new THREE.Vector4(1, 0, 0, 0) },
    uHorizonMix: { value: 0 },
    uSunElevation: { value: 0 },
    uHaze: { value: new THREE.Vector3(look.hazeDensity, 1 / look.hazeScaleHeightM, 1) },
    uTime: { value: 0 },
    uNoise: { value: noiseTexture() },
    uShadowDepthM: { value: SHADOW_DEPTH_M },
    uShadowTexelM: { value: (SHADOW_RANGE_M * 2) / SHADOW_MAP_SIZE },
    uShadowMap: { value: null as THREE.Texture | null },
    uShadowMatrix: { value: new THREE.Matrix4() },
    uShadowRange: { value: SHADOW_RANGE_M },
    uLight: { value: textures.light },
    uIsland: {
      value: new THREE.Vector4(info.island.minX, info.island.minZ, 1 / info.island.sizeX, 1 / info.island.sizeZ),
    },
  };

  // --- the sun: its direction and light every time it is set, the sky's picture when it has moved enough
  const skyBakeScene = new THREE.Scene();
  const skyBakeMaterial = new THREE.ShaderMaterial({
    uniforms: { uSunDir: { value: new THREE.Vector3() } },
    vertexShader: SKY_BAKE_VERTEX,
    fragmentShader: SKY_BAKE_FRAGMENT,
    depthTest: false,
    depthWrite: false,
  });
  const skyBakeQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), skyBakeMaterial);
  skyBakeQuad.frustumCulled = false;
  skyBakeScene.add(skyBakeQuad);
  const skyBakeCamera = new THREE.Camera();
  let skyDrawnFor: THREE.Vector3 | null = null;

  function setSun(sun: SunPosition): void {
    const direction = sunDirection(sun);
    shared.uSunDir.value.set(...direction);
    shared.uSunLight.value.set(...sunLight(direction));
    shared.uSunElevation.value = THREE.MathUtils.degToRad(sun.elevationDeg);

    // The two recorded horizons either side of the sun's bearing.
    const directions = info.maps.horizonDirections;
    const at = ((((sun.azimuthDeg % 360) + 360) % 360) / 360) * directions;
    const first = Math.floor(at) % directions;
    const second = (first + 1) % directions;
    const pick = (index: number, into: THREE.Vector4): THREE.Texture | null => {
      into.set(0, 0, 0, 0).setComponent(index % 4, 1);
      return textures.horizon[Math.floor(index / 4)] ?? null;
    };
    shared.uHorizonA.value = pick(first, shared.uHorizonPickA.value);
    shared.uHorizonB.value = pick(second, shared.uHorizonPickB.value);
    shared.uHorizonMix.value = at - Math.floor(at);

    if (skyDrawnFor && skyDrawnFor.angleTo(shared.uSunDir.value) < THREE.MathUtils.degToRad(SKY_REFRESH_DEG)) return;
    skyDrawnFor = shared.uSunDir.value.clone();
    skyBakeMaterial.uniforms.uSunDir?.value.copy(shared.uSunDir.value);
    renderer.setRenderTarget(skyTarget);
    renderer.render(skyBakeScene, skyBakeCamera);
    renderer.setRenderTarget(null);
    skyHarmonics(direction).forEach((colour, i) => shared.uSh.value[i]?.set(...colour));
  }
  setSun(FIRST_SUN);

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

  // --- terrain: one set of vertices, drawn as tiles so that ground out of view is skipped,
  // both here and in the shadow pass, and so that near ground is drawn before far ground.
  const tiling = tileTriangles(data.terrain.positions, data.terrain.indices);
  const terrainAttributes = {
    position: new THREE.BufferAttribute(data.terrain.positions, 3),
    normal: new THREE.BufferAttribute(data.terrain.normals, 3),
    aRoad: new THREE.BufferAttribute(data.terrain.roadDistance, 1),
  };
  const terrainIndex = new THREE.BufferAttribute(tiling.indices, 1);
  const terrainMaterial = new THREE.ShaderMaterial({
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
      // Every triangle of the ground faces up, and the camera is always above it.
      side: THREE.FrontSide,
  });
  const terrainTiles = tiling.tiles.map((tile) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", terrainAttributes.position);
    geometry.setAttribute("normal", terrainAttributes.normal);
    geometry.setAttribute("aRoad", terrainAttributes.aRoad);
    geometry.setIndex(terrainIndex);
    geometry.setDrawRange(tile.start, tile.count);
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(...tile.centre), tile.radius);
    const mesh = new THREE.Mesh(geometry, terrainMaterial);
    mesh.matrixAutoUpdate = false;
    scene.add(mesh);
    return mesh;
  });

  // --- roads. Where one leaves another they overlap; the later one gives way by a hair of depth,
  // so the join does not flicker. Only a constant hair: an offset that grows with the slope of the
  // surface would sink distant road, seen at a shallow angle, into the ground under it.
  const roadUniforms = {
    ...shared,
    uRoadAlbedo: { value: textures.asphaltAlbedo },
    uRoadNormal: { value: textures.asphaltNormal },
    uRoadArh: { value: textures.asphaltArh },
    uHalfWidth: { value: info.road.halfWidthM },
  };
  const roads = data.routes.map((route, order) => {
    const mesh = new THREE.Mesh(
      buildRoadGeometry(route.centreline, info.road.halfWidthM, route.info.spacingM, route.info.closed),
      new THREE.ShaderMaterial({
        uniforms: roadUniforms,
        vertexShader: ROAD_VERTEX,
        fragmentShader: ROAD_FRAGMENT,
        side: THREE.DoubleSide,
        polygonOffset: order > 0,
        polygonOffsetFactor: 0,
        polygonOffsetUnits: order * 2,
      }),
    );
    mesh.frustumCulled = false;
    mesh.renderOrder = 1;
    scene.add(mesh);
    return mesh;
  });

  // --- rocks and edge blocks. They share the ground's textures and cast into the near shadows.
  const terrainUniforms = terrainMaterial.uniforms;
  const props = createProps(data.rocks, data.blocks, terrainUniforms);
  for (const mesh of props.meshes) scene.add(mesh);

  // --- near shadows: the ground around the camera, seen from the sun
  const shadowTarget = new THREE.WebGLRenderTarget(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
  const shadowDepth = new THREE.DepthTexture(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE, THREE.UnsignedIntType);
  shadowDepth.minFilter = shadowDepth.magFilter = THREE.NearestFilter;
  shadowTarget.depthTexture = shadowDepth;
  shared.uShadowMap.value = shadowDepth;
  const shadowCamera = new THREE.OrthographicCamera(
    -SHADOW_RANGE_M,
    SHADOW_RANGE_M,
    SHADOW_RANGE_M,
    -SHADOW_RANGE_M,
    SHADOW_DISTANCE_M - SHADOW_DEPTH_M / 2,
    SHADOW_DISTANCE_M + SHADOW_DEPTH_M / 2,
  );
  const depthOnly = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide });
  const toTexture = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
  const sunDir = shared.uSunDir.value;

  function renderShadows(): void {
    // Move in whole texels, or the shadow edges crawl as the camera moves.
    const texel = (SHADOW_RANGE_M * 2) / SHADOW_MAP_SIZE;
    shadowCamera.position.copy(sunDir).multiplyScalar(SHADOW_DISTANCE_M);
    shadowCamera.lookAt(0, 0, 0);
    shadowCamera.updateMatrixWorld();
    const local = camera.position.clone().applyMatrix4(shadowCamera.matrixWorldInverse);
    local.x = Math.round(local.x / texel) * texel;
    local.y = Math.round(local.y / texel) * texel;
    local.z = -SHADOW_DISTANCE_M;
    shadowCamera.position.copy(local.applyMatrix4(shadowCamera.matrixWorld)).addScaledVector(sunDir, SHADOW_DISTANCE_M);
    shadowCamera.updateMatrixWorld();
    shadowCamera.updateProjectionMatrix();
    shared.uShadowMatrix.value
      .copy(toTexture)
      .multiply(shadowCamera.projectionMatrix)
      .multiply(shadowCamera.matrixWorldInverse);

    skyMesh.visible = seaMesh.visible = false;
    for (const road of roads) road.visible = false;
    scene.overrideMaterial = depthOnly;
    renderer.setRenderTarget(shadowTarget);
    renderer.clear();
    renderer.render(scene, shadowCamera);
    renderer.setRenderTarget(null);
    scene.overrideMaterial = null;
    skyMesh.visible = seaMesh.visible = true;
    for (const road of roads) road.visible = true;
  }

  // --- finish: bloom, the eye's adaptation, tone mapping and grain (see post.ts)
  const finish = createFinish(renderer);
  let lastTimeS: number | null = null;

  return {
    camera,
    look,
    get triangles() {
      return renderer.info.render.triangles;
    },
    setSun,
    render(timeS) {
      shared.uTime.value = timeS;
      shared.uHaze.value.set(look.hazeDensity, 1 / look.hazeScaleHeightM, 1);
      camera.updateMatrixWorld();
      props.update(camera.position.x, camera.position.z);
      renderShadows();
      finish.render(scene, camera, lastTimeS === null ? 0 : timeS - lastTimeS, timeS, sunDir);
      lastTimeS = timeS;
    },
    resize(width, height, pixelRatio) {
      renderer.setPixelRatio(pixelRatio);
      renderer.setSize(width, height, false);
      finish.setSize(Math.round(width * pixelRatio), Math.round(height * pixelRatio));
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    },
    dispose() {
      // Everything on the GPU, then the context itself: each ride starts with a new canvas, and
      // the browser only allows a handful of live contexts.
      finish.dispose();
      shared.uNoise.value.dispose();
      shadowTarget.dispose();
      shadowDepth.dispose();
      depthOnly.dispose();
      props.dispose();
      for (const mesh of [skyMesh, seaMesh, ...roads]) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
      for (const tile of terrainTiles) tile.geometry.dispose();
      terrainMaterial.dispose();
      skyTarget.dispose();
      skyBakeQuad.geometry.dispose();
      skyBakeMaterial.dispose();
      for (const texture of Object.values(textures).flat()) texture.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
