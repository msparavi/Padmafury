import * as THREE from 'three';
import { START_Z } from './riverSpline.js';

/**
 * Synchronized CPU + GPU Gerstner/FBM flowing river wave model.
 */
export function evaluateRiverWave(x, z, t, rapids = 0.15, waveScale = 1.0) {
  const amp = (0.26 + rapids * 0.46) * waveScale;

  const w1 = Math.sin(z * 0.095 + t * 2.15 + x * 0.025) * amp * 0.56;
  const w2 = Math.sin(x * 0.14 - z * 0.085 + t * 2.85) * amp * 0.28;
  const w3 = Math.cos(z * 0.21 + x * 0.17 + t * 3.65) * amp * 0.14;
  const chop = Math.sin(z * 0.34 - x * 0.24 + t * 4.7) * amp * (0.06 + rapids * 0.11);

  return w1 + w2 + w3 + chop;
}

/**
 * Creates a single shared PBR terrain material reused across all infinite chunks
 * (0 shader recompilations when streaming new chunks!).
 */
export function createSharedTerrainMaterial(assets) {
  const grassTex = assets.textures.get('grass_diff');
  const grassNor = assets.textures.get('grass_nor');
  if (grassTex) {
    grassTex.wrapS = THREE.RepeatWrapping;
    grassTex.wrapT = THREE.RepeatWrapping;
    grassTex.repeat.set(1, 1);
    grassTex.needsUpdate = true;
  }
  if (grassNor) {
    grassNor.wrapS = THREE.RepeatWrapping;
    grassNor.wrapT = THREE.RepeatWrapping;
    grassNor.repeat.set(1, 1);
    grassNor.needsUpdate = true;
  }

  return new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: grassTex || null,
    normalMap: grassNor || null,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughness: 0.88,
    metalness: 0.02,
    envMapIntensity: 0.68,
  });
}

// Non-uniform lateral offsets clustered near shorelines for crisp sandbars, clay banks & lush floodplains!
const LATERAL_STOPS = [
  -255, -205, -162, -126, -98, -76, -60, -48, -39, -31, -23, -15, -7,
  0,
  7, 15, 23, 31, 39, 48, 60, 76, 98, 126, 162, 205, 255,
];

const cBed = new THREE.Color(0x18342e);
const cWetSilt = new THREE.Color(0x7c684a);
const cCharSand = new THREE.Color(0xe4cfa1);
const cTerracottaBank = new THREE.Color(0x9a7551);
const cPaddyBright = new THREE.Color(0x4c913b);
const cGrassLush = new THREE.Color(0x367731);
const cGrassDelta = new THREE.Color(0x2e6d30);
const cCanopyMoss = new THREE.Color(0x235627);
const cTmp = new THREE.Color();
const cClay = new THREE.Color();

/**
 * Builds a seamless river-following PBR terrain chunk covering [chunk.zEnd, chunk.zStart].
 * Uses analytic heightfield normals and world-space UVs so adjacent chunks stitch with ZERO seam!
 */
export function createChunkTerrainMesh(river, chunk, sharedMaterial) {
  const segZ = 76;
  const cols = LATERAL_STOPS.length;
  const rows = segZ + 1;
  const vertCount = rows * cols;

  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const colors = new Float32Array(vertCount * 3);
  const indices = [];

  for (let i = 0; i < rows; i++) {
    const frac = i / segZ;
    const wz = chunk.zStart + (chunk.zEnd - chunk.zStart) * frac;
    const f = river.getSampleAtZ(wz);

    for (let j = 0; j < cols; j++) {
      const idx = i * cols + j;
      const wx = f.x + LATERAL_STOPS[j];
      const wy = river.getTerrainHeight(wx, wz);
      const [nx, ny, nz] = river.getTerrainNormal(wx, wz);

      positions[idx * 3] = wx;
      positions[idx * 3 + 1] = wy;
      positions[idx * 3 + 2] = wz;

      normals[idx * 3] = nx;
      normals[idx * 3 + 1] = ny;
      normals[idx * 3 + 2] = nz;

      uvs[idx * 2] = wx * 0.082;
      uvs[idx * 2 + 1] = wz * 0.082;

      const steep = THREE.MathUtils.clamp((0.92 - ny) / 0.28, 0, 1);
      const n1 = Math.sin(wx * 0.055 + wz * 0.038) * Math.cos(wz * 0.049 - wx * 0.027) * 0.5 + 0.5;
      const n2 = Math.sin(wx * 0.13 - wz * 0.11) * 0.5 + 0.5;

      if (wy < -0.45) {
        cTmp.copy(cBed).lerp(cWetSilt, THREE.MathUtils.clamp((wy + 4.2) / 3.75, 0, 1) * 0.65);
      } else if (wy < 0.95) {
        // Waterline wet alluvial silt -> warm golden Padma char sandbar
        cTmp.copy(cWetSilt).lerp(cCharSand, THREE.MathUtils.clamp((wy + 0.45) / 1.4, 0, 1));
      } else if (wy < 2.65) {
        // Golden sandy char -> Bengal alluvial clay levee -> lush riverside grass
        const grassBase = f.biome === 2 ? cGrassDelta : cGrassLush;
        const u = THREE.MathUtils.clamp((wy - 0.95) / 1.7, 0, 1);
        cTmp.copy(cCharSand).lerp(grassBase, u);
        cClay.copy(cTerracottaBank).lerp(cCharSand, n2 * 0.35);
        cTmp.lerp(cClay, steep * (1.0 - u * 0.35) * 0.68);
      } else if (wy < 12.5) {
        // Sunlit emerald paddy terraces, village meadows & tropical groves (ZERO grey triangles!)
        const grassBase = f.biome === 2 ? cGrassDelta : cGrassLush;
        cTmp.copy(grassBase).lerp(cPaddyBright, n1 * 0.52);
        cTmp.lerp(cCanopyMoss, n2 * 0.32);
        cTmp.lerp(cTerracottaBank, steep * 0.42);
        cTmp.offsetHSL(0, (n1 - 0.5) * 0.05, (n1 - 0.5) * 0.06);
      } else {
        // Distant lush forested Bengal hills & canopy ridges
        cTmp.copy(cGrassLush).lerp(cCanopyMoss, THREE.MathUtils.clamp((wy - 12.5) / 14.0, 0, 1) * 0.72 + n1 * 0.22);
        cTmp.lerp(cPaddyBright, (1 - steep) * n2 * 0.24);
      }

      colors[idx * 3] = cTmp.r;
      colors[idx * 3 + 1] = cTmp.g;
      colors[idx * 3 + 2] = cTmp.b;
    }
  }

  for (let i = 0; i < segZ; i++) {
    for (let j = 0; j < cols - 1; j++) {
      const a = i * cols + j;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      // Winding order facing +Y (since i increases toward -Z and j increases toward +X)
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeBoundingSphere();

  const mesh = new THREE.Mesh(geo, sharedMaterial);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.name = `RiverTerrainChunk_${chunk.index}`;
  return mesh;
}

/**
 * Creates the single shared GLSL animated flowing water ShaderMaterial + uniforms
 * reused across every streamed water chunk (0 mid-game shader recompiles!).
 */
export function createSharedWaterMaterial(assets, initialWeather) {
  const normalMap = assets.textures.get('waternormals') || assets.textures.get('flat_normal');

  const uniforms = {
    uTime: { value: 0 },
    uWaveScale: { value: initialWeather.waveScale },
    uRain: { value: initialWeather.rainIntensity },
    uQualityLayers: { value: 3 },
    uNormalMap: { value: normalMap },
    uSunDir: { value: new THREE.Vector3(...initialWeather.sunPos).normalize() },
    uSunColor: { value: new THREE.Color(initialWeather.sunColor) },
    uSkyColor: { value: new THREE.Color(initialWeather.skyHorizon) },
    uSkyTop: { value: new THREE.Color(initialWeather.skyTop) },
    uShallowColor: { value: new THREE.Color(initialWeather.waterShallow) },
    uDeepColor: { value: new THREE.Color(initialWeather.waterDeep) },
    uFoamColor: { value: new THREE.Color(initialWeather.waterFoam) },
    uFogColor: { value: new THREE.Color(initialWeather.fogColor) },
    uFogDensity: { value: initialWeather.fogDensity },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: true,
    vertexShader: /* glsl */ `
      attribute vec3 aMeta;
      uniform float uTime;
      uniform float uWaveScale;
      varying vec3 vWorldPos;
      varying vec2 vUv;
      varying vec3 vMeta;
      varying float vWaveH;
      varying float vFogDepth;

      float riverWave(float x, float z, float t, float rapids, float ws) {
        float amp = (0.26 + rapids * 0.46) * ws;
        float w1 = sin(z * 0.095 + t * 2.15 + x * 0.025) * amp * 0.56;
        float w2 = sin(x * 0.14 - z * 0.085 + t * 2.85) * amp * 0.28;
        float w3 = cos(z * 0.21 + x * 0.17 + t * 3.65) * amp * 0.14;
        float chop = sin(z * 0.34 - x * 0.24 + t * 4.7) * amp * (0.06 + rapids * 0.11);
        return w1 + w2 + w3 + chop;
      }

      void main() {
        vUv = uv;
        vMeta = aMeta;
        vec3 p = position;
        float h = riverWave(p.x, p.z, uTime, aMeta.y, uWaveScale);
        p.y += h;
        vWaveH = h;
        vec4 world = modelMatrix * vec4(p, 1.0);
        vWorldPos = world.xyz;
        vec4 mvPos = viewMatrix * world;
        vFogDepth = -mvPos.z;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uWaveScale;
      uniform float uRain;
      uniform int uQualityLayers;
      uniform sampler2D uNormalMap;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uSkyColor;
      uniform vec3 uSkyTop;
      uniform vec3 uShallowColor;
      uniform vec3 uDeepColor;
      uniform vec3 uFoamColor;
      uniform vec3 uFogColor;
      uniform float uFogDensity;

      varying vec3 vWorldPos;
      varying vec2 vUv;
      varying vec3 vMeta;
      varying float vWaveH;
      varying float vFogDepth;

      mat2 rot2(float a) {
        float c = cos(a);
        float s = sin(a);
        return mat2(c, -s, s, c);
      }

      void main() {
        float edgeRatio = vMeta.x;
        float rapids = vMeta.y;

        float flowSpeed = (0.28 + rapids * 0.44) * (1.0 + uRain * 0.22);
        vec2 wp = vWorldPos.xz;
        vec2 uv1 = vUv * vec2(0.76, 0.58) + vec2(sin(uTime * 0.14) * 0.05, -uTime * flowSpeed);
        vec3 n1 = texture2D(uNormalMap, uv1).rgb * 2.0 - 1.0;

        vec2 grad = n1.xy;
        vec3 n2 = n1;
        vec3 n3 = n1;

        if (uQualityLayers >= 2) {
          vec2 uv2 = rot2(0.64) * (wp * 0.046) + vec2(-0.08 * uTime, -uTime * flowSpeed * 1.37);
          n2 = texture2D(uNormalMap, uv2).rgb * 2.0 - 1.0;
          grad = n1.xy * 0.60 + n2.xy * 0.46;
        }
        if (uQualityLayers >= 3) {
          vec2 uv3 = rot2(-0.89) * (wp * 0.088) + vec2(0.06 * uTime, -uTime * flowSpeed * 0.89);
          n3 = texture2D(uNormalMap, uv3).rgb * 2.0 - 1.0;
          grad = n1.xy * 0.48 + n2.xy * 0.34 + n3.xy * 0.24;
        }

        float strength = 0.40 + rapids * 0.30 + uRain * 0.16;
        grad *= strength;
        vec3 norm = normalize(vec3(grad.x, 1.28, grad.y));

        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float NdotV = max(dot(norm, viewDir), 0.001);
        float fresnel = 0.06 + 0.94 * pow(1.0 - NdotV, 3.8);

        float depthT = clamp(1.0 - edgeRatio * 0.92, 0.0, 1.0);
        vec3 siltTint = vec3(0.32, 0.48, 0.44);
        vec3 shallowMix = mix(siltTint, uShallowColor, clamp(depthT * 1.5, 0.25, 1.0));
        vec3 bodyColor = mix(shallowMix, uDeepColor, pow(depthT, 0.66));

        vec3 reflDir = reflect(-viewDir, norm);
        float skyH = clamp(reflDir.y, 0.0, 1.0);
        vec3 envRefl = mix(uSkyColor, uSkyTop, pow(skyH, 0.62));
        vec3 waterCol = mix(bodyColor, envRefl, fresnel * 0.82);

        vec3 halfVec = normalize(uSunDir + viewDir);
        float NdotH = max(dot(norm, halfVec), 0.0);
        float specTight = pow(NdotH, 260.0) * 3.1;
        float specGlitter = pow(NdotH, 75.0) * (0.48 + 0.35 * max(0.0, n2.x * n1.y * 4.0));
        float specMid = pow(NdotH, 26.0) * 0.24;
        waterCol += uSunColor * (specTight + specGlitter + specMid);

        if (uQualityLayers >= 2) {
          float caustic = smoothstep(0.34, 0.88, sin(wp.x * 0.52 + n1.x * 3.5) * cos(wp.y * 0.52 - uTime * 2.1 + n2.y * 2.5));
          waterCol += uShallowColor * caustic * (1.0 - depthT) * 0.30;
        }

        float shoreWave = sin(edgeRatio * 26.0 - uTime * 3.4 + n2.x * 2.4) * 0.5 + 0.5;
        float shoreFoam = smoothstep(0.76, 0.98, edgeRatio + n2.x * 0.06 + shoreWave * 0.045);
        float rapidSignal = (n1.z * 0.5 + 0.5) * (rapids * 1.45) + vWaveH * 0.32;
        if (uQualityLayers >= 3) {
          float streakNoise = texture2D(uNormalMap, vUv * vec2(1.4, 0.52) + vec2(n2.x * 0.04, -uTime * flowSpeed * 1.95)).r;
          rapidSignal = streakNoise * (rapids * 1.48) + vWaveH * 0.28;
        }
        float rapidFoam = smoothstep(0.54, 0.86, rapidSignal);
        float crestFoam = smoothstep(0.34 * uWaveScale, 0.80 * uWaveScale, vWaveH) * (0.20 + rapids * 0.55);

        float rainSparkle = 0.0;
        if (uRain > 0.05 && uQualityLayers >= 2) {
          float rp = sin(wp.x * 2.6 + uTime * 8.5 + n2.x * 2.0) * cos(wp.y * 2.6 - uTime * 10.5 + n3.y * 2.0);
          rainSparkle = smoothstep(0.87, 0.99, rp) * uRain * 0.40;
        }

        float foam = clamp(shoreFoam * 0.68 + rapidFoam * 0.72 + crestFoam + rainSparkle, 0.0, 0.92);
        waterCol = mix(waterCol, uFoamColor, foam);

        float alpha = mix(0.88, 0.98, clamp(depthT * 0.78 + foam * 0.55, 0.0, 1.0));
        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
        waterCol = mix(waterCol, uFogColor, clamp(fogFactor, 0.0, 1.0));

        gl_FragColor = vec4(waterCol, alpha);
      }
    `,
  });

  return { material, uniforms };
}

/**
 * Builds a seamless flowing river water ribbon mesh for a single 900m chunk.
 */
export function createChunkWaterMesh(river, chunk, sharedMaterial) {
  const segLen = 84;
  const segWid = 22;
  const positions = [];
  const uvs = [];
  const meta = [];
  const indices = [];

  for (let i = 0; i <= segLen; i++) {
    const frac = i / segLen;
    const wz = chunk.zStart + (chunk.zEnd - chunk.zStart) * frac;
    const f = river.getSampleAtZ(wz);
    const extHalf = f.halfWidth + 16.0;
    const vWorld = (START_Z - wz) / 28.0;

    for (let j = 0; j <= segWid; j++) {
      const v = (j / segWid) * 2 - 1;
      const lat = v * extHalf;
      const x = f.x + f.rx * lat;
      const z = f.z + f.rz * lat;
      positions.push(x, 0, z);
      uvs.push(v * (extHalf / 24.0), vWorld);
      meta.push(Math.abs(lat) / f.halfWidth, f.rapids, f.t);
    }
  }

  for (let i = 0; i < segLen; i++) {
    for (let j = 0; j < segWid; j++) {
      const a = i * (segWid + 1) + j;
      const b = a + 1;
      const c = a + (segWid + 1);
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aMeta', new THREE.Float32BufferAttribute(meta, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();

  const mesh = new THREE.Mesh(geo, sharedMaterial);
  mesh.name = `PadmaWaterChunk_${chunk.index}`;
  return mesh;
}
