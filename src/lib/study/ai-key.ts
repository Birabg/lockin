"use client";

import { useSyncExternalStore } from "react";

/*
 * Someone's own Anthropic key lives only in their browser. It goes to the server with each flashcard request,
 * which uses it for that one call and never stores or logs it.
 */

const STORAGE_KEY = "lockin:anthropic-key";
const listeners = new Set<() => void>();

export function readAiKey(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null; // storage blocked (private mode, strict settings)
  }
}

export function saveAiKey(key: string | null) {
  try {
    if (key) localStorage.setItem(STORAGE_KEY, key);
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // nothing to do: without storage the key can't be kept
  }
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => e.key === STORAGE_KEY && listener();
  window.addEventListener("storage", onStorage); // another tab saved or removed it
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** The saved key, or null. Null on the server and during hydration. */
export const useAiKey = () => useSyncExternalStore(subscribe, readAiKey, () => null);

/** "sk-ant-…x7Qd", so people can tell which key is saved without it being on screen. */
export const maskKey = (key: string) => `${key.slice(0, 7)}…${key.slice(-4)}`;
