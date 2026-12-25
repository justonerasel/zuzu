import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { ACTIVITY_MAP } from './activityRegistry';
import { getCompanionById } from './characterRegistry';
import { CompanionBrain } from './companionBrain';
import { buildCompanionRig } from './companionBuilder';
import { CompanionTextureLibrary } from './textures';
import {
  CompanionAppEvent,
  CompanionPropGroupId,
  CompanionSceneOptions,
  DeviceContextState,
  UiLandmark
} from './types';

function detectSoftwareWebGL(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function damp(cur: number, target: number, lambda: number, dt: number): number {
  return cur + (target - cur) * (1 - Math.exp(-lambda * dt));
}

export interface CompanionSceneController {
  updateOptions: (opts: Partial<CompanionSceneOptions>) => void;
  setLandmarks: (landmarks: UiLandmark[]) => void;
  setAvoidRect: (rect: { left: number; top: number; right: number; bottom: number } | null) => void;
  emitEvent: (event: CompanionAppEvent) => void;
  resize: (width: number, height: number) => void;
  dispose: () => void;
}

/**
 * Mounts ONE razor-sharp, high-resolution, lightweight 3D intelligent companion
 * capable of exploring the entire available screen in 360° with smooth damped animations.
 */
export function mountCompanionScene(
  container: HTMLElement,
  initial: CompanionSceneOptions
): CompanionSceneController | null {
  const isSoftwareGl = detectSoftwareWebGL();
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      alpha: true,
      powerPreference: 'default'
    });
  } catch {
    return null;
  }

  // Razor-sharp rendering up to 2× DPR on real Android/desktop GPUs
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2.0));
  renderer.shadowMap.enabled = false;

  const canvas = renderer.domElement;
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.display = 'block';
  canvas.style.pointerEvents = 'none';
  container.appendChild(canvas);

  const scene = new THREE.Scene();

  // Studio environment reflections for glossy boots, eyes, copper can, racket & willow wood
  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  const envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
  scene.environment = envTarget.texture;
  pmremGenerator.dispose();

  // Studio warm-key + cool-fill 3-point lighting
  const hemi = new THREE.HemisphereLight(0xf0f9ff, 0xe9d5ff, 1.2);
  scene.add(hemi);
  const key = new THREE.DirectionalLight(0xfffbeb, 2.1);
  key.position.set(5, 9, 10);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xc4b5fd, 0.9);
  rim.position.set(-6, 4, -5);
  scene.add(rim);

  let viewW = Math.max(container.clientWidth || window.innerWidth, 1);
  let viewH = Math.max(container.clientHeight || window.innerHeight, 1);
  const camera = new THREE.OrthographicCamera(-viewW / 2, viewW / 2, viewH / 2, -viewH / 2, -200, 200);
  camera.position.set(0, 0, 40);
  camera.lookAt(0, 0, 0);
  renderer.setSize(viewW, viewH, false);

  const companionDef = getCompanionById(initial.companionId);
  const texLib = new CompanionTextureLibrary(renderer);
  const rig = buildCompanionRig(companionDef, texLib);

  // World root wraps the figurine with a gentle diorama perspective tilt so 3D depth pops cleanly
  const worldPivot = new THREE.Group();
  worldPivot.rotation.x = 0.22;
  worldPivot.add(rig.root);
  scene.add(worldPivot);

  const computeBounds = () => {
    const padX = Math.max(26, Math.min(40, viewW * 0.07));
    const topSafe = 96; // clear TopBar
    const bottomSafe = 78; // clear BottomNav
    return {
      minX: padX,
      maxX: Math.max(padX + 10, viewW - padX),
      minY: bottomSafe,
      maxY: Math.max(bottomSafe + 10, viewH - topSafe)
    };
  };

  // Scale stays small & crisp matching the previous miniature footprint
  let figurineScale = Math.max(19, Math.min(25, Math.min(viewW, viewH) / 19));
  rig.root.scale.setScalar(figurineScale);

  const brain = new CompanionBrain(
    computeBounds(),
    initial.activeTab,
    companionDef.walkSpeedPx,
    companionDef.runSpeedPx
  );

  let enabled = initial.enabled;
  let activeTab = initial.activeTab;
  let context: DeviceContextState = { ...initial.context };
  const maxFps = Math.max(20, Math.min(60, initial.maxFps ?? 45));
  const minFrameMs = 1000 / maxFps;

  // Prop scale fade tracker for silky zero-pop activity transitions
  const propWeights: Record<Exclude<CompanionPropGroupId, 'none'>, number> = {
    cricket: 0,
    badminton: 0,
    fight: 0,
    gardening: 0,
    tree: 0,
    house: 0
  };

  const applyPoseTargets = (dt: number, elapsed: number) => {
    const s = brain.step(dt, activeTab, context);
    const act = s.activity;
    const t = s.activityTime;
    const activeProp = s.phase === 'performing' ? ACTIVITY_MAP[act].propGroup : 'none';

    // Convert safe screen coords (minY bottom .. maxY top) into orthographic world coords
    worldPivot.position.set(s.x - viewW / 2, s.y - viewH / 2, 0);
    rig.root.rotation.y = s.heading;

    // Smoothly fade prop groups in/out
    (Object.keys(propWeights) as Array<Exclude<CompanionPropGroupId, 'none'>>).forEach((pid) => {
      const target = activeProp === pid ? 1 : 0;
      propWeights[pid] = damp(propWeights[pid], target, 10, dt);
      const grp = rig.propGroups[pid];
      const visible = propWeights[pid] > 0.03;
      grp.visible = visible;
      grp.scale.setScalar(Math.max(0.01, propWeights[pid]));
    });

    // Hand-held prop visibility mirrors active prop group
    rig.cricketBat.visible = activeProp === 'cricket';
    rig.badmintonRacket.visible = activeProp === 'badminton';
    rig.leftGlove.visible = activeProp === 'fight';
    rig.rightGlove.visible = activeProp === 'fight';
    rig.headband.visible = activeProp === 'fight';
    rig.wateringCan.visible = activeProp === 'gardening';
    rig.trowel.visible = activeProp === 'tree';
    rig.mallet.visible = activeProp === 'house';

    // Natural eye blinking
    const lidRot = -Math.PI * 0.5 + s.blinkAmount * Math.PI * 0.5;
    rig.leftEyelid.rotation.x = lidRot;
    rig.rightEyelid.rotation.x = lidRot;

    // Desired pose targets (damped cleanly so limbs never snap!)
    let bodyY = 0;
    let bodyRotX = 0;
    let bodyRotZ = 0;
    let headRotX = 0;
    let headRotY = 0;
    let headRotZ = 0;
    let lArmX = 0;
    let lArmZ = 0.08;
    let rArmX = 0;
    let rArmZ = -0.08;
    let lLegX = 0;
    let rLegX = 0;
    let scarfX = 0.25;
    let shadowScale = 1.0;

    if (s.phase === 'moving') {
      const isRun = act === 'run';
      const freq = isRun ? 11.5 : 6.4;
      const stride = Math.sin(elapsed * freq);
      lLegX = stride * (isRun ? 0.88 : 0.58);
      rLegX = -stride * (isRun ? 0.88 : 0.58);
      lArmX = -stride * (isRun ? 0.82 : 0.48);
      rArmX = stride * (isRun ? 0.82 : 0.48);
      bodyY = Math.abs(Math.cos(elapsed * freq)) * (isRun ? 0.14 : 0.065);
      bodyRotX = isRun ? 0.22 : 0.06;
      bodyRotZ = Math.sin(elapsed * freq) * 0.04;
      headRotY = Math.sin(elapsed * 1.8) * 0.12;
      scarfX = isRun ? 0.85 + Math.sin(elapsed * 14) * 0.18 : 0.4 + Math.sin(elapsed * 7) * 0.1;
    } else if (act === 'explore') {
      bodyY = Math.sin(t * 2.5) * 0.03;
      headRotY = Math.sin(t * 2.1) * 0.42;
      headRotX = Math.sin(t * 1.5) * 0.1;
      lArmX = -0.1 + Math.sin(t * 2) * 0.08;
      rArmX = -0.1 - Math.sin(t * 2) * 0.08;
      scarfX = 0.28 + Math.sin(t * 3.8) * 0.08;
    } else if (act === 'jump') {
      const p = (t % 1.4) / 1.4;
      const inAir = p > 0.18 && p < 0.82;
      if (inAir) {
        const a = (p - 0.18) / 0.64;
        bodyY = Math.sin(a * Math.PI) * 1.15;
        lArmX = -2.2;
        rArmX = -2.2;
        lLegX = 0.45;
        rLegX = -0.35;
        shadowScale = Math.max(0.42, 1 - bodyY * 0.45);
      } else {
        bodyY = -0.05;
        bodyRotX = 0.16;
      }
      scarfX = inAir ? 0.95 : 0.25;
    } else if (act === 'wave_react' || act === 'inspect_ui') {
      bodyY = act === 'wave_react' ? Math.abs(Math.sin(t * 6.5)) * 0.14 : Math.sin(t * 2.5) * 0.03;
      rArmZ = -2.35 + Math.sin(t * 13) * 0.3;
      rArmX = -0.15;
      lArmZ = 0.18;
      headRotZ = Math.sin(t * 3.2) * 0.14;
      headRotX = act === 'inspect_ui' ? -0.16 : 0;
    } else if (act === 'rest') {
      bodyY = -0.16 + Math.sin(t * 1.8) * 0.02;
      lLegX = -0.7;
      rLegX = -0.7;
      headRotX = 0.12 + Math.sin(t * 1.6) * 0.05;
      lArmX = -0.3;
      rArmX = -0.3;
      shadowScale = 1.15;
    } else if (act === 'cricket') {
      const cycle = (t * 0.72) % 1;
      const swing = cycle > 0.45 && cycle < 0.68;
      if (swing) {
        const sp = (cycle - 0.45) / 0.23;
        rArmX = -0.25 - Math.sin(sp * Math.PI) * 1.85;
        rArmZ = -0.25 + sp * 0.75;
        lArmX = -0.75;
        bodyRotZ = -0.16 + sp * 0.3;
        rig.cricketBat.rotation.x = -0.4 + sp * 1.2;
      } else {
        rArmX = -0.7;
        lArmX = -0.55;
        bodyRotX = 0.12;
        rig.cricketBat.rotation.x = -0.2;
      }
      // Ball arcs toward bat then launches outward on hit!
      if (cycle < 0.54) {
        const bp = cycle / 0.54;
        rig.cricketBall.position.set(1.2 - bp * 0.88, Math.abs(Math.sin(bp * Math.PI * 1.8)) * 0.55 + 0.1, 0.9 - bp * 0.62);
      } else {
        const bp = (cycle - 0.54) / 0.46;
        rig.cricketBall.position.set(0.32 + bp * 1.45, 0.32 + Math.sin(bp * Math.PI) * 1.25, 0.28 + bp * 0.7);
      }
      rig.cricketBall.rotation.x = t * 8;
      rig.cricketBall.rotation.z = t * 5;
      bodyY = Math.abs(Math.sin(t * 3.5)) * 0.04;
    } else if (act === 'badminton') {
      const cycle = (t * 0.78) % 1;
      const hit = cycle < 0.22 || cycle > 0.86;
      rArmX = hit ? -2.35 + Math.sin(cycle * Math.PI * 8) * 0.5 : -0.85;
      rArmZ = -0.35;
      lArmZ = 0.4;
      bodyY = hit ? 0.28 : Math.abs(Math.sin(t * 5.2)) * 0.07;
      headRotX = -0.28;
      rig.badmintonRacket.rotation.x = hit ? -0.4 : 0.2;
      // Shuttlecock soaring high arc & drifting softly downward
      const arc = Math.sin(cycle * Math.PI);
      rig.shuttlecock.position.set(0.32 + Math.sin(t * 1.6) * 0.28, 0.85 + arc * 1.45, 0.3 + Math.cos(t * 1.6) * 0.12);
      rig.shuttlecock.rotation.z = cycle < 0.5 ? -0.45 : 2.65;
    } else if (act === 'playful_fight') {
      const beat = (t * 3.2) % 4;
      bodyY = Math.abs(Math.sin(t * 8.5)) * 0.08;
      if (beat < 1) {
        // Left jab
        lArmX = -1.65;
        rArmX = -0.9;
        bodyRotZ = -0.14;
      } else if (beat < 2) {
        // Right jab
        rArmX = -1.65;
        lArmX = -0.9;
        bodyRotZ = 0.14;
      } else if (beat < 3) {
        // Cute duck & guard
        bodyY = -0.09;
        lArmX = -1.35;
        rArmX = -1.35;
        headRotX = 0.18;
      } else {
        // Playful mini high-kick!
        rLegX = -1.15;
        lArmZ = 0.65;
        rArmZ = -0.65;
        bodyRotX = -0.18;
      }
      scarfX = 0.65 + Math.sin(t * 12) * 0.2;
    } else if (act === 'gardening') {
      const cycle = (t * 0.35) % 1;
      const pouring = cycle < 0.65;
      rArmX = pouring ? -0.95 : -0.35;
      lArmX = pouring ? -0.45 : -0.15;
      bodyRotX = pouring ? 0.18 : 0;
      headRotX = pouring ? 0.22 : -0.06;
      rig.wateringCan.rotation.z = pouring ? -0.58 + Math.sin(t * 6) * 0.1 : 0;
      rig.waterDrops.forEach((drop, i) => {
        drop.visible = pouring;
        if (pouring) {
          const dp = (t * 2.4 + i * 0.2) % 1;
          drop.position.set(0.42 + dp * 0.3 + i * 0.03, 0.56 - dp * 0.48, 0.24);
          drop.scale.setScalar(1 - dp * 0.35);
        }
      });
      rig.flowers.forEach((fg, i) => {
        const bloom = Math.min(1.18, 0.45 + cycle * 0.85 + i * 0.08);
        fg.scale.setScalar(bloom);
        fg.rotation.z = Math.sin(t * 2.4 + i) * 0.08;
      });
    } else if (act === 'plant_tree') {
      const p = Math.min(1, t / Math.max(1, s.activityDuration * 0.88));
      const digging = p < 0.35;
      rArmX = digging ? -0.9 + Math.sin(t * 10) * 0.45 : -0.35;
      bodyRotX = digging ? 0.22 : 0;
      headRotX = digging ? 0.24 : -0.18;
      bodyY = digging ? 0 : Math.abs(Math.sin(t * 4.5)) * 0.06;
      // Sapling grows cleanly into lush 3-tier tree!
      const treeScale = Math.max(0.18, Math.pow(p, 0.72));
      rig.treeGroup.scale.set(treeScale, treeScale, treeScale);
      rig.treeCanopy.rotation.z = Math.sin(t * 2.2) * 0.07;
    } else if (act === 'build_house') {
      const p = Math.min(1, t / Math.max(1, s.activityDuration * 0.85));
      const hammering = p < 0.82;
      rArmX = hammering ? -1.1 + Math.sin(t * 12) * 0.65 : -2.2;
      lArmX = hammering ? -0.55 : -2.2;
      bodyY = hammering ? Math.abs(Math.sin(t * 6)) * 0.04 : Math.abs(Math.sin(t * 5)) * 0.14;
      rig.mallet.rotation.x = hammering ? Math.sin(t * 12) * 0.4 : 0;
      // Stage 1: walls rise; Stage 2: terracotta roof snaps in; Stage 3: chimney smoke puffs!
      const wallP = Math.min(1, p / 0.45);
      rig.houseWalls.scale.set(1, Math.max(0.08, wallP), 1);
      const roofP = Math.max(0, Math.min(1, (p - 0.38) / 0.3));
      rig.houseRoof.visible = roofP > 0.02;
      rig.houseRoof.position.y = 0.64 + (1 - roofP) * 0.75;
      rig.houseRoof.scale.setScalar(Math.max(0.05, roofP));
      const showSmoke = p > 0.68;
      rig.chimneySmoke.forEach((puff, i) => {
        puff.visible = showSmoke;
        if (showSmoke) {
          const sp = (t * 0.9 + i * 0.33) % 1;
          puff.position.set(0.22 + sp * 0.14, 1.04 + sp * 0.58, -0.06);
          puff.scale.setScalar(0.55 + sp * 0.9);
          (puff.material as THREE.MeshStandardMaterial).opacity = Math.max(0, 0.7 * (1 - sp));
        }
      });
    }

    // Apply silky exponential damping to every articulated joint
    const k = 12;
    rig.bodyPivot.position.y = damp(rig.bodyPivot.position.y, bodyY, k, dt);
    rig.bodyPivot.rotation.x = damp(rig.bodyPivot.rotation.x, bodyRotX, k, dt);
    rig.bodyPivot.rotation.z = damp(rig.bodyPivot.rotation.z, bodyRotZ, k, dt);
    rig.headPivot.rotation.x = damp(rig.headPivot.rotation.x, headRotX, k, dt);
    rig.headPivot.rotation.y = damp(rig.headPivot.rotation.y, headRotY, k, dt);
    rig.headPivot.rotation.z = damp(rig.headPivot.rotation.z, headRotZ, k, dt);
    rig.leftArm.rotation.x = damp(rig.leftArm.rotation.x, lArmX, k, dt);
    rig.leftArm.rotation.z = damp(rig.leftArm.rotation.z, lArmZ, k, dt);
    rig.rightArm.rotation.x = damp(rig.rightArm.rotation.x, rArmX, k, dt);
    rig.rightArm.rotation.z = damp(rig.rightArm.rotation.z, rArmZ, k, dt);
    rig.leftLeg.rotation.x = damp(rig.leftLeg.rotation.x, lLegX, k, dt);
    rig.rightLeg.rotation.x = damp(rig.rightLeg.rotation.x, rLegX, k, dt);
    rig.scarfTail.rotation.x = damp(rig.scarfTail.rotation.x, scarfX, 9, dt);
    rig.shadowMesh.scale.setScalar(damp(rig.shadowMesh.scale.x, shadowScale, 10, dt));
  };

  let disposed = false;
  let contextLost = false;
  let rafId = 0;
  let timerId = 0;
  let elapsed = 0;
  let lastWallMs = performance.now();
  let lastDrawMs = 0;
  const reducedMotion =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;

  const isPaused = () =>
    disposed ||
    contextLost ||
    !enabled ||
    (typeof document !== 'undefined' && document.visibilityState === 'hidden');

  const stopLoop = () => {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    if (timerId) {
      clearTimeout(timerId);
      timerId = 0;
    }
  };

  function scheduleAfterDraw(cb: () => void) {
    const gl = renderer.getContext() as WebGL2RenderingContext;
    if (typeof gl.fenceSync !== 'function') {
      timerId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        timerId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        timerId = window.setTimeout(cb, 80);
      }
    };
    timerId = window.setTimeout(poll, 5);
  }

  const tick = (now: number) => {
    if (isPaused()) {
      stopLoop();
      return;
    }
    if (!isSoftwareGl && now - lastDrawMs < minFrameMs) {
      rafId = requestAnimationFrame(tick);
      return;
    }
    const rawDt = Math.min(0.06, Math.max(0.001, (now - lastWallMs) / 1000));
    lastWallMs = now;
    lastDrawMs = now;
    const dt = reducedMotion?.matches ? rawDt * 0.3 : rawDt;
    elapsed += dt;

    applyPoseTargets(dt, elapsed);
    renderer.render(scene, camera);

    if (isSoftwareGl) {
      scheduleAfterDraw(() => tick(performance.now()));
    } else {
      rafId = requestAnimationFrame(tick);
    }
  };

  const startLoop = () => {
    stopLoop();
    if (isPaused()) {
      if (!enabled) renderer.clear();
      return;
    }
    lastWallMs = performance.now();
    lastDrawMs = 0;
    applyPoseTargets(0.016, elapsed);
    renderer.render(scene, camera);
    if (isSoftwareGl) {
      scheduleAfterDraw(() => tick(performance.now()));
    } else {
      rafId = requestAnimationFrame(tick);
    }
  };

  const onVisibility = () => {
    if (document.visibilityState === 'hidden') stopLoop();
    else startLoop();
  };
  document.addEventListener('visibilitychange', onVisibility);

  const onContextLost = (e: Event) => {
    e.preventDefault();
    contextLost = true;
    stopLoop();
  };
  const onContextRestored = () => {
    contextLost = false;
    startLoop();
  };
  canvas.addEventListener('webglcontextlost', onContextLost);
  canvas.addEventListener('webglcontextrestored', onContextRestored);

  startLoop();

  return {
    updateOptions(opts: Partial<CompanionSceneOptions>) {
      const wasEnabled = enabled;
      if (typeof opts.enabled === 'boolean') enabled = opts.enabled;
      if (opts.activeTab && opts.activeTab !== activeTab) {
        activeTab = opts.activeTab;
        brain.handleEvent({ type: 'tab_change', tab: activeTab });
      }
      if (opts.context) {
        const prev = context;
        context = { ...opts.context };
        if (!prev.isOnline && context.isOnline) brain.handleEvent({ type: 'online' });
        else if (prev.isOnline && !context.isOnline) brain.handleEvent({ type: 'offline' });
        if (!prev.batteryCharging && context.batteryCharging) brain.handleEvent({ type: 'charging' });
        if (context.batteryLevel <= 0.25 && !context.batteryCharging && prev.batteryLevel > 0.25) {
          brain.handleEvent({ type: 'low_battery' });
        }
      }
      worldPivot.visible = enabled;
      if (enabled && (!wasEnabled || (!rafId && !timerId))) {
        startLoop();
      } else if (!enabled) {
        stopLoop();
        renderer.clear();
      }
    },
    setLandmarks(landmarks: UiLandmark[]) {
      brain.setLandmarks(landmarks);
    },
    setAvoidRect(rect) {
      brain.setAvoidRect(rect);
    },
    emitEvent(event: CompanionAppEvent) {
      brain.handleEvent(event);
    },
    resize(width: number, height: number) {
      const w = Math.max(width, 1);
      const h = Math.max(height, 1);
      if (w === viewW && h === viewH) return;
      viewW = w;
      viewH = h;
      camera.left = -viewW / 2;
      camera.right = viewW / 2;
      camera.top = viewH / 2;
      camera.bottom = -viewH / 2;
      camera.updateProjectionMatrix();
      renderer.setSize(viewW, viewH, false);
      figurineScale = Math.max(19, Math.min(25, Math.min(viewW, viewH) / 19));
      rig.root.scale.setScalar(figurineScale);
      brain.setBounds(computeBounds());
      if (!isPaused()) {
        applyPoseTargets(0.016, elapsed);
        renderer.render(scene, camera);
      }
    },
    dispose() {
      disposed = true;
      stopLoop();
      document.removeEventListener('visibilitychange', onVisibility);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      rig.geometries.forEach((g) => g.dispose());
      rig.materials.forEach((m) => m.dispose());
      texLib.dispose();
      envTarget.dispose();
      renderer.dispose();
      if (canvas.parentElement === container) {
        container.removeChild(canvas);
      }
    }
  };
}
