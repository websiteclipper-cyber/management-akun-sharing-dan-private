import { useEffect, useState, useSyncExternalStore, type FocusEvent, type PointerEvent } from 'react';

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

function subscribeToMotionPreference(change: () => void) {
  const media = window.matchMedia(REDUCED_MOTION);
  media.addEventListener('change', change);
  return () => media.removeEventListener('change', change);
}

function prefersReducedMotion() {
  return window.matchMedia(REDUCED_MOTION).matches;
}

export function usePromoRotation(count: number, enabled = true) {
  const reducedMotion = useSyncExternalStore(subscribeToMotionPreference, prefersReducedMotion, () => false);
  const [index, setIndex] = useState(0);
  const [hovered, setHovered] = useState(false);
  const [paused, setPaused] = useState(false);
  const length = Math.max(1, count);
  const rotating = enabled && count > 1 && !reducedMotion && !paused && !hovered;

  useEffect(() => {
    if (!rotating) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) setIndex(current => (current + 1) % count);
    }, 3_000);
    return () => window.clearInterval(timer);
  }, [count, rotating]);

  return {
    position: index % length,
    rotating,
    paused,
    reducedMotion,
    move(direction: -1 | 1) {
      setIndex(current => (current % length + length + direction) % length);
    },
    togglePause: () => setPaused(value => !value),
    interactionProps: {
      onPointerEnter: (event: PointerEvent<HTMLElement>) => { if (event.pointerType === 'mouse') setHovered(true); },
      onPointerLeave: () => setHovered(false),
      onFocusCapture: (event: FocusEvent<HTMLElement>) => { if (event.target.matches(':focus-visible')) setPaused(true); },
    },
  };
}
