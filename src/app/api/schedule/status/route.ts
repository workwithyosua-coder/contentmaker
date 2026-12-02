import type { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { getOwner } from "@/lib/queries";
import { STALE_HOURS } from "@/lib/scheduler";
import type { SlotStatus } from "@/lib/slotPolling";

// GET /api/schedule/status?ids=<uuid>,<uuid>: the Schedule page's poll while a slot is running (src/lib/slotPolling.ts).
// Status only, from episode_queue alone: id, status, updated_at, the progress fields and the first 200 characters of
// the error; no script, no hand-off, no episode join. Behind the login like every page.

const MAX_IDS = 60;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export async function GET(request: NextRequest) {
  const owner = await getOwner();
  if (!owner) return Response.json({ error: "Not signed in." }, { status: 401 });
  const ids = [...new Set((request.nextUrl.searchParams.get("ids") ?? "").split(",").map((s) => s.trim().toLowerCase()))].filter((s) => UUID.test(s)).slice(0, MAX_IDS);
  if (!ids.length) return Response.json({ slots: [] }, { headers: { "Cache-Control": "no-store" } });
  const sql = db();
  // a worker that stopped reporting fails its slot here too, so a dead run never keeps the page polling
  await sql`
    UPDATE episode_queue SET status = 'failed', error_message = COALESCE(error_message, 'The worker stopped without reporting back. Retry the slot.'), updated_at = now()
    WHERE id = ANY(${ids}::uuid[]) AND user_id = ${owner.id} AND status IN ('scripting', 'voicing', 'rendering')
      AND updated_at < now() - make_interval(hours => ${STALE_HOURS})`;
  const rows = await sql<{ id: string; status: string; updated_at: Date; progress_percent: number | null; progress_stage: string | null; progress_detail: string | null; progress_updated_at: Date | null; error: string | null }[]>`
    SELECT id, status, updated_at, progress_percent, progress_stage, progress_detail, progress_updated_at, left(error_message, 200) AS error
    FROM episode_queue WHERE id = ANY(${ids}::uuid[]) AND user_id = ${owner.id}`;
  const slots: SlotStatus[] = rows.map((r) => ({
    id: r.id,
    status: r.status,
    updatedAt: r.updated_at.toISOString(),
    progressPercent: r.progress_percent,
    progressStage: r.progress_stage,
    progressDetail: r.progress_detail,
    progressUpdatedAt: r.progress_updated_at ? r.progress_updated_at.toISOString() : null,
    error: r.error,
  }));
  return Response.json({ slots }, { headers: { "Cache-Control": "no-store" } });
}
