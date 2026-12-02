const { chromium } = require('playwright');
(async () => {
  const base = process.env.BASE;
  const b = await chromium.launch();
  const p = await (await b.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  p.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 2500)); });
  p.on('pageerror', (e) => console.log('ERR', String(e).slice(0, 300)));
  await p.goto(base + '/login'); await p.fill('#password', 'local-test-pw'); await p.click('button[type=submit]'); await p.waitForURL(base + '/', { timeout: 120000 });
  await p.goto(base + '/insights', { timeout: 120000 }); await p.waitForLoadState('networkidle'); await p.waitForTimeout(2000);
  await b.close();
})();
