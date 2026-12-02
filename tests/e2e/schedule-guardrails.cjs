// Browser test of the Schedule page guardrails and the TikTok hand-off-only Accounts page, on a 390 px phone in the
// dark theme with reduced motion: the active topic direction notice with Clear direction, the overdue banner (Bump,
// Skip with its inline confirm), their Loading / Error states, keyboard (Tab, Enter, Escape) with visible focus,
// 44 px targets, no horizontal overflow, AA contrast, and zero status requests while nothing runs.
// Needs the app on PORT (default 3007) with APP_PASSWORD and DATABASE_URL (migrations 018 and 019 applied).
const fs = require('fs');
const path = require('path');
const postgres = require('postgres').default ?? require('postgres');
const { chromium } = require('playwright');

const base = `http://localhost:${process.env.PORT || 3007}`;
const OUT = process.env.OUT || path.join(__dirname, 'output');
fs.mkdirSync(OUT, { recursive: true });
const sql = postgres(process.env.DATABASE_URL, { onnotice: () => {} });

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
};
const lum = (c) => {
  const [r, g, b] = c.match(/\d+(\.\d+)?/g).slice(0, 3).map((v) => {
    const x = Number(v) / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, c) => (Math.max(lum(a), lum(c)) + 0.05) / (Math.min(lum(a), lum(c)) + 0.05);
const hours = (h) => new Date(Date.now() + h * 3600_000);
/** Waits until `loc` is the focused element (focus lands a frame late after autoFocus or requestAnimationFrame). */
async function waitFocused(loc, timeout = 5000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if ((await loc.count()) === 1 && (await loc.evaluate((el) => el === document.activeElement))) return true;
    await new Promise((res) => setTimeout(res, 25));
  }
  return false;
}

(async () => {
  const [u] = await sql`SELECT id FROM users ORDER BY created_at LIMIT 1`;
  await sql`DELETE FROM content_schedules WHERE user_id = ${u.id}`;
  const [sc] = await sql`
    INSERT INTO content_schedules (user_id, cadence, slots_per_day, slot_times, format_mix, topic_hint, auto_execute)
    VALUES (${u.id}, 'daily', 2, '{11:00,19:00}', '{comedy_debate,koran_kinetik}', 'mandi malam, air alkali, jus detox', false) RETURNING id`;
  const slot = async (topic, status, when) =>
    (await sql`INSERT INTO episode_queue (schedule_id, user_id, scheduled_for, slot_index, format, status, topic_seed, topic_source)
               VALUES (${sc.id}, ${u.id}, ${when}, 0, 'comedy_debate', ${status}, ${topic}, 'manual') RETURNING id`)[0].id;
  const late1 = await slot('Topik telat satu', 'queued', hours(-28));
  const late2 = await slot('Topik telat dua', 'queued', hours(-4));
  await slot('Topik besok', 'queued', hours(30));
  await slot('Sudah tayang', 'published', hours(-50));

  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: 'dark', reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  let statusPolls = 0;
  page.on('request', (r) => r.url().includes('/api/schedule/status') && statusPolls++);
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  const small = (sel) =>
    page.evaluate((s) => [...document.querySelectorAll(s)].filter((el) => el.offsetParent).map((el) => ({ t: el.textContent.trim().slice(0, 30), h: Math.round(el.getBoundingClientRect().height) })).filter((x) => x.h < 44), sel);
  const focusRing = () => page.evaluate(() => {
    const el = document.activeElement;
    const s = getComputedStyle(el);
    return { text: el.textContent.trim(), outline: `${s.outlineStyle} ${s.outlineWidth}`, cursor: s.cursor };
  });

  await page.goto(`${base}/login`);
  await page.fill('#password', process.env.APP_PASSWORD);
  await page.click('button[type=submit]');
  await page.waitForURL(`${base}/`);

  // ---------------------------------------------------------------- Accounts: TikTok is hand-off only
  await page.goto(`${base}/accounts`);
  check('accounts: no Connect TikTok button, no TikTok login link', (await page.getByRole('link', { name: /Connect TikTok/ }).count()) === 0 && (await page.locator('a[href*="/api/connect/tiktok"]').count()) === 0);
  const ttRow = page.locator('[data-tiktok-handoff-row]');
  check('accounts: a TikTok row says hand-off only and points to Insights', (await ttRow.innerText()).includes('Hand-off only, no login') && (await ttRow.locator('a[href="/insights#tiktok-metrics"]').count()) === 1);
  // Instagram, Facebook and YouTube keep their rows: a connect link, or "Waiting for setup" without their app keys
  await page.locator('main li', { hasText: 'Instagram' }).first().waitFor();
  const apiRows = await page.evaluate(() =>
    [...document.querySelectorAll('main li')]
      .filter((li) => !li.hasAttribute('data-tiktok-handoff-row'))
      .map((li) => ({ label: li.querySelector('span.inline-flex')?.textContent?.trim() ?? '', action: li.querySelector('a.btn')?.getAttribute('href') ?? (li.textContent.includes('Waiting for setup') ? 'waiting' : null) }))
      .filter((r) => /Instagram|Facebook|YouTube/.test(r.label)),
  );
  check('accounts: Instagram, Facebook and YouTube rows kept, each with Connect or "Waiting for setup"', apiRows.length === 3 && apiRows.every((r) => r.action === 'waiting' || /^\/api\/connect\/(meta|youtube)$/.test(r.action)), JSON.stringify(apiRows));
  check('accounts: no horizontal overflow', (await overflow()) <= 0, `${await overflow()} px`);
  check('accounts: tap targets ≥ 44 px', (await small('main a.btn, main button')).length === 0, JSON.stringify(await small('main a.btn, main button')));
  await ttRow.screenshot({ path: `${OUT}/guard-1-accounts-tiktok.png` });

  // ---------------------------------------------------------------- Schedule: topic direction notice
  await page.goto(`${base}/schedule`);
  const notice = page.locator('[data-topic-direction-notice]');
  await notice.waitFor();
  check('topic direction: the exact notice under the input', (await notice.locator('p').first().innerText()) === 'Custom topic direction is active and overrides the 8-pillar rotation.');
  const placed = await page.evaluate(() => {
    const ta = [...document.querySelectorAll('textarea')].find((t) => t.placeholder.startsWith('e.g. first-jobber'));
    const n = document.querySelector('[data-topic-direction-notice]');
    return ta && n ? Math.round(n.getBoundingClientRect().top - ta.getBoundingClientRect().bottom) : null;
  });
  check('topic direction: directly under the input', placed !== null && placed >= 0 && placed <= 16, `${placed} px below`);
  const colors = await notice.evaluate((el) => {
    const s = getComputedStyle(el);
    return { fg: getComputedStyle(el.querySelector('p')).color, bg: s.backgroundColor, border: s.borderTopColor };
  });
  check('topic direction: text contrast ≥ 4.5:1 (dark theme)', ratio(colors.fg, colors.bg) >= 4.5, `${ratio(colors.fg, colors.bg).toFixed(1)}:1`);
  const clear = notice.getByRole('button', { name: 'Clear direction' });
  check('topic direction: Clear direction is a native button, type=button, ≥ 44 px', (await clear.evaluate((el) => el.tagName === 'BUTTON' && el.type === 'button')) && (await clear.boundingBox()).height >= 44);
  await clear.focus();
  const ring = await focusRing();
  check('topic direction: keyboard focus ring and pointer cursor on Clear direction', ring.outline.startsWith('solid') && ring.cursor === 'pointer', JSON.stringify(ring));
  await notice.screenshot({ path: `${OUT}/guard-2-direction-notice.png` });
  // Error: the server action can't be reached
  await page.route('**/schedule', (route) => (route.request().method() === 'POST' ? route.abort() : route.continue()));
  await page.keyboard.press('Enter');
  await notice.locator('[role=alert]').waitFor();
  check('topic direction: Error state shown inline, nothing cleared', /wasn't cleared/.test(await notice.locator('[role=alert]').innerText()) && (await sql`SELECT topic_hint FROM content_schedules WHERE id = ${sc.id}`)[0].topic_hint !== null);
  await page.unroute('**/schedule');
  // Loading, then cleared (saved, not only the field)
  await page.route('**/schedule', async (route) => {
    if (route.request().method() === 'POST') await new Promise((r) => setTimeout(r, 1200));
    await route.continue();
  });
  await clear.click();
  await notice.getByRole('button', { name: 'Clearing...' }).waitFor({ timeout: 3000 });
  check('topic direction: Loading state (Clearing..., disabled)', await notice.getByRole('button', { name: 'Clearing...' }).isDisabled());
  await notice.waitFor({ state: 'detached', timeout: 15000 });
  await page.unroute('**/schedule');
  const [{ topic_hint }] = await sql`SELECT topic_hint FROM content_schedules WHERE id = ${sc.id}`;
  check('topic direction: cleared in the database, the field emptied, the notice gone', topic_hint === null && (await page.locator('textarea[placeholder^="e.g. first-jobber"]').inputValue()) === '');

  // ---------------------------------------------------------------- Schedule: overdue banner
  const banner = page.locator('[data-overdue]');
  await banner.waitFor();
  check('overdue: the count, above the queue', (await banner.innerText()).startsWith('2 queued slots are past their time.') && (await page.evaluate(() => {
    const bn = document.querySelector('[data-overdue]');
    const list = document.querySelector('ol[data-polling]');
    return Boolean(bn && list && bn.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING);
  })));
  const bump = banner.locator('[data-bump-overdue]');
  const skip = banner.locator('[data-skip-overdue]');
  check('overdue: two native type=button actions, ≥ 44 px, no second amber primary', (await bump.evaluate((el) => el.type)) === 'button' && (await skip.evaluate((el) => el.type)) === 'button' && (await bump.boundingBox()).height >= 44 && (await skip.boundingBox()).height >= 44 && (await page.locator('main .btn-primary').count()) === 1);
  const bc = await banner.evaluate((el) => ({ fg: getComputedStyle(el.querySelector('p')).color, bg: getComputedStyle(el).backgroundColor }));
  check('overdue: text contrast ≥ 4.5:1', ratio(bc.fg, bc.bg) >= 4.5, `${ratio(bc.fg, bc.bg).toFixed(1)}:1`);
  check('overdue: no horizontal overflow', (await overflow()) <= 0, `${await overflow()} px`);
  await banner.screenshot({ path: `${OUT}/guard-3-overdue.png` });
  // Skip: inline confirm; Escape backs out with focus on Skip again; nothing changes
  await skip.focus();
  await page.keyboard.press('Enter');
  const confirm = banner.locator('[data-confirm-skip]');
  await confirm.waitFor();
  // autoFocus lands a frame after the confirm mounts: wait for it (Escape is handled by the confirm group)
  const focusOnConfirm = await waitFocused(confirm);
  const active = await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 120));
  check('skip: inline confirm, focus on "Skip 2 slots"', focusOnConfirm && (await confirm.innerText()) === 'Skip 2 slots', active);
  await page.keyboard.press('Escape');
  await skip.waitFor();
  const back = await waitFocused(skip);
  check('skip: Escape backs out, focus returns to Skip overdue slots', back);
  check('skip: nothing skipped yet', (await sql`SELECT count(*)::int AS n FROM episode_queue WHERE schedule_id = ${sc.id} AND status = 'failed'`)[0].n === 0);
  // Bump: Loading, then moved (topics kept, published untouched)
  await page.route('**/schedule', async (route) => {
    if (route.request().method() === 'POST') await new Promise((r) => setTimeout(r, 1200));
    await route.continue();
  });
  await bump.click();
  await banner.getByRole('button', { name: 'Bumping...' }).waitFor({ timeout: 3000 });
  check('bump: Loading state (Bumping..., both buttons disabled)', (await banner.getByRole('button', { name: 'Bumping...' }).isDisabled()) && (await skip.isDisabled()));
  await page.getByText(/^Moved 2 overdue slots to the next free windows, topics kept\./).waitFor({ timeout: 15000 });
  await page.unroute('**/schedule');
  const moved = await sql`SELECT id, status, scheduled_for, topic_seed FROM episode_queue WHERE id IN (${late1}, ${late2}) ORDER BY scheduled_for`;
  check('bump: both moved into the future, queued, topics kept', moved.every((m) => m.status === 'queued' && m.scheduled_for > new Date()) && moved.map((m) => m.topic_seed).join('|') === 'Topik telat satu|Topik telat dua', JSON.stringify(moved.map((m) => [m.topic_seed, m.scheduled_for])));
  check('bump: the banner is gone', (await page.locator('[data-overdue]').count()) === 0);
  check('bump: published slot untouched', (await sql`SELECT count(*)::int AS n FROM episode_queue WHERE schedule_id = ${sc.id} AND status = 'published' AND topic_seed = 'Sudah tayang'`)[0].n === 1);

  // Skip for real: two new overdue slots, confirm, Skipped cards
  await slot('Topik telat tiga', 'queued', hours(-6));
  await slot('Topik telat empat', 'queued', hours(-9));
  await page.reload();
  await banner.waitFor();
  check('overdue: the new count after reload', (await banner.innerText()).startsWith('2 queued slots are past their time.'));
  // Error: the action can't be reached; nothing changes and the banner says so
  await page.route('**/schedule', (route) => (route.request().method() === 'POST' ? route.abort() : route.continue()));
  await bump.click();
  await banner.locator('[role=alert]').waitFor();
  check('overdue: Error state inline, nothing changed', /nothing was changed/.test(await banner.locator('[role=alert]').innerText()) && (await sql`SELECT count(*)::int AS n FROM episode_queue WHERE schedule_id = ${sc.id} AND status = 'queued' AND scheduled_for < now()`)[0].n === 2);
  await page.unroute('**/schedule');
  await skip.click();
  await confirm.click();
  await page.getByText(/^Skipped 2 overdue slots\./).waitFor({ timeout: 15000 });
  const skippedCards = await page.locator('ol[data-polling] li').filter({ hasText: 'Topik telat' }).allInnerTexts();
  const nSkipped = skippedCards.filter((t) => /Skipped/.test(t)).length;
  check('skip: the two cards show Skipped (not a red failure), and stay out of the tick', nSkipped === 2 && (await sql`SELECT count(*)::int AS n FROM episode_queue WHERE schedule_id = ${sc.id} AND status = 'failed' AND error_message LIKE 'Skipped:%'`)[0].n === 2, `${nSkipped} skipped cards`);
  check('schedule: no horizontal overflow after the actions', (await overflow()) <= 0);

  // ---------------------------------------------------------------- idle polling: no status request at all
  await page.reload();
  await page.locator('ol[data-polling]').waitFor();
  const p0 = statusPolls;
  await page.waitForTimeout(10_000);
  check('idle queue: polling off, zero status requests in 10 s', (await page.locator('ol[data-polling]').getAttribute('data-polling')) === 'off' && statusPolls === p0, `${statusPolls - p0} requests`);
  await page.screenshot({ path: `${OUT}/guard-4-schedule.png`, fullPage: true });

  console.log('page errors:', errors.length, errors.slice(0, 3));
  check('no page errors', errors.length === 0);
  await b.close();
  await sql`DELETE FROM content_schedules WHERE id = ${sc.id}`;
  await sql.end();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
})().catch(async (e) => {
  console.error('FAILED:', e.message);
  process.exit(1);
});
