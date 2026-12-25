// Run against a local buptime server. All API data stays inside the test.
'use strict';
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  try {
    const page = await browser.newPage({ serviceWorkers: 'block', hasTouch: true, isMobile: true });
    const names = ['Blog', 'Egress (Google.com)', 'Scale Shade (Encrypted DNS)', 'Home Assistant', 'External', 'A'.repeat(100)];
    const monitors = names.map((name, i) => ({
      id: i+1, name, target: 'https://service.example.test/' + 'long-path/'.repeat(8),
      kind: 'https', enabled: true, last_status: 'up', interval_sec: 60,
      last_checked_at: Math.floor(Date.now()/1000), last_latency_ms: [56, 76, 4.2, 999, 60000, 1000][i],
      stats: {up_hours: 16777215, down_hours: 24, '24h': {samples: 300, uptime_pct: 99.48}, '7d': {samples: 1000, uptime_pct: 100}}
    }));
    await page.route('**/api/**', r => r.fulfill({json: r.request().url().includes('/auth/') ? {authenticated:true} : {monitors}}));
    await page.goto((process.env.BUPTIME_TEST_URL || 'http://127.0.0.1:8080') + '/monitors');
    await page.waitForSelector('.dash-list .monitor-card');
    for (const selecting of [false, true]) {
      if (selecting) await page.click('#dash-select-toggle');
      for (const width of [320, 350, 360, 375, 390, 402, 412, 421, 430, 480, 640, 768, 821, 1440]) {
        await page.setViewportSize({width, height: 900});
        const errors = await page.evaluate(() => {
          const issues = [];
          if (document.documentElement.scrollWidth > innerWidth) issues.push('page overflows');
          for (const card of document.querySelectorAll('.monitor-card')) {
            const bounds = card.getBoundingClientRect();
            const boxes = [...card.querySelectorAll('.metric .v, .metric .k, .mon-actions button, .mon-status .pill, .mon-signal svg, .dash-select-box input')]
              .map(el => ({rect: el.getBoundingClientRect(), text: el.textContent})).filter(b => b.rect.width);
            for (const [i, {rect:a, text}] of boxes.entries()) {
              if (a.right > bounds.right+1 || a.left < bounds.left-1 || a.right > innerWidth) issues.push(text+' overflows');
              for (const {rect:b, text:label} of boxes.slice(i+1)) {
                if (Math.min(a.right,b.right) > Math.max(a.left,b.left)+0.5 && Math.min(a.bottom,b.bottom) > Math.max(a.top,b.top)+0.5) issues.push(text+' overlaps '+label);
              }
            }
          }
          return issues;
        });
        if (!selecting && width === 412 && process.env.DASH_CAPTURE) await page.screenshot({path:process.env.DASH_CAPTURE});
        assert.deepEqual(errors, [], width + 'px: ' + errors.join(', '));
      }
    }
    for (let id = 7; id <= 60; id++) monitors.push({...monitors[0], id, name: 'Service ' + id});
    await page.reload();
    await page.click('#dash-select-toggle');
    await page.check('#dash-select-all');
    assert.equal(await page.innerText('.dash-bulk-count'), '50 selected');
    assert.equal(await page.locator('[data-action="select"]:checked').count(), 50);
    console.log('Dashboard layout and paginated selection checks passed');
  } finally { await browser.close(); }
})().catch(e => {console.error(e); process.exitCode = 1;});
