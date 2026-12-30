import * as THREE from 'three';

/**
 * Single mathematical source of truth for the entire Padma Fury river world.
 * Everything—terrain carving, water shader flow/foam, CPU buoyancy, bridges,
 * buoy gates, AI traffic, whirlpools, ramps, and radar minimap—queries this module.
 */
export class RiverWorldData {
  constructor() {
    // ~2,480 m sinuous river curving north (-Z) with scenic bends and 3 biomes
    const controlPts = [
      new THREE.Vector3(0, 0, 120),       // 0.00 Start Marina Basin (wide calm)
      new THREE.Vector3(0, 0, -40),       // 0.07 Launch channel
      new THREE.Vector3(-42, 0, -210),    // 0.14 Emerald Gorge entry bend
      new THREE.Vector3(-96, 0, -390),    // 0.22 Gorge curve west
      new THREE.Vector3(-34, 0, -560),    // 0.30 Stone Arch Rapids narrows
      new THREE.Vector3(64, 0, -730),     // 0.38 Bend east into Village
      new THREE.Vector3(122, 0, -910),    // 0.46 Stilt Village & Ferry Crossing
      new THREE.Vector3(82, 0, -1100),    // 0.54 Mid-delta broad bend
      new THREE.Vector3(-18, 0, -1290),   // 0.62 Red Suspension Bridge span
      new THREE.Vector3(-108, 0, -1480),  // 0.71 Whirlpool Narrows
      new THREE.Vector3(-76, 0, -1680),   // 0.80 Stormy Rapids chute
      new THREE.Vector3(18, 0, -1870),    // 0.89 Final sweep east
      new THREE.Vector3(48, 0, -2060),    // 0.97 Lighthouse Delta basin
      new THREE.Vector3(48, 0, -2220),    // 1.00 Horizon outflow
    ];

    this.curve = new THREE.CatmullRomCurve3(controlPts, false, 'catmullrom', 0.45);
    this.totalLength = this.curve.getLength();
    this.sampleCount = 420;
    this.samples = [];

    for (let i = 0; i <= this.sampleCount; i++) {
      const t = i / this.sampleCount;
      const point = this.curve.getPointAt(t);
      const tangent = this.curve.getTangentAt(t).setY(0).normalize();
      // Right-hand perpendicular vector (+X when heading -Z)
      const right = new THREE.Vector3(-tangent.z, 0, tangent.x).normalize();

      // Dynamic river half-width (wide basins at start/village/delta, thrilling rapids!)
      let halfWidth = 38.5;
      halfWidth += 18 * Math.exp(-Math.pow((t - 0.04) / 0.08, 2)); // Start Marina basin
      halfWidth -= 8.5 * Math.exp(-Math.pow((t - 0.28) / 0.06, 2)); // Stone Arch narrows
      halfWidth += 14 * Math.exp(-Math.pow((t - 0.46) / 0.08, 2)); // Ferry Crossing broad
      halfWidth += 9 * Math.exp(-Math.pow((t - 0.62) / 0.06, 2));  // Suspension Bridge
      halfWidth -= 9 * Math.exp(-Math.pow((t - 0.72) / 0.07, 2));  // Whirlpool Narrows
      halfWidth += 22 * Math.exp(-Math.pow((t - 0.94) / 0.09, 2)); // Lighthouse Delta

      // Rapids intensity (0 = calm, 1 = roaring whitewater!)
      let rapids = 0.14;
      rapids += 0.68 * Math.exp(-Math.pow((t - 0.29) / 0.065, 2));
      rapids += 0.58 * Math.exp(-Math.pow((t - 0.54) / 0.05, 2));
      rapids += 0.85 * Math.exp(-Math.pow((t - 0.75) / 0.08, 2));
      rapids += 0.42 * Math.exp(-Math.pow((t - 0.87) / 0.04, 2));
      rapids = Math.min(1.0, rapids);

      // Biome: 0 = Emerald Gorge, 1 = Village & Bridges, 2 = Palm Delta
      const biome = t < 0.34 ? 0 : t < 0.72 ? 1 : 2;

      this.samples.push({
        t,
        x: point.x,
        z: point.z,
        tx: tangent.x,
        tz: tangent.z,
        rx: right.x,
        rz: right.z,
        halfWidth,
        rapids,
        biome,
      });
    }

    // Build whirlpools (s = normalized spline t, offset = fraction of halfWidth)
    this.whirlpools = [
      this._placeFeature(0.24, -0.38, 10.0, 1, 0.95),
      this._placeFeature(0.41, 0.36, 11.0, -1, 1.0),
      this._placeFeature(0.70, -0.28, 11.5, 1, 1.15),
      this._placeFeature(0.77, 0.34, 10.5, -1, 1.1),
      this._placeFeature(0.86, -0.32, 10.0, 1, 0.95),
    ];

    // Build floating timber jump ramps
    this.ramps = [
      this._placeRamp(0.16, 0.12, 12.0, 6.0, 2.6),
      this._placeRamp(0.35, -0.18, 12.5, 6.2, 2.8),
      this._placeRamp(0.57, 0.22, 12.5, 6.2, 2.9),
      this._placeRamp(0.81, -0.10, 13.0, 6.5, 3.1),
      this._placeRamp(0.90, 0.15, 12.0, 6.2, 2.7),
    ];

    // Build 16 sequential checkpoint gates from launch straight to lighthouse basin
    const gateOffsets = [
      0, 0.20, -0.24, 0.16, -0.10, 0.22, -0.18, 0.05,
      -0.22, 0.14, -0.05, 0.24, -0.18, 0.08, -0.14, 0.0,
    ];
    this.gates = [];
    for (let i = 0; i < 16; i++) {
      const t = 0.085 + (i / 15) * 0.855;
      const f = this.getSampleAt(t);
      const lat = gateOffsets[i] * f.halfWidth * 0.78;
      const x = f.x + f.rx * lat;
      const z = f.z + f.rz * lat;
      const halfSpan = Math.min(15.0, Math.max(10.5, f.halfWidth * 0.38));
      this.gates.push({
        index: i,
        t,
        x,
        z,
        tx: f.tx,
        tz: f.tz,
        rx: f.rx,
        rz: f.rz,
        halfSpan,
        rapids: f.rapids,
        yaw: Math.atan2(f.tx, f.tz),
        isFinish: i === 15,
      });
    }

    // Key crossing/bridge locations (used by landmarks, traffic, radar & terrain!)
    this.landmarks = {
      startT: 0.045,
      stoneBridgeT: 0.30,
      villageT: 0.45,
      ferryCrossingT: 0.48,
      suspensionBridgeT: 0.62,
      lighthouseT: 0.945,
    };

    // Fast spatial hash grid lookup for nearest river spline sample
    this.bounds = { minX: -260, maxX: 280, minZ: -2280, maxZ: 200 };
    this.gridResX = 56;
    this.gridResZ = 180;
    this.nearestGrid = new Uint16Array(this.gridResX * this.gridResZ);
    this._bakeNearestGrid();

    // River boulders placed deterministically with generous fair clearances
    this.boulders = this._generateRiverBoulders();
  }

  _placeFeature(t, latFrac, radius, spinDir, strength) {
    const f = this.getSampleAt(t);
    const lat = latFrac * f.halfWidth;
    return {
      t,
      x: f.x + f.rx * lat,
      z: f.z + f.rz * lat,
      radius,
      spinDir,
      strength,
    };
  }

  _placeRamp(t, latFrac, length, width, peakHeight) {
    const f = this.getSampleAt(t);
    const lat = latFrac * f.halfWidth;
    return {
      t,
      x: f.x + f.rx * lat,
      z: f.z + f.rz * lat,
      tx: f.tx,
      tz: f.tz,
      rx: f.rx,
      rz: f.rz,
      yaw: Math.atan2(f.tx, f.tz),
      length,
      width,
      peakHeight,
    };
  }

  _bakeNearestGrid() {
    const { minX, maxX, minZ, maxZ } = this.bounds;
    const dx = (maxX - minX) / (this.gridResX - 1);
    const dz = (maxZ - minZ) / (this.gridResZ - 1);
    for (let gz = 0; gz < this.gridResZ; gz++) {
      const z = minZ + gz * dz;
      for (let gx = 0; gx < this.gridResX; gx++) {
        const x = minX + gx * dx;
        let best = 0;
        let bestD2 = Infinity;
        for (let i = 0; i <= this.sampleCount; i++) {
          const s = this.samples[i];
          const d2 = (x - s.x) * (x - s.x) + (z - s.z) * (z - s.z);
          if (d2 < bestD2) {
            bestD2 = d2;
            best = i;
          }
        }
        this.nearestGrid[gz * this.gridResX + gx] = best;
      }
    }
  }

  getSampleAt(t) {
    const clamped = Math.max(0, Math.min(1, t));
    const idx = clamped * this.sampleCount;
    const i0 = Math.floor(idx);
    const i1 = Math.min(this.sampleCount, i0 + 1);
    const frac = idx - i0;
    const a = this.samples[i0];
    const b = this.samples[i1];
    return {
      t: clamped,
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

  /**
   * O(1) query for river frame & signed distance at any world (x, z).
   */
  query(x, z) {
    const { minX, maxX, minZ, maxZ } = this.bounds;
    const gx = Math.max(0, Math.min(this.gridResX - 1, Math.round(((x - minX) / (maxX - minX)) * (this.gridResX - 1))));
    const gz = Math.max(0, Math.min(this.gridResZ - 1, Math.round(((z - minZ) / (maxZ - minZ)) * (this.gridResZ - 1))));
    let best = this.nearestGrid[gz * this.gridResX + gx];
    let bestD2 = Infinity;
    const iStart = Math.max(0, best - 6);
    const iEnd = Math.min(this.sampleCount, best + 6);
    for (let i = iStart; i <= iEnd; i++) {
      const s = this.samples[i];
      const d2 = (x - s.x) * (x - s.x) + (z - s.z) * (z - s.z);
      if (d2 < bestD2) {
        bestD2 = d2;
        best = i;
      }
    }
    const s = this.samples[best];
    const relX = x - s.x;
    const relZ = z - s.z;
    const signedDist = relX * s.rx + relZ * s.rz; // >0 right bank, <0 left bank
    const absDist = Math.abs(signedDist);
    const edgeRatio = absDist / s.halfWidth;
    const bankDist = s.halfWidth - absDist;

    const channelProfile = Math.max(0.25, 1.0 - edgeRatio * edgeRatio * 0.72);
    const currentMag = (2.6 + s.rapids * 6.8) * channelProfile;

    return {
      t: s.t,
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
   * Sculpted terrain heightfield for riverbeds, sandy beaches, lush banks, and dramatic canyon cliffs.
   */
  getTerrainHeight(x, z) {
    const q = this.query(x, z);
    const { edgeRatio, t, biome } = q;

    const n1 = Math.sin(x * 0.017 + z * 0.013) * Math.cos(z * 0.019 - x * 0.011);
    const n2 = Math.sin(x * 0.043 - z * 0.037) * 0.5 + Math.cos(z * 0.051 + x * 0.029) * 0.5;
    const n3 = Math.sin(x * 0.095 + z * 0.088) * 0.25;

    if (edgeRatio < 0.88) {
      const d = edgeRatio / 0.88;
      return -5.8 + d * d * 4.5 + n2 * 0.32;
    }

    if (edgeRatio < 1.18) {
      const u = (edgeRatio - 0.88) / 0.30;
      const smooth = u * u * (3 - 2 * u);
      return -1.3 + smooth * 3.1 + n2 * 0.30;
    }

    const out = edgeRatio - 1.18;
    const villageFlatten = Math.exp(-Math.pow((t - 0.45) / 0.075, 2));
    const marinaFlatten = Math.exp(-Math.pow((t - 0.045) / 0.065, 2));
    const flatFactor = 1.0 - 0.72 * Math.max(villageFlatten, marinaFlatten);

    const gorgeBoost = biome === 0 ? 1.42 : biome === 1 ? 1.02 : 0.84;
    const bankSlope = Math.pow(Math.min(out, 4.5), 1.32) * 13.5 * gorgeBoost * flatFactor;
    const hills = (n1 * 8.8 + n2 * 4.6 + n3 * 1.9) * Math.min(1, out * 0.7) * gorgeBoost;
    const outerPeak = Math.max(0, out - 1.9) * 11.2 * (0.6 + 0.5 * (n1 + 1) * 0.5);

    return 1.8 + bankSlope + hills + outerPeak;
  }

  /**
   * Finite-difference slope magnitude (rise/run) for grounding foliage naturally.
   */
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
        return { ramp: r, u, height, slope: r.peakHeight / r.length };
      }
    }
    return null;
  }

  _generateRiverBoulders() {
    const obstacles = [];
    let seed = 133742;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    const tryAdd = (t, latFrac, radius, kind) => {
      const f = this.getSampleAt(t);
      const x = f.x + f.rx * latFrac * f.halfWidth;
      const z = f.z + f.rz * latFrac * f.halfWidth;
      const clearGate = this.gates.every((g) => Math.hypot(x - g.x, z - g.z) > 18 + radius);
      const clearRamp = this.ramps.every((r) => Math.hypot(x - r.x, z - r.z) > 19 + radius);
      const clearWhirl = this.whirlpools.every((w) => Math.hypot(x - w.x, z - w.z) > w.radius + radius + 5);
      const clearFerry = Math.abs(t - 0.48) > 0.028 && Math.abs(t - 0.83) > 0.024;
      const clearBridges = Math.abs(t - 0.30) > 0.022 && Math.abs(t - 0.62) > 0.022;
      const clearOther = obstacles.every((o) => Math.hypot(x - o.x, z - o.z) > o.radius + radius + 9);
      if (!clearGate || !clearRamp || !clearWhirl || !clearFerry || !clearBridges || !clearOther) return;

      obstacles.push({
        t,
        x,
        z,
        radius,
        kind,
        rapids: f.rapids,
        yaw: Math.atan2(f.tx, f.tz) + (rand() - 0.5) * 0.35,
        rotY: rand() * Math.PI * 2,
      });
    };

    // 1. Alluvial Padma Sandbar Chars (চর) with Kashful reeds & warning pennants
    [
      [0.145, -0.44], [0.265, 0.46], [0.375, -0.42], [0.535, 0.44],
      [0.665, -0.40], [0.765, 0.45], [0.885, -0.42],
    ].forEach(([t, lf]) => tryAdd(t, lf, 5.2, 'sandbar'));

    // 2. Anchored Industrial Padma Sand Dredgers + Floating Suction Pipelines
    [
      [0.205, 0.48], [0.435, -0.46], [0.585, -0.48], [0.725, -0.46], [0.862, 0.46],
    ].forEach(([t, lf]) => tryAdd(t, lf, 4.6, 'dredger'));

    // 3. Steel Lattice Maritime Channel Marker Beacon Towers
    [
      [0.115, 0.36], [0.232, -0.35], [0.338, 0.34], [0.415, 0.35],
      [0.515, -0.34], [0.648, 0.36], [0.745, -0.34], [0.912, 0.34],
    ].forEach(([t, lf]) => tryAdd(t, lf, 2.0, 'tower'));

    // 4. Anchored Traditional Bengal Fishing Noukas casting dip-nets along eddies
    [
      [0.175, -0.54], [0.322, -0.50], [0.455, 0.54],
      [0.562, 0.52], [0.688, 0.50], [0.798, -0.52],
    ].forEach(([t, lf]) => tryAdd(t, lf, 2.25, 'dinghy'));

    // 5. Only 4 natural cliff-foot outcrops tucked tightly against upper Gorge walls (zero mid-river rocks!)
    [
      [0.132, 0.68], [0.192, -0.68], [0.252, -0.66], [0.282, 0.66],
    ].forEach(([t, lf]) => tryAdd(t, lf, 2.6, 'outcrop'));

    this.obstacles = obstacles;
    return obstacles;
  }
}
