import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { Canvas, extend, useFrame, useThree } from "@react-three/fiber";
import { OrbitControls, shaderMaterial } from "@react-three/drei";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";

/*
  3D Model -> Electron Cloud
  -------------------------------------------------
  Dependencies:
  npm install three @react-three/fiber @react-three/drei

  Supported inputs in this demo:
  - .glb   recommended, self-contained
  - .gltf  works best when dependencies are embedded or resolvable
  - .obj   geometry loads; external .mtl textures are not bundled here
  - .stl   geometry only
  - .fbx   basic import support

  What this version does:
  1. Load a 3D model.
  2. Traverse its mesh surfaces.
  3. Sample particles across those surfaces using an area-weighted triangle sampler.
  4. Render the samples as an animated 3D electron cloud.
  5. Keep the effect fully 3D under camera rotation.
*/

const NORMALIZED_MODEL_SIZE = 620;
const TRAIL_UNIFORM_COUNT = 6;

const DEFAULT_SAMPLE_SETTINGS = {
  particleCount: 90000,
  colorMode: "texture",
};

const DEFAULT_RENDER_SETTINGS = {
  assembleDuration: 2.6,
  pointSize: 2.15,
  glow: 0.9,
  opacity: 0.96,
  noiseScale: 1.2,
  noiseStrength: 14,
  pulseStrength: 6,
  surfaceOffset: 0,
  repelRadius: 88,
  repelStrength: 82,
  trailStrength: 38,
  vortexStrength: 26,
  revealStrength: 1.05,
  repelFollow: 15,
  repelSpring: 78,
  repelDamping: 18,
  trailDecay: 2.7,
  trailSpacing: 10,
};

function getInitialPanelPosition() {
  return {
    x: Math.max(18, window.innerWidth - 392),
    y: 92,
  };
}

const ModelParticleMaterial = shaderMaterial(
  {
    uTime: 0,

    // 基础外观
    uPointSize: 2.25,
    uGlow: 0.6,
    uOpacity: 1,

    // 入场聚合
    uAssembleProgress: 0,

    // 持续漂移
    uNoiseScale: 1.15,
    uNoiseStrength: 16,
    uPulseStrength: 7,
    uSurfaceOffset: 0,

    // 鼠标排斥场
    uRepelCenter: new THREE.Vector3(0, 0, 0),
    uRepelDirection: new THREE.Vector3(1, 0, 0),
    uRepelIntensity: 0,
    uRepelSpeed: 0,
    uRepelRadius: 88,
    uRepelStrength: 82,
    uTrailStrength: 38,
    uVortexStrength: 26,
    uRevealStrength: 1,

    uTrail0: new THREE.Vector4(0, 0, 0, 0),
    uTrail1: new THREE.Vector4(0, 0, 0, 0),
    uTrail2: new THREE.Vector4(0, 0, 0, 0),
    uTrail3: new THREE.Vector4(0, 0, 0, 0),
    uTrail4: new THREE.Vector4(0, 0, 0, 0),
    uTrail5: new THREE.Vector4(0, 0, 0, 0),

    uPixelRatio: Math.min(window.devicePixelRatio || 1, 2),
  },
  /* glsl */ `
    attribute vec3 aColor;
    attribute vec3 aNormal;
    attribute vec3 aEntryPosition;
    attribute float aSeed;
    attribute float aAlpha;
    attribute float aEnergy;
    attribute float aBirthDelay;

    varying vec3 vColor;
    varying float vAlpha;
    varying float vEnergy;
    varying float vShade;
    varying float vReveal;
    varying float vFlow;

    uniform float uTime;
    uniform float uPointSize;
    uniform float uNoiseScale;
    uniform float uNoiseStrength;
    uniform float uPulseStrength;
    uniform float uSurfaceOffset;
    uniform float uPixelRatio;
    uniform float uOpacity;
    uniform float uAssembleProgress;

    uniform vec3 uRepelCenter;
    uniform vec3 uRepelDirection;
    uniform float uRepelIntensity;
    uniform float uRepelSpeed;
    uniform float uRepelRadius;
    uniform float uRepelStrength;
    uniform float uTrailStrength;
    uniform float uVortexStrength;
    uniform float uRevealStrength;

    uniform vec4 uTrail0;
    uniform vec4 uTrail1;
    uniform vec4 uTrail2;
    uniform vec4 uTrail3;
    uniform vec4 uTrail4;
    uniform vec4 uTrail5;

    float hash(vec3 p) {
      p = fract(p * 0.3183099 + vec3(0.17, 0.31, 0.47));
      p *= 17.0;
      return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
    }

    float noise(vec3 x) {
      vec3 i = floor(x);
      vec3 f = fract(x);
      f = f * f * (3.0 - 2.0 * f);

      float n000 = hash(i + vec3(0.0, 0.0, 0.0));
      float n100 = hash(i + vec3(1.0, 0.0, 0.0));
      float n010 = hash(i + vec3(0.0, 1.0, 0.0));
      float n110 = hash(i + vec3(1.0, 1.0, 0.0));
      float n001 = hash(i + vec3(0.0, 0.0, 1.0));
      float n101 = hash(i + vec3(1.0, 0.0, 1.0));
      float n011 = hash(i + vec3(0.0, 1.0, 1.0));
      float n111 = hash(i + vec3(1.0, 1.0, 1.0));

      float nx00 = mix(n000, n100, f.x);
      float nx10 = mix(n010, n110, f.x);
      float nx01 = mix(n001, n101, f.x);
      float nx11 = mix(n011, n111, f.x);

      float nxy0 = mix(nx00, nx10, f.y);
      float nxy1 = mix(nx01, nx11, f.y);

      return mix(nxy0, nxy1, f.z);
    }

    float fbm(vec3 p) {
      float total = 0.0;
      float amplitude = 0.5;
      for (int i = 0; i < 3; i++) {
        total += amplitude * noise(p);
        p *= 2.03;
        amplitude *= 0.5;
      }
      return total;
    }

    float smoother(float t) {
      t = clamp(t, 0.0, 1.0);
      return t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
    }

    vec3 safeNormalize(vec3 value, vec3 fallback) {
      float len = length(value);
      return len > 0.0001 ? value / len : fallback;
    }

    float fieldFalloff(float distanceValue, float radius) {
      float t = clamp(1.0 - distanceValue / max(radius, 0.0001), 0.0, 1.0);
      return t * t * (3.0 - 2.0 * t);
    }

    void applyTrail(
      vec4 trail,
      vec3 targetPos,
      vec3 normalDir,
      float assembleEase,
      inout vec3 offset,
      inout float reveal,
      inout float flowMask
    ) {
      float life = clamp(trail.w, 0.0, 1.0);
      vec3 delta = targetPos - trail.xyz;
      float trailDistance = length(delta);
      float field = fieldFalloff(trailDistance, uRepelRadius * 0.68) * life * assembleEase;
      vec3 radialDir = safeNormalize(delta, normalDir);
      vec3 crossFallback = safeNormalize(cross(radialDir, vec3(0.0, 1.0, 0.0)), normalDir);
      vec3 swirlDir = safeNormalize(cross(radialDir, normalDir + uRepelDirection * 0.72), crossFallback);
      float wake = sin(uTime * 5.8 + aSeed * 42.0 + trailDistance * 0.085);

      offset += radialDir * field * uTrailStrength * 0.34;
      offset += uRepelDirection * field * uTrailStrength * (0.18 + uRepelSpeed * 0.5);
      offset += normalDir * field * uTrailStrength * 0.18;
      offset += swirlDir * field * uVortexStrength * wake * (0.48 + uRepelSpeed * 0.62);

      reveal += field * 0.62;
      flowMask += field;
    }

    void main() {
      vec3 normalDir = safeNormalize(aNormal, vec3(0.0, 1.0, 0.0));

      float delayedProgress = clamp(
        (uAssembleProgress - aBirthDelay) / max(0.0001, 1.0 - aBirthDelay),
        0.0,
        1.0
      );

      float assembleEase = smoother(delayedProgress);
      float settle = sin(delayedProgress * 3.14159265) * (1.0 - delayedProgress) * 0.045;

      vec3 targetPos = position;
      vec3 pos = mix(aEntryPosition, targetPos, clamp(assembleEase + settle, 0.0, 1.04));

      float pulse =
        sin(uTime * 1.15 + aSeed * 18.0) *
        uPulseStrength *
        assembleEase;

      pos += normalDir * (uSurfaceOffset + pulse);

      vec3 p = vec3(
        targetPos.x * 0.0042 * uNoiseScale + aSeed * 7.31,
        targetPos.y * 0.0042 * uNoiseScale - aSeed * 3.91,
        targetPos.z * 0.0042 * uNoiseScale + uTime * 0.11
      );

      float n1 = fbm(p);
      float n2 = fbm(p + vec3(5.23, 2.61, 7.19));
      float n3 = fbm(p + vec3(9.13, 4.37, 1.83));

      vec3 drift = vec3(n1 - 0.5, n2 - 0.5, n3 - 0.5);
      pos += drift * uNoiseStrength * mix(0.62, 1.24, aEnergy) * assembleEase;

      vec3 interactionOffset = vec3(0.0);
      float reveal = 0.0;
      float flowMask = 0.0;

      vec3 repelDelta = targetPos - uRepelCenter;
      float repelDistance = length(repelDelta);
      float repelField = fieldFalloff(repelDistance, uRepelRadius) * uRepelIntensity * assembleEase;
      float coreField = fieldFalloff(repelDistance, uRepelRadius * 0.36) * uRepelIntensity * assembleEase;
      vec3 radialDir = safeNormalize(repelDelta, normalDir);
      vec3 repelFlowDir = safeNormalize(mix(radialDir, uRepelDirection, 0.42 + uRepelSpeed * 0.22), radialDir);
      vec3 fallbackSwirl = safeNormalize(cross(radialDir, vec3(0.0, 1.0, 0.0)), normalDir);
      vec3 vortexDir = safeNormalize(cross(radialDir, normalDir + uRepelDirection * 0.82), fallbackSwirl);
      float vortexWave = sin(uTime * 6.6 + aSeed * 44.0 + repelDistance * 0.066);

      interactionOffset += radialDir * repelField * uRepelStrength * mix(0.78, 1.22, aEnergy);
      interactionOffset += repelFlowDir * repelField * uRepelStrength * (0.22 + uRepelSpeed * 0.36);
      interactionOffset += normalDir * repelField * uRepelStrength * 0.2;
      interactionOffset += vortexDir * repelField * uVortexStrength * vortexWave * (0.55 + uRepelSpeed * 0.58);

      reveal += coreField * uRevealStrength;
      flowMask += repelField * 0.45;

      applyTrail(uTrail0, targetPos, normalDir, assembleEase, interactionOffset, reveal, flowMask);
      applyTrail(uTrail1, targetPos, normalDir, assembleEase, interactionOffset, reveal, flowMask);
      applyTrail(uTrail2, targetPos, normalDir, assembleEase, interactionOffset, reveal, flowMask);
      applyTrail(uTrail3, targetPos, normalDir, assembleEase, interactionOffset, reveal, flowMask);
      applyTrail(uTrail4, targetPos, normalDir, assembleEase, interactionOffset, reveal, flowMask);
      applyTrail(uTrail5, targetPos, normalDir, assembleEase, interactionOffset, reveal, flowMask);

      pos += interactionOffset;

      vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
      gl_Position = projectionMatrix * mvPosition;

      float perspectiveScale = 480.0 / max(90.0, -mvPosition.z);
      float interactionSize = 1.0 + clamp(reveal * 0.45 + flowMask * 0.22, 0.0, 0.9);

      gl_PointSize =
        uPointSize *
        uPixelRatio *
        perspectiveScale *
        mix(0.76, 1.44, aEnergy) *
        interactionSize;

      vec3 viewNormal = safeNormalize(normalMatrix * normalDir, normalDir);
      vec3 lightDir = normalize(vec3(-0.42, 0.72, 0.54));
      vec3 fillDir = normalize(vec3(0.62, -0.24, -0.74));
      vec3 viewDir = safeNormalize(-mvPosition.xyz, vec3(0.0, 0.0, 1.0));
      float keyLight = max(dot(viewNormal, lightDir), 0.0);
      float fillLight = max(dot(viewNormal, fillDir), 0.0);
      float rim = pow(1.0 - max(dot(viewNormal, viewDir), 0.0), 2.15);
      float heightTone = smoothstep(-320.0, 320.0, targetPos.y);

      vColor = aColor;
      vAlpha = aAlpha * uOpacity;
      vEnergy = aEnergy;
      vShade = 0.34 + keyLight * 1.03 + fillLight * 0.26 + rim * 0.48 + heightTone * 0.18;
      vShade += clamp(reveal, 0.0, 1.0) * 0.58;
      vReveal = clamp(reveal, 0.0, 1.35);
      vFlow = clamp(flowMask, 0.0, 1.25);
    }
  `,
  /* glsl */ `
    varying vec3 vColor;
    varying float vAlpha;
    varying float vEnergy;
    varying float vShade;
    varying float vReveal;
    varying float vFlow;

    uniform float uGlow;

    void main() {
      vec2 uv = gl_PointCoord.xy - 0.5;
      float radius = length(uv);
      float shell = 1.0 - smoothstep(0.08, 0.5, radius);
      float core = 1.0 - smoothstep(0.0, 0.22, radius);
      float halo = 1.0 - smoothstep(0.0, 0.5, radius);
      float edge = (1.0 - smoothstep(0.28, 0.5, radius)) * smoothstep(0.08, 0.38, radius);

      vec3 color = vColor * vShade;
      color += core * vec3(0.42, 0.68, 1.18) * uGlow * (0.7 + vEnergy * 0.75);
      color += vReveal * vec3(0.85, 1.12, 1.85) * uGlow * (0.56 + core * 1.48);
      color += vFlow * edge * vec3(0.2, 0.72, 1.35) * uGlow;
      color += halo * vReveal * vec3(0.18, 0.36, 0.72) * uGlow;
      color *= mix(0.84, 1.42, vEnergy);

      float alpha = shell * vAlpha * (0.72 + min(vShade, 1.6) * 0.18);
      alpha += core * vReveal * 0.24;
      alpha = clamp(alpha, 0.0, 1.0);
      gl_FragColor = vec4(color, alpha);
    }
  `
);

extend({ ModelParticleMaterial });

function formatCount(value) {
  return new Intl.NumberFormat("zh-CN").format(value || 0);
}

function getExtension(filename = "") {
  const match = filename.toLowerCase().match(/\.([a-z0-9]+)$/);
  return match ? match[1] : "";
}

function makeDefaultMaterial(color = 0x8fd0ff) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: 0.42,
    metalness: 0.08,
  });
}

function createDemoModel() {
  const root = new THREE.Group();

  const knot = new THREE.Mesh(
    new THREE.TorusKnotGeometry(170, 52, 360, 48, 2, 3),
    makeDefaultMaterial(0x8ab8ff)
  );
  knot.rotation.set(0.62, 0.42, 0.18);
  root.add(knot);

  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(280, 8, 18, 180),
    makeDefaultMaterial(0x6fe7ff)
  );
  ring.rotation.set(Math.PI / 2.3, 0.25, 0.12);
  root.add(ring);

  return root;
}

function disposeMaterial(material) {
  if (!material) return;
  const list = Array.isArray(material) ? material : [material];
  list.forEach((mat) => {
    Object.values(mat).forEach((value) => {
      if (value && typeof value === "object" && value.isTexture) value.dispose();
    });
    mat.dispose?.();
  });
}

function disposeObject3D(object) {
  if (!object) return;
  object.traverse((child) => {
    if (child.geometry) child.geometry.dispose?.();
    if (child.material) disposeMaterial(child.material);
  });
}

function ensureRenderableMaterials(root) {
  root.traverse((child) => {
    if (!child.isMesh) return;
    if (!child.geometry?.attributes?.normal) child.geometry?.computeVertexNormals?.();
    if (!child.material) child.material = makeDefaultMaterial();
  });
}

async function loadModelFromObjectUrl(url, filename) {
  const extension = getExtension(filename);

  if (extension === "glb" || extension === "gltf") {
    const loader = new GLTFLoader();
    const gltf = await loader.loadAsync(url);
    const scene = gltf.scene || gltf.scenes?.[0];
    if (!scene) throw new Error("GLTF 文件未包含可渲染场景。");
    ensureRenderableMaterials(scene);
    return { object: scene, extension };
  }

  if (extension === "obj") {
    const loader = new OBJLoader();
    const object = await loader.loadAsync(url);
    ensureRenderableMaterials(object);
    return { object, extension };
  }

  if (extension === "stl") {
    const loader = new STLLoader();
    const geometry = await loader.loadAsync(url);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, makeDefaultMaterial(0x93d7ff));
    const root = new THREE.Group();
    root.add(mesh);
    return { object: root, extension };
  }

  if (extension === "fbx") {
    const loader = new FBXLoader();
    const object = await loader.loadAsync(url);
    ensureRenderableMaterials(object);
    return { object, extension };
  }

  throw new Error("暂不支持该模型格式。请上传 GLB、GLTF、OBJ、STL 或 FBX。");
}

function useModelSource(source) {
  const [state, setState] = useState({
    object: null,
    status: "idle",
    error: "",
    extension: "demo",
  });

  useEffect(() => {
    let active = true;
    let loadedObject = null;

    async function run() {
      if (!source || source.kind === "demo") {
        const demo = createDemoModel();
        if (!active) {
          disposeObject3D(demo);
          return;
        }
        setState({ object: demo, status: "ready", error: "", extension: "demo" });
        loadedObject = demo;
        return;
      }

      setState({ object: null, status: "loading", error: "", extension: getExtension(source.name) });

      try {
        const result = await loadModelFromObjectUrl(source.url, source.name);
        if (!active) {
          disposeObject3D(result.object);
          return;
        }
        loadedObject = result.object;
        setState({ object: result.object, status: "ready", error: "", extension: result.extension });
      } catch (error) {
        if (!active) return;
        setState({
          object: null,
          status: "error",
          error: error instanceof Error ? error.message : "模型加载失败。",
          extension: getExtension(source.name),
        });
      }
    }

    run();

    return () => {
      active = false;
      if (loadedObject) disposeObject3D(loadedObject);
    };
  }, [source]);

  return state;
}

function computeGeometryArea(geometry) {
  const position = geometry.getAttribute("position");
  if (!position) return 0;

  const index = geometry.getIndex();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  let area = 0;

  const readVertex = (target, vertexIndex) => {
    target.fromBufferAttribute(position, vertexIndex);
  };

  if (index) {
    for (let i = 0; i < index.count; i += 3) {
      readVertex(a, index.getX(i));
      readVertex(b, index.getX(i + 1));
      readVertex(c, index.getX(i + 2));
      ab.subVectors(b, a);
      ac.subVectors(c, a);
      area += ab.cross(ac).length() * 0.5;
    }
  } else {
    for (let i = 0; i < position.count; i += 3) {
      readVertex(a, i);
      readVertex(b, i + 1);
      readVertex(c, i + 2);
      ab.subVectors(b, a);
      ac.subVectors(c, a);
      area += ab.cross(ac).length() * 0.5;
    }
  }

  return area;
}

function getMaterialColor(material) {
  const mat = Array.isArray(material) ? material[0] : material;
  if (mat?.color?.isColor) return mat.color.clone();
  return new THREE.Color(0x91d5ff);
}

function createTexturePixelSampler(texture) {
  const image = texture?.image || texture?.source?.data;
  const width = image?.videoWidth || image?.naturalWidth || image?.width;
  const height = image?.videoHeight || image?.naturalHeight || image?.height;

  if (!image || !width || !height) return null;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;

  try {
    context.drawImage(image, 0, 0, width, height);
  } catch {
    return null;
  }

  const pixels = context.getImageData(0, 0, width, height).data;
  const uv = new THREE.Vector2();

  return (inputUv, targetColor = new THREE.Color()) => {
    uv.copy(inputUv);
    texture.transformUv(uv);

    const x = Math.min(width - 1, Math.max(0, Math.floor(uv.x * (width - 1))));
    const y = Math.min(height - 1, Math.max(0, Math.floor(uv.y * (height - 1))));
    const index = (y * width + x) * 4;

    targetColor.setRGB(
      pixels[index] / 255,
      pixels[index + 1] / 255,
      pixels[index + 2] / 255
    );

    return targetColor;
  };
}

function getTriangleMaterialIndex(geometry, material, triangleIndex) {
  if (!Array.isArray(material) || material.length <= 1) return 0;

  const groups = geometry.groups;
  if (!groups || groups.length === 0) return 0;

  const elementStart = triangleIndex * 3;
  const group = groups.find(
    (entry) => elementStart >= entry.start && elementStart < entry.start + entry.count
  );

  return group?.materialIndex ?? 0;
}

function buildTriangleSamplerEntry(mesh) {
  const geometry = mesh.geometry.clone();
  if (!geometry.getAttribute("normal")) geometry.computeVertexNormals();

  const positionAttr = geometry.getAttribute("position");
  const normalAttr = geometry.getAttribute("normal");
  const uvAttr = geometry.getAttribute("uv");
  const colorAttr = geometry.getAttribute("color");
  const indexAttr = geometry.getIndex();
  const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];

  const triangleCount = indexAttr ? indexAttr.count / 3 : positionAttr.count / 3;
  const cumulativeAreas = new Float32Array(triangleCount);
  const triangleMaterialIndices = new Uint16Array(triangleCount);

  const areaA = new THREE.Vector3();
  const areaB = new THREE.Vector3();
  const areaC = new THREE.Vector3();
  const areaAB = new THREE.Vector3();
  const areaAC = new THREE.Vector3();

  let totalArea = 0;

  const readPosition = (target, vertexIndex) => {
    target.fromBufferAttribute(positionAttr, vertexIndex);
  };

  for (let triangleIndex = 0; triangleIndex < triangleCount; triangleIndex++) {
    const base = triangleIndex * 3;
    const i0 = indexAttr ? indexAttr.getX(base) : base;
    const i1 = indexAttr ? indexAttr.getX(base + 1) : base + 1;
    const i2 = indexAttr ? indexAttr.getX(base + 2) : base + 2;

    readPosition(areaA, i0);
    readPosition(areaB, i1);
    readPosition(areaC, i2);

    areaAB.subVectors(areaB, areaA);
    areaAC.subVectors(areaC, areaA);
    totalArea += areaAB.cross(areaAC).length() * 0.5;
    cumulativeAreas[triangleIndex] = totalArea;

    triangleMaterialIndices[triangleIndex] = getTriangleMaterialIndex(
      geometry,
      materials,
      triangleIndex
    );
  }

  const materialInfos = materials.map((mat) => ({
    baseColor: getMaterialColor(mat),
    textureSampler: createTexturePixelSampler(mat?.map || null),
  }));

  return {
    geometry,
    positionAttr,
    normalAttr,
    uvAttr,
    colorAttr,
    indexAttr,
    triangleCount,
    totalArea: Math.max(totalArea, 1e-6),
    cumulativeAreas,
    triangleMaterialIndices,
    materialInfos,
    hasVertexColor: Boolean(colorAttr),
    hasUv: Boolean(uvAttr),
    worldMatrix: mesh.matrixWorld.clone(),
    normalMatrix: new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld),
    area: Math.max(computeGeometryArea(geometry), 1e-6),
  };
}

function sampleTriangleIndex(entry, randomValue) {
  const target = randomValue * entry.totalArea;
  let low = 0;
  let high = entry.cumulativeAreas.length - 1;

  while (low < high) {
    const middle = (low + high) >> 1;
    if (entry.cumulativeAreas[middle] < target) low = middle + 1;
    else high = middle;
  }

  return low;
}

function readTriangleVertexIndices(entry, triangleIndex) {
  const base = triangleIndex * 3;
  return {
    i0: entry.indexAttr ? entry.indexAttr.getX(base) : base,
    i1: entry.indexAttr ? entry.indexAttr.getX(base + 1) : base + 1,
    i2: entry.indexAttr ? entry.indexAttr.getX(base + 2) : base + 2,
  };
}

function barycentricSample() {
  const r1 = Math.random();
  const r2 = Math.random();
  const s1 = Math.sqrt(r1);
  return {
    w0: 1 - s1,
    w1: s1 * (1 - r2),
    w2: s1 * r2,
  };
}

function interpolateVector3FromAttribute(attribute, i0, i1, i2, weights, target) {
  const a = new THREE.Vector3().fromBufferAttribute(attribute, i0);
  const b = new THREE.Vector3().fromBufferAttribute(attribute, i1);
  const c = new THREE.Vector3().fromBufferAttribute(attribute, i2);
  return target
    .copy(a).multiplyScalar(weights.w0)
    .addScaledVector(b, weights.w1)
    .addScaledVector(c, weights.w2);
}

function interpolateVector2FromAttribute(attribute, i0, i1, i2, weights, target) {
  const a = new THREE.Vector2().fromBufferAttribute(attribute, i0);
  const b = new THREE.Vector2().fromBufferAttribute(attribute, i1);
  const c = new THREE.Vector2().fromBufferAttribute(attribute, i2);
  return target
    .copy(a).multiplyScalar(weights.w0)
    .addScaledVector(b, weights.w1)
    .addScaledVector(c, weights.w2);
}

function interpolateColorFromAttribute(attribute, i0, i1, i2, weights, target) {
  const a = new THREE.Color().fromBufferAttribute(attribute, i0);
  const b = new THREE.Color().fromBufferAttribute(attribute, i1);
  const c = new THREE.Color().fromBufferAttribute(attribute, i2);

  target.copy(a).multiplyScalar(weights.w0);
  target.add(b.multiplyScalar(weights.w1));
  target.add(c.multiplyScalar(weights.w2));
  return target;
}

function sampleColor({ colorMode, sampledColor, materialInfo, normal, normalizedY, uv }) {
  if (colorMode === "vertex" && sampledColor) {
    return sampledColor.clone();
  }

  if (colorMode === "texture") {
    if (uv && materialInfo.textureSampler) {
      const sampledTextureColor = materialInfo.textureSampler(uv, new THREE.Color());
      return sampledTextureColor.multiply(materialInfo.baseColor.clone());
    }
    if (sampledColor) return sampledColor.clone();
    return materialInfo.baseColor.clone();
  }

  if (colorMode === "material") {
    if (uv && materialInfo.textureSampler) {
      const sampledTextureColor = materialInfo.textureSampler(uv, new THREE.Color());
      return sampledTextureColor.multiply(materialInfo.baseColor.clone());
    }
    if (sampledColor) return sampledColor.clone();
    return materialInfo.baseColor.clone();
  }

  if (colorMode === "normal") {
    return new THREE.Color(
      normal.x * 0.5 + 0.5,
      normal.y * 0.5 + 0.5,
      normal.z * 0.5 + 0.5
    );
  }

  if (colorMode === "height") {
    const t = THREE.MathUtils.clamp(normalizedY, 0, 1);
    return new THREE.Color().setRGB(
      0.28 + t * 0.55,
      0.52 + t * 0.28,
      0.92 - t * 0.18
    );
  }

  if (colorMode === "cyan") {
    return new THREE.Color(0x8fe7ff);
  }

  return materialInfo.baseColor.clone();
}

function distributeParticleCounts(meshEntries, totalParticles) {
  const totalArea = meshEntries.reduce((sum, entry) => sum + entry.area, 0);
  const raw = meshEntries.map((entry) => (entry.area / totalArea) * totalParticles);
  const counts = raw.map((value) => Math.floor(value));
  let remainder = totalParticles - counts.reduce((sum, value) => sum + value, 0);

  const fractions = raw
    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .sort((a, b) => b.fraction - a.fraction);

  let cursor = 0;
  while (remainder > 0 && fractions.length > 0) {
    counts[fractions[cursor % fractions.length].index] += 1;
    remainder -= 1;
    cursor += 1;
  }

  return counts;
}

function buildParticleGeometryFromModel(object, sampleSettings) {
  const root = object.clone(true);
  root.updateMatrixWorld(true);

  const bounds = new THREE.Box3().setFromObject(root);
  const center = bounds.getCenter(new THREE.Vector3());
  const size = bounds.getSize(new THREE.Vector3());
  const maxDimension = Math.max(size.x, size.y, size.z, 1);
  const fitScale = NORMALIZED_MODEL_SIZE / maxDimension;

  const meshEntries = [];

  root.traverse((child) => {
    if (!child.isMesh || !child.geometry?.getAttribute("position")) return;
    meshEntries.push(buildTriangleSamplerEntry(child));
  });

  if (meshEntries.length === 0) {
    throw new Error("模型中没有可采样的 Mesh 表面。");
  }
  function buildInteractionProxy(object, center, fitScale) {
    const proxy = new THREE.Group();
  
    object.updateMatrixWorld(true);
  
    object.traverse((child) => {
      if (!child.isMesh || !child.geometry) return;
  
      const geometry = child.geometry.clone();
      geometry.applyMatrix4(child.matrixWorld);
      geometry.translate(-center.x, -center.y, -center.z);
      geometry.scale(fitScale, fitScale, fitScale);
  
      const material = new THREE.MeshBasicMaterial({
        transparent: true,
        opacity: 0,
        depthWrite: false,
        colorWrite: false,
        side: THREE.DoubleSide,
      });
  
      const mesh = new THREE.Mesh(geometry, material);
      proxy.add(mesh);
    });
  
    return proxy;
  }
  const counts = distributeParticleCounts(meshEntries, sampleSettings.particleCount);
  const actualCount = counts.reduce((sum, count) => sum + count, 0);

  const positions = new Float32Array(actualCount * 3);
  const entryPositions = new Float32Array(actualCount * 3);
  const colors = new Float32Array(actualCount * 3);
  const normals = new Float32Array(actualCount * 3);
  const seeds = new Float32Array(actualCount);
  const alphas = new Float32Array(actualCount);
  const energies = new Float32Array(actualCount);
  const birthDelays = new Float32Array(actualCount);

  const localPosition = new THREE.Vector3();
  const worldPosition = new THREE.Vector3();
  const localNormal = new THREE.Vector3();
  const worldNormal = new THREE.Vector3();
  const uv = new THREE.Vector2();
  const sampledVertexColor = new THREE.Color();

  let cursor = 0;

  meshEntries.forEach((entry, entryIndex) => {
    const count = counts[entryIndex];

    for (let i = 0; i < count; i++) {
      const triangleIndex = sampleTriangleIndex(entry, Math.random());
      const { i0, i1, i2 } = readTriangleVertexIndices(entry, triangleIndex);
      const weights = barycentricSample();

      interpolateVector3FromAttribute(entry.positionAttr, i0, i1, i2, weights, localPosition);
      worldPosition.copy(localPosition).applyMatrix4(entry.worldMatrix);

      interpolateVector3FromAttribute(entry.normalAttr, i0, i1, i2, weights, localNormal);
      worldNormal.copy(localNormal).applyMatrix3(entry.normalMatrix).normalize();
      if (!Number.isFinite(worldNormal.x)) worldNormal.set(0, 1, 0);

      let sampledUv = null;
      if (entry.hasUv) {
        interpolateVector2FromAttribute(entry.uvAttr, i0, i1, i2, weights, uv);
        sampledUv = uv;
      }

      let vertexColor = null;
      if (entry.hasVertexColor) {
        interpolateColorFromAttribute(entry.colorAttr, i0, i1, i2, weights, sampledVertexColor);
        vertexColor = sampledVertexColor;
      }

      const materialInfo = entry.materialInfos[entry.triangleMaterialIndices[triangleIndex]] || {
        baseColor: new THREE.Color(0x91d5ff),
        textureSampler: null,
      };

      const centered = worldPosition.clone().sub(center).multiplyScalar(fitScale);
      const scatterDirection = new THREE.Vector3(
        Math.random() * 2 - 1,
        Math.random() * 2 - 1,
        Math.random() * 2 - 1
      ).normalize();
      
      const scatterRadius =
        NORMALIZED_MODEL_SIZE * (0.8 + Math.random() * 1.35);
      
      const entryPosition = centered
        .clone()
        .add(scatterDirection.multiplyScalar(scatterRadius));


birthDelays[cursor] = Math.random() * 0.42;

      const normalizedY = THREE.MathUtils.clamp((centered.y / NORMALIZED_MODEL_SIZE) + 0.5, 0, 1);

      const finalColor = sampleColor({
        colorMode: sampleSettings.colorMode,
        sampledColor: vertexColor,
        materialInfo,
        normal: worldNormal,
        normalizedY,
        uv: sampledUv,
      });

      const i3 = cursor * 3;
      positions[i3] = centered.x;
      positions[i3 + 1] = centered.y;
      positions[i3 + 2] = centered.z;

      colors[i3] = finalColor.r;
      colors[i3 + 1] = finalColor.g;
      colors[i3 + 2] = finalColor.b;

      normals[i3] = worldNormal.x;
      normals[i3 + 1] = worldNormal.y;
      normals[i3 + 2] = worldNormal.z;

      entryPositions[i3] = entryPosition.x;
      entryPositions[i3 + 1] = entryPosition.y;
      entryPositions[i3 + 2] = entryPosition.z;

      seeds[cursor] = Math.random();
      alphas[cursor] = 1;
      energies[cursor] = THREE.MathUtils.clamp(0.45 + Math.random() * 0.55, 0, 1);
      cursor += 1;
    }
  });

  meshEntries.forEach((entry) => entry.geometry.dispose());

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("aColor", new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute("aNormal", new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute("aSeed", new THREE.BufferAttribute(seeds, 1));
  geometry.setAttribute("aAlpha", new THREE.BufferAttribute(alphas, 1));
  geometry.setAttribute("aEnergy", new THREE.BufferAttribute(energies, 1));
  geometry.setAttribute(
    "aEntryPosition",
    new THREE.BufferAttribute(entryPositions, 3)
  );
  
  geometry.setAttribute(
    "aBirthDelay",
    new THREE.BufferAttribute(birthDelays, 1)
  );
  geometry.computeBoundingSphere();

  const interactionProxy = buildInteractionProxy(
    object,
    center,
    fitScale
  );
  
  return {
    geometry,
    interactionProxy,
    particleCount: actualCount,
    meshCount: meshEntries.length,
    originalSize: size,
  };
}

function ModelElectronCloud({
  object,
  sampleSettings,
  renderSettings,
  onStats
}) {
  const materialRef = useRef(null);
  const { pointer, camera, gl } = useThree();

  const raycaster = useMemo(() => new THREE.Raycaster(), []);
  const frameMovement = useMemo(() => new THREE.Vector3(), []);

  const introElapsed = useRef(0);
  const pointerInside = useRef(false);
  const repelCenter = useRef(new THREE.Vector3());
  const repelTargetCenter = useRef(new THREE.Vector3());
  const previousRepelCenter = useRef(new THREE.Vector3());
  const repelDirection = useRef(new THREE.Vector3(1, 0, 0));
  const repelValue = useRef(0);
  const repelVelocity = useRef(0);
  const repelTarget = useRef(0);
  const repelSpeed = useRef(0);
  const hasRepelCenter = useRef(false);
  const trailCursor = useRef(0);
  const trailDistance = useRef(0);
  const trailUniforms = useRef(null);

  if (trailUniforms.current == null) {
    trailUniforms.current = Array.from(
      { length: TRAIL_UNIFORM_COUNT },
      () => new THREE.Vector4(0, 0, 0, 0)
    );
  }
  const { particleCount, colorMode } = sampleSettings;

  const sampled = useMemo(() => {
    if (!object) return null;
    return buildParticleGeometryFromModel(object, { particleCount, colorMode });
  }, [
    object,
    particleCount,
    colorMode
  ]);

  useEffect(() => {
    const element = gl.domElement;
    const activatePointer = () => {
      pointerInside.current = true;
    };
    const deactivatePointer = () => {
      pointerInside.current = false;
      repelTarget.current = 0;
    };

    element.addEventListener("pointerenter", activatePointer);
    element.addEventListener("pointermove", activatePointer);
    element.addEventListener("pointerdown", activatePointer);
    element.addEventListener("pointerleave", deactivatePointer);
    element.addEventListener("pointercancel", deactivatePointer);
    window.addEventListener("blur", deactivatePointer);

    return () => {
      element.removeEventListener("pointerenter", activatePointer);
      element.removeEventListener("pointermove", activatePointer);
      element.removeEventListener("pointerdown", activatePointer);
      element.removeEventListener("pointerleave", deactivatePointer);
      element.removeEventListener("pointercancel", deactivatePointer);
      window.removeEventListener("blur", deactivatePointer);
    };
  }, [gl]);

  useEffect(() => {
    introElapsed.current = 0;
    repelValue.current = 0;
    repelVelocity.current = 0;
    repelTarget.current = 0;
    repelSpeed.current = 0;
    hasRepelCenter.current = false;
    trailCursor.current = 0;
    trailDistance.current = 0;
    repelDirection.current.set(1, 0, 0);
    trailUniforms.current.forEach((trail) => trail.set(0, 0, 0, 0));

    if (!sampled) return undefined;

    onStats?.({
      particleCount: sampled.particleCount,
      meshCount: sampled.meshCount,
      modelSize: sampled.originalSize,
    });

    return () => {
      sampled.geometry.dispose();

      sampled.interactionProxy?.traverse((child) => {
        child.geometry?.dispose?.();
        child.material?.dispose?.();
      });
    };
  }, [sampled, onStats]);

  useFrame(({ clock }, delta) => {
    if (!materialRef.current || !sampled) return;
    const dt = THREE.MathUtils.clamp(delta, 1 / 240, 0.05);

    introElapsed.current += dt;
    const rawProgress = Math.min(
      introElapsed.current / Math.max(renderSettings.assembleDuration, 0.001),
      1
    );

    materialRef.current.uAssembleProgress = rawProgress;

    let hasHit = false;
    if (pointerInside.current && sampled.interactionProxy) {
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObject(sampled.interactionProxy, true);
      hasHit = hits.length > 0;

      if (hasHit) {
        repelTarget.current = 1;
        repelTargetCenter.current.copy(hits[0].point);

        if (!hasRepelCenter.current) {
          repelCenter.current.copy(hits[0].point);
          previousRepelCenter.current.copy(hits[0].point);
          hasRepelCenter.current = true;
        }
      }
    }

    if (!hasHit) {
      repelTarget.current = 0;
    }

    previousRepelCenter.current.copy(repelCenter.current);

    if (hasRepelCenter.current && hasHit) {
      repelCenter.current.lerp(
        repelTargetCenter.current,
        1 - Math.exp(-dt * renderSettings.repelFollow)
      );
    }

    frameMovement.subVectors(repelCenter.current, previousRepelCenter.current);
    const movementDistance = frameMovement.length();
    const normalizedSpeed = THREE.MathUtils.clamp(movementDistance / dt / 520, 0, 1);
    repelSpeed.current = THREE.MathUtils.lerp(
      repelSpeed.current,
      hasHit ? normalizedSpeed : 0,
      1 - Math.exp(-dt * 8)
    );

    if (movementDistance > 0.001) {
      repelDirection.current.lerp(
        frameMovement.multiplyScalar(1 / movementDistance),
        1 - Math.exp(-dt * 14)
      ).normalize();
      trailDistance.current += movementDistance;
    } else {
      trailDistance.current += hasHit ? 0.35 : 0;
    }

    const trailDecay = Math.exp(-dt * renderSettings.trailDecay);
    trailUniforms.current.forEach((trail) => {
      trail.w *= trailDecay;
      if (trail.w < 0.002) trail.w = 0;
    });

    const shouldSeedTrail =
      hasHit &&
      hasRepelCenter.current &&
      (
        trailDistance.current >= renderSettings.trailSpacing ||
        trailUniforms.current.every((trail) => trail.w === 0)
      );

    if (shouldSeedTrail) {
      const trail = trailUniforms.current[trailCursor.current];
      trail.set(repelCenter.current.x, repelCenter.current.y, repelCenter.current.z, 1);
      trailCursor.current = (trailCursor.current + 1) % TRAIL_UNIFORM_COUNT;
      trailDistance.current = 0;
    }

    const stiffness = renderSettings.repelSpring;
    const damping = renderSettings.repelDamping;

    const acceleration =
      stiffness * (repelTarget.current - repelValue.current)
      - damping * repelVelocity.current;

    repelVelocity.current += acceleration * dt;
    repelValue.current += repelVelocity.current * dt;
    repelValue.current = THREE.MathUtils.clamp(
      repelValue.current,
      -0.16,
      1.25
    );

    materialRef.current.uTime = clock.elapsedTime;

    materialRef.current.uPointSize = renderSettings.pointSize;
    materialRef.current.uGlow = renderSettings.glow;
    materialRef.current.uOpacity = renderSettings.opacity;

    materialRef.current.uNoiseScale = renderSettings.noiseScale;
    materialRef.current.uNoiseStrength = renderSettings.noiseStrength;
    materialRef.current.uPulseStrength = renderSettings.pulseStrength;
    materialRef.current.uSurfaceOffset = renderSettings.surfaceOffset;

    materialRef.current.uRepelCenter.copy(repelCenter.current);
    materialRef.current.uRepelDirection.copy(repelDirection.current);
    materialRef.current.uRepelIntensity = Math.max(0, repelValue.current);
    materialRef.current.uRepelSpeed = repelSpeed.current;
    materialRef.current.uRepelRadius = renderSettings.repelRadius;
    materialRef.current.uRepelStrength = renderSettings.repelStrength;
    materialRef.current.uTrailStrength = renderSettings.trailStrength;
    materialRef.current.uVortexStrength = renderSettings.vortexStrength;
    materialRef.current.uRevealStrength = renderSettings.revealStrength;

    trailUniforms.current.forEach((trail, index) => {
      materialRef.current[`uTrail${index}`]?.copy(trail);
    });
  });

  if (!sampled) return null;

  return (
    <>
      <primitive object={sampled.interactionProxy} />

      <points geometry={sampled.geometry} frustumCulled={false}>
        <modelParticleMaterial
          ref={materialRef}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </points>
    </>
  );
}

function Scene({ object, sampleSettings, renderSettings, onStats }) {
  return (
    <>
      <color attach="background" args={["#040814"]} />
      <fog attach="fog" args={["#040814", 900, 1900]} />
      <ambientLight intensity={0.65} />
      <ModelElectronCloud
        object={object}
        sampleSettings={sampleSettings}
        renderSettings={renderSettings}
        onStats={onStats}
      />
      <OrbitControls
        enableDamping
        dampingFactor={0.075}
        rotateSpeed={0.52}
        zoomSpeed={0.72}
        minDistance={420}
        maxDistance={1750}
      />
    </>
  );
}

function Slider({ label, value, min, max, step, onChange, suffix = "" }) {
  return (
    <label className="control-row">
      <div className="control-row-head">
        <span>{label}</span>
        <strong>{value}{suffix}</strong>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </label>
  );
}

function Select({ label, value, onChange, options }) {
  return (
    <label className="select-row">
      <span>{label}</span>
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>{option.label}</option>
        ))}
      </select>
    </label>
  );
}

function useModelFileSource() {
  const [source, setSource] = useState({ kind: "demo" });

  useEffect(() => {
    return () => {
      if (source?.url?.startsWith("blob:")) URL.revokeObjectURL(source.url);
    };
  }, [source]);

  const loadFile = (file) => {
    if (!file) return;
    setSource((current) => {
      if (current?.url?.startsWith("blob:")) URL.revokeObjectURL(current.url);
      return {
        kind: "file",
        url: URL.createObjectURL(file),
        name: file.name,
      };
    });
  };

  

  const resetDemo = () => {
    setSource((current) => {
      if (current?.url?.startsWith("blob:")) URL.revokeObjectURL(current.url);
      return { kind: "demo" };
    });
  };

  return { source, loadFile, resetDemo };
}

export default function App() {
  const { source, loadFile, resetDemo } = useModelFileSource();
  const modelState = useModelSource(source);

  const [stats, setStats] = useState({
    particleCount: 0,
    meshCount: 0,
    modelSize: new THREE.Vector3(),
  });

  const [sampleSettings, setSampleSettings] = useState(() => ({ ...DEFAULT_SAMPLE_SETTINGS }));
  const [renderSettings, setRenderSettings] = useState(() => ({ ...DEFAULT_RENDER_SETTINGS }));

  const updateSampleSetting = (key, value) => {
    setSampleSettings((current) => ({ ...current, [key]: value }));
  };

  const updateRenderSetting = (key, value) => {
    setRenderSettings((current) => ({ ...current, [key]: value }));
  };

  const [panelPos, setPanelPos] = useState(getInitialPanelPosition);
  const dragRef = useRef(null);

  const startDragging = (event) => {
    if (event.button !== 0) return;
    dragRef.current = {
      offsetX: event.clientX - panelPos.x,
      offsetY: event.clientY - panelPos.y,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  useEffect(() => {
    const onMove = (event) => {
      if (!dragRef.current) return;
      const cardWidth = Math.min(360, window.innerWidth - 24);
      const cardHeight = Math.min(760, window.innerHeight - 24);
      const nextX = Math.min(
        Math.max(12, event.clientX - dragRef.current.offsetX),
        Math.max(12, window.innerWidth - cardWidth - 12)
      );
      const nextY = Math.min(
        Math.max(12, event.clientY - dragRef.current.offsetY),
        Math.max(12, window.innerHeight - cardHeight - 12)
      );
      setPanelPos({ x: nextX, y: nextY });
    };

    const onUp = () => {
      dragRef.current = null;
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, []);

  const resetEffect = () => {
    resetDemo();
    setSampleSettings({ ...DEFAULT_SAMPLE_SETTINGS });
    setRenderSettings({ ...DEFAULT_RENDER_SETTINGS });
  };

  const modelLabel = source.kind === "demo" ? "Built-in demo model" : source.name;
  const modelSize = stats.modelSize || new THREE.Vector3();

  return (
    <main className="app-shell">
      <style>{styles}</style>

      <section className="hero-copy">
        <p className="eyebrow">Three.js / React Three Fiber</p>
        <h1>3D Model to Electron Cloud</h1>
        <p className="hero-note">
          上传 GLB、GLTF、OBJ、STL 或 FBX。系统会在模型表面采样粒子，再把这些点渲染成可旋转的三维电子云。
        </p>
        <div className="status-pills">
          <span>{modelState.status === "loading" ? "Loading model" : modelState.status === "error" ? "Load failed" : "Model ready"}</span>
          <span>{formatCount(stats.particleCount)} particles</span>
          <span>{stats.meshCount || 0} meshes</span>
        </div>
      </section>

      <section className="canvas-wrap">
        <Canvas
          camera={{ position: [0, 0, 1060], fov: 42, near: 0.1, far: 3600 }}
          gl={{ antialias: true, alpha: false, powerPreference: "high-performance" }}
          dpr={[1, 2]}
        >
          <Scene
            object={modelState.object}
            sampleSettings={sampleSettings}
            renderSettings={renderSettings}
            onStats={setStats}
          />
        </Canvas>
        <div className="canvas-hint">拖动旋转 · 滚轮缩放 · 鼠标靠近会扰动粒子</div>
      </section>

      <aside className="floating-panel" style={{ left: `${panelPos.x}px`, top: `${panelPos.y}px` }}>
        <div className="panel-dragbar" onPointerDown={startDragging}>
          <div>
            <strong>Model Controls</strong>
            <span>拖动这里移动卡片</span>
          </div>
          <i />
        </div>

        <div className="panel-body">
          <label className="upload-card">
            <span>3D Model</span>
            <strong>上传 GLB / GLTF / OBJ / STL / FBX</strong>
            <input
              type="file"
              accept=".glb,.gltf,.obj,.stl,.fbx"
              onChange={(event) => loadFile(event.target.files?.[0])}
            />
          </label>

          <div className="model-meta">
            <div>
              <span>Current file</span>
              <strong>{modelLabel}</strong>
            </div>
            <div>
              <span>Format</span>
              <strong>{modelState.extension || "-"}</strong>
            </div>
            <div>
              <span>Original bounds</span>
              <strong>{modelSize.x?.toFixed?.(0) || 0} × {modelSize.y?.toFixed?.(0) || 0} × {modelSize.z?.toFixed?.(0) || 0}</strong>
            </div>
          </div>

          {modelState.error && <div className="error-box">{modelState.error}</div>}

          <div className="note-box">
            <strong>建议优先使用 GLB。</strong>
            <span>它通常是自包含格式，最适合网页导入。GLTF、OBJ、FBX 如果依赖外部贴图或材质文件，单文件上传时可能无法完整恢复。</span>
          </div>

          <div className="control-group">
            <h2>Sampling</h2>
            <Slider label="粒子数量" value={sampleSettings.particleCount} min={10000} max={180000} step={5000} onChange={(v) => updateSampleSetting("particleCount", v)} />
            <Select
              label="颜色模式"
              value={sampleSettings.colorMode}
              onChange={(v) => updateSampleSetting("colorMode", v)}
              options={[
                { value: "texture", label: "UV texture color" },
                { value: "material", label: "Texture / material" },
                { value: "vertex", label: "Vertex color" },
                { value: "normal", label: "Normal map style" },
                { value: "height", label: "Height gradient" },
                { value: "cyan", label: "Electric cyan" },
              ]}
            />
          </div>

          <div className="control-group">
            <h2>Appearance</h2>
            <Slider label="粒子大小" value={renderSettings.pointSize} min={0.45} max={5} step={0.05} onChange={(v) => updateRenderSetting("pointSize", v)} />
            <Slider label="辉光强度" value={renderSettings.glow} min={0} max={1.8} step={0.02} onChange={(v) => updateRenderSetting("glow", v)} />
            <Slider label="不透明度" value={renderSettings.opacity} min={0.05} max={1} step={0.01} onChange={(v) => updateRenderSetting("opacity", v)} />
            <Slider label="表面偏移" value={renderSettings.surfaceOffset} min={-30} max={80} step={1} onChange={(v) => updateRenderSetting("surfaceOffset", v)} />
          </div>

          <div className="control-group">
            <h2>Motion</h2>
            <Slider label="Noise strength" value={renderSettings.noiseStrength} min={0} max={88} step={1} onChange={(v) => updateRenderSetting("noiseStrength", v)} />
            <Slider label="Noise scale" value={renderSettings.noiseScale} min={0.2} max={3.6} step={0.01} onChange={(v) => updateRenderSetting("noiseScale", v)} />
            <Slider label="Pulse strength" value={renderSettings.pulseStrength} min={0} max={32} step={1} onChange={(v) => updateRenderSetting("pulseStrength", v)} />
          </div>

          <div className="control-group">
            <h2>Entrance</h2>
            <Slider
              label="Assemble duration"
              value={renderSettings.assembleDuration}
              min={0.4}
              max={6}
              step={0.1}
              onChange={(v) => updateRenderSetting("assembleDuration", v)}
            />
          </div>

          <div className="control-group">
            <h2>Interaction</h2>
            <Slider label="排斥半径" value={renderSettings.repelRadius} min={28} max={170} step={1} onChange={(v) => updateRenderSetting("repelRadius", v)} />
            <Slider label="排斥力度" value={renderSettings.repelStrength} min={0} max={180} step={1} onChange={(v) => updateRenderSetting("repelStrength", v)} />
            <Slider label="拖尾扩散" value={renderSettings.trailStrength} min={0} max={110} step={1} onChange={(v) => updateRenderSetting("trailStrength", v)} />
            <Slider label="涡流强度" value={renderSettings.vortexStrength} min={0} max={90} step={1} onChange={(v) => updateRenderSetting("vortexStrength", v)} />
            <Slider label="内部高亮" value={renderSettings.revealStrength} min={0} max={2.2} step={0.05} onChange={(v) => updateRenderSetting("revealStrength", v)} />
            <Slider label="跟随平滑" value={renderSettings.repelFollow} min={4} max={32} step={1} onChange={(v) => updateRenderSetting("repelFollow", v)} />
            <Slider label="回弹刚性" value={renderSettings.repelSpring} min={10} max={180} step={1} onChange={(v) => updateRenderSetting("repelSpring", v)} />
            <Slider label="回弹阻尼" value={renderSettings.repelDamping} min={4} max={42} step={1} onChange={(v) => updateRenderSetting("repelDamping", v)} />
            <Slider label="拖尾保留" value={renderSettings.trailDecay} min={0.8} max={5} step={0.1} onChange={(v) => updateRenderSetting("trailDecay", v)} />
          </div>

          <div className="button-row">
            <button type="button" onClick={resetEffect}>恢复示例</button>
            <button type="button" className="ghost" onClick={resetDemo}>清空导入</button>
          </div>
        </div>
      </aside>
    </main>
  );
}

const styles = `
  * { box-sizing: border-box; }
  html, body, #root { width: 100%; height: 100%; margin: 0; }
  body {
    overflow: hidden;
    background: #040814;
    font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  }

  .app-shell {
    position: relative;
    width: 100vw;
    height: 100vh;
    overflow: hidden;
    color: #f8fbff;
    background:
      radial-gradient(circle at 24% 18%, rgba(76, 119, 238, 0.25), transparent 28%),
      radial-gradient(circle at 76% 28%, rgba(39, 183, 255, 0.16), transparent 30%),
      linear-gradient(180deg, #071026 0%, #040814 56%, #02050e 100%);
  }

  .hero-copy {
    position: absolute;
    z-index: 3;
    left: 28px;
    top: 26px;
    width: min(620px, calc(100vw - 56px));
    pointer-events: none;
  }

  .eyebrow {
    margin: 0 0 10px;
    color: rgba(167, 198, 255, 0.88);
    font-size: 12px;
    letter-spacing: 0.14em;
    text-transform: uppercase;
  }

  .hero-copy h1 {
    margin: 0;
    font-size: clamp(34px, 4vw, 60px);
    line-height: 0.98;
    letter-spacing: -0.05em;
    font-weight: 720;
  }

  .hero-note {
    width: min(600px, 100%);
    margin: 14px 0 16px;
    color: rgba(226, 235, 255, 0.8);
    font-size: 14px;
    line-height: 1.65;
  }

  .status-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }

  .status-pills span {
    display: inline-flex;
    align-items: center;
    min-height: 30px;
    padding: 0 12px;
    border: 1px solid rgba(255, 255, 255, 0.12);
    border-radius: 999px;
    background: rgba(11, 18, 39, 0.58);
    backdrop-filter: blur(16px);
    color: rgba(237, 243, 255, 0.92);
    font-size: 12px;
  }

  .canvas-wrap {
    position: absolute;
    inset: 0;
  }

  .canvas-wrap canvas {
    display: block;
  }

  .canvas-hint {
    position: absolute;
    left: 28px;
    bottom: 24px;
    z-index: 2;
    padding: 10px 14px;
    border: 1px solid rgba(255, 255, 255, 0.1);
    border-radius: 999px;
    background: rgba(7, 13, 30, 0.56);
    color: rgba(231, 238, 252, 0.78);
    font-size: 12px;
    backdrop-filter: blur(18px);
  }

  .floating-panel {
    position: absolute;
    z-index: 5;
    width: min(360px, calc(100vw - 24px));
    max-height: calc(100vh - 24px);
    overflow: hidden;
    border: 1px solid rgba(255, 255, 255, 0.14);
    border-radius: 28px;
    background: rgba(6, 12, 26, 0.84);
    box-shadow: 0 28px 90px rgba(0, 0, 0, 0.42);
    backdrop-filter: blur(24px);
  }

  .panel-dragbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 16px 18px;
    cursor: grab;
    user-select: none;
    border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    background: rgba(255, 255, 255, 0.03);
  }

  .panel-dragbar:active { cursor: grabbing; }
  .panel-dragbar strong { display: block; font-size: 15px; letter-spacing: -0.02em; }
  .panel-dragbar span { display: block; margin-top: 4px; color: rgba(225, 234, 251, 0.58); font-size: 12px; }
  .panel-dragbar i {
    width: 34px;
    height: 6px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.2);
  }

  .panel-body {
    max-height: calc(100vh - 96px);
    overflow: auto;
    padding: 16px 16px 18px;
    scrollbar-width: thin;
  }

  .upload-card {
    position: relative;
    display: grid;
    align-content: center;
    min-height: 108px;
    padding: 16px;
    border: 1px dashed rgba(136, 184, 255, 0.42);
    border-radius: 22px;
    background: rgba(85, 134, 255, 0.08);
    cursor: pointer;
    transition: transform 160ms ease, border-color 160ms ease, background 160ms ease;
  }

  .upload-card:hover {
    transform: translateY(-1px);
    border-color: rgba(255, 255, 255, 0.62);
    background: rgba(255, 255, 255, 0.08);
  }

  .upload-card span {
    color: rgba(209, 223, 255, 0.64);
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.08em;
  }

  .upload-card strong {
    margin-top: 8px;
    color: #f7fbff;
    font-size: 14px;
    line-height: 1.45;
  }

  .upload-card input {
    position: absolute;
    inset: 0;
    opacity: 0;
    cursor: pointer;
  }

  .model-meta {
    display: grid;
    gap: 10px;
    margin-top: 14px;
    padding: 14px;
    border-radius: 20px;
    border: 1px solid rgba(255, 255, 255, 0.08);
    background: rgba(255, 255, 255, 0.04);
  }

  .model-meta div {
    display: grid;
    gap: 4px;
  }

  .model-meta span {
    color: rgba(212, 225, 255, 0.62);
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.08em;
  }

  .model-meta strong {
    color: rgba(245, 248, 255, 0.94);
    font-size: 13px;
    line-height: 1.45;
    word-break: break-word;
  }

  .error-box,
  .note-box {
    display: grid;
    gap: 6px;
    margin-top: 14px;
    padding: 12px 14px;
    border-radius: 18px;
    font-size: 12px;
    line-height: 1.55;
  }

  .error-box {
    border: 1px solid rgba(255, 116, 116, 0.22);
    background: rgba(159, 32, 48, 0.18);
    color: rgba(255, 221, 225, 0.92);
  }

  .note-box {
    border: 1px solid rgba(121, 208, 255, 0.18);
    background: rgba(51, 146, 221, 0.12);
    color: rgba(222, 240, 255, 0.88);
  }

  .note-box strong {
    color: #edf7ff;
    font-size: 12px;
  }

  .note-box span {
    color: rgba(222, 240, 255, 0.78);
  }

  .control-group {
    margin-top: 16px;
    padding-top: 14px;
    border-top: 1px solid rgba(255, 255, 255, 0.08);
  }

  .control-group h2 {
    margin: 0 0 12px;
    color: rgba(235, 241, 255, 0.92);
    font-size: 13px;
    font-weight: 650;
    letter-spacing: -0.01em;
  }

  .control-row {
    display: block;
    margin-bottom: 12px;
  }

  .control-row-head,
  .select-row {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    align-items: center;
    margin-bottom: 8px;
    color: rgba(220, 230, 249, 0.78);
    font-size: 12px;
  }

  .control-row-head strong {
    color: rgba(245, 248, 255, 0.92);
    font-weight: 620;
  }

  input[type="range"] {
    width: 100%;
    accent-color: #97c8ff;
  }

  .select-row select {
    width: 164px;
    min-height: 34px;
    border-radius: 12px;
    border: 1px solid rgba(255, 255, 255, 0.1);
    background: rgba(255, 255, 255, 0.08);
    color: #f5f8ff;
    padding: 0 10px;
    outline: none;
  }

  .select-row option {
    background: #091220;
    color: #f5f8ff;
  }

  .button-row {
    display: flex;
    gap: 10px;
    margin-top: 18px;
  }

  .button-row button {
    flex: 1;
    min-height: 42px;
    border: none;
    border-radius: 16px;
    background: #eef6ff;
    color: #091220;
    cursor: pointer;
    font-size: 13px;
    font-weight: 650;
    transition: transform 160ms ease, opacity 160ms ease, background 160ms ease;
  }

  .button-row button:hover {
    transform: translateY(-1px);
    opacity: 0.96;
  }

  .button-row button.ghost {
    color: #edf5ff;
    background: rgba(255, 255, 255, 0.1);
    border: 1px solid rgba(255, 255, 255, 0.12);
  }

  @media (max-width: 900px) {
    .hero-copy {
      left: 18px;
      top: 18px;
      width: calc(100vw - 36px);
    }

    .hero-copy h1 {
      max-width: 74vw;
      font-size: clamp(30px, 8vw, 48px);
    }

    .hero-note {
      max-width: min(78vw, 560px);
    }

    .canvas-hint {
      left: 18px;
      bottom: 18px;
    }

    .floating-panel {
      width: min(360px, calc(100vw - 18px));
    }

    .panel-body {
      max-height: calc(100vh - 92px);
    }
  }

  @media (max-width: 640px) {
    .hero-copy h1 {
      max-width: 100%;
    }

    .hero-note {
      max-width: 100%;
      font-size: 13px;
    }

    .status-pills {
      gap: 8px;
    }

    .status-pills span {
      min-height: 28px;
      padding: 0 10px;
      font-size: 11px;
    }

    .canvas-hint {
      right: 18px;
      width: auto;
      text-align: center;
    }

    .floating-panel {
      max-height: calc(100vh - 18px);
    }

    .button-row {
      flex-direction: column;
    }

    .select-row {
      display: grid;
      gap: 8px;
    }

    .select-row select {
      width: 100%;
    }
  }
`;
