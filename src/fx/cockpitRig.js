import * as THREE from 'three';

const STYLE_PALETTES = {
  racing: {
    dash: 0x161c24,
    trim: 0xef4444,
    wheel: 0x11151b,
    metal: 0x94a3b8,
    accentHex: '#ef4444',
    yoke: true,
    wooden: false,
  },
  classic: {
    dash: 0x5c2e16,
    trim: 0xd9a05b,
    wheel: 0x733c1b,
    metal: 0xe6be7a,
    accentHex: '#f59e0b',
    yoke: false,
    wooden: true,
  },
  patrol: {
    dash: 0x18222e,
    trim: 0x38bdf8,
    wheel: 0x0f172a,
    metal: 0x64748b,
    accentHex: '#38bdf8',
    yoke: false,
    wooden: false,
  },
  wooden: {
    dash: 0x6b4a2b,
    trim: 0xc29258,
    wheel: 0x59391e,
    metal: 0xd4a45c,
    accentHex: '#10b981',
    yoke: false,
    wooden: true,
  },
  sport: {
    dash: 0x1e293b,
    trim: 0x60a5fa,
    wheel: 0x0f172a,
    metal: 0x94a3b8,
    accentHex: '#60a5fa',
    yoke: false,
    wooden: false,
  },
};

/**
 * Dedicated 3D Driver View (Cockpit / Helm) rig attached directly to the camera.
 * Features per-boat console styling, animated steering wheel/yoke, throttle lever,
 * live diegetic marine instrument cluster canvas, windshield A-pillars,
 * raindrop/spray overlay, and a working windshield wiper in storm mode!
 */
export class CockpitRig {
  constructor(camera) {
    this.camera = camera;
    this.root = new THREE.Group();
    this.root.name = 'DriverCockpitRig';
    this.root.visible = false;
    // Render after world, slightly offset forward so it frames bottom helm crisply
    this.root.position.set(0, -0.35, -0.92);
    this.camera.add(this.root);

    this.currentStyle = 'racing';
    this.wheelAngle = 0;
    this.throttlePos = 0;
    this.screenSplash = 0;
    this.dashTimer = 0;
    this.rainTick = 0;

    // Materials (mutated cleanly on boat switch!)
    this.dashMat = new THREE.MeshStandardMaterial({ color: 0x161c24, roughness: 0.45, metalness: 0.25 });
    this.trimMat = new THREE.MeshStandardMaterial({ color: 0xef4444, roughness: 0.35, metalness: 0.45 });
    this.wheelMat = new THREE.MeshStandardMaterial({ color: 0x11151b, roughness: 0.6, metalness: 0.15 });
    this.metalMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.28, metalness: 0.85 });

    // Local warm cockpit light so wooden/metal helm never goes pitch black at night
    this.dashLight = new THREE.PointLight(0xffe6bf, 1.4, 2.2);
    this.dashLight.position.set(0, 0.32, 0.35);
    this.root.add(this.dashLight);

    // --- 1. Sculpted Console / Cowl ---
    const cowl = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.24, 0.36), this.dashMat);
    cowl.position.set(0, -0.15, 0);
    this.root.add(cowl);

    const brow = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.055, 0.28), this.dashMat);
    brow.position.set(0, 0.145, 0.05);
    brow.rotation.x = 0.06;
    this.root.add(brow);

    const dashPod = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.20, 0.18), this.dashMat);
    dashPod.position.set(0, 0.03, 0.08);
    this.root.add(dashPod);

    const trimStrip = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.016, 0.02), this.trimMat);
    trimStrip.position.set(0, -0.035, 0.182);
    this.root.add(trimStrip);

    // --- 2. Live Diegetic Marine Instrument Screen (elevated cleanly above wheel!) ---
    this.dashCanvas = document.createElement('canvas');
    this.dashCanvas.width = 512;
    this.dashCanvas.height = 176;
    this.dashCtx = this.dashCanvas.getContext('2d');
    this.dashTex = new THREE.CanvasTexture(this.dashCanvas);
    this.dashTex.colorSpace = THREE.SRGBColorSpace;
    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.50, 0.168),
      new THREE.MeshBasicMaterial({ map: this.dashTex })
    );
    screen.position.set(0, 0.035, 0.175);
    screen.rotation.x = -0.08;
    this.root.add(screen);

    // --- 3. Steering Column & Dual Wheels (positioned below gauges so digits never get occluded!) ---
    const colHub = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.058, 0.19, 14).rotateX(Math.PI * 0.42), this.metalMat);
    colHub.position.set(0, -0.175, 0.20);
    this.root.add(colHub);

    this.wheelPivot = new THREE.Group();
    this.wheelPivot.position.set(0, -0.165, 0.29);
    this.wheelPivot.rotation.x = -0.22;
    this.root.add(this.wheelPivot);

    // Classic spoked marine wheel
    this.spokedWheel = new THREE.Group();
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.148, 0.018, 10, 28), this.wheelMat);
    const hubCap = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.042, 0.036, 14).rotateX(Math.PI / 2), this.metalMat);
    this.spokedWheel.add(rim, hubCap);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const spoke = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.278, 6), this.metalMat);
      spoke.rotation.z = a;
      this.spokedWheel.add(spoke);
      const peg = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.01, 0.048, 6), this.wheelMat);
      peg.position.set(Math.sin(a) * 0.17, Math.cos(a) * 0.17, 0);
      peg.rotation.z = -a;
      this.spokedWheel.add(peg);
    }
    this.topMarker = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.04, 0.038), this.trimMat);
    this.topMarker.position.set(0, 0.148, 0.004);
    this.spokedWheel.add(this.topMarker);
    this.wheelPivot.add(this.spokedWheel);

    // Racing F1-style yoke for Hydro-X1
    this.yokeWheel = new THREE.Group();
    const yBar = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.064, 0.022), this.wheelMat);
    const yGripL = new THREE.Mesh(new THREE.CapsuleGeometry(0.02, 0.125, 4, 8), this.wheelMat);
    yGripL.position.set(-0.155, -0.01, 0);
    const yGripR = yGripL.clone();
    yGripR.position.set(0.155, -0.01, 0);
    const yStrip = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.014, 0.026), this.trimMat);
    yStrip.position.set(0, 0.033, 0);
    this.yokeWheel.add(yBar, yGripL, yGripR, yStrip);
    this.wheelPivot.add(this.yokeWheel);

    // --- 4. Animated Right-Hand Throttle Lever ---
    const thBase = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.08, 0.20), this.metalMat);
    thBase.position.set(0.46, -0.10, 0.11);
    this.root.add(thBase);

    this.throttlePivot = new THREE.Group();
    this.throttlePivot.position.set(0.46, -0.09, 0.11);
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.013, 0.19, 8), this.metalMat);
    arm.position.set(0, 0.095, 0);
    const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.095, 10).rotateZ(Math.PI / 2), this.trimMat);
    knob.position.set(0, 0.19, 0);
    this.throttlePivot.add(arm, knob);
    this.root.add(this.throttlePivot);

    // --- 5. Complete Windshield Frame (A-Pillars + Top Header Bar + Lower Rail!) ---
    const pillarGeo = new THREE.BoxGeometry(0.03, 0.64, 0.034);
    const pLeft = new THREE.Mesh(pillarGeo, this.metalMat);
    pLeft.position.set(-0.74, 0.28, -0.07);
    pLeft.rotation.z = -0.18;
    pLeft.rotation.x = 0.20;
    const pRight = new THREE.Mesh(pillarGeo, this.metalMat);
    pRight.position.set(0.74, 0.28, -0.07);
    pRight.rotation.z = 0.18;
    pRight.rotation.x = 0.20;
    // Top crossbar joining pillars seamlessly (no floating tips!)
    const topRail = new THREE.Mesh(new THREE.BoxGeometry(1.40, 0.028, 0.038), this.metalMat);
    topRail.position.set(0, 0.59, -0.01);
    // Subtle lower bezel rail
    const botRail = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.022, 0.036), this.metalMat);
    botRail.position.set(0, -0.025, -0.14);
    this.windshieldPillars = new THREE.Group();
    this.windshieldPillars.add(pLeft, pRight, topRail, botRail);
    this.root.add(this.windshieldPillars);

    // Thin rain/spray glass plane
    this.glassCanvas = document.createElement('canvas');
    this.glassCanvas.width = 512;
    this.glassCanvas.height = 256;
    this.glassCtx = this.glassCanvas.getContext('2d');
    this.glassTex = new THREE.CanvasTexture(this.glassCanvas);
    const glassMat = new THREE.MeshBasicMaterial({
      map: this.glassTex,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      depthTest: false,
    });
    this.glassMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.52, 0.78), glassMat);
    this.glassMesh.position.set(0, 0.32, 0.06);
    this.glassMesh.renderOrder = 10;
    this.root.add(this.glassMesh);

    this.wiperPivot = new THREE.Group();
    this.wiperPivot.position.set(0, -0.01, -0.06);
    const wiperBlade = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.36, 0.012), new THREE.MeshBasicMaterial({ color: 0x0b0f14 }));
    wiperBlade.position.y = 0.18;
    this.wiperPivot.add(wiperBlade);
    this.root.add(this.wiperPivot);

    // --- 6. Patrol Siren Status Lamp on Dash ---
    this.sirenLed = new THREE.Mesh(
      new THREE.SphereGeometry(0.016, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
    );
    this.sirenLed.position.set(-0.42, -0.01, 0.18);
    this.root.add(this.sirenLed);

    this.rainDrops = [];
    for (let i = 0; i < 42; i++) {
      this.rainDrops.push({
        x: Math.random() * 512,
        y: Math.random() * 256,
        r: 1.5 + Math.random() * 3.8,
        spd: 140 + Math.random() * 190,
      });
    }

    this.setStyle('racing', false);
  }

  setStyle(styleName = 'racing', hasSiren = false) {
    this.currentStyle = styleName;
    const pal = STYLE_PALETTES[styleName] || STYLE_PALETTES.racing;
    this.dashMat.color.setHex(pal.dash);
    this.trimMat.color.setHex(pal.trim);
    this.wheelMat.color.setHex(pal.wheel);
    this.metalMat.color.setHex(pal.metal);
    this.spokedWheel.visible = !pal.yoke;
    this.yokeWheel.visible = pal.yoke;
    this.windshieldPillars.visible = styleName !== 'wooden';
    this.wiperPivot.visible = styleName !== 'wooden';
    this.sirenLed.visible = hasSiren;
  }

  triggerSpray(amount = 0.8) {
    this.screenSplash = Math.min(1.0, this.screenSplash + amount);
  }

  update(dt, active, physics, gameState, weather, distNext, worldTime, lightsOn) {
    this.root.visible = active;
    if (!active || !physics.boat) return;

    const dc = physics.boat.driverCam || { dashZ: -0.92, dashY: -0.34 };
    const vib = (Math.hypot(physics.vx, physics.vz) / 55) * 0.004 + (physics.inRapids ? 0.005 : 0);
    this.root.position.set(
      (Math.random() - 0.5) * vib,
      dc.dashY + (Math.random() - 0.5) * vib,
      dc.dashZ
    );

    const targetWheel = physics.steerState * 1.18;
    this.wheelAngle = THREE.MathUtils.lerp(this.wheelAngle, targetWheel, Math.min(1, dt * 11));
    this.wheelPivot.rotation.z = this.wheelAngle;

    const targetThr = -physics.throttleState * 0.52 - (physics.boosting ? 0.2 : 0);
    this.throttlePos = THREE.MathUtils.lerp(this.throttlePos, targetThr, Math.min(1, dt * 9));
    this.throttlePivot.rotation.x = this.throttlePos;

    this.dashLight.intensity = weather.lanternGlow > 1.0 ? 2.1 : 1.15;

    if (this.sirenLed.visible) {
      this.sirenLed.material.color.setHex(lightsOn && Math.sin(worldTime * 16) > 0 ? 0xff2b2b : lightsOn ? 0x38bdf8 : 0x334155);
    }

    // Wiper sweeps smoothly in storm rain, and parks completely flat/hidden when dry!
    const raining = weather.rainIntensity > 0.1;
    if (this.currentStyle !== 'wooden') {
      this.wiperPivot.visible = raining;
      if (raining) this.wiperPivot.rotation.z = Math.sin(worldTime * 3.8) * 1.05;
    }

    // Update windshield glass droplets (rain / jump splash spray)
    this.screenSplash = Math.max(0, this.screenSplash - dt * 0.65);
    this.rainTick += dt;
    if (this.rainTick >= 0.045) {
      this.rainTick = 0;
      const gCtx = this.glassCtx;
      gCtx.clearRect(0, 0, 512, 256);
      if (raining || this.screenSplash > 0.04) {
        const dropCount = raining ? 42 : Math.floor(this.screenSplash * 28);
        for (let i = 0; i < dropCount; i++) {
          const d = this.rainDrops[i];
          d.y += d.spd * 0.045;
          if (d.y > 256) {
            d.y = -8;
            d.x = Math.random() * 512;
          }
          const alpha = raining ? 0.34 : this.screenSplash * 0.42;
          gCtx.fillStyle = `rgba(218, 244, 255, ${alpha.toFixed(2)})`;
          gCtx.beginPath();
          gCtx.ellipse(d.x, d.y, d.r * 0.85, d.r * (raining ? 2.6 : 1.4), 0, 0, Math.PI * 2);
          gCtx.fill();
        }
      }
      this.glassTex.needsUpdate = true;
    }

    // Update diegetic marine instrument cluster (~20 Hz)
    this.dashTimer += dt;
    if (this.dashTimer >= 0.05) {
      this.dashTimer = 0;
      this._drawDashboard(physics, gameState, distNext);
    }
  }

  _drawDashboard(physics, gameState, distNext) {
    const ctx = this.dashCtx;
    const W = 512;
    const H = 176;
    const pal = STYLE_PALETTES[this.currentStyle] || STYLE_PALETTES.racing;

    ctx.fillStyle = '#07131f';
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 3;
    ctx.strokeRect(4, 4, W - 8, H - 8);

    const knots = Math.round(Math.hypot(physics.vx, physics.vz) * 1.9438);
    const speedFrac = Math.min(1, knots / 120);

    // Center Speedometer Arc
    const cx = W * 0.5;
    const cy = H * 0.72;
    ctx.beginPath();
    ctx.arc(cx, cy, 58, Math.PI * 0.85, Math.PI * 2.15);
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 12;
    ctx.lineCap = 'round';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, 58, Math.PI * 0.85, Math.PI * (0.85 + speedFrac * 1.3));
    ctx.strokeStyle = physics.boosting ? '#f59e0b' : pal.accentHex;
    ctx.lineWidth = 12;
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 42px Rajdhani, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(String(knots), cx, cy - 2);
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 14px Outfit, sans-serif';
    ctx.fillText('KTS', cx, cy + 18);

    // Left Gauge: FUEL & HULL bars
    const drawMiniBar = (x, y, label, pct, color) => {
      ctx.fillStyle = 'rgba(226,238,248,0.75)';
      ctx.font = 'bold 13px Outfit, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(label, x, y);
      ctx.textAlign = 'right';
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(`${Math.round(pct)}%`, x + 132, y);
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(x, y + 8, 132, 12);
      ctx.fillStyle = color;
      ctx.fillRect(x, y + 8, 132 * Math.max(0, Math.min(1, pct / 100)), 12);
    };

    const hullPct = (physics.hull / Math.max(1, physics.maxHull)) * 100;
    drawMiniBar(26, 52, 'FUEL', physics.fuel, '#f59e0b');
    drawMiniBar(26, 114, 'HULL', hullPct, hullPct < 30 ? '#ef4444' : '#22c55e');

    // Right Gauge: BOOST & NEXT GATE
    drawMiniBar(354, 52, 'BOOST', physics.boost, physics.boosting ? '#fbbf24' : '#22d3ee');

    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(226,238,248,0.75)';
    ctx.font = 'bold 13px Outfit, sans-serif';
    ctx.fillText(`GATE ${String(Math.min(16, gameState.nextGate + 1)).padStart(2, '0')}/16`, 354, 114);
    ctx.fillStyle = '#fbbf24';
    ctx.font = 'bold 28px Rajdhani, sans-serif';
    ctx.fillText(`${distNext}m`, 354, 146);

    const deg = (((Math.round((-physics.yaw * 180) / Math.PI) + 180) % 360) + 360) % 360;
    ctx.textAlign = 'right';
    ctx.fillStyle = '#cbd5e1';
    ctx.font = 'bold 18px Rajdhani, sans-serif';
    ctx.fillText(`${String(deg).padStart(3, '0')}°`, 486, 144);

    this.dashTex.needsUpdate = true;
  }
}
