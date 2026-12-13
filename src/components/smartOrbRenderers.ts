/**
 * Zuzu Smart Orbs: six gorgeous, state-reactive canvas orbs.
 * Pure drawing code (no React) so it can be tested separately.
 */

export type SmartOrbStyleId =
  | 'celestial_iris'
  | 'aurora_flow'
  | 'plasma_core'
  | 'galaxy_spiral'
  | 'pulse_ripple'
  | 'crystal_geo'
  | 'nebula_fluid';

export const SMART_ORB_STYLE_IDS: SmartOrbStyleId[] = [
  'celestial_iris',
  'aurora_flow',
  'plasma_core',
  'galaxy_spiral',
  'pulse_ripple',
  'crystal_geo',
  'nebula_fluid'
];

export function isSmartOrbStyle(id: string): id is SmartOrbStyleId {
  return (SMART_ORB_STYLE_IDS as string[]).includes(id);
}

export interface RGB {
  r: number;
  g: number;
  b: number;
}

export interface OrbPalette {
  primary: RGB;
  secondary: RGB;
  accent: RGB;
  deep: RGB;
  highlight: RGB;
}

export interface OrbFrameParams {
  /** seconds since start (already scaled by speed) */
  t: number;
  /** 0..1 smoothed energy (mic level / speaking / thinking pulse) */
  level: number;
  /** glow multiplier */
  glow: number;
  state: 'idle' | 'listening' | 'thinking' | 'speaking' | 'error';
  pal: OrbPalette;
}

const TAU = Math.PI * 2;

export function getOrbPalette(scheme: string, isError: boolean): OrbPalette {
  if (isError) {
    return {
      primary: { r: 239, g: 68, b: 68 },
      secondary: { r: 190, g: 24, b: 93 },
      accent: { r: 251, g: 113, b: 133 },
      deep: { r: 54, g: 10, b: 20 },
      highlight: { r: 254, g: 226, b: 226 }
    };
  }
  switch (scheme) {
    case 'cyan':
      return {
        primary: { r: 34, g: 211, b: 238 },
        secondary: { r: 37, g: 99, b: 235 },
        accent: { r: 129, g: 140, b: 248 },
        deep: { r: 8, g: 27, b: 56 },
        highlight: { r: 240, g: 253, b: 255 }
      };
    case 'rose':
      return {
        primary: { r: 244, g: 63, b: 94 },
        secondary: { r: 192, g: 38, b: 211 },
        accent: { r: 251, g: 113, b: 133 },
        deep: { r: 48, g: 10, b: 32 },
        highlight: { r: 255, g: 241, b: 245 }
      };
    case 'mint':
      return {
        primary: { r: 16, g: 185, b: 129 },
        secondary: { r: 6, g: 182, b: 212 },
        accent: { r: 110, g: 231, b: 183 },
        deep: { r: 6, g: 38, b: 30 },
        highlight: { r: 236, g: 253, b: 245 }
      };
    case 'amber':
      return {
        primary: { r: 245, g: 158, b: 11 },
        secondary: { r: 234, g: 88, b: 12 },
        accent: { r: 251, g: 191, b: 36 },
        deep: { r: 46, g: 20, b: 6 },
        highlight: { r: 255, g: 251, b: 235 }
      };
    case 'purple':
    default:
      return {
        primary: { r: 168, g: 85, b: 247 },
        secondary: { r: 109, g: 40, b: 217 },
        accent: { r: 217, g: 70, b: 239 },
        deep: { r: 22, g: 10, b: 52 },
        highlight: { r: 255, g: 255, b: 255 }
      };
  }
}

function rgba(c: RGB, a: number): string {
  const al = Math.max(0, Math.min(1, Number.isFinite(a) ? a : 0));
  return `rgba(${c.r | 0}, ${c.g | 0}, ${c.b | 0}, ${al.toFixed(3)})`;
}

function mix(a: RGB, b: RGB, k: number): RGB {
  const t = Math.max(0, Math.min(1, k));
  return {
    r: Math.round(a.r + (b.r - a.r) * t),
    g: Math.round(a.g + (b.g - a.g) * t),
    b: Math.round(a.b + (b.b - a.b) * t)
  };
}

/** Soft glowing circle used by several styles. */
function glowDot(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, c: RGB, a: number): void {
  const rr = Math.max(0.5, r);
  const g = ctx.createRadialGradient(x, y, 0, x, y, rr);
  g.addColorStop(0, rgba(c, a));
  g.addColorStop(0.4, rgba(c, a * 0.45));
  g.addColorStop(1, rgba(c, 0));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, rr, 0, TAU);
  ctx.fill();
}

function outerHalo(ctx: CanvasRenderingContext2D, cx: number, cy: number, R: number, p: OrbFrameParams): void {
  const halo = ctx.createRadialGradient(cx, cy, R * 0.6, cx, cy, R * (1.55 + p.level * 0.25));
  halo.addColorStop(0, rgba(p.pal.primary, 0.32 * p.glow));
  halo.addColorStop(0.55, rgba(p.pal.secondary, 0.14 * p.glow));
  halo.addColorStop(1, rgba(p.pal.secondary, 0));
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(cx, cy, R * (1.6 + p.level * 0.25), 0, TAU);
  ctx.fill();
}

/** Dark soft disc behind additive-light styles so they stay visible on light app backgrounds. */
function backplate(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, p: OrbFrameParams): void {
  const g = ctx.createRadialGradient(cx, cy, r * 0.15, cx, cy, r);
  g.addColorStop(0, rgba(p.pal.deep, 0.96));
  g.addColorStop(0.62, rgba(p.pal.deep, 0.82));
  g.addColorStop(1, rgba(p.pal.deep, 0));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, TAU);
  ctx.fill();
}

// ---------------------------------------------------------------- 1. AURORA FLOW
function drawAuroraFlow(ctx: CanvasRenderingContext2D, S: number, p: OrbFrameParams): void {
  const cx = S / 2;
  const cy = S / 2;
  const R = S * 0.3 * (1 + p.level * 0.07);
  outerHalo(ctx, cx, cy, R, p);

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, TAU);
  ctx.clip();

  const base = ctx.createRadialGradient(cx - R * 0.25, cy - R * 0.3, R * 0.1, cx, cy, R * 1.05);
  base.addColorStop(0, rgba(mix(p.pal.deep, p.pal.secondary, 0.35), 1));
  base.addColorStop(1, rgba(p.pal.deep, 1));
  ctx.fillStyle = base;
  ctx.fillRect(cx - R, cy - R, R * 2, R * 2);

  ctx.globalCompositeOperation = 'lighter';
  const cols = [p.pal.primary, p.pal.accent, p.pal.secondary, p.pal.highlight, p.pal.primary];
  for (let i = 0; i < 5; i++) {
    const ph = i * 1.7;
    const px = cx + Math.sin(p.t * (0.55 + i * 0.13) + ph) * R * (0.42 + p.level * 0.2);
    const py = cy + Math.cos(p.t * (0.47 + i * 0.11) + ph * 1.3) * R * (0.42 + p.level * 0.2);
    const rad = R * (0.62 + 0.14 * Math.sin(p.t * 0.9 + i)) * (0.9 + p.level * 0.35);
    const a = (i === 3 ? 0.35 : 0.62) * p.glow;
    glowDot(ctx, px, py, rad, cols[i], Math.min(1, a));
  }
  ctx.globalCompositeOperation = 'source-over';

  // flowing light ribbons
  ctx.lineWidth = Math.max(1.2, R * 0.035);
  ctx.lineCap = 'round';
  for (let k = 0; k < 3; k++) {
    ctx.beginPath();
    for (let x = -R; x <= R; x += R / 16) {
      const y =
        Math.sin(x / R * 3 + p.t * (1.1 + k * 0.4) + k * 2) * R * (0.12 + p.level * 0.14) +
        (k - 1) * R * 0.32;
      if (x === -R) ctx.moveTo(cx + x, cy + y);
      else ctx.lineTo(cx + x, cy + y);
    }
    ctx.strokeStyle = rgba(p.pal.highlight, 0.16 + 0.08 * k);
    ctx.stroke();
  }

  // glass shading
  const shade = ctx.createRadialGradient(cx, cy, R * 0.55, cx, cy, R);
  shade.addColorStop(0, 'rgba(0,0,0,0)');
  shade.addColorStop(1, rgba(p.pal.deep, 0.55));
  ctx.fillStyle = shade;
  ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
  ctx.restore();

  // rim + specular
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = rgba(p.pal.highlight, 0.45);
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, TAU);
  ctx.stroke();
  ctx.save();
  ctx.translate(cx - R * 0.35, cy - R * 0.45);
  ctx.rotate(-0.6);
  ctx.fillStyle = rgba(p.pal.highlight, 0.28);
  ctx.beginPath();
  ctx.ellipse(0, 0, R * 0.32, R * 0.13, 0, 0, TAU);
  ctx.fill();
  ctx.restore();
}

// ---------------------------------------------------------------- 2. PLASMA CORE
function drawPlasmaCore(ctx: CanvasRenderingContext2D, S: number, p: OrbFrameParams): void {
  const cx = S / 2;
  const cy = S / 2;
  const R = S * 0.3;
  outerHalo(ctx, cx, cy, R, p);
  backplate(ctx, cx, cy, R * 1.6, p);

  ctx.globalCompositeOperation = 'lighter';

  // energy arcs
  const arcs = 14;
  ctx.lineCap = 'round';
  for (let i = 0; i < arcs; i++) {
    const ang = (i / arcs) * TAU + p.t * 0.35;
    const len = R * (0.75 + 0.35 * Math.sin(p.t * 1.7 + i * 2.1) + p.level * 0.4);
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    const steps = 9;
    for (let s = 1; s <= steps; s++) {
      const k = s / steps;
      const wob = Math.sin(p.t * 6 + i * 3.3 + k * 9) * R * 0.05 * (0.4 + p.level);
      const rr = len * k;
      ctx.lineTo(cx + Math.cos(ang) * rr - Math.sin(ang) * wob, cy + Math.sin(ang) * rr + Math.cos(ang) * wob);
    }
    ctx.strokeStyle = rgba(i % 2 ? p.pal.accent : p.pal.primary, (0.2 + p.level * 0.25) * p.glow);
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }

  // orbiting tilted rings with beads
  const rings = [
    { tilt: 0.35, rot: 0.9, rad: 1.05, col: p.pal.primary },
    { tilt: 1.05, rot: -0.7, rad: 1.18, col: p.pal.accent },
    { tilt: 1.7, rot: 0.55, rad: 1.3, col: p.pal.secondary }
  ];
  rings.forEach((ring, idx) => {
    const rr = R * ring.rad * (1 + p.level * 0.06);
    const ry = rr * Math.abs(Math.cos(ring.tilt + Math.sin(p.t * 0.3 + idx) * 0.25));
    const rot = ring.rot * p.t * 0.5 + idx;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    ctx.beginPath();
    ctx.ellipse(0, 0, rr, Math.max(2, ry), 0, 0, TAU);
    ctx.strokeStyle = rgba(ring.col, 0.55 * p.glow);
    ctx.lineWidth = 1.5;
    ctx.stroke();
    for (let b = 0; b < 3; b++) {
      const a = p.t * (1.4 + idx * 0.5) + (b * TAU) / 3;
      glowDot(ctx, Math.cos(a) * rr, Math.sin(a) * Math.max(2, ry), R * 0.1, p.pal.highlight, 0.9);
    }
    ctx.restore();
  });

  // hot core
  const coreR = R * (0.55 + p.level * 0.18 + 0.04 * Math.sin(p.t * 3));
  glowDot(ctx, cx, cy, coreR * 1.7, p.pal.secondary, 0.7 * p.glow);
  glowDot(ctx, cx, cy, coreR * 1.2, p.pal.primary, 0.95);
  glowDot(ctx, cx, cy, coreR * 0.65, p.pal.highlight, 1);
  ctx.globalCompositeOperation = 'source-over';
}

// ---------------------------------------------------------------- 3. GALAXY SPIRAL
interface GalaxyParticle {
  arm: number;
  rad: number;
  off: number;
  size: number;
  tw: number;
  col: number;
}
let galaxyCache: GalaxyParticle[] | null = null;
function galaxyParticles(): GalaxyParticle[] {
  if (galaxyCache) return galaxyCache;
  const arr: GalaxyParticle[] = [];
  let seed = 7;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let i = 0; i < 1300; i++) {
    const rad = Math.pow(rnd(), 0.7);
    arr.push({
      arm: i % 3,
      rad,
      off: (rnd() - 0.5) * (0.5 + rad * 0.5),
      size: 0.6 + rnd() * 1.8,
      tw: rnd() * TAU,
      col: rnd()
    });
  }
  galaxyCache = arr;
  return arr;
}

function drawGalaxySpiral(ctx: CanvasRenderingContext2D, S: number, p: OrbFrameParams): void {
  const cx = S / 2;
  const cy = S / 2;
  const R = S * 0.36 * (1 + p.level * 0.06);
  outerHalo(ctx, cx, cy, R * 0.8, p);
  backplate(ctx, cx, cy, R * 1.12, p);

  const tilt = 0.62 + Math.sin(p.t * 0.2) * 0.06;
  const parts = galaxyParticles();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < parts.length; i++) {
    const q = parts[i];
    const ang = (q.arm / 3) * TAU + q.rad * 5.2 + q.off + p.t * (0.5 - q.rad * 0.28);
    const rr = q.rad * R;
    const x = Math.cos(ang) * rr;
    const y = Math.sin(ang) * rr * tilt;
    const tw = 0.55 + 0.45 * Math.sin(p.t * 2 + q.tw);
    const c = q.rad < 0.35 ? mix(p.pal.highlight, p.pal.accent, q.rad * 2.5) : q.rad < 0.7 ? mix(p.pal.accent, p.pal.primary, (q.rad - 0.35) * 2.8) : mix(p.pal.primary, p.pal.secondary, (q.rad - 0.7) * 3.3);
    ctx.fillStyle = rgba(c, (0.35 + 0.55 * tw) * Math.min(1, p.glow));
    ctx.beginPath();
    ctx.arc(cx + x, cy + y, q.size * (0.8 + p.level * 0.5), 0, TAU);
    ctx.fill();
  }
  glowDot(ctx, cx, cy, R * (0.45 + p.level * 0.15), p.pal.highlight, 0.95);
  glowDot(ctx, cx, cy, R * 0.9, p.pal.primary, 0.35 * p.glow);
  ctx.globalCompositeOperation = 'source-over';
}

// ---------------------------------------------------------------- 4. PULSE RIPPLE
function drawPulseRipple(ctx: CanvasRenderingContext2D, S: number, p: OrbFrameParams): void {
  const cx = S / 2;
  const cy = S / 2;
  const R = S * 0.2 * (1 + p.level * 0.12);
  outerHalo(ctx, cx, cy, R * 1.6, p);
  backplate(ctx, cx, cy, R * 3.2, p);

  ctx.globalCompositeOperation = 'lighter';

  // expanding ripples
  const ripples = 4;
  for (let i = 0; i < ripples; i++) {
    const phase = (p.t * 0.45 + i / ripples) % 1;
    const rad = R * (1.1 + phase * 1.9);
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, TAU);
    ctx.lineWidth = 2.2 * (1 - phase) + 0.4;
    ctx.strokeStyle = rgba(mix(p.pal.primary, p.pal.accent, phase), (1 - phase) * 0.7 * p.glow);
    ctx.stroke();
  }

  // equalizer ring
  const bars = 72;
  const inner = R * 1.2;
  for (let i = 0; i < bars; i++) {
    const a = (i / bars) * TAU - Math.PI / 2;
    const n =
      0.5 +
      0.5 * Math.sin(i * 0.9 + p.t * 4.2) * Math.sin(i * 0.31 - p.t * 2.3) +
      0.0;
    const h = R * (0.12 + n * (0.25 + p.level * 0.95));
    const x1 = cx + Math.cos(a) * inner;
    const y1 = cy + Math.sin(a) * inner;
    const x2 = cx + Math.cos(a) * (inner + h);
    const y2 = cy + Math.sin(a) * (inner + h);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(1.6, S * 0.008);
    ctx.strokeStyle = rgba(mix(p.pal.secondary, p.pal.accent, i / bars), 0.85);
    ctx.stroke();
  }

  // centre sphere
  glowDot(ctx, cx, cy, R * 1.5, p.pal.secondary, 0.55 * p.glow);
  const core = ctx.createRadialGradient(cx - R * 0.3, cy - R * 0.35, R * 0.1, cx, cy, R);
  core.addColorStop(0, rgba(p.pal.highlight, 1));
  core.addColorStop(0.45, rgba(p.pal.accent, 0.95));
  core.addColorStop(1, rgba(p.pal.secondary, 0.95));
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, TAU);
  ctx.fill();
  ctx.globalCompositeOperation = 'source-over';
}

// ---------------------------------------------------------------- 5. CRYSTAL GEO
interface CrystalGeo {
  verts: Array<[number, number, number]>;
  edges: Array<[number, number]>;
}
let crystalCache: CrystalGeo | null = null;
function crystalGeo(): CrystalGeo {
  if (crystalCache) return crystalCache;
  const t = (1 + Math.sqrt(5)) / 2;
  const raw: Array<[number, number, number]> = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
    [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
    [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]
  ];
  const norm = (v: [number, number, number]): [number, number, number] => {
    const l = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / l, v[1] / l, v[2] / l];
  };
  const verts = raw.map(norm);
  const faces: Array<[number, number, number]> = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]
  ];
  // one subdivision step
  const midCache = new Map<string, number>();
  const mid = (a: number, b: number): number => {
    const key = a < b ? `${a}_${b}` : `${b}_${a}`;
    const hit = midCache.get(key);
    if (hit !== undefined) return hit;
    const va = verts[a];
    const vb = verts[b];
    verts.push(norm([(va[0] + vb[0]) / 2, (va[1] + vb[1]) / 2, (va[2] + vb[2]) / 2]));
    const idx = verts.length - 1;
    midCache.set(key, idx);
    return idx;
  };
  const edgeSet = new Set<string>();
  const edges: Array<[number, number]> = [];
  const addEdge = (a: number, b: number) => {
    const key = a < b ? `${a}_${b}` : `${b}_${a}`;
    if (edgeSet.has(key)) return;
    edgeSet.add(key);
    edges.push([a, b]);
  };
  faces.forEach(([a, b, c]) => {
    const ab = mid(a, b);
    const bc = mid(b, c);
    const ca = mid(c, a);
    [[a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]].forEach(([x, y, z]) => {
      addEdge(x, y);
      addEdge(y, z);
      addEdge(z, x);
    });
  });
  crystalCache = { verts, edges };
  return crystalCache;
}

function drawCrystalGeo(ctx: CanvasRenderingContext2D, S: number, p: OrbFrameParams): void {
  const cx = S / 2;
  const cy = S / 2;
  const R = S * 0.3 * (1 + p.level * 0.09);
  outerHalo(ctx, cx, cy, R, p);
  const geo = crystalGeo();

  const ay = p.t * 0.6;
  const ax = 0.5 + Math.sin(p.t * 0.27) * 0.25;
  const cyaw = Math.cos(ay);
  const syaw = Math.sin(ay);
  const cp = Math.cos(ax);
  const sp = Math.sin(ax);

  const proj = geo.verts.map(([x, y, z]) => {
    const x1 = x * cyaw + z * syaw;
    const z1 = -x * syaw + z * cyaw;
    const y2 = y * cp - z1 * sp;
    const z2 = y * sp + z1 * cp;
    const wob = 1 + p.level * 0.12 * Math.sin(p.t * 5 + x * 4 + y * 3);
    return { x: cx + x1 * R * wob, y: cy + y2 * R * wob, z: z2 };
  });

  glowDot(ctx, cx, cy, R * 0.95, p.pal.deep, 0.9);
  ctx.globalCompositeOperation = 'lighter';
  glowDot(ctx, cx, cy, R * 0.8, p.pal.secondary, 0.5 * p.glow);
  glowDot(ctx, cx, cy, R * 0.35, p.pal.highlight, 0.65);

  ctx.lineCap = 'round';
  for (let i = 0; i < geo.edges.length; i++) {
    const [a, b] = geo.edges[i];
    const pa = proj[a];
    const pb = proj[b];
    const depth = (pa.z + pb.z) / 2; // -1 back .. 1 front
    const k = (depth + 1) / 2;
    ctx.beginPath();
    ctx.moveTo(pa.x, pa.y);
    ctx.lineTo(pb.x, pb.y);
    ctx.lineWidth = 0.7 + k * 1.3;
    ctx.strokeStyle = rgba(mix(p.pal.secondary, p.pal.accent, k), (0.18 + k * 0.6) * Math.min(1.2, p.glow));
    ctx.stroke();
  }
  for (let i = 0; i < proj.length; i++) {
    const v = proj[i];
    const k = (v.z + 1) / 2;
    const pulse = 0.6 + 0.4 * Math.sin(p.t * 3 + i);
    glowDot(ctx, v.x, v.y, R * (0.05 + k * 0.07) * (1 + p.level * 0.5), p.pal.highlight, (0.35 + k * 0.6) * pulse);
  }
  ctx.globalCompositeOperation = 'source-over';
}

// ---------------------------------------------------------------- 6. NEBULA FLUID
function drawNebulaFluid(ctx: CanvasRenderingContext2D, S: number, p: OrbFrameParams): void {
  const cx = S / 2;
  const cy = S / 2;
  const R = S * 0.29;
  outerHalo(ctx, cx, cy, R, p);
  backplate(ctx, cx, cy, R * 1.55, p);

  const layers = [
    { col: p.pal.secondary, scale: 1.12, ph: 0, a: 0.75 },
    { col: p.pal.primary, scale: 1.0, ph: 2.1, a: 0.8 },
    { col: p.pal.accent, scale: 0.86, ph: 4.2, a: 0.7 }
  ];
  ctx.globalCompositeOperation = 'lighter';
  layers.forEach((layer, li) => {
    const pts = 72;
    ctx.beginPath();
    for (let i = 0; i <= pts; i++) {
      const th = (i / pts) * TAU;
      const amp = 0.05 + p.level * 0.17;
      const wob =
        Math.sin(th * 3 + p.t * 1.3 + layer.ph) * amp +
        Math.sin(th * 5 - p.t * 1.9 + layer.ph * 1.7) * amp * 0.6 +
        Math.sin(th * 2 + p.t * 0.8 + li) * amp * 0.8;
      const rr = R * layer.scale * (1 + wob);
      const x = cx + Math.cos(th) * rr;
      const y = cy + Math.sin(th) * rr;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    const g = ctx.createRadialGradient(
      cx + Math.sin(p.t * 0.7 + li) * R * 0.25,
      cy + Math.cos(p.t * 0.6 + li) * R * 0.25,
      R * 0.05,
      cx,
      cy,
      R * layer.scale * 1.25
    );
    g.addColorStop(0, rgba(p.pal.highlight, 0.9 * layer.a));
    g.addColorStop(0.35, rgba(layer.col, layer.a * Math.min(1, p.glow)));
    g.addColorStop(1, rgba(layer.col, 0.05));
    ctx.fillStyle = g;
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = rgba(p.pal.highlight, 0.28);
    ctx.stroke();
  });
  glowDot(ctx, cx, cy, R * 0.55, p.pal.highlight, 0.55);
  ctx.globalCompositeOperation = 'source-over';
}

// ---------------------------------------------------------------- 7. CELESTIAL IRIS (Zuzu Flagship)
function drawCelestialIris(ctx: CanvasRenderingContext2D, S: number, p: OrbFrameParams): void {
  const cx = S / 2;
  const cy = S / 2;
  const R = S * 0.295;
  outerHalo(ctx, cx, cy, R, p);
  backplate(ctx, cx, cy, R * 1.48, p);

  // Outer precision orbital gyroscope rings
  const ringConfigs = [
    { rx: R * 1.28, ry: R * 0.42, tilt: -0.34 + Math.sin(p.t * 0.35) * 0.08, speed: 0.7, col: p.pal.accent, w: 1.5 },
    { rx: R * 1.18, ry: R * 0.36, tilt: 0.48 + Math.cos(p.t * 0.28) * 0.08, speed: -0.95, col: p.pal.primary, w: 1.3 }
  ];
  ringConfigs.forEach((rc, ri) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rc.tilt);
    ctx.beginPath();
    ctx.ellipse(0, 0, rc.rx, rc.ry, 0, 0, TAU);
    ctx.strokeStyle = rgba(rc.col, (0.34 + p.level * 0.25) * Math.min(1.2, p.glow));
    ctx.lineWidth = rc.w;
    ctx.stroke();

    // Two luminous orbiting energy satellites on each ring
    for (let si = 0; si < 2; si++) {
      const th = p.t * rc.speed + si * Math.PI + ri * 1.1;
      const sx = Math.cos(th) * rc.rx;
      const sy = Math.sin(th) * rc.ry;
      glowDot(ctx, sx, sy, Math.max(3, R * (0.065 + p.level * 0.035)), p.pal.highlight, 0.9);
      glowDot(ctx, sx, sy, Math.max(6, R * 0.12), rc.col, 0.55);
    }
    ctx.restore();
  });

  // Main crystalline sphere clipped interior
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, TAU);
  ctx.clip();

  const sphereBg = ctx.createRadialGradient(cx - R * 0.22, cy - R * 0.26, R * 0.08, cx, cy, R * 1.05);
  sphereBg.addColorStop(0, rgba(mix(p.pal.secondary, p.pal.primary, 0.55), 0.95));
  sphereBg.addColorStop(0.55, rgba(mix(p.pal.deep, p.pal.secondary, 0.38), 0.98));
  sphereBg.addColorStop(1, rgba(p.pal.deep, 1));
  ctx.fillStyle = sphereBg;
  ctx.fillRect(cx - R, cy - R, R * 2, R * 2);

  // Harmonic iris energy blades inside the orb that breathe with mic / voice level
  ctx.globalCompositeOperation = 'lighter';
  const bladeCount = 6;
  const apertureRadius = R * (0.28 + p.level * 0.26);
  for (let i = 0; i < bladeCount; i++) {
    const baseAngle = (i / bladeCount) * TAU + p.t * (p.state === 'thinking' ? 1.4 : 0.45);
    const wave = p.state === 'speaking' ? Math.sin(p.t * 4.5 + i * 1.3) * R * 0.08 : 0;
    const bx = cx + Math.cos(baseAngle) * (apertureRadius + wave);
    const by = cy + Math.sin(baseAngle) * (apertureRadius + wave);
    const rad = R * (0.48 + p.level * 0.16);
    const col = i % 2 === 0 ? p.pal.primary : p.pal.accent;
    glowDot(ctx, bx, by, rad, col, 0.36 * Math.min(1.25, p.glow));
  }

  // Flowing equatorial resonance wave across the iris
  ctx.lineWidth = Math.max(1.4, R * 0.032);
  for (let wi = 0; wi < 2; wi++) {
    ctx.beginPath();
    for (let x = -R; x <= R; x += R / 20) {
      const env = Math.cos((x / R) * (Math.PI / 2));
      const amp = R * (0.08 + p.level * 0.22) * Math.max(0, env);
      const y = Math.sin((x / R) * 4.2 + p.t * (2.1 + wi * 0.9) + wi * 1.4) * amp;
      if (x === -R) ctx.moveTo(cx + x, cy + y);
      else ctx.lineTo(cx + x, cy + y);
    }
    ctx.strokeStyle = rgba(wi === 0 ? p.pal.highlight : p.pal.accent, 0.52 + p.level * 0.25);
    ctx.stroke();
  }

  // Crisp luminous aperture core
  const coreRadius = R * (0.22 + p.level * 0.14);
  glowDot(ctx, cx, cy, coreRadius * 2.1, p.pal.primary, 0.55 * p.glow);
  glowDot(ctx, cx, cy, coreRadius, p.pal.highlight, 0.9);
  ctx.globalCompositeOperation = 'source-over';

  // Specular top-left glass rim + crisp sphere border
  const rimGrad = ctx.createRadialGradient(cx - R * 0.35, cy - R * 0.38, R * 0.04, cx - R * 0.2, cy - R * 0.2, R * 0.9);
  rimGrad.addColorStop(0, rgba(p.pal.highlight, 0.32));
  rimGrad.addColorStop(0.45, rgba(p.pal.highlight, 0.06));
  rimGrad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = rimGrad;
  ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
  ctx.restore();

  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, TAU);
  ctx.strokeStyle = rgba(p.pal.highlight, 0.36 + p.level * 0.22);
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // Floating subtle stardust dots around the orb
  for (let di = 0; di < 14; di++) {
    const orbit = R * (1.12 + (di % 4) * 0.11);
    const angle = (di / 14) * TAU + p.t * (di % 2 === 0 ? 0.22 : -0.18);
    const px = cx + Math.cos(angle) * orbit;
    const py = cy + Math.sin(angle) * orbit;
    const r = Math.max(1.2, R * (0.015 + (di % 3) * 0.006));
    const alpha = 0.25 + 0.35 * (0.5 + 0.5 * Math.sin(p.t * 2.4 + di));
    ctx.beginPath();
    ctx.arc(px, py, r, 0, TAU);
    ctx.fillStyle = rgba(di % 3 === 0 ? p.pal.highlight : p.pal.accent, alpha);
    ctx.fill();
  }
}

export function drawSmartOrb(
  id: SmartOrbStyleId,
  ctx: CanvasRenderingContext2D,
  size: number,
  p: OrbFrameParams
): void {
  ctx.clearRect(0, 0, size, size);
  ctx.save();
  if (p.state === 'error') {
    const j = Math.sin(p.t * 40) * size * 0.004;
    ctx.translate(j, 0);
  }
  switch (id) {
    case 'celestial_iris':
      drawCelestialIris(ctx, size, p);
      break;
    case 'aurora_flow':
      drawAuroraFlow(ctx, size, p);
      break;
    case 'plasma_core':
      drawPlasmaCore(ctx, size, p);
      break;
    case 'galaxy_spiral':
      drawGalaxySpiral(ctx, size, p);
      break;
    case 'pulse_ripple':
      drawPulseRipple(ctx, size, p);
      break;
    case 'crystal_geo':
      drawCrystalGeo(ctx, size, p);
      break;
    case 'nebula_fluid':
      drawNebulaFluid(ctx, size, p);
      break;
  }
  ctx.restore();
}
