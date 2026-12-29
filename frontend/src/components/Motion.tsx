import { t, locale } from '../i18n';
import { useEffect, useState, useSyncExternalStore } from 'react';

const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
function subscribe(change: () => void) {
  reduced.addEventListener('change', change);
  return () => reduced.removeEventListener('change', change);
}
export function useMotion() {
  return useSyncExternalStore(subscribe, () => !reduced.matches);
}

export function AnimatedValue({ value }: { value: number }) {
  const enabled = useMotion();
  const [display, setDisplay] = useState(enabled ? 0 : value);
  useEffect(() => {
    if (!enabled) {
      setDisplay(value);
      return;
    }
    const start = performance.now();
    let frame: number;
    const draw = (now: number) => {
      const t = Math.max(0, Math.min(1, (now - start) / 720));
      setDisplay(Math.round(value * (1 - Math.pow(1 - t, 4))));
      if (t < 1) frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [enabled, value]);
  return (
    <strong aria-label={value.toLocaleString(locale)}>
      <span aria-hidden="true">{display.toLocaleString(locale)}</span>
    </strong>
  );
}
