// TikTok is hand-off only: no TikTok login, token refresh, Content Posting API call or TikTok env lookup is left; a
// legacy TikTok account or queued TikTok post is ignored / parked; the TikTok captions, the hand-off (Download MP4,
// Copy caption, Copy pinned comment) on the episode and Schedule pages, and the manual metrics on /insights stay.
// Pure code. Run: npm run test:unit
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { API_PLATFORMS, PUBLISH_PLATFORMS, TIKTOK_HANDOFF_NOTE, defaultText, isApiPlatform } from "../../src/lib/publish/captions.ts";
import { manualCaptions } from "../../src/lib/publish/manualCaptions.ts";
import { ROOT, pathTo } from "./importGraph.mts";

const read = (f: string) => fs.readFileSync(path.join(ROOT, f), "utf8");
const exists = (f: string) => fs.existsSync(path.join(ROOT, f));
function sources(dirs: string[]): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
      const rel = path.join(d, e.name);
      if (e.isDirectory()) {
        if (!["node_modules", "out", ".remotion"].includes(e.name)) walk(rel);
      } else if (/\.(ts|tsx|mts|cjs|yml)$/.test(e.name)) out.push(rel);
    }
  };
  dirs.forEach(walk);
  return out;
}

test("no TikTok OAuth, token refresh, direct publishing or TikTok env lookup is left", () => {
  for (const gone of [
    "src/app/api/connect/tiktok/route.ts",
    "src/app/api/connect/tiktok/callback/route.ts",
    "src/lib/platforms/tiktok.ts",
    "src/lib/sync/tiktok.ts",
    "tests/e2e/tiktok-mock.cjs",
    "tests/e2e/tiktok-posting.cjs",
  ])
    assert.equal(exists(gone), false, gone);
  const hits = sources(["src", "video", "scripts", ".github"]).filter((f) =>
    /TIKTOK_CLIENT_KEY|TIKTOK_CLIENT_SECRET|TIKTOK_API_BASE|open\.tiktokapis\.com|tiktok\.com\/v2\/auth|\/v2\/post\/publish|creator_info|refreshTikTokToken|connect\/tiktok/.test(read(f)),
  );
  assert.deepEqual(hits, []);
  assert.doesNotMatch(read("src/proxy.ts"), /tiktok/i, "no TikTok verification file exemption either");
  assert.equal(fs.readdirSync(path.join(ROOT, "public")).filter((f) => /tiktok/i.test(f)).length, 0);
});

test("the API platforms are Instagram, YouTube and Facebook; TikTok still gets a caption (for the hand-off)", () => {
  assert.deepEqual(API_PLATFORMS, ["instagram", "youtube", "facebook"]);
  assert.equal(isApiPlatform("tiktok"), false);
  assert.ok(PUBLISH_PLATFORMS.includes("tiktok"), "a TikTok caption is still written");
  const c = manualCaptions({ title: "Mie Pedas Level 10", hook: "Mie pedas level 10 itu kemenangan, bukan siksaan!" });
  assert.match(defaultText("tiktok", c).text, /^Mie Pedas Level 10:/);
  assert.ok(c.tiktok.pinned_comment);
  // the adapters, the queue, the accounts list and the metrics sync know no TikTok
  const adapters = read("src/lib/publish/adapters.ts");
  assert.match(adapters, /export const ADAPTERS: Record<ApiPlatform, \(p: PublicationRow\) => Promise<Advance>> = \{\s*youtube,\s*instagram: waitOnMetaLimit\(instagram\),\s*facebook: waitOnMetaLimit\(facebook\),\s*\};/);
  assert.deepEqual(adapters.split("\n").filter((l) => /tiktok/i.test(l) && !/TikTok is hand-off only/.test(l)), [], "no TikTok code in the adapters");
  const engine = read("src/lib/publish/engine.ts");
  assert.match(engine, /for \(const platform of API_PLATFORMS\) \{/);
  assert.match(read("src/lib/publish/accounts.ts"), /AND platform IN \('youtube', 'instagram', 'facebook'\)/);
  assert.doesNotMatch(read("src/lib/sync/index.ts"), /tiktok:/);
  assert.match(read("src/lib/sync/index.ts"), /AND platform <> 'tiktok'/);
});

test("legacy rows never crash or post: a queued TikTok post is parked as a hand-off; a TikTok account is ignored", () => {
  const engine = read("src/lib/publish/engine.ts");
  const tick = engine.slice(engine.indexOf("export async function tick"), engine.indexOf("export async function drain"));
  const park = tick.indexOf("UPDATE episode_publications SET status = 'idle', error = ${TIKTOK_HANDOFF_NOTE}");
  assert.ok(park > 0 && park < tick.indexOf("FOR UPDATE SKIP LOCKED"), "parked before anything is claimed");
  assert.match(tick, /WHERE platform = 'tiktok' AND status IN \('queued', 'uploading', 'processing'\)/);
  assert.match(tick, /AND platform <> 'tiktok' AND run_after <= now\(\)/, "never claimed");
  assert.match(tick, /if \(!isApiPlatform\(r\.platform\)\) throw new Error\(TIKTOK_HANDOFF_NOTE\);/);
  assert.match(TIKTOK_HANDOFF_NOTE, /hand-off only/);
  // a legacy publish_settings.tiktok.enabled never queues TikTok: the queue loops over the API platforms only
  assert.doesNotMatch(engine, /PUBLISH_PLATFORMS/);
  // the episode page: a legacy TikTok publication is not an API post, nor a reason to show "Publishing"
  const page = read("src/app/create/[id]/page.tsx");
  assert.match(page, /publications=\{pubs\.flatMap\(\(p\) => \(isApiPlatform\(p\.platform\) \? \[\{ \.\.\.p, platform: p\.platform \}\] : \[\]\)\)/);
  assert.match(page, /pubs\.some\(\s*\(p\) => isApiPlatform\(p\.platform\) &&/);
  // the Accounts page: no TikTok login; a TikTok row that says hand-off only (no table or column is dropped)
  const accounts = read("src/app/accounts/page.tsx");
  assert.match(accounts, /const PLATFORMS = \["instagram", "facebook", "youtube"\] as const;/);
  assert.match(accounts, /data-tiktok-handoff-row/);
  assert.doesNotMatch(accounts, /Connect TikTok|tiktokConfigured|\/api\/connect\/tiktok/);
  const migrations = fs.readdirSync(path.join(ROOT, "db/migrations")).map((f) => read(`db/migrations/${f}`)).join("\n");
  assert.doesNotMatch(migrations, /DROP\s+(TABLE|COLUMN)[^;]*(social_accounts|episode_publications|episode_metrics)/i);
});

test("the publish panel never offers TikTok; the TikTok hand-off has Download MP4, Copy caption, Save caption, Copy pinned comment", () => {
  const panel = read("src/components/publish-panel.tsx");
  assert.match(panel, /type Platform = "youtube" \| "instagram" \| "facebook";/);
  assert.doesNotMatch(panel, /tiktok\.privacy|TikTokSettings|useTikTokChoices|creator_info|Music Usage Confirmation/);
  const h = read("src/components/tiktok-handoff.tsx");
  assert.match(h, /<a href=\{downloadUrl\} className="btn btn-secondary" data-tiktok-download>\s*Download MP4/);
  assert.match(h, /data-tiktok-copy-caption>\s*\{copy === "copied" \? "Copied" : "Copy caption"\}/);
  assert.match(h, /navigator\.clipboard\.writeText\(text\.trim\(\)\)/);
  assert.match(h, /\{saving \? "Saving\.\.\." : "Save caption"\}/);
  assert.match(h, /<CopyPinnedComment text=\{pinnedComment\} \/>/);
  assert.match(h, /maxLength=\{limit\}/);
  // the caption saves to publish_settings.tiktok with enabled false (never a post target)
  assert.match(read("src/app/create/publish-actions.ts"), /jsonb_set\(COALESCE\(publish_settings, '\{\}'::jsonb\), '\{tiktok\}', \$\{db\(\)\.json\(\{ enabled: false, text: t \} as never\)\}\)/);
  // the hand-off, its save and the posting path stay free of AI
  const AI = [/@anthropic-ai\//, /src\/lib\/gemini-(text|core)\.ts$/, /src\/lib\/publish\/gemini-captions\.ts$/];
  for (const entry of ["src/components/tiktok-handoff.tsx", "src/app/create/publish-actions.ts", "src/lib/publish/engine.ts"]) assert.equal(pathTo(entry, AI), null, entry);
});

test("TikTok stays a Schedule target (hand-off card with Download MP4, Copy caption, Copy pinned comment) and /insights keeps Log TikTok metrics", () => {
  assert.match(read("src/lib/scheduler.ts"), /tiktok_drafts/);
  const card = read("src/components/scheduler.tsx");
  assert.match(card, /data-pinned-comment>/);
  assert.match(card, /Copy pinned comment/);
  assert.match(card, /Copy caption/);
  assert.match(card, /Download MP4|Download video/);
  const lb = read("src/components/insights/leaderboard.tsx");
  assert.match(lb, /<details id="tiktok-metrics"[^>]*data-tiktok>\s*<summary[^>]*>Log TikTok metrics<\/summary>/);
  assert.match(read("src/lib/insights/server.ts"), /VALUES \(\$\{input\.episodeId\}, 'tiktok', /, "manual TikTok rows in episode_metrics");
});
