import "server-only";
import { db } from "../db";
import { syncFacebookPage, syncInstagramAccount } from "./meta";
import { syncYouTubeChannel } from "./youtube";

// TikTok metrics are logged by hand on /insights (TikTok is hand-off only: no login, no API sync); a legacy TikTok
// account row is skipped.
const SYNCERS: Record<string, (id: string) => Promise<{ ok: boolean; videos?: number; error?: string }>> = {
  instagram: syncInstagramAccount,
  facebook: syncFacebookPage,
  youtube: syncYouTubeChannel,
};

/** Syncs one account (used right after the app publishes to it, so the new post shows on the dashboard). */
export async function syncAccount(id: string, platform: string) {
  const sync = SYNCERS[platform];
  return sync ? sync(id) : { ok: false, error: `No sync for ${platform}` };
}

/** Syncs every connected (non-demo) account. Used by the daily cron and the "Sync now" button. */
export async function syncAllAccounts(userId?: string) {
  const sql = db();
  const accounts = await sql<{ id: string; platform: string }[]>`
    SELECT id, platform FROM social_accounts
    WHERE is_active AND access_token_enc IS NOT NULL AND external_account_id NOT LIKE 'demo-%' AND platform <> 'tiktok'
      ${userId ? sql`AND user_id = ${userId}` : sql``}`;
  const results: Record<string, { ok: boolean; videos?: number; error?: string }> = {};
  for (const a of accounts) {
    const sync = SYNCERS[a.platform];
    if (sync) results[a.id] = await sync(a.id);
  }
  return results;
}
