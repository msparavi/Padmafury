import * as THREE from 'three';

/**
 * Synchronized CPU + GPU Gerstner/FBM flowing river wave model.
 * The GPU vertex shader and CPU buoyancy sampler evaluate identical wave math
 * so hulls ride visibly on top of every swelling crest and rapid chop!
 */
export function evaluateRiverWave(x, z, t, rapids = 0.15, waveScale = 1.0) {
  const amp = (0.28 + rapids * 0.52) * waveScale;

  const w1 = Math.sin(z * 0.11 + t * 2.35 + x * 0.03) * amp * 0.52;
  const w2 = Math.sin(x * 0.16 - z * 0.09 + t * 3.15) * amp * 0.28;
  const w3 = Math.cos(z * 0.26 + x * 0.21 + t * 4.2) * amp * 0.14;
  const chop = Math.sin(z * 0.47 - x * 0.31 + t * 5.8) * amp * (0.08 + rapids * 0.14);

  return w1 + w2 + w3 + chop;
}

/**
 * Creates the sculpted PBR river valley terrain mesh with vertex-encoded biome,
 * wet shoreline, riverbed, sandy shoal, grass bank, and cliff attributes.
 */
export function createTerrainMesh(river, assets) {
  const { minX, maxX, minZ, maxZ } = river.bounds;
  const segX = 72;
  const segZ = 160;
  const sizeX = maxX - minX;
  const sizeZ = maxZ - minZ;

  const geo = new THREE.PlaneGeometry(sizeX, sizeZ, segX, segZ);
  geo.rotateX(-Math.PI / 2);
  geo.translate((minX + maxX) * 0.5, 0, (minZ + maxZ) * 0.5);

  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);

  const cBed = new THREE.Color(0x1f312c);
  const cSand = new THREE.Color(0xc8b288);
  const cGrass = new THREE.Color(0x3a6430);
  const cMoss = new THREE.Color(0x2d502b);
  const cCliff = new THREE.Color(0x5d5a53);
  const cPeak = new THREE.Color(0x736f68);
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const h = river.getTerrainHeight(x, z);
    pos.setY(i, h);

    const q = river.query(x, z);
    const noise = Math.sin(x * 0.08) * Math.cos(z * 0.07) * 0.5 + 0.5;

    if (h < -0.5) {
      tmp.copy(cBed).lerp(cSand, Math.max(0, (h + 3.8) / 3.3) * 0.45);
    } else if (h < 1.9) {
      tmp.copy(cSand).lerp(cGrass, Math.max(0, (h - 0.5) / 1.4));
    } else if (h < 11.5) {
      const grassCol = q.biome === 2 ? cMoss : cGrass;
      tmp.copy(grassCol).lerp(cCliff, Math.max(0, (h - 7.5) / 6.0) * 0.55);
      tmp.offsetHSL(0, (noise - 0.5) * 0.08, (noise - 0.5) * 0.07);
    } else if (h < 34) {
      tmp.copy(cCliff).lerp(cMoss, noise * 0.25 * Math.max(0, 1 - (h - 11.5) / 18));
    } else {
      tmp.copy(cCliff).lerp(cPeak, Math.min(1, (h - 34) / 22));
    }

    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  const grassTex = assets.textures.get('grass_diff');
  const grassNor = assets.textures.get('grass_nor');
  if (grassTex) grassTex.repeat.set(34, 110);
  if (grassNor) grassNor.repeat.set(34, 110);

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: grassTex || null,
    normalMap: grassNor || null,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.92,
    metalness: 0.03,
    envMapIntensity: 0.55,
  });

  // Blend subtle rock/sand detail coloration without heavy custom fragment cost
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.name = 'RiverValleyTerrain';
  return mesh;
}

/**
 * Custom GLSL Animated Flowing River Water Mesh.
 * Follows the river spline shape with extra vertex density inside the channel!
 */
export function createRiverWater(river, assets, initialWeather) {
  const segLen = 144;
  const segWid = 26;
  const positions = [];
  const uvs = [];
  const meta = []; // x = edgeRatio (0 center, 1 bank, 1.3 submerged margin), y = rapids, z = spline t
  const indices = [];

  for (let i = 0; i <= segLen; i++) {
    const t = i / segLen;
    const f = river.getSampleAt(t);
    // Extend water slightly past bank edge so it tucks cleanly under sculpted sand banks
    const extHalf = f.halfWidth + 14.0;
    for (let j = 0; j <= segWid; j++) {
      const v = (j / segWid) * 2 - 1; // -1 left .. +1 right
      const lat = v * extHalf;
      const x = f.x + f.rx * lat;
      const z = f.z + f.rz * lat;
      positions.push(x, 0, z);
      uvs.push(v * (extHalf / 22.0), t * (river.totalLength / 26.0));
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

  const normalMap = assets.textures.get('waternormals');

  const uniforms = {
    uTime: { value: 0 },
    uWaveScale: { value: initialWeather.waveScale },
    uRain: { value: initialWeather.rainIntensity },
    uNormalMap: { value: normalMap },
    uSunDir: { value: new THREE.Vector3(...initialWeather.sunPos).normalize() },
    uSunColor: { value: new THREE.Color(initialWeather.sunColor) },
    uSkyColor: { value: new THREE.Color(initialWeather.skyHorizon) },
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
        float amp = (0.28 + rapids * 0.52) * ws;
        float w1 = sin(z * 0.11 + t * 2.35 + x * 0.03) * amp * 0.52;
        float w2 = sin(x * 0.16 - z * 0.09 + t * 3.15) * amp * 0.28;
        float w3 = cos(z * 0.26 + x * 0.21 + t * 4.2) * amp * 0.14;
        float chop = sin(z * 0.47 - x * 0.31 + t * 5.8) * amp * (0.08 + rapids * 0.14);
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
      uniform sampler2D uNormalMap;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uSkyColor;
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

      void main() {
        float edgeRatio = vMeta.x;
        float rapids = vMeta.y;

        // Dual flowing normal map advection along river downstream direction (-v)
        float flowSpeed = (0.34 + rapids * 0.46) * (1.0 + uRain * 0.28);
        vec2 uv1 = vUv * vec2(1.4, 0.85) + vec2(sin(uTime * 0.18) * 0.04, -uTime * flowSpeed);
        vec2 uv2 = vUv * vec2(2.6, 1.9) + vec2(-0.11 * uTime * 0.35, -uTime * flowSpeed * 1.48);
        vec3 n1 = texture2D(uNormalMap, uv1).rgb * 2.0 - 1.0;
        vec3 n2 = texture2D(uNormalMap, uv2).rgb * 2.0 - 1.0;
        vec3 norm = normalize(vec3(
          (n1.x + n2.x) * (0.48 + rapids * 0.35 + uRain * 0.2),
          1.55,
          (n1.y + n2.y) * (0.48 + rapids * 0.35 + uRain * 0.2)
        ));

        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float NdotV = max(dot(norm, viewDir), 0.001);
        float fresnel = 0.06 + 0.94 * pow(1.0 - NdotV, 4.2);

        // Water color absorption: shallow turquoise near banks -> deep indigo-emerald mid-river
        float depthT = clamp(1.0 - edgeRatio * 0.92, 0.0, 1.0);
        vec3 bodyColor = mix(uShallowColor, uDeepColor, pow(depthT, 0.72));

        // Sky reflection blended with Fresnel
        vec3 waterCol = mix(bodyColor, uSkyColor * 0.96, fresnel * 0.82);

        // Crisp sun specular glitter path
        vec3 halfVec = normalize(uSunDir + viewDir);
        float specTight = pow(max(dot(norm, halfVec), 0.0), 190.0) * 2.3;
        float specBroad = pow(max(dot(norm, halfVec), 0.0), 28.0) * 0.32;
        waterCol += uSunColor * (specTight + specBroad);

        // Caustic subtle shimmer in shallows
        float caustic = smoothstep(0.35, 0.85, sin(vWorldPos.x * 0.65 + n1.x * 4.0) * cos(vWorldPos.z * 0.65 - uTime * 2.4));
        waterCol += uShallowColor * caustic * (1.0 - depthT) * 0.24;

        // Shoreline foam + boiling whitewater rapids streaks + crest caps
        float shoreFoam = smoothstep(0.76, 0.99, edgeRatio + n2.x * 0.09);
        float rapidNoise = texture2D(uNormalMap, vUv * vec2(1.9, 1.3) + vec2(0.0, -uTime * flowSpeed * 1.9)).r;
        float rapidFoam = smoothstep(0.46, 0.84, rapidNoise * rapids * 1.45 + vWaveH * 0.38);
        float crestFoam = smoothstep(0.32 * uWaveScale, 0.78 * uWaveScale, vWaveH) * (0.28 + rapids * 0.65);

        // Rain ring sparkle during storm
        float rainSparkle = 0.0;
        if (uRain > 0.05) {
          float rp = sin(vWorldPos.x * 2.8 + uTime * 9.0) * cos(vWorldPos.z * 2.8 - uTime * 11.0);
          rainSparkle = smoothstep(0.86, 0.99, rp) * uRain * 0.45;
        }

        float foam = clamp(shoreFoam * 0.68 + rapidFoam * 0.82 + crestFoam + rainSparkle, 0.0, 0.94);
        waterCol = mix(waterCol, uFoamColor, foam);

        // Subtle exponential fog matching Three.js FogExp2
        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
        waterCol = mix(waterCol, uFogColor, clamp(fogFactor, 0.0, 1.0));

        float alpha = mix(0.88, 0.97, clamp(depthT * 0.8 + foam * 0.5, 0.0, 1.0));
        gl_FragColor = vec4(waterCol, alpha);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'PadmaRiverWater';
  mesh.userData.uniforms = uniforms;
  return mesh;
}
