import * as THREE from 'three';

export const CHUNK_LENGTH = 900;
export const CONTROL_STEP_Z = 150;
export const STEPS_PER_CHUNK = CHUNK_LENGTH / CONTROL_STEP_Z; // 6
export const SAMPLE_STEP_Z = 5;
export const SAMPLES_PER_CHUNK = CHUNK_LENGTH / SAMPLE_STEP_Z; // 180
export const START_Z = 120;
export const RACE_CHUNKS = 3;
export const RACE_TOTAL_GATES = 16;

function mulberry32(seedInit) {
  let a = (seedInit >>> 0) || 133742;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashSeed(baseSeed, salt) {
  let h = (baseSeed ^ Math.imul(salt + 1, 2654435761)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 2246822507) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 3266489909) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

function catmull1D(p0, p1, p2, p3, u) {
  const u2 = u * u;
  const u3 = u2 * u;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * u +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * u2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * u3)
  );
}

/**
 * Single mathematical source of truth for Padma Fury's procedural river world.
 * - Generates a brand-new unique river course on every launch (seeded PRNG).
 * - Streams infinite seamless 900m chunks in Voyage, Time Trial & Free Cruise modes.
 * - Generates a finite 16-gate championship course with a Finish Line in Rival Race mode.
 * - Maintains exact O(1) river frame queries and solid OBB/circle colliders for every world element.
 */
export class RiverWorldData {
  constructor(seed = null, options = {}) {
    this.reset(seed, options);
  }

  reset(seed = null, { infinite = true } = {}) {
    this.seed = seed !== null && seed !== undefined
      ? (seed >>> 0)
      : (((Date.now() & 0xfffffff) ^ Math.floor(Math.random() * 0xffffffff)) >>> 0) || 202601;
    this.routeCode = String((this.seed % 900) + 100);
    this.infinite = Boolean(infinite);
    this.maxChunks = this.infinite ? Infinity : RACE_CHUNKS;
    this.courseLength = RACE_CHUNKS * CHUNK_LENGTH;
    this.totalLength = this.courseLength;

    this._ctrlRand = mulberry32(hashSeed(this.seed, 17));
    this._chunkBiomes = [];
    this._chunkThemes = [];

    // Control points spaced every CONTROL_STEP_Z = 150m along -Z.
    // Index 0 = z + 270 (lookbehind), Index 1 = z + 120 (START_Z), Index 2 = z - 30 ...
    this.controlPts = [];
    this._driftX = 0;
    this._curX = 0;
    this._bendBias = (this._ctrlRand() > 0.5 ? 1 : -1) * (0.55 + this._ctrlRand() * 0.45);
    this._bendHold = 1 + Math.floor(this._ctrlRand() * 2);

    // Seed initial straight Marina launch channel (indices 0, 1, 2)
    this._pushControlPoint(START_Z + CONTROL_STEP_Z, 0, 52, 0.12, 0);
    this._pushControlPoint(START_Z, 0, 54, 0.12, 0);
    this._pushControlPoint(START_Z - CONTROL_STEP_Z, 0, 44, 0.16, 0);

    // Sample ring buffer indexed by globalIdx = Math.round((START_Z - z) / SAMPLE_STEP_Z)
    this.sampleOffset = 0;
    this.samples = [];
    this.generatedSampleCount = 0;

    // Active chunks & aggregated world tables
    this.chunks = new Map();
    this.activeChunkOrder = [];
    this.nextChunkIndex = 0;
    this.frontierZ = START_Z;
    this.totalGatesGenerated = 0;

    // Flat views rebuilt whenever chunks stream in/out
    this.gates = [];
    this.whirlpools = [];
    this.ramps = [];
    this.boulders = [];
    this.obstacles = [];
    this.colliders = [];

    // Legacy-compatible start anchor
    this.landmarks = {
      startT: 0.036,
      startZ: START_Z - 95,
    };

    // Ensure enough control points & samples for chunk 0 spawn query immediately
    this._ensureControlPointsForChunk(0);
    this._ensureSamplesUpTo(SAMPLES_PER_CHUNK);

    const startS = this.getSampleAtZ(this.landmarks.startZ);
    this.startSample = startS;
  }

  _pushControlPoint(z, x, halfWidth, rapids, biome) {
    this.controlPts.push({ z, x, halfWidth, rapids, biome });
  }

  _getBiomeForChunk(chunkIndex) {
    while (this._chunkBiomes.length <= chunkIndex) {
      const idx = this._chunkBiomes.length;
      const r = mulberry32(hashSeed(this.seed, 100 + idx));
      if (idx === 0) {
        // Every run can open in a different Padma biome!
        this._chunkBiomes.push(Math.floor(r() * 3));
      } else {
        const prev = this._chunkBiomes[idx - 1];
        const choices = [0, 1, 2].filter((b) => b !== prev);
        this._chunkBiomes.push(choices[Math.floor(r() * choices.length)]);
      }
    }
    return this._chunkBiomes[chunkIndex];
  }

  _getThemeForChunk(chunkIndex) {
    while (this._chunkThemes.length <= chunkIndex) {
      const idx = this._chunkThemes.length;
      const r = mulberry32(hashSeed(this.seed, 500 + idx));
      if (idx === 0) {
        this._chunkThemes.push(r() < 0.5 ? 'marina_gorge' : 'marina_ghat');
      } else if (!this.infinite && idx === RACE_CHUNKS - 1) {
        this._chunkThemes.push('lighthouse_finish');
      } else if (idx === 1 && r() < 0.68) {
        // Showcase the iconic two-level steel-truss Padma Bridge early on most voyages!
        this._chunkThemes.push('padma_bridge');
      } else {
        const pool = [
          'padma_bridge',
          'suspension_bridge',
          'ferry_village',
          'char_archipelago',
          'stone_bridge',
          'lighthouse_delta',
        ];
        const prev = this._chunkThemes[idx - 1];
        const filtered = pool.filter((th) => th !== prev);
        this._chunkThemes.push(filtered[Math.floor(r() * filtered.length)]);
      }
    }
    return this._chunkThemes[chunkIndex];
  }

  _ensureControlPointsForChunk(chunkIndex) {
    // Need control point index up to (chunkIndex + 1) * STEPS_PER_CHUNK + 2 for C2 lookahead
    const needed = (chunkIndex + 1) * STEPS_PER_CHUNK + 3;
    while (this.controlPts.length <= needed) {
      const ci = this.controlPts.length;
      const z = START_Z - (ci - 1) * CONTROL_STEP_Z;
      const ownerChunk = Math.max(0, Math.floor((ci - 1) / STEPS_PER_CHUNK));
      const biome = this._getBiomeForChunk(ownerChunk);
      const theme = this._getThemeForChunk(ownerChunk);
      const localStep = (ci - 1) % STEPS_PER_CHUNK;

      // Organic sweeping river meanders — unique every seed, always comfortable radius!
      this._bendHold -= 1;
      if (this._bendHold <= 0) {
        this._bendHold = 1 + Math.floor(this._ctrlRand() * 2);
        const flip = this._ctrlRand() < 0.55 ? -1 : 1;
        this._bendBias = Math.sign(this._bendBias || 1) * flip * (0.45 + this._ctrlRand() * 0.55);
      }

      // Gently dampen curvature right across bridge crossings so bridges sit straight on the channel
      const isBridgeStep =
        (theme === 'padma_bridge' || theme === 'stone_bridge' || theme === 'suspension_bridge') &&
        (localStep === 3 || localStep === 4);
      const stepScale = isBridgeStep ? 0.35 : 1.0;

      const targetDrift = this._bendBias * (95 + this._ctrlRand() * 55) * stepScale;
      this._driftX = this._driftX * 0.42 + targetDrift * 0.58;
      this._driftX = THREE.MathUtils.clamp(this._driftX, -150, 150);
      this._curX += this._driftX;

      // Dynamic channel width per biome & theme
      let halfWidth = biome === 0 ? 39.5 : biome === 1 ? 44.5 : 49.0;
      halfWidth += (this._ctrlRand() - 0.5) * 10.5;
      if (theme === 'padma_bridge' && (localStep === 3 || localStep === 4)) halfWidth = Math.max(44, halfWidth);
      if (theme === 'ferry_village' && localStep >= 2 && localStep <= 4) halfWidth += 9.0;
      if (theme === 'char_archipelago') halfWidth += 8.0;
      if (theme === 'lighthouse_finish' && localStep >= 4) halfWidth += 14.0;
      if (theme === 'stone_bridge' && localStep === 3) halfWidth = Math.max(36, Math.min(42, halfWidth));
      halfWidth = THREE.MathUtils.clamp(halfWidth, 34.0, 62.0);

      // Rapids intensity scales gently in infinite mode for rising excitement
      const sectorBoost = this.infinite ? Math.min(0.22, ownerChunk * 0.035) : 0;
      let rapids = (biome === 0 ? 0.42 : biome === 1 ? 0.28 : 0.34) + this._ctrlRand() * 0.45 + sectorBoost;
      if (ownerChunk === 0 && localStep <= 1) rapids = 0.14;
      rapids = THREE.MathUtils.clamp(rapids, 0.12, 0.96);

      this._pushControlPoint(z, this._curX, halfWidth, rapids, biome);
    }
  }

  _sampleSplineAtZ(z) {
    const fStep = (START_Z - z) / CONTROL_STEP_Z + 1.0; // index 1 corresponds to START_Z
    const i1 = Math.max(1, Math.min(this.controlPts.length - 3, Math.floor(fStep)));
    const u = THREE.MathUtils.clamp(fStep - i1, 0, 1);

    const p0 = this.controlPts[i1 - 1];
    const p1 = this.controlPts[i1];
    const p2 = this.controlPts[i1 + 1];
    const p3 = this.controlPts[i1 + 2];

    const x = catmull1D(p0.x, p1.x, p2.x, p3.x, u);
    const halfWidth = THREE.MathUtils.clamp(catmull1D(p0.halfWidth, p1.halfWidth, p2.halfWidth, p3.halfWidth, u), 31, 64);
    const rapids = THREE.MathUtils.clamp(catmull1D(p0.rapids, p1.rapids, p2.rapids, p3.rapids, u), 0.10, 1.0);

    // Analytic derivative dx/du -> dx/dz = (dx/du) / (-CONTROL_STEP_Z)
    const u2 = u * u;
    const dxdu =
      0.5 *
      ((-p0.x + p2.x) +
        2 * (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * u +
        3 * (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * u2);
    const dxdz = dxdu / -CONTROL_STEP_Z;

    // Forward tangent heads toward -Z: unnormalized (dx, 0, -1) where dx = -dxdz
    const rawTx = dxdu;
    const rawTz = -CONTROL_STEP_Z;
    const len = Math.hypot(rawTx, rawTz) || 1;
    const tx = rawTx / len;
    const tz = rawTz / len;
    // Right-hand perpendicular (+X when heading -Z)
    const rx = -tz;
    const rz = tx;

    const ownerChunk = Math.max(0, Math.floor((START_Z - z) / CHUNK_LENGTH));
    const biome = this._getBiomeForChunk(ownerChunk);
    const progressM = Math.max(0, START_Z - z);

    return {
      t: progressM / this.courseLength,
      progressM,
      x,
      z,
      tx,
      tz,
      rx,
      rz,
      halfWidth,
      rapids,
      biome,
    };
  }

  _ensureSamplesUpTo(targetGlobalIdx) {
    while (this.generatedSampleCount <= targetGlobalIdx) {
      const z = START_Z - this.generatedSampleCount * SAMPLE_STEP_Z;
      const chunkNeeded = Math.max(0, Math.floor((START_Z - z) / CHUNK_LENGTH));
      this._ensureControlPointsForChunk(chunkNeeded);
      this.samples.push(this._sampleSplineAtZ(z));
      this.generatedSampleCount += 1;
    }
  }

  /**
   * Generates metadata & exact solid colliders for chunk `chunkIndex` (idempotent).
   */
  generateChunk(chunkIndex) {
    if (this.chunks.has(chunkIndex)) return this.chunks.get(chunkIndex);

    this._ensureControlPointsForChunk(chunkIndex);
    const startSampleIdx = chunkIndex * SAMPLES_PER_CHUNK;
    const endSampleIdx = (chunkIndex + 1) * SAMPLES_PER_CHUNK;
    this._ensureSamplesUpTo(endSampleIdx + 4);

    const zStart = START_Z - chunkIndex * CHUNK_LENGTH;
    const zEnd = zStart - CHUNK_LENGTH;
    const biome = this._getBiomeForChunk(chunkIndex);
    const theme = this._getThemeForChunk(chunkIndex);
    const rand = mulberry32(hashSeed(this.seed, 9000 + chunkIndex * 37));

    const chunk = {
      index: chunkIndex,
      seed: hashSeed(this.seed, 9000 + chunkIndex * 37),
      zStart,
      zEnd,
      biome,
      theme,
      gates: [],
      whirlpools: [],
      ramps: [],
      obstacles: [],
      bridges: [],
      ghats: [],
      stiltHouses: [],
      lighthouse: null,
      boostRings: [],
      turboPads: [],
      pickups: [],
      colliders: [],
      ferryCrossings: [],
    };

    const zFromU = (u) => zStart - u * CHUNK_LENGTH;

    // 1. Bridges (Iconic Padma Multipurpose Steel Truss Bridge, Stone Arch, or Red Suspension Bridge)
    if (theme === 'padma_bridge') {
      const bz = zFromU(0.50);
      const f = this.getSampleAtZ(bz);
      const span = f.halfWidth * 2.86;
      const yaw = Math.atan2(f.tx, f.tz);
      chunk.bridges.push({
        kind: 'padma_truss',
        x: f.x,
        z: f.z,
        rx: f.rx,
        rz: f.rz,
        tx: f.tx,
        tz: f.tz,
        yaw,
        span,
        halfWidth: f.halfWidth,
      });
      // Exact twin concrete Y-piers with red/white marine fenders at ±0.28 * span!
      const pierLat = span * 0.28;
      for (const side of [-1, 1]) {
        chunk.colliders.push({
          shape: 'obb',
          kind: 'bridge_pier',
          x: f.x + f.rx * side * pierLat,
          z: f.z + f.rz * side * pierLat,
          yaw,
          halfW: Math.max(3.6, span * 0.036),
          halfL: Math.max(6.2, span * 0.060),
          height: 32.0,
        });
      }
    } else if (theme === 'stone_bridge') {
      const bz = zFromU(0.50);
      const f = this.getSampleAtZ(bz);
      const span = f.halfWidth * 3.15;
      const yaw = Math.atan2(f.tx, f.tz);
      chunk.bridges.push({ kind: 'stone', x: f.x, z: f.z, rx: f.rx, rz: f.rz, tx: f.tx, tz: f.tz, yaw, span, halfWidth: f.halfWidth });
      // Solid stone abutment walls flanking the illuminated center arch opening!
      const archHalfOpen = span * 0.135;
      const wallCenter = (archHalfOpen + f.halfWidth + 8) * 0.5;
      const wallHalfW = Math.max(4, (f.halfWidth + 8 - archHalfOpen) * 0.5);
      for (const side of [-1, 1]) {
        chunk.colliders.push({
          shape: 'obb',
          kind: 'bridge_pier',
          x: f.x + f.rx * side * wallCenter,
          z: f.z + f.rz * side * wallCenter,
          yaw,
          halfW: wallHalfW,
          halfL: 8.5,
          height: 16.0,
        });
      }
    } else if (theme === 'suspension_bridge') {
      const bz = zFromU(0.52);
      const f = this.getSampleAtZ(bz);
      const span = f.halfWidth * 2.72;
      const yaw = Math.atan2(f.tx, f.tz);
      chunk.bridges.push({ kind: 'suspension', x: f.x, z: f.z, rx: f.rx, rz: f.rz, tx: f.tx, tz: f.tz, yaw, span, halfWidth: f.halfWidth });
      // Exact twin massive red suspension tower piers standing in the channel (x = ±0.58 * span/2)
      const pierLat = span * 0.29;
      for (const side of [-1, 1]) {
        chunk.colliders.push({
          shape: 'obb',
          kind: 'bridge_pier',
          x: f.x + f.rx * side * pierLat,
          z: f.z + f.rz * side * pierLat,
          yaw,
          halfW: Math.max(3.6, span * 0.042),
          halfL: Math.max(5.5, span * 0.055),
          height: 40.0,
        });
      }
    }

    // 2. River Ghats & Ferry Crossings (solid pontoons + moored fishing noukas!)
    const ghatSlots =
      chunkIndex === 0
        ? [{ u: 0.16, side: rand() > 0.5 ? 1 : -1 }, { u: 0.78, side: rand() > 0.5 ? 1 : -1 }]
        : theme === 'ferry_village'
        ? [{ u: 0.48, side: -1 }, { u: 0.52, side: 1 }]
        : [{ u: 0.28 + rand() * 0.18, side: rand() > 0.5 ? 1 : -1 }, { u: 0.76 + rand() * 0.12, side: rand() > 0.5 ? 1 : -1 }];

    ghatSlots.forEach((slot, gIdx) => {
      const gz = zFromU(slot.u);
      // Avoid bridge overlap
      if (chunk.bridges.some((br) => Math.abs(br.z - gz) < 75)) return;
      const gf = this.getSampleAtZ(gz);
      const gx = gf.x + gf.rx * slot.side * (gf.halfWidth - 1.2);
      const gPosZ = gf.z + gf.rz * slot.side * (gf.halfWidth - 1.2);
      const gYaw = Math.atan2(-gf.rx * slot.side, -gf.rz * slot.side);
      const mooredX = gx - gf.rx * slot.side * 3.0 + gf.tx * 8.4;
      const mooredZ = gPosZ - gf.rz * slot.side * 3.0 + gf.tz * 8.4;
      const mooredYaw = Math.atan2(gf.tx, gf.tz) + (gIdx % 2 === 0 ? 0.12 : -0.14);

      chunk.ghats.push({
        x: gx,
        z: gPosZ,
        side: slot.side,
        yaw: gYaw,
        rx: gf.rx,
        rz: gf.rz,
        tx: gf.tx,
        tz: gf.tz,
        rapids: gf.rapids,
        mooredX,
        mooredZ,
        mooredYaw,
      });

      // Solid Ghat pontoon + concrete stair collider!
      chunk.colliders.push({
        shape: 'obb',
        kind: 'ghat',
        x: gx,
        z: gPosZ,
        yaw: gYaw,
        halfW: 7.0,
        halfL: 4.8,
        height: 4.5,
      });
      // Solid Moored Fishing Nouka collider!
      chunk.colliders.push({
        shape: 'obb',
        kind: 'moored_boat',
        x: mooredX,
        z: mooredZ,
        yaw: mooredYaw,
        halfW: 1.35,
        halfL: 3.7,
        height: 2.3,
      });
    });

    if (chunkIndex === 0) {
      // Start Marina twin wooden piers (solid colliders!)
      [
        { dz: 85, side: -1 },
        { dz: 120, side: 1 },
      ].forEach(({ dz, side }) => {
        const pf = this.getSampleAtZ(START_Z - dz);
        const px = pf.x + pf.rx * side * (pf.halfWidth - 3.2);
        const pz = pf.z + pf.rz * side * (pf.halfWidth - 3.2);
        const pyaw = Math.atan2(-pf.rx * side, -pf.rz * side);
        chunk.colliders.push({
          shape: 'obb',
          kind: 'pier',
          x: px,
          z: pz,
          yaw: pyaw,
          halfW: 5.5,
          halfL: 2.6,
          height: 3.2,
        });
      });
    }

    // Ferry crossing markers (used by chunk traffic)
    if (theme === 'ferry_village') {
      chunk.ferryCrossings.push({ z: zFromU(0.50), kind: 'ferry' });
    } else if (chunkIndex > 0 && rand() < 0.65) {
      const fz = zFromU(0.32 + rand() * 0.36);
      if (chunk.bridges.every((br) => Math.abs(br.z - fz) > 85)) {
        chunk.ferryCrossings.push({ z: fz, kind: rand() < 0.55 ? 'ferry' : 'tugboat' });
      }
    }

    // Delta Lighthouse in lighthouse themes or Race final chunk
    if (theme === 'lighthouse_delta' || theme === 'lighthouse_finish') {
      const lz = zFromU(theme === 'lighthouse_finish' ? 0.86 : 0.72);
      const lf = this.getSampleAtZ(lz);
      const side = rand() > 0.5 ? 1 : -1;
      chunk.lighthouse = {
        x: lf.x + lf.rx * side * (lf.halfWidth + 9),
        z: lf.z + lf.rz * side * (lf.halfWidth + 9),
        side,
      };
    }

    // 3. Checkpoint Gates (5 per chunk in infinite mode; exact 16 gates across 3 chunks in Race mode!)
    const gateUs = [];
    if (!this.infinite) {
      // Distribute 16 gates evenly from z = -85 to z = -(RACE_CHUNKS*CHUNK_LENGTH - 220)
      const firstZ = START_Z - 200;
      const lastZ = START_Z - RACE_CHUNKS * CHUNK_LENGTH + 180;
      for (let g = 0; g < RACE_TOTAL_GATES; g++) {
        const gz = firstZ + (g / (RACE_TOTAL_GATES - 1)) * (lastZ - firstZ);
        if (gz <= zStart && gz > zEnd) {
          gateUs.push({ index: g, z: gz, isFinish: g === RACE_TOTAL_GATES - 1 });
        }
      }
    } else {
      const gatesInChunk = 5;
      for (let i = 0; i < gatesInChunk; i++) {
        const u = chunkIndex === 0 ? 0.22 + i * 0.175 : 0.10 + i * 0.195;
        const gz = zFromU(u);
        gateUs.push({ index: this.totalGatesGenerated + i, z: gz, isFinish: false });
      }
      this.totalGatesGenerated += gatesInChunk;
    }

    for (const gu of gateUs) {
      const f = this.getSampleAtZ(gu.z);
      const nearBridge = chunk.bridges.some((br) => Math.abs(br.z - gu.z) < 42);
      const latFrac = gu.isFinish || nearBridge ? 0 : (rand() - 0.5) * 0.42;
      const lat = latFrac * f.halfWidth;
      const gx = f.x + f.rx * lat;
      const gz = f.z + f.rz * lat;
      const halfSpan = Math.min(15.2, Math.max(10.8, f.halfWidth * 0.36));
      const yaw = Math.atan2(f.tx, f.tz);

      const gateObj = {
        index: gu.index,
        chunkIndex,
        t: f.t,
        x: gx,
        z: gz,
        tx: f.tx,
        tz: f.tz,
        rx: f.rx,
        rz: f.rz,
        halfSpan,
        rapids: f.rapids,
        yaw,
        isFinish: gu.isFinish,
      };
      chunk.gates.push(gateObj);

      // Register BOTH steel gate buoys as real solid colliders!
      for (const side of [-1, 1]) {
        chunk.colliders.push({
          shape: 'circle',
          kind: 'gate_buoy',
          x: gx + f.rx * side * halfSpan,
          z: gz + f.rz * side * halfSpan,
          radius: 1.45,
          height: 5.0,
        });
      }
    }

    // 4. Swirling Whirlpools (2 per chunk, clear of gates & bridges)
    for (let i = 0; i < 2; i++) {
      const wu = 0.24 + i * 0.46 + (rand() - 0.5) * 0.14;
      const wz = zFromU(wu);
      if (chunkIndex === 0 && wu < 0.26) continue;
      if (chunk.bridges.some((br) => Math.abs(br.z - wz) < 55)) continue;
      const wf = this.getSampleAtZ(wz);
      const side = (i + chunkIndex) % 2 === 0 ? -1 : 1;
      const lat = side * (0.28 + rand() * 0.16) * wf.halfWidth;
      const wx = wf.x + wf.rx * lat;
      const wPosZ = wf.z + wf.rz * lat;
      if (chunk.gates.some((g) => Math.hypot(wx - g.x, wPosZ - g.z) < 26)) continue;
      chunk.whirlpools.push({
        t: wf.t,
        x: wx,
        z: wPosZ,
        radius: 9.5 + rand() * 2.5,
        spinDir: side,
        strength: 0.92 + rand() * 0.24,
      });
    }

    // 5. Catamaran Stunt Jump Ramps (2 per chunk)
    for (let i = 0; i < 2; i++) {
      const ru = 0.30 + i * 0.42 + (rand() - 0.5) * 0.12;
      const rz = zFromU(ru);
      if (chunk.bridges.some((br) => Math.abs(br.z - rz) < 62)) continue;
      const rf = this.getSampleAtZ(rz);
      const lat = (rand() - 0.5) * 0.36 * rf.halfWidth;
      const rx = rf.x + rf.rx * lat;
      const rPosZ = rf.z + rf.rz * lat;
      if (chunk.gates.some((g) => Math.hypot(rx - g.x, rPosZ - g.z) < 24)) continue;
      if (chunk.whirlpools.some((w) => Math.hypot(rx - w.x, rPosZ - w.z) < w.radius + 16)) continue;
      chunk.ramps.push({
        t: rf.t,
        x: rx,
        z: rPosZ,
        tx: rf.tx,
        tz: rf.tz,
        rx: rf.rx,
        rz: rf.rz,
        yaw: Math.atan2(rf.tx, rf.tz),
        length: 12.4,
        width: 6.2,
        peakHeight: 2.75 + rand() * 0.35,
      });
    }

    // 6. Realistic Padma River Obstacles (Sandbar Chars, Sand Dredgers, Beacon Towers, Anchored Noukas)
    const tryAddObstacle = (u, latFrac, kind) => {
      if (chunkIndex === 0 && u < 0.24) return; // keep Marina Basin clear
      const oz = zFromU(u);
      const f = this.getSampleAtZ(oz);
      const x = f.x + f.rx * latFrac * f.halfWidth;
      const z = f.z + f.rz * latFrac * f.halfWidth;

      const radius = kind === 'sandbar' ? 6.4 : kind === 'dredger' ? 5.8 : kind === 'tower' ? 2.1 : kind === 'dinghy' ? 2.6 : 2.6;
      const clearGate = chunk.gates.every((g) => Math.hypot(x - g.x, z - g.z) > 22 + radius);
      const clearRamp = chunk.ramps.every((r) => Math.hypot(x - r.x, z - r.z) > 22 + radius);
      const clearWhirl = chunk.whirlpools.every((w) => Math.hypot(x - w.x, z - w.z) > w.radius + radius + 6);
      const clearBridge = chunk.bridges.every((br) => Math.abs(br.z - oz) > 65);
      const clearFerry = chunk.ferryCrossings.every((fc) => Math.abs(fc.z - oz) > 52);
      const clearGhat = chunk.ghats.every((gh) => Math.hypot(x - gh.x, z - gh.z) > 24 + radius);
      const clearOther = chunk.obstacles.every((o) => Math.hypot(x - o.x, z - o.z) > o.radius + radius + 12);
      if (!clearGate || !clearRamp || !clearWhirl || !clearBridge || !clearFerry || !clearGhat || !clearOther) return;

      const yaw = Math.atan2(f.tx, f.tz) + (rand() - 0.5) * 0.32;
      const rotY = rand() * Math.PI * 2;
      chunk.obstacles.push({ t: f.t, x, z, radius, kind, rapids: f.rapids, yaw, rotY });

      // Register EXACT visual-footprint collider (zero clipping!)
      if (kind === 'sandbar') {
        chunk.colliders.push({
          shape: 'obb',
          kind: 'sandbar',
          x,
          z,
          yaw,
          halfW: 5.8,
          halfL: 7.4,
          height: 2.5,
        });
      } else if (kind === 'dredger') {
        chunk.colliders.push({
          shape: 'obb',
          kind: 'dredger',
          x,
          z,
          yaw,
          halfW: 2.5,
          halfL: 8.2,
          height: 4.8,
        });
      } else if (kind === 'dinghy') {
        chunk.colliders.push({
          shape: 'obb',
          kind: 'dinghy',
          x,
          z,
          yaw,
          halfW: 1.35,
          halfL: 3.75,
          height: 2.3,
        });
      } else if (kind === 'tower') {
        chunk.colliders.push({
          shape: 'circle',
          kind: 'tower',
          x,
          z,
          radius: 2.25,
          height: 9.2,
        });
      } else {
        chunk.colliders.push({
          shape: 'circle',
          kind: 'outcrop',
          x,
          z,
          radius: radius * 0.96,
          height: 3.5,
        });
      }
    };

    const charCount = theme === 'char_archipelago' ? 5 : 3;
    for (let i = 0; i < charCount; i++) {
      const u = 0.14 + (i / charCount) * 0.78 + (rand() - 0.5) * 0.08;
      const side = (i + chunkIndex) % 2 === 0 ? -1 : 1;
      tryAddObstacle(u, side * (0.58 + rand() * 0.22), 'sandbar');
    }
    for (let i = 0; i < 2; i++) {
      const u = 0.22 + i * 0.48 + (rand() - 0.5) * 0.12;
      const side = (i + chunkIndex + 1) % 2 === 0 ? -1 : 1;
      tryAddObstacle(u, side * (0.40 + rand() * 0.14), 'dredger');
    }
    for (let i = 0; i < 3; i++) {
      const u = 0.16 + i * 0.30 + (rand() - 0.5) * 0.08;
      const side = i % 2 === 0 ? 1 : -1;
      tryAddObstacle(u, side * (0.28 + rand() * 0.14), 'tower');
    }
    for (let i = 0; i < 2; i++) {
      const u = 0.26 + i * 0.44 + (rand() - 0.5) * 0.10;
      const side = i % 2 === 0 ? -1 : 1;
      tryAddObstacle(u, side * (0.48 + rand() * 0.10), 'dinghy');
    }
    if (biome === 0) {
      // Only 1-2 cliff-foot outcrops tightly tucked against Gorge walls
      for (let i = 0; i < 2; i++) {
        const u = 0.32 + i * 0.40;
        tryAddObstacle(u, (i % 2 === 0 ? 1 : -1) * 0.70, 'outcrop');
      }
    }

    // 7. Pickups (Gold Coins, Fuel Cans, Repair Lifebuoys, Hydro-Nitro Pods) & Boost Rings
    const isClearOfColliders = (px, pz, pad = 4.0) =>
      chunk.colliders.every((c) => {
        const r = c.shape === 'circle' ? c.radius : Math.max(c.halfW, c.halfL);
        return Math.hypot(px - c.x, pz - c.z) > r + pad;
      });

    for (let i = 0; i < 14; i++) {
      const u = (chunkIndex === 0 ? 0.18 : 0.05) + (i / 14) * (chunkIndex === 0 ? 0.78 : 0.90);
      const f = this.getSampleAtZ(zFromU(u));
      const lat = Math.sin(u * Math.PI * 3.5 + chunkIndex * 1.4) * 0.32 * f.halfWidth;
      const px = f.x + f.rx * lat;
      const pz = f.z + f.rz * lat;
      if (isClearOfColliders(px, pz, 3.2)) {
        chunk.pickups.push({ type: 'coin', x: px, z: pz, rapids: f.rapids, value: 10 });
      }
    }
    for (let i = 0; i < 4; i++) {
      const u = 0.20 + i * 0.21;
      const f = this.getSampleAtZ(zFromU(u));
      const lat = (i % 2 === 0 ? -0.26 : 0.26) * f.halfWidth;
      const px = f.x + f.rx * lat;
      const pz = f.z + f.rz * lat;
      if (isClearOfColliders(px, pz, 3.5)) {
        chunk.pickups.push({ type: i % 2 === 0 ? 'fuel' : 'repair', x: px, z: pz, rapids: f.rapids, value: 44 });
      }
    }
    for (let i = 0; i < 3; i++) {
      const u = 0.26 + i * 0.28;
      const f = this.getSampleAtZ(zFromU(u));
      const lat = (i % 2 === 0 ? 0.15 : -0.16) * f.halfWidth;
      const px = f.x + f.rx * lat;
      const pz = f.z + f.rz * lat;
      if (isClearOfColliders(px, pz, 3.5)) {
        chunk.pickups.push({ type: 'nitro', x: px, z: pz, rapids: f.rapids, value: 50 });
      }
    }
    for (let i = 0; i < 2; i++) {
      const u = 0.36 + i * 0.42;
      const f = this.getSampleAtZ(zFromU(u));
      const lat = (i % 2 === 0 ? -0.12 : 0.14) * f.halfWidth;
      const px = f.x + f.rx * lat;
      const pz = f.z + f.rz * lat;
      if (isClearOfColliders(px, pz, 5.0)) {
        chunk.boostRings.push({ x: px, z: pz, yaw: Math.atan2(f.tx, f.tz), radius: 5.4, cooldown: 0 });
      }
    }

    // 8. Water-Surface Hydro-Turbo Chevron Speed Pads (3 per chunk, thrilling high-speed water strips!)
    const padSlots = chunkIndex === 0 ? [0.29, 0.56, 0.84] : [0.18, 0.50, 0.82];
    padSlots.forEach((baseU, pIdx) => {
      const u = baseU + (rand() - 0.5) * 0.06;
      const pz0 = zFromU(u);
      const f = this.getSampleAtZ(pz0);
      const sideSign = (pIdx + chunkIndex) % 2 === 0 ? -1 : 1;
      const lat = sideSign * (0.12 + rand() * 0.18) * f.halfWidth;
      const px = f.x + f.rx * lat;
      const pz = f.z + f.rz * lat;
      const clearRamp = chunk.ramps.every((r) => Math.hypot(px - r.x, pz - r.z) > 18);
      const clearWhirl = chunk.whirlpools.every((w) => Math.hypot(px - w.x, pz - w.z) > w.radius + 9);
      if (isClearOfColliders(px, pz, 6.2) && clearRamp && clearWhirl) {
        chunk.turboPads.push({
          x: px,
          z: pz,
          yaw: Math.atan2(f.tx, f.tz),
          tx: f.tx,
          tz: f.tz,
          radius: 6.4,
          cooldown: 0,
        });
      }
    });

    this.chunks.set(chunkIndex, chunk);
    this.activeChunkOrder.push(chunkIndex);
    this.activeChunkOrder.sort((a, b) => a - b);
    this.nextChunkIndex = Math.max(this.nextChunkIndex, chunkIndex + 1);
    this.frontierZ = Math.min(this.frontierZ, zEnd);
    this._rebuildActiveViews();
    return chunk;
  }

  retireChunk(chunkIndex) {
    if (!this.chunks.has(chunkIndex)) return;
    this.chunks.delete(chunkIndex);
    this.activeChunkOrder = this.activeChunkOrder.filter((id) => id !== chunkIndex);
    this._rebuildActiveViews();

    // Trim old spline samples well behind the oldest active chunk to keep RAM O(1) forever!
    const oldestChunk = this.activeChunkOrder.length > 0 ? this.activeChunkOrder[0] : 0;
    const keepFromSample = Math.max(0, (oldestChunk - 1) * SAMPLES_PER_CHUNK);
    if (keepFromSample > this.sampleOffset + SAMPLES_PER_CHUNK) {
      const drop = keepFromSample - this.sampleOffset;
      this.samples.splice(0, drop);
      this.sampleOffset += drop;
    }
  }

  _rebuildActiveViews() {
    this.gates = [];
    this.whirlpools = [];
    this.ramps = [];
    this.obstacles = [];
    this.colliders = [];
    for (const id of this.activeChunkOrder) {
      const ch = this.chunks.get(id);
      if (!ch) continue;
      this.gates.push(...ch.gates);
      this.whirlpools.push(...ch.whirlpools);
      this.ramps.push(...ch.ramps);
      this.obstacles.push(...ch.obstacles);
      this.colliders.push(...ch.colliders);
    }
    this.boulders = this.obstacles;
  }

  getGateByIndex(idx) {
    return this.gates.find((g) => g.index === idx) || this.gates[this.gates.length - 1] || null;
  }

  getSampleAtZ(z) {
    const rawIdx = (START_Z - z) / SAMPLE_STEP_Z;
    const maxGlobal = this.sampleOffset + this.samples.length - 1;
    const clampedGlobal = THREE.MathUtils.clamp(rawIdx, this.sampleOffset, maxGlobal);
    const localF = clampedGlobal - this.sampleOffset;
    const i0 = Math.floor(localF);
    const i1 = Math.min(this.samples.length - 1, i0 + 1);
    const frac = localF - i0;
    const a = this.samples[i0];
    const b = this.samples[i1];
    if (!a) return this._sampleSplineAtZ(z);
    if (!b || frac <= 0.0001) return a;
    return {
      t: a.t + (b.t - a.t) * frac,
      progressM: a.progressM + (b.progressM - a.progressM) * frac,
      x: a.x + (b.x - a.x) * frac,
      z: a.z + (b.z - a.z) * frac,
      tx: a.tx + (b.tx - a.tx) * frac,
      tz: a.tz + (b.tz - a.tz) * frac,
      rx: a.rx + (b.rx - a.rx) * frac,
      rz: a.rz + (b.rz - a.rz) * frac,
      halfWidth: a.halfWidth + (b.halfWidth - a.halfWidth) * frac,
      rapids: a.rapids + (b.rapids - a.rapids) * frac,
      biome: a.biome,
    };
  }

  getSampleAt(t) {
    const z = START_Z - Math.max(0, t) * this.courseLength;
    return this.getSampleAtZ(z);
  }

  /**
   * O(1) exact river frame & signed distance query anywhere along the infinite river!
   */
  query(x, z) {
    const safeX = Number.isFinite(x) ? x : 0;
    const safeZ = Number.isFinite(z) ? z : START_Z;
    const rawIdx = Math.round((START_Z - safeZ) / SAMPLE_STEP_Z);
    const localCenter = Math.max(0, Math.min(this.samples.length - 1, rawIdx - this.sampleOffset));
    const iStart = Math.max(0, localCenter - 10);
    const iEnd = Math.min(this.samples.length - 1, localCenter + 10);

    let best = localCenter;
    let bestD2 = Infinity;
    for (let i = iStart; i <= iEnd; i++) {
      const s = this.samples[i];
      const dx = safeX - s.x;
      const dz = safeZ - s.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = i;
      }
    }

    const s = this.samples[best] || this.samples[0];
    const relX = safeX - s.x;
    const relZ = safeZ - s.z;
    const signedDist = relX * s.rx + relZ * s.rz; // >0 right bank, <0 left bank
    const absDist = Math.abs(signedDist);
    const edgeRatio = absDist / s.halfWidth;
    const bankDist = s.halfWidth - absDist;

    const channelProfile = Math.max(0.25, 1.0 - edgeRatio * edgeRatio * 0.72);
    const currentMag = (2.6 + s.rapids * 6.8) * channelProfile;

    return {
      t: s.t,
      progressM: s.progressM,
      signedDist,
      absDist,
      edgeRatio,
      bankDist,
      halfWidth: s.halfWidth,
      tx: s.tx,
      tz: s.tz,
      rx: s.rx,
      rz: s.rz,
      rapids: s.rapids,
      biome: s.biome,
      currentX: s.tx * currentMag,
      currentZ: s.tz * currentMag,
      centerX: s.x,
      centerZ: s.z,
    };
  }

  /**
   * Authentic Bangladeshi Padma River terrain heightfield:
   * Deep channel -> golden sandy char beach -> stepped alluvial clay levee (`পাড়`) ->
   * rolling emerald paddy terraces, village homestead mounds (`ভিটা`) & lush forested horizon ridges.
   * Continuous across infinite chunk boundaries!
   */
  getTerrainHeight(x, z) {
    const q = this.query(x, z);
    const { edgeRatio, biome } = q;

    const n1 = Math.sin(x * 0.015 + z * 0.012) * Math.cos(z * 0.017 - x * 0.010);
    const n2 = Math.sin(x * 0.041 - z * 0.035) * 0.5 + Math.cos(z * 0.048 + x * 0.027) * 0.5;
    const n3 = Math.sin(x * 0.088 + z * 0.079) * 0.22;

    if (edgeRatio < 0.88) {
      const d = edgeRatio / 0.88;
      return -5.8 + d * d * 4.5 + n2 * 0.28;
    }

    // Wide golden sandy char foreshore & gentle waterline beach
    if (edgeRatio < 1.18) {
      const u = (edgeRatio - 0.88) / 0.30;
      const smooth = u * u * (3 - 2 * u);
      return -1.3 + smooth * 2.65 + n2 * 0.24;
    }

    // Stepped Bengal clay levee (`পাড়`) rising onto lush emerald floodplains & palm groves
    const out = edgeRatio - 1.18;
    const marinaFlatten = Math.exp(-Math.pow((z - (START_Z - 95)) / 145, 2));
    const flatFactor = 1.0 - 0.55 * marinaFlatten;

    const biomeLift = biome === 0 ? 1.18 : biome === 1 ? 0.92 : 0.76;
    const leveeStep = (1.0 - Math.exp(-out * 2.2)) * 2.85 * flatFactor;
    const floodplainRise = Math.min(out, 4.2) * 2.45 * biomeLift * flatFactor;
    const rollingGroves = (n1 * 2.6 + n2 * 1.45 + n3 * 0.65) * Math.min(1, out * 0.85) * biomeLift;
    const horizonRidge = Math.max(0, out - 1.85) * 3.4 * biomeLift * (0.65 + 0.35 * (n1 * 0.5 + 0.5));

    return 1.35 + leveeStep + floodplainRise + rollingGroves + horizonRidge;
  }

  getTerrainNormal(x, z) {
    const e = 2.6;
    const hL = this.getTerrainHeight(x - e, z);
    const hR = this.getTerrainHeight(x + e, z);
    const hD = this.getTerrainHeight(x, z - e);
    const hU = this.getTerrainHeight(x, z + e);
    const nx = hL - hR;
    const ny = 2 * e;
    const nz = hD - hU;
    const inv = 1 / (Math.hypot(nx, ny, nz) || 1);
    return [nx * inv, ny * inv, nz * inv];
  }

  getTerrainSlope(x, z) {
    const e = 2.5;
    const dx = (this.getTerrainHeight(x + e, z) - this.getTerrainHeight(x - e, z)) / (2 * e);
    const dz = (this.getTerrainHeight(x, z + e) - this.getTerrainHeight(x, z - e)) / (2 * e);
    return Math.hypot(dx, dz);
  }

  sampleRamp(x, z) {
    for (const r of this.ramps) {
      const dx = x - r.x;
      const dz = z - r.z;
      const fwd = dx * r.tx + dz * r.tz;
      const lat = dx * r.rx + dz * r.rz;
      if (Math.abs(lat) <= r.width * 0.55 && Math.abs(fwd) <= r.length * 0.54) {
        const u = (fwd + r.length * 0.5) / r.length;
        const height = Math.pow(Math.max(0, Math.min(1, u)), 1.12) * r.peakHeight;
        return { ramp: r, u, fwd, lat, height, slope: r.peakHeight / r.length };
      }
    }
    return null;
  }
}
