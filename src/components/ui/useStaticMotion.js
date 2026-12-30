import { useSyncExternalStore } from "react";

// Listen for preference changes while the ledger is open, including print preview.
const media = globalThis.matchMedia?.("print, (prefers-reduced-motion: reduce)");
export const isStatic = () => media?.matches ?? true;
const subscribe = (update) => {
  media?.addEventListener("change", update);
  return () => media?.removeEventListener("change", update);
};

export function useStaticMotion() {
  return useSyncExternalStore(subscribe, isStatic, isStatic);
}
