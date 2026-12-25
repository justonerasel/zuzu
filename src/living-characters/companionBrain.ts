import { ActiveTab } from '../types';
import { ACTIVITY_MAP, ACTIVITY_REGISTRY } from './activityRegistry';
import {
  CompanionActivityId,
  CompanionAppEvent,
  DeviceContextState,
  UiLandmark
} from './types';

export interface CompanionBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export interface CompanionBrainState {
  x: number;
  y: number;
  targetX: number;
  targetY: number;
  heading: number; // 0..2π radians (full 360°!)
  targetHeading: number;
  activity: CompanionActivityId;
  phase: 'moving' | 'performing';
  activityTime: number;
  activityDuration: number;
  energy: number; // 0..1
  curiosity: number; // 0..1
  recentActivities: CompanionActivityId[];
  activeLandmark: UiLandmark | null;
  avoidRect: { left: number; top: number; right: number; bottom: number } | null;
  inputFocused: boolean;
  lastTab: ActiveTab;
  speedPx: number;
  nextBlinkIn: number;
  blinkAmount: number; // 0 open .. 1 closed
  moodTint: 'happy' | 'curious' | 'tired' | 'offline';
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function shortestAngleDiff(from: number, to: number): number {
  let diff = (to - from + Math.PI) % (Math.PI * 2);
  if (diff < 0) diff += Math.PI * 2;
  return diff - Math.PI;
}

function randRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

/**
 * Intelligent context-aware planner & 360° steering brain for the single companion.
 * Keeps actions varied (no-repeat memory), reacts to real app events, avoids focused inputs,
 * and chooses sensible activities based on tab, battery, and network status.
 */
export class CompanionBrain {
  state: CompanionBrainState;
  private bounds: CompanionBounds;
  private landmarks: UiLandmark[] = [];
  private walkSpeed: number;
  private runSpeed: number;

  constructor(bounds: CompanionBounds, activeTab: ActiveTab, walkSpeed = 54, runSpeed = 112) {
    this.bounds = { ...bounds };
    this.walkSpeed = walkSpeed;
    this.runSpeed = runSpeed;
    const startX = clamp((bounds.minX + bounds.maxX) * 0.5, bounds.minX, bounds.maxX);
    const startY = clamp(bounds.minY + (bounds.maxY - bounds.minY) * 0.2, bounds.minY, bounds.maxY);
    this.state = {
      x: startX,
      y: startY,
      targetX: startX + 36,
      targetY: startY,
      heading: 0,
      targetHeading: 0,
      activity: 'explore',
      phase: 'moving',
      activityTime: 0,
      activityDuration: 4.8,
      energy: 0.85,
      curiosity: 0.65,
      recentActivities: ['explore'],
      activeLandmark: null,
      avoidRect: null,
      inputFocused: false,
      lastTab: activeTab,
      speedPx: 0,
      nextBlinkIn: 2.2,
      blinkAmount: 0,
      moodTint: 'happy'
    };
  }

  setBounds(bounds: CompanionBounds): void {
    this.bounds = { ...bounds };
    this.state.x = clamp(this.state.x, bounds.minX, bounds.maxX);
    this.state.y = clamp(this.state.y, bounds.minY, bounds.maxY);
    this.state.targetX = clamp(this.state.targetX, bounds.minX, bounds.maxX);
    this.state.targetY = clamp(this.state.targetY, bounds.minY, bounds.maxY);
  }

  setLandmarks(landmarks: UiLandmark[]): void {
    this.landmarks = landmarks;
  }

  setAvoidRect(rect: { left: number; top: number; right: number; bottom: number } | null): void {
    this.state.avoidRect = rect;
  }

  private pickOpenSpot(farFromAvoid = true): { x: number; y: number } {
    const { minX, maxX, minY, maxY } = this.bounds;
    for (let attempt = 0; attempt < 8; attempt++) {
      const tx = randRange(minX + 10, maxX - 10);
      const ty = randRange(minY + 8, maxY - 8);
      if (farFromAvoid && this.state.avoidRect) {
        const r = this.state.avoidRect;
        const pad = 34;
        const loX = Math.min(r.left, r.right);
        const hiX = Math.max(r.left, r.right);
        const loY = Math.min(r.top, r.bottom);
        const hiY = Math.max(r.top, r.bottom);
        if (tx >= loX - pad && tx <= hiX + pad && ty >= loY - pad && ty <= hiY + pad) {
          continue;
        }
      }
      // Prefer meaningful travel distance so movement feels lively across the full screen
      const dist = Math.hypot(tx - this.state.x, ty - this.state.y);
      if (dist >= 48 || attempt === 7) {
        return { x: clamp(tx, minX, maxX), y: clamp(ty, minY, maxY) };
      }
    }
    return {
      x: clamp((minX + maxX) * 0.5, minX, maxX),
      y: clamp(minY + 24, minY, maxY)
    };
  }

  /** Trigger immediate natural reaction to real app events */
  handleEvent(event: CompanionAppEvent): void {
    if (event.type === 'tap' && typeof event.x === 'number' && typeof event.y === 'number') {
      // Turn smoothly toward where user tapped & do a cute hop/wave without blocking the tap
      const dx = event.x - this.state.x;
      const dy = event.y - this.state.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 10 && dist < 240) {
        this.state.targetHeading = Math.atan2(dx, -dy);
        this.state.activity = 'wave_react';
        this.state.phase = 'performing';
        this.state.activityTime = 0;
        this.state.activityDuration = 1.85;
      } else if (dist >= 240) {
        // Walk curiously near the tap area
        this.state.targetX = clamp(event.x * 0.85 + this.state.x * 0.15, this.bounds.minX, this.bounds.maxX);
        this.state.targetY = clamp(event.y * 0.85 + this.state.y * 0.15, this.bounds.minY, this.bounds.maxY);
        this.state.activity = 'explore';
        this.state.phase = 'moving';
        this.state.activityTime = 0;
        this.state.activityDuration = 4.2;
      }
      this.state.curiosity = Math.min(1, this.state.curiosity + 0.18);
      return;
    }

    if (event.type === 'tab_change' && event.tab && event.tab !== this.state.lastTab) {
      this.state.lastTab = event.tab;
      this.state.curiosity = 0.85;
      this.state.activity = 'jump';
      this.state.phase = 'performing';
      this.state.activityTime = 0;
      this.state.activityDuration = 1.8;
      return;
    }

    if (event.type === 'input_focus') {
      this.state.inputFocused = true;
      // Politely step toward a calm upper edge so typing feels distraction-free
      this.state.activity = 'explore';
      this.state.phase = 'moving';
      this.state.targetX = clamp(
        this.state.x < (this.bounds.minX + this.bounds.maxX) * 0.5 ? this.bounds.minX + 18 : this.bounds.maxX - 18,
        this.bounds.minX,
        this.bounds.maxX
      );
      this.state.targetY = clamp(this.bounds.maxY - 22, this.bounds.minY, this.bounds.maxY);
      this.state.activityTime = 0;
      this.state.activityDuration = 5.0;
      return;
    }

    if (event.type === 'input_blur') {
      this.state.inputFocused = false;
      this.state.curiosity = Math.min(1, this.state.curiosity + 0.25);
      return;
    }

    if (event.type === 'low_battery') {
      this.state.moodTint = 'tired';
      this.state.energy = Math.min(this.state.energy, 0.22);
      this.state.activity = 'rest';
      this.state.phase = 'performing';
      this.state.activityTime = 0;
      this.state.activityDuration = 4.2;
      return;
    }

    if (event.type === 'charging' || event.type === 'online') {
      this.state.moodTint = 'happy';
      this.state.energy = Math.min(1, this.state.energy + 0.28);
      this.state.activity = 'jump';
      this.state.phase = 'performing';
      this.state.activityTime = 0;
      this.state.activityDuration = 2.1;
      return;
    }

    if (event.type === 'offline') {
      this.state.moodTint = 'offline';
      this.state.activity = 'inspect_ui';
      this.state.phase = 'performing';
      this.state.activityTime = 0;
      this.state.activityDuration = 3.2;
      return;
    }

    if (event.type === 'app_update_check') {
      this.state.activity = 'build_house';
      this.state.phase = 'performing';
      this.state.activityTime = 0;
      this.state.activityDuration = 5.5;
    }
  }

  /** Context-aware weighted utility selection (never repeats recent activities back-to-back) */
  chooseNextActivity(activeTab: ActiveTab, context: DeviceContextState): CompanionActivityId {
    const lowBattery = context.batteryLevel <= 0.25 && !context.batteryCharging;
    if (this.state.inputFocused) {
      return Math.random() < 0.65 ? 'rest' : 'explore';
    }
    if (lowBattery && this.state.energy < 0.35) {
      return 'rest';
    }

    const candidates = ACTIVITY_REGISTRY.filter((def) => {
      if (def.baseWeight <= 0) return false;
      if (this.state.energy < def.minEnergy) return false;
      if (def.id === 'inspect_ui' && this.landmarks.length === 0) return false;
      return true;
    });

    const scored = candidates.map((def) => {
      let w = def.baseWeight;
      // Boost activities fitting current tab context
      if (def.preferredTabs.includes(activeTab)) w *= 1.45;
      // Strongly discourage repeating the last 3 activities
      const recentIdx = this.state.recentActivities.indexOf(def.id);
      if (recentIdx === 0) w *= 0.04;
      else if (recentIdx === 1) w *= 0.25;
      else if (recentIdx === 2) w *= 0.55;
      // Context boosts
      if (context.batteryCharging && (def.id === 'cricket' || def.id === 'badminton' || def.id === 'jump')) {
        w *= 1.35;
      }
      if (!context.isOnline && def.id === 'build_house') {
        w *= 1.5;
      }
      if (this.state.curiosity > 0.7 && (def.id === 'inspect_ui' || def.id === 'explore')) {
        w *= 1.45;
      }
      if (this.state.energy < 0.35 && (def.id === 'rest' || def.id === 'gardening')) {
        w *= 1.9;
      }
      return { id: def.id, weight: Math.max(0.02, w) };
    });

    const total = scored.reduce((s, x) => s + x.weight, 0);
    let pick = Math.random() * total;
    for (const entry of scored) {
      pick -= entry.weight;
      if (pick <= 0) return entry.id;
    }
    return 'explore';
  }

  private startActivity(id: CompanionActivityId): void {
    const def = ACTIVITY_MAP[id];
    this.state.activity = id;
    this.state.activityTime = 0;
    this.state.activityDuration = randRange(def.minDurationSec, def.maxDurationSec);
    this.state.activeLandmark = null;
    this.state.recentActivities = [id, ...this.state.recentActivities.filter((a) => a !== id)].slice(0, 4);

    if (id === 'inspect_ui' && this.landmarks.length > 0) {
      const lm = this.landmarks[Math.floor(Math.random() * this.landmarks.length)];
      this.state.activeLandmark = lm;
      this.state.targetX = clamp(lm.x, this.bounds.minX, this.bounds.maxX);
      this.state.targetY = clamp(lm.y, this.bounds.minY, this.bounds.maxY);
      this.state.phase = 'moving';
      this.state.curiosity = Math.max(0.15, this.state.curiosity - 0.35);
      return;
    }

    if (def.needsOpenSpot) {
      const spot = this.pickOpenSpot(true);
      this.state.targetX = spot.x;
      this.state.targetY = spot.y;
      this.state.phase = 'moving';
    } else {
      this.state.phase = 'performing';
    }
  }

  step(dt: number, activeTab: ActiveTab, context: DeviceContextState): CompanionBrainState {
    const s = this.state;

    // Update energy & curiosity smoothly
    const def = ACTIVITY_MAP[s.activity];
    const chargeBonus = context.batteryCharging ? 0.03 : 0;
    s.energy = clamp(s.energy + (def.energyDeltaPerSec + chargeBonus) * dt, 0.08, 1.0);
    s.curiosity = clamp(s.curiosity + (s.activity === 'inspect_ui' ? -0.05 : 0.03) * dt, 0.1, 1.0);
    s.moodTint = !context.isOnline
      ? 'offline'
      : context.batteryLevel <= 0.25 && !context.batteryCharging
        ? 'tired'
        : 'happy';

    // Natural eye blinking
    s.nextBlinkIn -= dt;
    if (s.nextBlinkIn <= 0) {
      if (s.blinkAmount < 1 && s.nextBlinkIn > -0.07) {
        s.blinkAmount = Math.min(1, s.blinkAmount + dt * 16);
      } else if (s.nextBlinkIn <= -0.07 && s.nextBlinkIn > -0.15) {
        s.blinkAmount = Math.max(0, s.blinkAmount - dt * 14);
      } else {
        s.blinkAmount = 0;
        s.nextBlinkIn = randRange(2.4, 5.2);
      }
    }

    // Steering across full screen (X & Y, 360° smooth rotation)
    if (s.phase === 'moving') {
      const dx = s.targetX - s.x;
      const dy = s.targetY - s.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 7) {
        const targetSpeed = s.activity === 'run' ? this.runSpeed : this.walkSpeed;
        s.speedPx += (targetSpeed - s.speedPx) * Math.min(1, dt * 8);
        const stepDist = Math.min(dist, s.speedPx * dt);
        s.x += (dx / dist) * stepDist;
        s.y += (dy / dist) * stepDist;
        // Full 360° facing angle mapped from screen velocity (0 = facing viewer, smoothly turns in every direction)
        s.targetHeading = Math.atan2(dx, -dy);
      } else {
        s.speedPx = 0;
        s.phase = 'performing';
        s.activityTime = 0;
        // Turn gently toward viewer (or landmark) when performing an activity so details shine!
        s.targetHeading = s.activeLandmark ? s.targetHeading : Math.sin(s.x * 0.01) * 0.35;
      }
    } else {
      s.speedPx *= Math.max(0, 1 - dt * 10);
      s.activityTime += dt;
      // Gentle 360° playful turn-around during jump/explore/fight
      if (s.activity === 'jump' && s.activityTime > 0.3 && s.activityTime < 1.2) {
        s.targetHeading += dt * Math.PI * 2.2;
      } else if (s.activity === 'explore' && s.activityTime > 0.8) {
        s.targetHeading = Math.sin(s.activityTime * 1.1) * Math.PI * 0.45;
      } else if (s.activity === 'playful_fight') {
        s.targetHeading = Math.sin(s.activityTime * 2.2) * 0.55;
      } else if (
        s.activity === 'cricket' ||
        s.activity === 'badminton' ||
        s.activity === 'gardening' ||
        s.activity === 'plant_tree' ||
        s.activity === 'build_house'
      ) {
        s.targetHeading = 0.28; // flattering 3/4 miniature hero angle showing both character & props!
      }

      if (s.activityTime >= s.activityDuration) {
        const next = this.chooseNextActivity(activeTab, context);
        this.startActivity(next);
      }
    }

    // Smooth angular damping (never snaps rotation)
    const angDiff = shortestAngleDiff(s.heading, s.targetHeading);
    s.heading += angDiff * Math.min(1, dt * 7.5);

    // Clamp cleanly inside safe screen bounds
    s.x = clamp(s.x, this.bounds.minX, this.bounds.maxX);
    s.y = clamp(s.y, this.bounds.minY, this.bounds.maxY);

    return s;
  }
}
