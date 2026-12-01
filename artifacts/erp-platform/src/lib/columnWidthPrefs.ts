import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getListMyColumnWidthsQueryKey,
  saveMyColumnWidths,
  useListMyColumnWidths,
} from "@workspace/api-client-react";
import { useAuth } from "@/lib/auth";

/**
 * Personal table column widths stored on the server per user, so they follow
 * the user to any browser or computer.
 *
 * - All of the user's widths are fetched once per session (one small request)
 *   and kept in the query cache; the cache is cleared on login/logout.
 * - A per-user localStorage copy paints the last-known widths instantly before
 *   the server answer arrives and keeps working if the server is unreachable.
 * - Widths previously kept only in the browser (legacy keys) are uploaded once
 *   when the server has nothing for that table yet, so nobody loses a layout.
 * - Saves are debounced per table and only the latest state is sent.
 * Guest sessions are read-only on the server, so they keep widths locally.
 */
export type ColumnWidths = Record<string, number>;

const SAVE_DELAY_MS = 400;
const MIN_WIDTH = 20;
const MAX_WIDTH = 5000;

const pendingSaves = new Map<string, { timer: ReturnType<typeof setTimeout>; widths: ColumnWidths }>();

// A reload right after resizing must not drop the last change: send pending
// saves immediately when the page is being hidden or closed.
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => {
    for (const [scope, pending] of pendingSaves) {
      clearTimeout(pending.timer);
      void saveMyColumnWidths({ scopeKey: scope, widths: pending.widths }, { keepalive: true }).catch(() => undefined);
    }
    pendingSaves.clear();
  });
}

function cacheKey(userId: number | string, scopeKey: string) {
  return `erp:colw:${userId}:${scopeKey}`;
}

function readLocal(key: string | null): ColumnWidths | null {
  if (!key) return null;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? sanitize(parsed as ColumnWidths) : null;
  } catch {
    return null;
  }
}

function writeLocal(key: string, widths: ColumnWidths) {
  try {
    localStorage.setItem(key, JSON.stringify(widths));
  } catch {
    /* storage unavailable or full */
  }
}

function sanitize(widths: Record<string, unknown>): ColumnWidths {
  const out: ColumnWidths = {};
  for (const [key, value] of Object.entries(widths)) {
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    out[key] = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(value)));
  }
  return out;
}

export function useServerColumnWidths(
  scopeKey: string,
  legacyLocalKey?: string,
): {
  widths: ColumnWidths;
  /** Change widths on screen only (e.g. during a drag). */
  setWidths: Dispatch<SetStateAction<ColumnWidths>>;
  /** Save widths for this user (screen, local copy and server). */
  persist: (next: ColumnWidths) => void;
} {
  const { user, isGuest } = useAuth();
  const userId = user?.id;
  const queryClient = useQueryClient();
  const localKey = userId != null ? cacheKey(userId, scopeKey) : null;
  const serverEnabled = userId != null && !isGuest;
  const { data: serverMap, isSuccess } = useListMyColumnWidths({
    query: {
      queryKey: getListMyColumnWidthsQueryKey(),
      enabled: serverEnabled,
      staleTime: Infinity,
      gcTime: Infinity,
      refetchOnWindowFocus: false,
    },
  });

  const [widths, setWidths] = useState<ColumnWidths>(
    () => readLocal(localKey) ?? readLocal(legacyLocalKey ?? null) ?? {},
  );
  // Server data is applied once per table, so a late answer never overwrites a
  // change the user has already made on screen.
  const appliedRef = useRef<string | null>(null);
  const touchedRef = useRef(false);

  useEffect(() => {
    appliedRef.current = null;
    touchedRef.current = false;
    setWidths(readLocal(localKey) ?? readLocal(legacyLocalKey ?? null) ?? {});
  }, [localKey, legacyLocalKey]);

  const sendToServer = useCallback((scope: string, next: ColumnWidths) => {
    const prev = pendingSaves.get(scope);
    if (prev) clearTimeout(prev.timer);
    const timer = setTimeout(() => {
      pendingSaves.delete(scope);
      saveMyColumnWidths({ scopeKey: scope, widths: next }).catch((err: unknown) => {
        console.warn("Column widths were not saved on the server", err);
      });
    }, SAVE_DELAY_MS);
    pendingSaves.set(scope, { timer, widths: next });
  }, []);

  useEffect(() => {
    if (!serverEnabled || !isSuccess || !localKey) return;
    const marker = `${userId}:${scopeKey}`;
    if (appliedRef.current === marker) return;
    appliedRef.current = marker;
    const fromServer = serverMap?.[scopeKey];
    if (fromServer && Object.keys(fromServer).length > 0) {
      const clean = sanitize(fromServer);
      writeLocal(localKey, clean);
      if (!touchedRef.current) setWidths(clean);
      return;
    }
    // Nothing on the server yet: move the layout this browser remembers.
    const local = readLocal(localKey) ?? readLocal(legacyLocalKey ?? null);
    if (local && Object.keys(local).length > 0 && !touchedRef.current) {
      writeLocal(localKey, local);
      queryClient.setQueryData<Record<string, ColumnWidths>>(getListMyColumnWidthsQueryKey(), (old) => ({
        ...(old ?? {}),
        [scopeKey]: local,
      }));
      sendToServer(scopeKey, local);
    }
  }, [serverEnabled, isSuccess, serverMap, scopeKey, localKey, legacyLocalKey, userId, queryClient, sendToServer]);

  const persist = useCallback(
    (next: ColumnWidths) => {
      touchedRef.current = true;
      const clean = sanitize(next);
      setWidths(clean);
      if (localKey) writeLocal(localKey, clean);
      if (!serverEnabled) return;
      queryClient.setQueryData<Record<string, ColumnWidths>>(getListMyColumnWidthsQueryKey(), (old) => {
        const copy = { ...(old ?? {}) };
        if (Object.keys(clean).length === 0) delete copy[scopeKey];
        else copy[scopeKey] = clean;
        return copy;
      });
      sendToServer(scopeKey, clean);
    },
    [localKey, serverEnabled, queryClient, scopeKey, sendToServer],
  );

  const setWidthsOnScreen = useCallback<Dispatch<SetStateAction<ColumnWidths>>>((value) => {
    touchedRef.current = true;
    setWidths(value);
  }, []);

  return { widths, setWidths: setWidthsOnScreen, persist };
}
