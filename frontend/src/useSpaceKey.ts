import { useEffect, useRef } from "react";

/** Ejecuta `action` al presionar espacio, salvo que se esté escribiendo en un campo. */
export function useSpaceKey(action: () => void, enabled: boolean) {
  const ref = useRef(action);
  useEffect(() => {
    ref.current = action;
  }, [action]);

  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "Space" || e.repeat) return;
      const target = e.target as HTMLElement;
      if (target.closest("input, textarea, select, button")) return;
      e.preventDefault();
      ref.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled]);
}
