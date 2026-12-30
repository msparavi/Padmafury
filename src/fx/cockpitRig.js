import * as THREE from 'three';
import { BOAT_CATALOG } from '../core/config.js';

const GAUGE_THEMES = {
  racing: { bg: '#06111c', ring: '#ef4444', accent: '#38bdf8', text: '#f8fafc', mode: 'digital' },
  aquajet: { bg: '#051520', ring: '#06b6d4', accent: '#fbbf24', text: '#f8fafc', mode: 'digital' },
  sport: { bg: '#071426', ring: '#3b82f6', accent: '#22d3ee', text: '#f8fafc', mode: 'digital' },
  patrol: { bg: '#071722', ring: '#38bdf8', accent: '#22c55e', text: '#e2f1ff', mode: 'tactical' },
  classic: { bg: '#1c120b', ring: '#f59e0b', accent: '#fde68a', text: '#fef3c7', mode: 'analog' },
  wooden: { bg: '#1e140a', ring: '#10b981', accent: '#fbbf24', text: '#fef3c7', mode: 'compass' },
};

/**
 * True World-Space Boat-Mounted 3D Cockpit & Foredeck System + Smooth Spring-Damper Driver Head Camera.
 * - Mounts each boat's bespoke sculpted 3D cockpit + bow GLB (`helm_<id>.glb`) directly on `boatRoot`
 *   so the hull, sponsons, mahogany foredeck, or Sampan Galui prow & bamboo Chhoi roll/pitch naturally around you!
 * - Zero dynamic scene PointLights -> zero shader recompilation hangs when pressing F!
 * - Zero Math.random() camera jitter -> pure critically-damped spring head physics + turn apex look-ahead!
 */
export class CockpitRig {
  constructor(boatRoot, camera) {
    this.boatRoot = boatRoot;
    this.camera = camera;

    // World-space container attached to player boat
    this.root = new THREE.Group();
    this.root.name = 'BoatCockpitWorldRig';
    this.root.visible = false;
    this.boatRoot.add(this.root);

    // Lightweight lens water-droplet overlay on camera (only visible & updated when wet!)
    this.glassCanvas = document.createElement('canvas');
    this.glassCanvas.width = 384;
    this.glassCanvas.height = 192;
    this.glassCtx = this.glassCanvas.getContext('2d');
    this.glassTex = new THREE.CanvasTexture(this.glassCanvas);
    const glassMat = new THREE.MeshBasicMaterial({
      map: this.glassTex,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
      depthTest: false,
    });
    this.glassMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.85), glassMat);
    this.glassMesh.position.set(0, 0, -0.52);
    this.glassMesh.renderOrder = 20;
    this.glassMesh.visible = false;
    this.camera.add(this.glassMesh);

    // Shared live diegetic gauge canvas texture bound to all `ScreenNode` meshes
    this.dashCanvas = document.createElement('canvas');
    this.dashCanvas.width = 512;
    this.dashCanvas.height = 176;
    this.dashCtx = this.dashCanvas.getContext('2d');
    this.dashTex = new THREE.CanvasTexture(this.dashCanvas);
    this.dashTex.colorSpace = THREE.SRGBColorSpace;
    this.dashTex.flipY = false;
    this.screenMat = new THREE.MeshBasicMaterial({ map: this.dashTex });

    this.rigs = new Map();
    this.activeBoatId = null;

    // Smooth articulated control states
    this.steerAngle = 0;
    this.throttleAngle = 0;
    this.lanternRoll = 0;
    this.lanternPitch = 0;
    this.screenSplash = 0;
    this.dashTimer = 0;
    this.rainTick = 0;
    this.glassWasWet = false;

    // Smooth spring-damper driver head state (zero random frame noise!)
    this.headHeave = 0;
    this.headHeaveVel = 0;
    this.headRoll = 0;
    this.headPitch = 0;
    this.headLateral = 0;
    this.headLookYaw = 0;
    this.freeLookYaw = 0;
    this.freeLookPitch = 0;
    this.prevBoatVy = 0;

    this.rainDrops = Array.from({ length: 34 }, () => ({
      x: Math.random() * 384,
      y: Math.random() * 192,
      r: 1.4 + Math.random() * 3.0,
      spd: 120 + Math.random() * 165,
    }));

    this._localEye = new THREE.Vector3();
    this._localLook = new THREE.Vector3();
    this._worldEye = new THREE.Vector3();
    this._worldLook = new THREE.Vector3();
  }

  /**
   * Pre-builds all 6 bespoke 3D cockpit GLB hierarchies once at boot so switching
   * boats or toggling Driver View (F) has 0ms latency and 0 allocations.
   */
  initFromAssets(assets) {
    for (const def of BOAT_CATALOG) {
      const model = assets.getRawClone(`cockpit_${def.id}`);
      if (!model) continue;

      let steerNode = null;
      let throttleNode = null;
      let lanternNode = null;

      model.traverse((obj) => {
        if (obj.name === 'SteeringNode') steerNode = obj;
        else if (obj.name === 'ThrottleNode') throttleNode = obj;
        else if (obj.name === 'LanternNode') lanternNode = obj;
        else if (obj.name === 'ScreenNode') {
          if (obj.isMesh) obj.material = this.screenMat;
          obj.traverse((c) => {
            if (c.isMesh) c.material = this.screenMat;
          });
        }
        if (obj.isMesh) {
          obj.castShadow = false;
          obj.receiveShadow = false;
        }
      });

      const baseSteerQuat = steerNode ? steerNode.quaternion.clone() : new THREE.Quaternion();
      const baseThrQuat = throttleNode ? throttleNode.quaternion.clone() : new THREE.Quaternion();
      model.visible = false;
      this.root.add(model);

      this.rigs.set(def.id, {
        def,
        model,
        steerNode,
        throttleNode,
        lanternNode,
        baseSteerQuat,
        baseThrQuat,
      });
    }
  }

  setBoat(boatId) {
    this.activeBoatId = boatId;
    for (const [id, rig] of this.rigs.entries()) {
      rig.model.visible = id === boatId;
    }
    this.steerAngle = 0;
    this.throttleAngle = 0;
    this.dashTimer = 1.0; // force immediate gauge redraw
  }

  setAllVisibleForPrecompile(flag) {
    this.root.visible = flag;
    for (const [id, rig] of this.rigs.entries()) {
      rig.model.visible = flag || id === this.activeBoatId;
    }
  }

  triggerSpray(amount = 0.75) {
    this.screenSplash = Math.min(1.0, this.screenSplash + amount);
  }

  resetHead() {
    this.headHeave = 0;
    this.headHeaveVel = 0;
    this.headRoll = 0;
    this.headPitch = 0;
    this.headLateral = 0;
    this.headLookYaw = 0;
    this.freeLookYaw = 0;
    this.freeLookPitch = 0;
    this.prevBoatVy = 0;
  }

  update(dt, active, physics, gameState, weather, nextGate, worldTime, settings) {
    this.root.visible = active;
    if (!active || !physics.boat) {
      if (this.glassMesh.visible) this.glassMesh.visible = false;
      return;
    }

    const rig = this.rigs.get(physics.boat.id);
    const dc = physics.boat.driverCam || {};

    // 1. Smoothly animate bespoke 3D Steering Wheel / Hydro-Yoke / Handlebars / Sampan Tiller!
    if (rig && rig.steerNode) {
      const targetSteer = physics.steerState * (dc.steerRatio ?? 1.15);
      this.steerAngle = THREE.MathUtils.lerp(this.steerAngle, targetSteer, Math.min(1, dt * 14));
      rig.steerNode.quaternion.copy(rig.baseSteerQuat);
      if (dc.steerAxis === 'y') {
        rig.steerNode.rotateY(this.steerAngle);
      } else {
        rig.steerNode.rotateZ(this.steerAngle);
      }
    }

    // 2. Smoothly animate 3D Throttle Lever / Trigger
    if (rig && rig.throttleNode) {
      const targetThr = physics.throttleState * 0.46 + (physics.boosting ? 0.22 : 0);
      this.throttleAngle = THREE.MathUtils.lerp(this.throttleAngle, targetThr, Math.min(1, dt * 10));
      rig.throttleNode.quaternion.copy(rig.baseThrQuat);
      rig.throttleNode.rotateX(this.throttleAngle);
    }

    // 3. Physical Pendulum Swing for Padma Sampan's Brass Hurricane Lantern
    if (rig && rig.lanternNode) {
      const targetLRoll = THREE.MathUtils.clamp(-physics.roll * 0.85 + physics.angVel * 0.14, -0.45, 0.45) + Math.sin(worldTime * 2.4) * 0.03;
      const targetLPitch = THREE.MathUtils.clamp(-physics.pitch * 0.75 - physics.throttleState * 0.08, -0.35, 0.35);
      this.lanternRoll = THREE.MathUtils.lerp(this.lanternRoll, targetLRoll, Math.min(1, dt * 6.5));
      this.lanternPitch = THREE.MathUtils.lerp(this.lanternPitch, targetLPitch, Math.min(1, dt * 6.5));
      rig.lanternNode.rotation.set(this.lanternPitch, 0, this.lanternRoll);
    }

    // 4. Lens Rain / Splash Droplets (ONLY updates GPU texture when actually wet!)
    const raining = weather.rainIntensity > 0.1;
    this.screenSplash = Math.max(0, this.screenSplash - dt * 0.65);
    const isWet = raining || this.screenSplash > 0.025;

    if (isWet) {
      this.glassMesh.visible = true;
      this.glassWasWet = true;
      this.rainTick += dt;
      if (this.rainTick >= 0.055) {
        this.rainTick = 0;
        const gCtx = this.glassCtx;
        gCtx.clearRect(0, 0, 384, 192);
        const dropCount = raining ? 34 : Math.floor(this.screenSplash * 24);
        const alpha = raining ? 0.28 : this.screenSplash * 0.36;
        gCtx.fillStyle = `rgba(218, 244, 255, ${alpha.toFixed(2)})`;
        for (let i = 0; i < dropCount; i++) {
          const d = this.rainDrops[i];
          d.y += d.spd * 0.055;
          if (d.y > 196) {
            d.y = -6;
            d.x = Math.random() * 384;
          }
          gCtx.beginPath();
          gCtx.ellipse(d.x, d.y, d.r * 0.8, d.r * (raining ? 2.4 : 1.3), 0, 0, Math.PI * 2);
          gCtx.fill();
        }
        this.glassTex.needsUpdate = true;
      }
    } else if (this.glassWasWet) {
      this.glassWasWet = false;
      this.glassMesh.visible = false;
    }

    // 5. Update Diegetic Marine Instrument Cluster (~15 Hz -> crisp & super lightweight!)
    this.dashTimer += dt;
    if (this.dashTimer >= 0.066) {
      this.dashTimer = 0;
      this._drawDashboard(physics, gameState, nextGate, settings);
    }
  }

  /**
   * Computes silky-smooth, horizon-stabilized 1st-person Driver Camera pose directly from boatRoot.
   */
  applyDriverCamera(dt, physics, worldTime, settings, isDraggingFreeLook) {
    const dc = physics.boat?.driverCam || { eyeX: 0, eyeY: 1.15, eyeZ: -0.32, lookDrop: 1.1, horizonLock: 0.35, leanAmount: 0.08 };
    const shakeScale = settings?.values?.cameraShake ?? 0.7;
    const lookAheadOn = settings?.values?.driverLookAhead !== false;

    // Seat vertical spring-damper absorbs landing impacts & chop smoothly (zero jitter!)
    const dvY = (physics.vy - this.prevBoatVy) / Math.max(0.004, dt);
    this.prevBoatVy = physics.vy;
    const impulse = THREE.MathUtils.clamp(-dvY * 0.0018, -0.10, 0.10) * shakeScale;
    this.headHeaveVel += (impulse - this.headHeave * 26.0 - this.headHeaveVel * 8.5) * dt;
    this.headHeave = THREE.MathUtils.clamp(this.headHeave + this.headHeaveVel * dt, -0.14, 0.12);

    // Smooth harmonic engine/wave breathing (pure continuous sine, zero Math.random!)
    const speedRatio = Math.min(1.2, Math.hypot(physics.vx, physics.vz) / 42);
    const humY = Math.sin(worldTime * (11 + speedRatio * 14)) * 0.0022 * speedRatio * shakeScale;
    const swayX = Math.cos(worldTime * 2.4) * 0.004 * shakeScale;

    // G-force lateral lean into cornering + apex look-ahead yaw
    const targetLat = THREE.MathUtils.clamp(physics.steerState * (dc.leanAmount ?? 0.08), -0.18, 0.18);
    this.headLateral = THREE.MathUtils.lerp(this.headLateral, targetLat, Math.min(1, dt * 7.5));

    const targetLookYaw = lookAheadOn ? physics.steerState * 0.15 + physics.angVel * 0.045 : 0;
    this.headLookYaw = THREE.MathUtils.lerp(this.headLookYaw, targetLookYaw, Math.min(1, dt * 6.8));

    if (!isDraggingFreeLook) {
      this.freeLookYaw = THREE.MathUtils.lerp(this.freeLookYaw, 0, Math.min(1, dt * 7.0));
      this.freeLookPitch = THREE.MathUtils.lerp(this.freeLookPitch, 0, Math.min(1, dt * 7.0));
    }

    // Ensure boatRoot world matrix is current before transforming eye & look target!
    this.boatRoot.updateMatrixWorld(true);

    this._localEye.set(
      (dc.eyeX || 0) + this.headLateral + swayX,
      dc.eyeY + this.headHeave + humY,
      dc.eyeZ
    );

    const totalYaw = this.headLookYaw + this.freeLookYaw;
    const lookDist = 26.0;
    this._localLook.set(
      this._localEye.x + Math.sin(totalYaw) * lookDist,
      dc.eyeY - (dc.lookDrop ?? 1.1) + Math.sin(this.freeLookPitch) * 10.0,
      dc.eyeZ + Math.cos(totalYaw) * lookDist
    );

    this._worldEye.copy(this._localEye).applyMatrix4(this.boatRoot.matrixWorld);
    this._worldLook.copy(this._localLook).applyMatrix4(this.boatRoot.matrixWorld);

    // Smooth impact tremor using continuous phase waves instead of white noise
    const imp = physics.screenShake * 0.16 * shakeScale;
    if (imp > 0.001) {
      this._worldEye.x += Math.sin(worldTime * 43.0) * imp;
      this._worldEye.y += Math.cos(worldTime * 51.0) * imp;
    }

    this.camera.position.copy(this._worldEye);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(this._worldLook);

    // Natural inner-ear horizon stabilization vs boat hull banking
    const horizonLock = dc.horizonLock ?? 0.35;
    const desiredCamRoll = -physics.roll * (1.0 - horizonLock);
    this.headRoll = THREE.MathUtils.lerp(this.headRoll, desiredCamRoll, Math.min(1, dt * 10.5));
    this.camera.rotateZ(this.headRoll);
  }

  _drawDashboard(physics, gameState, nextGate, settings) {
    const ctx = this.dashCtx;
    const W = 512;
    const H = 176;
    const style = physics.boat?.driverCam?.style || 'racing';
    const theme = GAUGE_THEMES[style] || GAUGE_THEMES.racing;
    const useKmh = settings?.values?.speedUnit !== 'kts';
    const speedMs = Math.hypot(physics.vx, physics.vz);
    const speedVal = Math.round(speedMs * (useKmh ? 3.6 : 1.9438));
    const unitLbl = useKmh ? 'KM/H' : 'KTS';
    const maxScale = useKmh ? 220 : 120;
    const speedFrac = Math.min(1, speedVal / maxScale);

    ctx.fillStyle = theme.bg;
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.lineWidth = 3;
    ctx.strokeRect(4, 4, W - 8, H - 8);

    // Relative bearing to next gate
    let relBearing = 0;
    let distNext = 0;
    if (nextGate) {
      const dx = nextGate.x - physics.x;
      const dz = nextGate.z - physics.z;
      distNext = Math.round(Math.hypot(dx, dz));
      const targetYaw = Math.atan2(dx, dz);
      relBearing = Math.atan2(Math.sin(targetYaw - physics.yaw), Math.cos(targetYaw - physics.yaw));
    }

    if (theme.mode === 'compass') {
      // Heritage Padma Sampan Brass Compass & Navigator Slate
      ctx.strokeStyle = '#d97706';
      ctx.lineWidth = 4;
      ctx.strokeRect(8, 8, W - 16, H - 16);

      // Left Brass Compass Dial pointing toward Next Gate
      const cx = 104;
      const cy = 88;
      ctx.beginPath();
      ctx.arc(cx, cy, 58, 0, Math.PI * 2);
      ctx.fillStyle = '#291c0e';
      ctx.fill();
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 4;
      ctx.stroke();

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-relBearing);
      ctx.fillStyle = '#10b981';
      ctx.beginPath();
      ctx.moveTo(0, -44);
      ctx.lineTo(12, 10);
      ctx.lineTo(0, 2);
      ctx.lineTo(-12, 10);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      // Center Speed & Gate
      ctx.fillStyle = '#fef3c7';
      ctx.font = 'bold 50px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(String(speedVal), 262, 98);
      ctx.fillStyle = '#fbbf24';
      ctx.font = 'bold 16px system-ui, sans-serif';
      ctx.fillText(unitLbl, 262, 126);

      // Right Fuel/Hull & Gate Distance
      ctx.textAlign = 'left';
      ctx.fillStyle = '#fde68a';
      ctx.font = 'bold 16px system-ui, sans-serif';
      ctx.fillText(`GATE ${String(Math.min(16, gameState.nextGate + 1)).padStart(2, '0')}/16`, 356, 56);
      ctx.fillStyle = '#34d399';
      ctx.font = 'bold 30px system-ui, sans-serif';
      ctx.fillText(`${distNext}m`, 356, 92);
      ctx.fillStyle = '#cbd5e1';
      ctx.font = 'bold 15px system-ui, sans-serif';
      const hullPct = Math.round((physics.hull / Math.max(1, physics.maxHull)) * 100);
      ctx.fillText(`FUEL ${Math.round(physics.fuel)}% · HULL ${hullPct}%`, 332, 138);

      this.dashTex.needsUpdate = true;
      return;
    }

    // Top RPM / Shift LED bar for racing/sport/patrol/analog helms
    const leds = 14;
    const activeLeds = Math.round(speedFrac * leds);
    for (let i = 0; i < leds; i++) {
      const lx = 152 + i * 15;
      ctx.fillStyle =
        i >= activeLeds
          ? 'rgba(255,255,255,0.08)'
          : i > 10
          ? '#ef4444'
          : i > 6
          ? '#f59e0b'
          : '#22c55e';
      ctx.fillRect(lx, 12, 11, 8);
    }

    // Center Speedometer Arc
    const cx = W * 0.5;
    const cy = H * 0.74;
    ctx.beginPath();
    ctx.arc(cx, cy, 56, Math.PI * 0.85, Math.PI * 2.15);
    ctx.strokeStyle = 'rgba(255,255,255,0.14)';
    ctx.lineWidth = 11;
    ctx.lineCap = 'round';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, 56, Math.PI * 0.85, Math.PI * (0.85 + speedFrac * 1.3));
    ctx.strokeStyle = physics.boosting ? '#fbbf24' : theme.ring;
    ctx.lineWidth = 11;
    ctx.stroke();

    ctx.fillStyle = theme.text;
    ctx.font = 'bold 42px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(String(speedVal), cx, cy - 2);
    ctx.fillStyle = theme.accent;
    ctx.font = 'bold 13px system-ui, sans-serif';
    ctx.fillText(unitLbl, cx, cy + 18);

    // Left Gauge Bars: FUEL & HULL
    const drawMiniBar = (x, y, label, pct, color) => {
      ctx.fillStyle = 'rgba(226,238,248,0.78)';
      ctx.font = 'bold 13px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(label, x, y);
      ctx.textAlign = 'right';
      ctx.fillStyle = theme.text;
      ctx.fillText(`${Math.round(pct)}%`, x + 132, y);
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(x, y + 7, 132, 11);
      ctx.fillStyle = color;
      ctx.fillRect(x, y + 7, 132 * Math.max(0, Math.min(1, pct / 100)), 11);
    };

    const hullPct = (physics.hull / Math.max(1, physics.maxHull)) * 100;
    drawMiniBar(24, 54, 'FUEL', physics.fuel, '#f59e0b');
    drawMiniBar(24, 116, 'HULL', hullPct, hullPct < 30 ? '#ef4444' : '#22c55e');

    // Right Gauge: BOOST + Dynamic Waypoint Arrow & Next Gate Distance
    drawMiniBar(356, 54, 'BOOST', physics.boost, physics.boosting ? '#fbbf24' : '#22d3ee');

    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(226,238,248,0.78)';
    ctx.font = 'bold 13px system-ui, sans-serif';
    ctx.fillText(`GATE ${String(Math.min(16, gameState.nextGate + 1)).padStart(2, '0')}/16`, 356, 114);
    ctx.fillStyle = '#fbbf24';
    ctx.font = 'bold 27px system-ui, sans-serif';
    ctx.fillText(`${distNext}m`, 356, 146);

    // Directional Bearing Arrow to Next Gate
    ctx.save();
    ctx.translate(466, 132);
    ctx.rotate(-relBearing);
    ctx.fillStyle = '#22d3ee';
    ctx.beginPath();
    ctx.moveTo(0, -16);
    ctx.lineTo(11, 12);
    ctx.lineTo(0, 6);
    ctx.lineTo(-11, 12);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    this.dashTex.needsUpdate = true;
  }
}
