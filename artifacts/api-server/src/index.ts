import { startDriveScheduler } from "./lib/drive-scheduler";
import app from "./app";
import { logger } from "./lib/logger";
import { startSecurityRetention } from "./lib/security-retention";
import { migrateLegacyUploads, UPLOADS_ROOT } from "./lib/localStorage";
import { ensureAiAgentsModule } from "./routes/ai-agents";
import { ensureInboundIntegrationsModule, recoverInboundDeliveries } from "./routes/inbound-integrations";
import { activeRequestTracker } from "./app";
import { startMemoryDiagnostics } from "./lib/memory-diagnostics";
import { disposeCollaboration } from "./lib/collaboration";
import { createGracefulShutdown, type GracefulShutdownOwner } from "./lib/server-lifecycle";
import { resolveListenHost } from "./lib/listen-host";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);
const host = resolveListenHost(process.env["API_BIND_HOST"]);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

let httpServer: ReturnType<typeof app.listen> | undefined;
let shutdownOwner: GracefulShutdownOwner | undefined;

async function start(): Promise<void> {
  try {
    const movedFiles = await migrateLegacyUploads();
    logger.info({ uploadsRoot: UPLOADS_ROOT, movedFiles }, "Local uploads directory ready");
  } catch (err) {
    logger.error({ err, uploadsRoot: UPLOADS_ROOT }, "Failed to migrate legacy local uploads");
  }

  // Seed the system module row (idempotent); the server still starts if it fails.
  ensureAiAgentsModule().catch((err) => logger.error({ err }, "Failed to seed ai_agents module"));
  ensureInboundIntegrationsModule().catch((err) => logger.error({ err }, "Failed to seed inbound_integrations module"));
  // Durable delivery rows are reclaimed on startup and periodically; the
  // webhook handler only persists and returns 202.
  recoverInboundDeliveries().catch((err) => logger.error({ err }, "Failed to recover inbound deliveries"));
  const recoveryTimer = setInterval(() => void recoverInboundDeliveries().catch((err) => logger.error({ err }, "Failed to poll inbound deliveries")), 15_000);
  recoveryTimer.unref();
  const stopSecurityRetention = startSecurityRetention();
  const stopDriveScheduler = startDriveScheduler();

  httpServer = app.listen({ port, host }, (err) => {
    if (err) {
      logger.error({ err }, "Error listening on port");
      process.exit(1);
    }

    logger.info({ port, address: httpServer?.address() }, "Server listening");
    const stopMemoryDiagnostics = startMemoryDiagnostics({
      logger,
      getActiveRequests: () => activeRequestTracker.getActiveRequests(),
    });
    shutdownOwner ??= createGracefulShutdown({
      server: httpServer!,
      stopMemoryDiagnostics,
      disposeCollaboration,
      disposeBackgroundWork: () => { clearInterval(recoveryTimer); stopSecurityRetention(); stopDriveScheduler(); },
      logger,
      exit: (code) => process.exit(code),
    });
    shutdownOwner.install();
  });
}

void start();
