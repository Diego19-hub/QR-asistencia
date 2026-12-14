"use client";

import { useEffect, useRef } from "react";

export const ATTENDANCE_REFRESH_INTERVAL_MS = 30_000;

export function useVisibleRefresh(refresh: () => void, enabled = true) {
  const refreshRef = useRef(refresh);
  useEffect(() => { refreshRef.current = refresh; }, [refresh]);
  useEffect(() => {
    if (!enabled) return;
    let lastRefreshAt = 0;
    const refreshWhenVisible = () => {
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now - lastRefreshAt < 1_000) return;
      lastRefreshAt = now;
      refreshRef.current();
    };
    const interval = window.setInterval(refreshWhenVisible, ATTENDANCE_REFRESH_INTERVAL_MS);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    window.addEventListener("focus", refreshWhenVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
      window.removeEventListener("focus", refreshWhenVisible);
    };
  }, [enabled]);
}
