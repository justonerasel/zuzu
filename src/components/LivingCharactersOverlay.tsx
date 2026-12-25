import React, { useEffect, useRef } from 'react';
import { ActiveTab } from '../types';
import { getInitialDeviceContext, subscribeDeviceContext } from '../living-characters/deviceContext';
import { CompanionSceneController, mountCompanionScene } from '../living-characters/companionScene';
import { UiLandmark } from '../living-characters/types';

interface LivingCharactersOverlayProps {
  enabled: boolean;
  activeTab: ActiveTab;
}

function scanSafeUiLandmarks(rootEl: HTMLElement): UiLandmark[] {
  const rootRect = rootEl.getBoundingClientRect();
  const candidates = document.querySelectorAll('header button, nav button, main button');
  const results: UiLandmark[] = [];
  for (let i = 0; i < candidates.length && results.length < 18; i++) {
    const el = candidates[i] as HTMLElement;
    const rect = el.getBoundingClientRect();
    if (rect.width < 18 || rect.height < 18) continue;
    if (rect.bottom < rootRect.top + 60 || rect.top > rootRect.bottom - 65) continue;
    // Stand just beneath/beside the UI landmark so the companion never covers it
    const cx = rect.left + rect.width * 0.5 - rootRect.left;
    const cy = rootRect.bottom - Math.min(rootRect.bottom - 76, rect.bottom + 14);
    results.push({
      x: cx,
      y: cy,
      width: rect.width,
      height: rect.height,
      kind: el.closest('nav') ? 'nav' : el.closest('header') ? 'header' : 'button',
      label: el.getAttribute('title') || el.getAttribute('aria-label') || el.textContent?.trim() || 'UI'
    });
  }
  return results;
}

/**
 * Independent, non-blocking overlay mounting ONE razor-sharp, high-resolution
 * 3D intelligent companion across the full available screen.
 * Passively reacts to real app events (taps, tab switches, input focus, battery,
 * network, update checks) while never intercepting clicks or covering inputs.
 */
export const LivingCharactersOverlay: React.FC<LivingCharactersOverlayProps> = ({
  enabled,
  activeTab
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<CompanionSceneController | null>(null);
  const contextRef = useRef(getInitialDeviceContext());

  useEffect(() => {
    const el = containerRef.current;
    if (!el || !enabled) {
      controllerRef.current?.dispose();
      controllerRef.current = null;
      return;
    }

    const controller = mountCompanionScene(el, {
      enabled: true,
      activeTab,
      context: contextRef.current,
      maxFps: 45
    });
    controllerRef.current = controller;
    if (!controller) return;

    const refreshLandmarks = () => {
      if (!containerRef.current || !controllerRef.current) return;
      controllerRef.current.setLandmarks(scanSafeUiLandmarks(containerRef.current));
    };
    refreshLandmarks();
    const landmarkTimer = window.setInterval(refreshLandmarks, 4500);

    const handleResize = () => {
      if (!containerRef.current || !controllerRef.current) return;
      controllerRef.current.resize(
        containerRef.current.clientWidth || window.innerWidth,
        containerRef.current.clientHeight || window.innerHeight
      );
      refreshLandmarks();
    };
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(handleResize) : null;
    observer?.observe(el);
    window.addEventListener('resize', handleResize);

    // Passive app event listeners (zero interference with existing clicks or typing!)
    const onPointerDown = (e: PointerEvent) => {
      if (!containerRef.current || !controllerRef.current) return;
      const r = containerRef.current.getBoundingClientRect();
      controllerRef.current.emitEvent({
        type: 'tap',
        x: e.clientX - r.left,
        y: r.bottom - e.clientY
      });
    };

    const onFocusIn = (e: FocusEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target || !containerRef.current || !controllerRef.current) return;
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') {
        const rootR = containerRef.current.getBoundingClientRect();
        const ir = target.getBoundingClientRect();
        controllerRef.current.setAvoidRect({
          left: ir.left - rootR.left,
          right: ir.right - rootR.left,
          bottom: rootR.bottom - ir.bottom,
          top: rootR.bottom - ir.top
        });
        controllerRef.current.emitEvent({ type: 'input_focus' });
      }
    };

    const onFocusOut = (e: FocusEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        controllerRef.current?.setAvoidRect(null);
        controllerRef.current?.emitEvent({ type: 'input_blur' });
      }
    };

    const onUpdateCheck = () => {
      controllerRef.current?.emitEvent({ type: 'app_update_check' });
    };

    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    window.addEventListener('zuzu-check-update', onUpdateCheck);

    const unsubscribeContext = subscribeDeviceContext((next) => {
      contextRef.current = next;
      controllerRef.current?.updateOptions({ context: next });
    });

    return () => {
      window.clearInterval(landmarkTimer);
      unsubscribeContext();
      observer?.disconnect();
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
      window.removeEventListener('zuzu-check-update', onUpdateCheck);
      controller.dispose();
      controllerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);

  useEffect(() => {
    controllerRef.current?.updateOptions({
      enabled,
      activeTab,
      context: contextRef.current
    });
    if (containerRef.current && controllerRef.current) {
      const timer = window.setTimeout(() => {
        if (containerRef.current && controllerRef.current) {
          controllerRef.current.setLandmarks(scanSafeUiLandmarks(containerRef.current));
        }
      }, 250);
      return () => window.clearTimeout(timer);
    }
  }, [enabled, activeTab]);

  if (!enabled) return null;

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className="pointer-events-none select-none absolute inset-0 z-20 overflow-hidden"
    />
  );
};

export default LivingCharactersOverlay;
