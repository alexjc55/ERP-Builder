---
name: Personal column widths
description: Table column widths are a per-user server preference, not browser-only state; rules for scopes, migration and VPS rollout.
---

Column widths of resizable tables are saved per user on the server (one scope key per table, e.g. records/related/notes), with a per-user browser copy only as an instant first paint and offline fallback.

**Why:** the user reported that browser-only widths were lost on another computer/browser or after clearing browser data, so employees kept re-adjusting columns (requested 2026-12-01).

**How to apply:** any new resizable table must use the shared server-backed widths hook with its own scope key, never a fresh localStorage key. Old browser-only keys are uploaded once when the server has nothing for that scope. Guests keep widths locally (read-only sessions). Dev `db push` was blocked by unrelated pending drift, so the table was created by plain SQL; the VPS gets the same idempotent SQL file before the PM2 restart.
