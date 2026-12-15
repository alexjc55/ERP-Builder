import { db, inboundDeliveriesTable as deliveries, inboundIntegrationsTable as integrations } from "@workspace/db";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";

// Keep the header and the actionable list in sync without removing audit history.
export function unresolvedInboundDelivery() {
  return and(
    eq(deliveries.status, "failed"),
    isNull(deliveries.attentionDismissedAt),
    sql`${deliveries.eventId} NOT LIKE 'dry-run:%'`,
    inArray(deliveries.integrationId, db.select({ id: integrations.id })
      .from(integrations).where(isNull(integrations.deletedAt))),
  );
}
