import { db, googleDriveConnectionTable } from '@workspace/db';
import { eq, sql } from 'drizzle-orm';
import { dueAt } from './drive-monitor';
import { checkDriveConnection, isGoogleDriveModuleEnabled } from './googleDrive';
import { logger } from './logger';

export async function pollDrive() {
  await db.transaction(async tx => {
    // A transaction-scoped election covers the probe and its health write, even across PM2 workers.
    const [lock] = (await tx.execute(sql`SELECT pg_try_advisory_xact_lock(737214, 1) AS acquired`)).rows;
    if (!lock?.acquired) return;
    const [conn] = await tx.select().from(googleDriveConnectionTable).where(eq(googleDriveConnectionTable.id, 1));
    if (!conn) return;
    const due = dueAt(conn);
    if (due == null || due > Date.now() || !await isGoogleDriveModuleEnabled(tx)) return;
    await checkDriveConnection(conn, 'automatic');
  });
}

export function startDriveScheduler() {
  let active = false;
  async function tick() {
    if (active) return;
    active = true;
    try { await pollDrive(); }
    catch { logger.warn('Google Drive background check failed'); }
    finally { active = false; }
  }
  const timer = setInterval(() => void tick(), 30000);
  timer.unref();
  return () => clearInterval(timer);
}
