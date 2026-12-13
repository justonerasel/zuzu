import React, { useEffect, useRef, useState } from 'react';
import type { OrbColorScheme, OrbGlowIntensity, OrbRotationSpeed } from '../types';
import { drawSmartOrb, getOrbPalette, SmartOrbStyleId } from './smartOrbRenderers';

type OrbState = 'idle' | 'listening' | 'thinking' | 'speaking' | 'error';

export interface SmartOrbProps {
  state?: OrbState;
  style: SmartOrbStyleId;
  colorScheme?: OrbColorScheme;
  rotationSpeed?: OrbRotationSpeed;
  glowIntensity?: OrbGlowIntensity;
  onClick?: () => void;
  size?: number;
  responsiveWidthRatio?: number;
}

function computeSize(ratio: number, fallback: number): number {
  if (typeof window === 'undefined') return fallback;
  const vw = window.innerWidth || 390;
  return Math.max(255, Math.min(340, Math.round(vw * ratio)));
}

export const SmartOrb: React.FC<SmartOrbProps> = ({
  state = 'idle',
  style,
  colorScheme = 'purple',
  rotationSpeed = 'normal',
  glowIntensity = 'medium',
  onClick,
  size = 260,
  responsiveWidthRatio
}) => {
  const [resolvedSize, setResolvedSize] = useState<number>(() =>
    responsiveWidthRatio ? computeSize(responsiveWidthRatio, size) : size
  );

  useEffect(() => {
    if (!responsiveWidthRatio) {
      setResolvedSize(size);
      return;
    }
    const update = () => setResolvedSize(computeSize(responsiveWidthRatio, size));
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [responsiveWidthRatio, size]);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<OrbState>(state);
  const styleRef = useRef<SmartOrbStyleId>(style);
  const colorRef = useRef<OrbColorScheme>(colorScheme);
  const speedRef = useRef<OrbRotationSpeed>(rotationSpeed);
  const glowRef = useRef<OrbGlowIntensity>(glowIntensity);
  const micRef = useRef<number>(0);

  useEffect(() => {
    stateRef.current = state;
    styleRef.current = style;
    colorRef.current = colorScheme;
    speedRef.current = rotationSpeed;
    glowRef.current = glowIntensity;
  }, [state, style, colorScheme, rotationSpeed, glowIntensity]);

  // live microphone level (emitted by the speech pipeline)
  useEffect(() => {
    const onMic = (ev: Event) => {
      const lvl = Number((ev as CustomEvent)?.detail?.level ?? 0);
      micRef.current = Math.max(0, Math.min(1, Number.isFinite(lvl) ? lvl : 0));
    };
    window.addEventListener('zuzu-mic-level', onMic);
    return () => window.removeEventListener('zuzu-mic-level', onMic);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(resolvedSize * dpr);
    canvas.height = Math.round(resolvedSize * dpr);
    canvas.style.width = `${resolvedSize}px`;
    canvas.style.height = `${resolvedSize}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    let raf: number | null = null;
    let last = performance.now();
    let lastRender = last;
    let tAcc = Math.random() * 10;
    let level = 0.12;
    const minFrameMs =
      typeof navigator !== 'undefined' &&
      ((navigator.hardwareConcurrency || 4) <= 4 || /android/i.test(navigator.userAgent))
        ? 32
        : 16;

    const frame = (now: number) => {
      if (now - lastRender < minFrameMs) {
        raf = requestAnimationFrame(frame);
        return;
      }
      lastRender = now;
      const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
      last = now;
      const st = stateRef.current;

      const baseSpeed = speedRef.current === 'slow' ? 0.65 : speedRef.current === 'fast' ? 1.6 : 1;
      const stateSpeed = st === 'thinking' ? 2.2 : st === 'speaking' ? 1.4 : st === 'listening' ? 1.15 : st === 'error' ? 1.2 : 1;
      tAcc += dt * baseSpeed * stateSpeed;

      let target = 0.12 + 0.05 * Math.sin(tAcc * 1.2);
      if (st === 'listening') target = 0.25 + micRef.current * 0.75;
      else if (st === 'speaking') target = 0.45 + 0.35 * Math.abs(Math.sin(tAcc * 3.1) * Math.sin(tAcc * 1.7 + 1));
      else if (st === 'thinking') target = 0.35 + 0.25 * Math.sin(tAcc * 4);
      else if (st === 'error') target = 0.3;
      level += (target - level) * 0.12;

      const glow = glowRef.current === 'soft' ? 0.7 : glowRef.current === 'intense' ? 1.35 : 1;

      drawSmartOrb(styleRef.current, ctx, resolvedSize, {
        t: tAcc,
        level: Math.max(0, Math.min(1, level)),
        glow,
        state: st,
        pal: getOrbPalette(colorRef.current, st === 'error')
      });
      raf = requestAnimationFrame(frame);
    };

    const start = () => {
      if (raf !== null) return;
      last = performance.now();
      raf = requestAnimationFrame(frame);
    };
    const stop = () => {
      if (raf !== null) cancelAnimationFrame(raf);
      raf = null;
    };
    const onVis = () => (document.hidden ? stop() : start());

    document.addEventListener('visibilitychange', onVis);
    if (!document.hidden) start();
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [resolvedSize]);

  return (
    <button
      type="button"
      aria-label="Zuzu Voice Orb"
      className="relative flex-shrink-0 flex items-center justify-center cursor-pointer select-none touch-manipulation bg-transparent border-0 p-0 focus:outline-none"
      onClick={onClick}
      style={{
        width: resolvedSize,
        height: resolvedSize,
        minWidth: resolvedSize,
        minHeight: resolvedSize,
        maxWidth: resolvedSize,
        maxHeight: resolvedSize
      }}
    >
      <canvas ref={canvasRef} className="block pointer-events-none" style={{ width: resolvedSize, height: resolvedSize }} />
    </button>
  );
};

export default SmartOrb;
