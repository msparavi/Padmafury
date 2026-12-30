import * as THREE from 'three';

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
 * Creates the sculpted PBR river valley & delta char terrain mesh.
 */
export function createTerrainMesh(river, assets) {
  const { minX, maxX, minZ, maxZ } = river.bounds;
  const segX = 88;
  const segZ = 200;
  const sizeX = maxX - minX;
  const sizeZ = maxZ - minZ;

  const geo = new THREE.PlaneGeometry(sizeX, sizeZ, segX, segZ);
  geo.rotateX(-Math.PI / 2);
  geo.translate((minX + maxX) * 0.5, 0, (minZ + maxZ) * 0.5);

  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    pos.setY(i, river.getTerrainHeight(x, z));
  }

  geo.computeVertexNormals();
  const norm = geo.attributes.normal;
  const colors = new Float32Array(pos.count * 3);

  const cBed = new THREE.Color(0x1a322d);
  const cWetSilt = new THREE.Color(0x6f5f45);
  const cCharSand = new THREE.Color(0xd7c39a);
  const cGrassLush = new THREE.Color(0x356e31);
  const cGrassDelta = new THREE.Color(0x2c662e);
  const cCanopyMoss = new THREE.Color(0x265229);
  const cCliff = new THREE.Color(0x68655c);
  const cCliffDark = new THREE.Color(0x474a47);
  const cPeak = new THREE.Color(0x7d8078);
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ny = norm.getY(i);
    const steep = THREE.MathUtils.clamp((0.88 - ny) / 0.34, 0, 1);

    const q = river.query(x, z);
    const n1 = Math.sin(x * 0.065 + z * 0.042) * Math.cos(z * 0.058 - x * 0.031) * 0.5 + 0.5;
    const strata = Math.sin(y * 0.55 + x * 0.04) * 0.5 + 0.5;

    if (y < -0.5) {
      tmp.copy(cBed).lerp(cWetSilt, THREE.MathUtils.clamp((y + 4.2) / 3.7, 0, 1) * 0.58);
    } else if (y < 0.85) {
      tmp.copy(cWetSilt).lerp(cCharSand, THREE.MathUtils.clamp((y + 0.5) / 1.35, 0, 1));
    } else if (y < 2.4) {
      const grassBase = q.biome === 2 ? cGrassDelta : cGrassLush;
      tmp.copy(cCharSand).lerp(grassBase, THREE.MathUtils.clamp((y - 0.85) / 1.55, 0, 1));
    } else if (y < 18) {
      const grassBase = q.biome === 2 ? cGrassDelta : cGrassLush;
      tmp.copy(grassBase).lerp(cCanopyMoss, n1 * 0.55);
      const rockCol = cCliffDark.clone().lerp(cCliff, strata);
      tmp.lerp(rockCol, steep * 0.82);
      tmp.offsetHSL(0, (n1 - 0.5) * 0.05, (n1 - 0.5) * 0.07);
    } else if (y < 42) {
      const rockCol = cCliffDark.clone().lerp(cCliff, strata);
      tmp.copy(rockCol).lerp(cCanopyMoss, (1 - steep) * 0.66 + n1 * 0.18);
    } else {
      tmp.copy(cCliff).lerp(cPeak, THREE.MathUtils.clamp((y - 42) / 22, 0, 1));
      tmp.lerp(cCanopyMoss, (1 - steep) * 0.25);
    }

    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const grassTex = assets.textures.get('grass_diff');
  const grassNor = assets.textures.get('grass_nor');
  if (grassTex) {
    grassTex.repeat.set(42, 140);
    grassTex.needsUpdate = true;
  }
  if (grassNor) {
    grassNor.repeat.set(42, 140);
    grassNor.needsUpdate = true;
  }

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: grassTex || null,
    normalMap: grassNor || null,
    normalScale: new THREE.Vector2(1.05, 1.05),
    roughness: 0.90,
    metalness: 0.02,
    envMapIntensity: 0.62,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.name = 'RiverValleyTerrain';
  return mesh;
}

/**
 * Custom GLSL Animated Flowing River Water Mesh with Quality-Scalable Detail (1, 2, or 3 normal layers).
 */
export function createRiverWater(river, assets, initialWeather) {
  const segLen = 250;
  const segWid = 28;
  const positions = [];
  const uvs = [];
  const meta = [];
  const indices = [];

  for (let i = 0; i <= segLen; i++) {
    const t = i / segLen;
    const f = river.getSampleAt(t);
    const extHalf = f.halfWidth + 15.0;
    for (let j = 0; j <= segWid; j++) {
      const v = (j / segWid) * 2 - 1;
      const lat = v * extHalf;
      const x = f.x + f.rx * lat;
      const z = f.z + f.rz * lat;
      positions.push(x, 0, z);
      uvs.push(v * (extHalf / 24.0), t * (river.totalLength / 28.0));
      meta.push(Math.abs(lat) / f.halfWidth, f.rapids, t);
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

  const mat = new THREE.ShaderMaterial({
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
        vec2 uv1 = vUv * vec2(0.72, 0.54) + vec2(sin(uTime * 0.14) * 0.05, -uTime * flowSpeed);
        vec3 n1 = texture2D(uNormalMap, uv1).rgb * 2.0 - 1.0;

        vec2 grad = n1.xy;
        vec3 n2 = n1;
        vec3 n3 = n1;

        if (uQualityLayers >= 2) {
          vec2 uv2 = rot2(0.64) * (wp * 0.043) + vec2(-0.08 * uTime, -uTime * flowSpeed * 1.37);
          n2 = texture2D(uNormalMap, uv2).rgb * 2.0 - 1.0;
          grad = n1.xy * 0.62 + n2.xy * 0.44;
        }
        if (uQualityLayers >= 3) {
          vec2 uv3 = rot2(-0.89) * (wp * 0.081) + vec2(0.06 * uTime, -uTime * flowSpeed * 0.89);
          n3 = texture2D(uNormalMap, uv3).rgb * 2.0 - 1.0;
          grad = n1.xy * 0.52 + n2.xy * 0.32 + n3.xy * 0.22;
        }

        float strength = 0.35 + rapids * 0.28 + uRain * 0.16;
        grad *= strength;
        vec3 norm = normalize(vec3(grad.x, 1.34, grad.y));

        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float NdotV = max(dot(norm, viewDir), 0.001);
        float fresnel = 0.05 + 0.95 * pow(1.0 - NdotV, 4.0);

        float depthT = clamp(1.0 - edgeRatio * 0.92, 0.0, 1.0);
        vec3 bodyColor = mix(uShallowColor, uDeepColor, pow(depthT, 0.68));

        vec3 reflDir = reflect(-viewDir, norm);
        float skyH = clamp(reflDir.y, 0.0, 1.0);
        vec3 envRefl = mix(uSkyColor, uSkyTop, pow(skyH, 0.65));
        vec3 waterCol = mix(bodyColor, envRefl, fresnel * 0.80);

        vec3 halfVec = normalize(uSunDir + viewDir);
        float NdotH = max(dot(norm, halfVec), 0.0);
        float specTight = pow(NdotH, 240.0) * 2.55;
        float specMid = pow(NdotH, 40.0) * 0.36;
        waterCol += uSunColor * (specTight + specMid);

        if (uQualityLayers >= 2) {
          float caustic = smoothstep(0.34, 0.88, sin(wp.x * 0.52 + n1.x * 3.5) * cos(wp.y * 0.52 - uTime * 2.1 + n2.y * 2.5));
          waterCol += uShallowColor * caustic * (1.0 - depthT) * 0.28;
        }

        float shoreFoam = smoothstep(0.80, 0.99, edgeRatio + n2.x * 0.06 + n3.y * 0.03);
        float rapidSignal = (n1.z * 0.5 + 0.5) * (rapids * 1.45) + vWaveH * 0.32;
        if (uQualityLayers >= 3) {
          float streakNoise = texture2D(uNormalMap, vUv * vec2(1.4, 0.52) + vec2(n2.x * 0.04, -uTime * flowSpeed * 1.95)).r;
          rapidSignal = streakNoise * (rapids * 1.48) + vWaveH * 0.28;
        }
        float rapidFoam = smoothstep(0.54, 0.86, rapidSignal);
        float crestFoam = smoothstep(0.36 * uWaveScale, 0.82 * uWaveScale, vWaveH) * (0.18 + rapids * 0.55);

        float rainSparkle = 0.0;
        if (uRain > 0.05 && uQualityLayers >= 2) {
          float rp = sin(wp.x * 2.6 + uTime * 8.5 + n2.x * 2.0) * cos(wp.y * 2.6 - uTime * 10.5 + n3.y * 2.0);
          rainSparkle = smoothstep(0.87, 0.99, rp) * uRain * 0.40;
        }

        float foam = clamp(shoreFoam * 0.62 + rapidFoam * 0.72 + crestFoam + rainSparkle, 0.0, 0.92);
        waterCol = mix(waterCol, uFoamColor, foam);

        float alpha = mix(0.86, 0.97, clamp(depthT * 0.78 + foam * 0.55, 0.0, 1.0));
        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
        waterCol = mix(waterCol, uFogColor, clamp(fogFactor, 0.0, 1.0));

        gl_FragColor = vec4(waterCol, alpha);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'PadmaRiverWater';
  mesh.userData.uniforms = uniforms;
  return mesh;
}
