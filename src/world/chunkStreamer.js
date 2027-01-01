import * as THREE from 'three';
import { RACE_CHUNKS } from './riverSpline.js';
import {
  createChunkTerrainMesh,
  createChunkWaterMesh,
  createSharedTerrainMaterial,
  createSharedWaterMaterial,
} from './water.js';
import { buildChunkLandmarks } from './landmarks.js';
import { buildChunkTraffic, buildRaceRivals } from './traffic.js';

/**
 * Unified Procedural World Streamer:
 * - Builds and stitches seamless 900m chunks (Terrain + GLSL Water + Landmarks + Traffic).
 * - In Infinite modes (Voyage, Time Trial, Free Cruise): streams fresh procedural chunks ahead
 *   beyond fog distance and cleanly disposes chunks behind so RAM & FPS stay constant forever!
 * - In Rival Race mode: generates a finite freshly randomized 3-chunk (16-gate) championship course
 *   with a checkered Finish Line and 3 AI Rival Speedboats!
 */
export class WorldStreamer {
  constructor(scene, river, assets, initialWeather) {
    this.scene = scene;
    this.river = river;
    this.assets = assets;

    this.root = new THREE.Group();
    this.root.name = 'StreamedWorldRoot';
    this.scene.add(this.root);

    this.terrainMat = createSharedTerrainMaterial(assets);
    const waterBundle = createSharedWaterMaterial(assets, initialWeather);
    this.waterMat = waterBundle.material;
    this.waterUniforms = waterBundle.uniforms;

    this.liveChunks = new Map();
    this.qualityTier = 'medium';

    // Flat active caches rebuilt when chunks load/retire
    this.traffic = [];
    this.pickups = [];
    this.boostRings = [];
    this.turboPads = [];

    // Persistent 3 AI Rival Speedboats (shown only in Race mode)
    this.rivalSys = buildRaceRivals(scene, river, assets);
  }

  get rivals() {
    return this.rivalSys.rivals;
  }

  setQualityTier(tier) {
    this.qualityTier = tier;
    for (const entry of this.liveChunks.values()) {
      if (entry.landmarks?.detailFloraGroup) {
        entry.landmarks.detailFloraGroup.visible = true;
      }
    }
  }

  _spawnChunkVisuals(chunkIndex) {
    if (this.liveChunks.has(chunkIndex)) return;
    const chunkData = this.river.generateChunk(chunkIndex);

    const chunkGroup = new THREE.Group();
    chunkGroup.name = `WorldChunk_${chunkIndex}`;

    const terrainMesh = createChunkTerrainMesh(this.river, chunkData, this.terrainMat);
    const waterMesh = createChunkWaterMesh(this.river, chunkData, this.waterMat);
    const landmarks = buildChunkLandmarks(this.river, chunkData, this.assets);
    const trafficSys = buildChunkTraffic(this.river, chunkData, this.assets);

    if (landmarks.detailFloraGroup) {
      landmarks.detailFloraGroup.visible = true;
    }

    chunkGroup.add(terrainMesh, waterMesh, landmarks.group, trafficSys.group);
    this.root.add(chunkGroup);

    this.liveChunks.set(chunkIndex, {
      index: chunkIndex,
      data: chunkData,
      group: chunkGroup,
      terrainMesh,
      waterMesh,
      landmarks,
      trafficSys,
    });
    this._rebuildFlatLists();
  }

  _disposeChunkVisuals(chunkIndex) {
    const entry = this.liveChunks.get(chunkIndex);
    if (!entry) return;
    this.root.remove(entry.group);
    entry.terrainMesh.geometry.dispose();
    entry.waterMesh.geometry.dispose();
    entry.landmarks.dispose();
    entry.trafficSys.dispose?.();
    this.liveChunks.delete(chunkIndex);
    this.river.retireChunk(chunkIndex);
    this._rebuildFlatLists();
  }

  _rebuildFlatLists() {
    this.traffic = [];
    this.pickups = [];
    this.boostRings = [];
    this.turboPads = [];
    const ids = Array.from(this.liveChunks.keys()).sort((a, b) => a - b);
    for (const id of ids) {
      const e = this.liveChunks.get(id);
      this.traffic.push(...e.trafficSys.traffic);
      this.pickups.push(...e.landmarks.pickups);
      this.boostRings.push(...e.landmarks.boostRings);
      if (e.landmarks.turboPads) this.turboPads.push(...e.landmarks.turboPads);
    }
  }

  /**
   * Rebuilds the entire river with a brand-new random seed (different route, curves, biomes,
   * bridges, sandbar chars, dredgers & ghats every single time!).
   */
  resetWorld({ seed = null, infinite = true, raceActive = false } = {}) {
    for (const id of Array.from(this.liveChunks.keys())) {
      this._disposeChunkVisuals(id);
    }

    this.river.reset(seed, { infinite });

    const initialCount = infinite ? 2 : RACE_CHUNKS;
    for (let i = 0; i < initialCount; i++) {
      this._spawnChunkVisuals(i);
    }

    this.rivalSys.resetRivals(raceActive);
  }

  /**
   * Streams new procedural chunks ahead and retires far-behind chunks in Infinite mode.
   * Returns newly entered chunk metadata if player just crossed into a new sector!
   */
  ensureAhead(playerZ) {
    if (!this.river.infinite) return null;

    // Stream next chunk whenever player gets within 1050m of the current river frontier
    while (playerZ < this.river.frontierZ + 1050) {
      this._spawnChunkVisuals(this.river.nextChunkIndex);
    }

    // Retire chunks whose entire span is >420m behind the player
    for (const [id, entry] of Array.from(this.liveChunks.entries())) {
      if (entry.data.zEnd > playerZ + 420 && this.liveChunks.size > 2) {
        this._disposeChunkVisuals(id);
      }
    }
    return null;
  }

  update(time, dt, nextGateIdx, weather, waveScale, playerZ, raceActive, raceElapsed, playerProgressM) {
    this.waterUniforms.uTime.value = time;

    for (const entry of this.liveChunks.values()) {
      entry.landmarks.update(time, dt, nextGateIdx, weather, waveScale, playerZ);
      entry.trafficSys.update(time, dt, waveScale);
    }

    this.rivalSys.update(time, dt, waveScale, raceActive, raceElapsed, playerProgressM);
  }
}
