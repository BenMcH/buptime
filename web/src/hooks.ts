import { useCallback, useEffect, useRef, useState } from 'react';
import { isAbortError } from './api';
import { setMetaDescription } from './format';

export function useMeta(title: string, description?: string): void {
  useEffect(() => {
    document.title = title;
    if (description !== undefined) setMetaDescription(description);
  }, [title, description]);
}

export function usePolling(
  task: (signal: AbortSignal) => Promise<void>,
  intervalMs: number,
  options: { enabled?: boolean; immediate?: boolean; resetKey?: string } = {},
): () => void {
  const { enabled = true, immediate = true, resetKey = '' } = options;
  const taskRef = useRef(task);
  taskRef.current = task;
  const inFlightRef = useRef(false);
  const tokenRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  const run = useCallback(async (force = false) => {
    if (!enabled || inFlightRef.current) return;
    if (!force && document.visibilityState !== 'visible') return;
    if (!mountedRef.current) return;
    const token = ++tokenRef.current;
    const controller = new AbortController();
    controllerRef.current = controller;
    inFlightRef.current = true;
    try {
      await taskRef.current(controller.signal);
    } catch (err) {
      if (!isAbortError(err)) {
        // Tasks own their user-facing error handling; this is a last-resort guard.
      }
    } finally {
      if (tokenRef.current === token) {
        inFlightRef.current = false;
        controllerRef.current = null;
      }
    }
  }, [enabled]);

  useEffect(() => {
    mountedRef.current = true;
    if (!enabled) return () => { mountedRef.current = false; };
    if (immediate) void run(true);
    const timer = window.setInterval(() => { void run(false); }, intervalMs);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void run(false);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      mountedRef.current = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      tokenRef.current += 1;
      inFlightRef.current = false;
      controllerRef.current?.abort();
      controllerRef.current = null;
    };
  }, [enabled, immediate, intervalMs, resetKey, run]);

  return useCallback(() => { void run(true); }, [run]);
}

export function useLocalStorage<T>(key: string, fallback: T): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw == null ? fallback : (JSON.parse(raw) as T);
    } catch {
      return fallback;
    }
  });
  const save = useCallback((next: T) => {
    setValue(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // Ignore storage failures (private mode, quota).
    }
  }, [key]);
  return [value, save];
}
