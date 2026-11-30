import type { Request } from "express";
import type { JsonSink } from "../middlewares/permissions";
import { logger } from "../lib/logger";

/**
 * Runs the table's row-dependent reads (page values, page/entity relation
 * projections) for the rows a records query just returned, so the table needs
 * one round trip instead of two. Each projection calls the SAME handler as its
 * standalone endpoint with the same request identity, so authorization,
 * row scope and field visibility are unchanged. Failures are reported per
 * projection and never fail the records response itself.
 */
export interface RecordQueryProjectionRequest {
  pageValuesPageId?: number;
  pageRelatedPageId?: number;
  entityRelated?: { pageId?: number };
}

export interface RecordQueryProjectionResult {
  status: number;
  body?: unknown;
}

type ProjectionHandlers = {
  sendPageRecordValues: (
    req: Request,
    res: JsonSink,
    requestedRecordIds: readonly number[] | undefined,
    rawParams: unknown,
  ) => Promise<void>;
  sendPageRelatedValues: (req: Request, res: JsonSink, rawParams: unknown, rawBody: unknown) => Promise<void>;
  sendEntityRelatedValues: (req: Request, res: JsonSink, rawParams: unknown, rawBody: unknown) => Promise<void>;
};

async function capture(
  name: string,
  run: (sink: JsonSink) => Promise<void>,
): Promise<RecordQueryProjectionResult> {
  let status = 200;
  let body: unknown;
  let answered = false;
  const sink: JsonSink = {
    status(code: number) {
      status = code;
      return sink;
    },
    json(value: unknown) {
      body = value;
      answered = true;
      return sink;
    },
  };
  try {
    await run(sink);
  } catch (error) {
    logger.error({ err: error, projection: name }, "Records query projection failed");
    return { status: 500, body: { error: "Projection failed" } };
  }
  return answered ? { status, body } : { status: 500, body: { error: "Projection returned no response" } };
}

export async function runRecordQueryProjections(
  req: Request,
  entityId: number,
  recordIds: readonly number[],
  request: RecordQueryProjectionRequest,
  handlers: ProjectionHandlers,
): Promise<{
  pageValues?: RecordQueryProjectionResult;
  pageRelated?: RecordQueryProjectionResult;
  entityRelated?: RecordQueryProjectionResult;
}> {
  const ids = [...recordIds];
  const { pageValuesPageId, pageRelatedPageId, entityRelated } = request;
  const [pageValues, pageRelated, entityRelatedResult] = await Promise.all([
    pageValuesPageId == null
      ? undefined
      : capture("pageValues", (sink) =>
          handlers.sendPageRecordValues(req, sink, ids, { pageId: pageValuesPageId })),
    pageRelatedPageId == null
      ? undefined
      : capture("pageRelated", (sink) =>
          handlers.sendPageRelatedValues(req, sink, { pageId: pageRelatedPageId }, { recordIds: ids })),
    entityRelated == null
      ? undefined
      : capture("entityRelated", (sink) =>
          handlers.sendEntityRelatedValues(
            req,
            sink,
            { entityId },
            { recordIds: ids, ...(entityRelated.pageId == null ? {} : { pageId: entityRelated.pageId }) },
          )),
  ]);
  return {
    ...(pageValues ? { pageValues } : {}),
    ...(pageRelated ? { pageRelated } : {}),
    ...(entityRelatedResult ? { entityRelated: entityRelatedResult } : {}),
  };
}
