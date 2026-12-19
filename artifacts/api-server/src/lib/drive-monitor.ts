import { db, googleDriveConnectionTable as connections, type DriveCheckSource, type DriveMonitorData, type GoogleDriveConnection, type GoogleDriveHealthState } from '@workspace/db';
import { eq } from 'drizzle-orm';
import { driveConnectionVersion } from './drive-disconnect';
import { logger } from './logger';
import type { DriveHealthReason } from './googleDrive';

const delays = [1, 5, 15, 60];
const DAY = 86400000;
export function dueAt(conn: GoogleDriveConnection): number | undefined {
  if (!conn.refreshTokenEnc || conn.healthState === 'reauth_required') return;
  return conn.monitor?.nextCheckAt ? Date.parse(conn.monitor.nextCheckAt)
    : (conn.healthLastCheckedAt?.getTime() ?? 0) + (conn.healthState === 'transient_error' ? 60000 : DAY);
}

export function nextMonitor(conn: GoogleDriveConnection, source: DriveCheckSource,
  state: GoogleDriveHealthState, reason: DriveHealthReason | null, now: Date): DriveMonitorData {
  const prev = conn.monitor ?? {};
  const at = now.toISOString();
  const history = [{ at, source, state, ...(reason ? { reason } : {}) }, ...(prev.history ?? [])].slice(0, 100);
  const monitor: DriveMonitorData = {history, connectedAt: source === 'connect' ? at : prev.connectedAt};
  if (state !== 'healthy') monitor.firstFailureAt = prev.firstFailureAt ?? at;
  if (state === 'reauth_required') return monitor;
  const step = prev.retryStep ?? 0;
  const priorDue = dueAt(conn);
  // Unrelated foreground traffic must not postpone scheduled probes or consume retries.
  if (state === 'transient_error') {
    if (conn.healthState === 'transient_error' && priorDue && source !== 'automatic') {
      monitor.retryStep = step;
      monitor.nextCheckAt = new Date(priorDue).toISOString();
    } else {
      monitor.retryStep = Math.min(step + 1, delays.length);
      monitor.nextCheckAt = new Date(now.getTime() + (step < delays.length ? delays[step]! * 60000 : DAY)).toISOString();
    }
  } else {
    const reset = source === 'automatic' || source === 'manual' || source === 'connect' || conn.healthState !== 'healthy';
    monitor.nextCheckAt = new Date(!reset && priorDue ? priorDue : now.getTime() + DAY).toISOString();
  }
  return monitor;
}

export async function recordDriveHealth(version: string, source: DriveCheckSource,
  state: GoogleDriveHealthState, reason: DriveHealthReason | null) {
  try {
    await db.transaction(async tx => {
      const [current] = await tx.select().from(connections).where(eq(connections.id, 1)).for('update');
      if (!current?.refreshTokenEnc || driveConnectionVersion(current) !== version) return;
      const now = new Date();
      const monitor = nextMonitor(current, source, state, reason, now);
      // An upload already in flight with a previous access token cannot prove renewal works.
      if (source === 'upload' && current.healthState === 'reauth_required') {
        await tx.update(connections).set({monitor: {...current.monitor, history: monitor.history}}).where(eq(connections.id, 1));
        return;
      }
      await tx.update(connections).set({monitor, healthState: state, healthReason: reason,
        healthLastCheckedAt: now, ...(state === 'healthy' ? {healthLastSuccessAt: now} : {})
      }).where(eq(connections.id, 1));
    });
  } catch {
    logger.warn('Could not persist Google Drive health check');
  }
}
