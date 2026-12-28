"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => undefined;

/**
 * False during SSR / first paint, true once hydrated. Used to keep
 * auth submit disabled until React owns the form, so a native
 * pre-hydration submission can never leak credentials into the URL.
 */
export function useMounted(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}
