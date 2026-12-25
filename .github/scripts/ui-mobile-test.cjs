#!/usr/bin/env node
/*
 * Optional local browser regression test for the mobile PWA UI.
 *
 * Usage:
 *   BUPTIME_TEST_URL=http://127.0.0.1:8080 \
 *   BUPTIME_TEST_PASSWORD=test-password \
 *   PLAYWRIGHT_MODULE=playwright \
 *   node .github/scripts/ui-mobile-test.cjs
 *
 * Requires a running buptime server built from this checkout and a Playwright
 * installation (for example PLAYWRIGHT_MODULE=/path/to/node_modules/playwright).
 */
'use strict';

const base = process.env.BUPTIME_TEST_URL || process.argv[2] || 'http://127.0.0.1:8080';
const password = process.env.BUPTIME_TEST_PASSWORD || process.argv[3] || 'ui-mobile-test-pass';
const playwrightPath = process.env.PLAYWRIGHT_MODULE || 'playwright';

let chromium;
try {
  ({ chromium } = require(playwrightPath));
} catch (err) {
  console.error('Playwright is required for the UI regression test.');
  console.error('Set PLAYWRIGHT_MODULE to a playwright package or install it (npm i -D playwright).');
  console.error(String(err && err.message ? err.message : err));
  process.exit(2);
}

function assert(cond, message) {
  if (!cond) throw new Error(message || 'assertion failed');
}

async function apiCall(page, method, path, body) {
  return page.evaluate(async ({ method, path, body }) => {
    const opts = { method, credentials: 'same-origin', headers: {} };
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    const res = await fetch(path, opts);
    const text = await res.text();
    let data = null;
    if (text) { try { data = JSON.parse(text); } catch (_) { data = null; } }
    return { status: res.status, data };
  }, { method, path, body });
}

(async () => {
  const stamp = Date.now().toString(36);
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));
  const createdIds = [];

  try {
    // Deep links survive the login screen and reload.
    await page.goto(base + '/settings');
    await page.waitForSelector('#auth-form');
    await page.fill('#auth-password', password);
    await page.click('#auth-form button[type=submit]');
    await page.waitForSelector('h1:has-text("Settings")');
    assert(page.url().endsWith('/settings'), 'deep link should survive login: ' + page.url());

    // Seed two ordinary monitors for the group picker.
    const monitorSpecs = [
      { name: 'UI Alpha ' + stamp, kind: 'http', target: base + '/api/health', interval_sec: 60, timeout_ms: 5000 },
      { name: 'UI Beta ' + stamp, kind: 'http', target: base + '/api/health', interval_sec: 60, timeout_ms: 5000 },
    ];
    for (const spec of monitorSpecs) {
      const res = await apiCall(page, 'POST', '/api/monitors', spec);
      assert(res.status === 201 && res.data && res.data.monitor, 'seed monitor failed: ' + JSON.stringify(res));
      createdIds.push(res.data.monitor.id);
    }

    // URL-driven add modal + mobile sheet + back/forward/cancel behavior.
    await page.goto(base + '/monitors');
    await page.waitForSelector('.monitor-card');
    assert(page.url().endsWith('/monitors'), 'monitors path');
    await page.click('#add-monitor-btn');
    await page.waitForSelector('#monitor-form');
    assert(page.url().endsWith('/monitors/new'), 'add monitor should push /monitors/new');
    await page.waitForFunction(() => document.querySelector('.modal').getAnimations().every(a => a.playState !== 'running'));
    const sheet = await page.evaluate(() => {
      const overlay = document.querySelector('.modal-overlay');
      const modal = document.querySelector('.modal');
      const dialog = modal;
      return {
        bottomGap: Math.abs(overlay.getBoundingClientRect().bottom - modal.getBoundingClientRect().bottom),
        radius: getComputedStyle(modal).borderTopLeftRadius,
        bodyPosition: getComputedStyle(document.body).position,
        rootOverflow: getComputedStyle(document.documentElement).overflow,
        dialogRole: dialog.getAttribute('role'),
        modalOpen: document.documentElement.classList.contains('modal-open'),
      };
    });
    assert(sheet.bottomGap < 2, 'mobile modal should be a bottom sheet');
    assert(sheet.bodyPosition === 'fixed' && sheet.rootOverflow === 'hidden' && sheet.modalOpen, 'modal should lock body scroll');
    assert(sheet.dialogRole === 'dialog', 'modal should expose dialog role');

    await page.goBack();
    await page.waitForFunction(() => location.pathname === '/monitors' && !document.querySelector('.modal'));
    await page.goForward();
    await page.waitForSelector('#monitor-form');
    assert(page.url().endsWith('/monitors/new'), 'forward should reopen /monitors/new');

    // Configure a group with the touch-friendly picker.
    await page.selectOption('#mf-kind', 'group');
    const form = await page.evaluate(() => {
      const row = document.querySelector('.picker-row');
      const cs = row ? getComputedStyle(row) : null;
      return {
        targetDisplay: getComputedStyle(document.querySelector('#mf-target-wrap')).display,
        targetRequired: document.querySelector('#mf-target').required,
        groupDisplay: getComputedStyle(document.querySelector('#mf-group-wrap')).display,
        rows: document.querySelectorAll('.picker-row').length,
        rowMinHeight: cs ? parseFloat(cs.minHeight) : 0,
        rowUserSelect: cs ? cs.userSelect : '',
        rowTouchAction: cs ? cs.touchAction : '',
      };
    });
    assert(form.targetDisplay === 'none' && !form.targetRequired, 'group form should hide target');
    assert(form.groupDisplay !== 'none', 'group picker should be visible');
    assert(form.rows >= 2, 'group picker should list existing monitors');
    assert(form.rowMinHeight >= 48, 'group picker rows should be touch friendly');
    assert(form.rowUserSelect === 'none' && form.rowTouchAction === 'manipulation', 'group picker rows should not trigger text selection');

    const groupName = 'UI Group ' + stamp;
    await page.fill('#mf-name', groupName);
    await page.locator('.picker-row', { hasText: 'UI Alpha ' + stamp }).click();
    assert(await page.locator('.mf-member:checked').count() === 1, 'tapping a picker row should select it');
    await page.click('#monitor-form button[type=submit]');
    await page.waitForFunction(() => location.pathname === '/monitors' && !document.querySelector('.modal'));
    await page.waitForSelector('.monitor-card:has-text("' + groupName + '")');
    const cardText = await page.locator('.monitor-card', { hasText: groupName }).innerText();
    assert(cardText.includes('GROUP') && cardText.includes('Group · 1 monitor'), 'group card should show badge and member count');

    // Group detail: members list, navigation, notifications options, edit deep link.
    await page.locator('.monitor-card', { hasText: groupName }).locator('.mon-name').click();
    await page.waitForSelector('h1:has-text("' + groupName + '")');
    const groupUrl = page.url();
    const detail = await page.evaluate(() => ({
      members: Array.from(document.querySelectorAll('.group-member-row')).map((a) => a.getAttribute('href')),
      hasNotifications: Array.from(document.querySelectorAll('h2')).some((h) => h.textContent.includes('Notifications for this monitor')),
      hasCheckNow: !!document.querySelector('#md-check'),
      badge: document.querySelector('.kind-badge') && document.querySelector('.kind-badge').textContent,
    }));
    assert(detail.members.length === 1 && /\/monitors\/\d+$/.test(detail.members[0]), 'group detail should link members');
    assert(detail.hasNotifications, 'group detail should keep notification options');
    assert(!detail.hasCheckNow, 'group detail should not show Check now');
    assert(detail.badge === 'GROUP', 'group detail should show GROUP badge');

    await page.click('.group-member-row');
    await page.waitForSelector('h1:has-text("UI Alpha ' + stamp + '")');
    await page.goBack();
    await page.waitForSelector('h1:has-text("' + groupName + '")');

    // Detail range is URL state and survives reload.
    await page.click('[data-range="7d"]');
    await page.waitForFunction(() => location.search.includes('range=7d'));
    await page.reload();
    await page.waitForSelector('[data-range="7d"].active');

    await page.click('#md-edit');
    await page.waitForSelector('#monitor-form');
    assert(/\/monitors\/\d+\/edit$/.test(page.url()), 'group edit should use a URL');
    const editBefore = await page.evaluate(() => ({
      kind: document.querySelector('#mf-kind').value,
      checked: Array.from(document.querySelectorAll('.picker-row')).filter((r) => r.querySelector('.mf-member').checked).map((r) => r.querySelector('.name').textContent),
      names: Array.from(document.querySelectorAll('.picker-row')).map((r) => r.querySelector('.name').textContent),
    }));
    assert(editBefore.kind === 'group', 'edit form should preserve group kind');
    assert(editBefore.checked.length === 1 && editBefore.checked[0] === 'UI Alpha ' + stamp, 'edit form should preselect members');
    assert(!editBefore.names.includes(groupName), 'group should not list itself as a member');
    await page.locator('.picker-row', { hasText: 'UI Beta ' + stamp }).click();
    await page.click('#monitor-form button[type=submit]');
    await page.waitForFunction(() => !document.querySelector('.modal'));
    await page.waitForFunction(() => document.querySelectorAll('.group-member-row').length === 2);

    // Reloading a modal deep link reconstructs detail + modal from the URL.
    await page.goto(groupUrl + '/edit');
    await page.waitForSelector('#monitor-form');
    assert(await page.locator('.mf-member:checked').count() === 2, 'edit deep link should restore selected members');
    await page.click('#mf-cancel');
    await page.waitForFunction(() => !document.querySelector('.modal'));
    await page.waitForSelector('h1:has-text("' + groupName + '")');

    // Selection and touch target policies.
    const styles = await page.evaluate(() => {
      const pick = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const cs = getComputedStyle(el);
        return { userSelect: cs.userSelect, touchAction: cs.touchAction, minHeight: el.getBoundingClientRect().height };
      };
      return {
        pill: pick('.pill'),
        badge: pick('.kind-badge'),
        btn: pick('#md-edit'),
        monName: pick('.mon-name, h1'),
      };
    });
    assert(styles.pill && styles.pill.userSelect === 'none', 'status pill should not be selectable');
    assert(styles.badge && styles.badge.userSelect === 'none', 'kind badge should not be selectable');
    assert(styles.btn && styles.btn.userSelect === 'none' && styles.btn.minHeight >= 40, 'buttons should be non-selectable and tappable');
    assert(!styles.monName || styles.monName.userSelect !== 'none', 'monitor names should remain selectable');

    // Async save race: a slow response from a dismissed editor must not close
    // or navigate a newly opened editor or discard its draft.
    await page.goto(base + '/monitors');
    await page.waitForSelector('.monitor-card');
    let slowSeenResolve;
    let slowDoneResolve;
    const slowSeen = new Promise((resolve) => { slowSeenResolve = resolve; });
    const slowDone = new Promise((resolve) => { slowDoneResolve = resolve; });
    const slowName = 'UI Slow Race ' + stamp;
    const slowHandler = async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      slowSeenResolve();
      await new Promise((resolve) => setTimeout(resolve, 900));
      await route.continue();
      slowDoneResolve();
    };
    await page.route('**/api/monitors', slowHandler);
    await page.click('#add-monitor-btn');
    await page.waitForSelector('#monitor-form');
    await page.fill('#mf-name', slowName);
    await page.fill('#mf-target', base + '/api/health');
    await page.click('#monitor-form button[type=submit]');
    await slowSeen;
    assert(await page.locator('#monitor-form button[type=submit]').isDisabled(), 'submit should be locked while saving');
    await page.goBack();
    await page.waitForFunction(() => location.pathname === '/monitors' && !document.querySelector('.modal'));
    await page.locator('.monitor-card').first().locator('[data-action="menu"]').click();
    await page.locator('.mon-overflow-menu [data-action="edit"]').click();
    await page.waitForSelector('#monitor-form');
    await page.fill('#mf-name', 'Keep my draft ' + stamp);
    const draftEditUrl = page.url();
    await slowDone;
    await page.waitForTimeout(300);
    assert(page.url() === draftEditUrl, 'late monitor save should not navigate new editor');
    assert(await page.locator('#monitor-form').count() === 1, 'late monitor save should not close new editor');
    assert((await page.inputValue('#mf-name')) === 'Keep my draft ' + stamp, 'new monitor editor draft should be preserved');
    await page.click('#mf-cancel');
    await page.waitForFunction(() => !document.querySelector('.modal'));
    await page.unroute('**/api/monitors', slowHandler);

    // Rapid double submit should only send one create request.
    let doubleCount = 0;
    const doubleName = 'UI Double ' + stamp;
    const doubleHandler = async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      doubleCount += 1;
      await new Promise((resolve) => setTimeout(resolve, 450));
      await route.continue();
    };
    await page.route('**/api/monitors', doubleHandler);
    await page.click('#add-monitor-btn');
    await page.waitForSelector('#monitor-form');
    await page.fill('#mf-name', doubleName);
    await page.fill('#mf-target', base + '/api/health');
    await page.evaluate(() => {
      const form = document.querySelector('#monitor-form');
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    const busy = await page.evaluate(() => {
      const btn = document.querySelector('#monitor-form button[type=submit]');
      return { disabled: btn.disabled, text: btn.textContent, busy: btn.getAttribute('aria-busy') };
    });
    assert(busy.disabled && busy.busy === 'true' && busy.text === 'Saving…', 'in-flight submit should be locked and labelled');
    await page.waitForFunction(() => !document.querySelector('.modal'));
    await page.waitForTimeout(150);
    assert(doubleCount === 1, 'rapid double submit should issue one request, got ' + doubleCount);
    await page.unroute('**/api/monitors', doubleHandler);

    // Mobile request-header rows: add, edit, remove, responsive layout and API persistence.
    const headerName = 'UI Headers ' + stamp;
    await page.click('#add-monitor-btn');
    await page.waitForSelector('#monitor-form');
    await page.fill('#mf-name', headerName);
    await page.fill('#mf-target', base + '/api/health');
    assert(await page.locator('#mf-headers .header-row').count() === 0, 'new HTTP monitor should start with no header rows');
    await page.click('#mf-add-header');
    await page.click('#mf-add-header');
    assert(await page.locator('#mf-headers .header-row').count() === 2, 'Add header should append rows');
    let headerRows = page.locator('#mf-headers .header-row');
    await headerRows.nth(0).locator('.mf-header-name').fill('Host');
    await headerRows.nth(0).locator('.mf-header-value').fill('virtual.example.test');
    await headerRows.nth(1).locator('.mf-header-name').fill('X-Api-Key');
    await headerRows.nth(1).locator('.mf-header-value').fill('ui-secret-' + stamp);
    const headerLayout = await page.evaluate(() => {
      const row = document.querySelector('#mf-headers .header-row');
      const value = row.querySelector('.mf-header-value');
      const remove = row.querySelector('.mf-header-remove');
      const rr = row.getBoundingClientRect();
      const vr = value.getBoundingClientRect();
      const br = remove.getBoundingClientRect();
      const cs = getComputedStyle(row);
      return {
        display: cs.display,
        rowRight: rr.right,
        rowWidth: rr.width,
        valueWidth: vr.width,
        removeHeight: br.height,
        valueRow: getComputedStyle(value).gridRowStart,
        viewport: window.innerWidth,
      };
    });
    assert(headerLayout.display === 'grid', 'header rows should use a grid layout');
    assert(headerLayout.rowRight <= headerLayout.viewport + 1 && headerLayout.rowWidth > 0, 'header rows should fit the mobile viewport');
    assert(headerLayout.valueWidth > 150, 'header value input should remain usable on mobile');
    assert(headerLayout.removeHeight >= 40, 'header remove button should be touch friendly');
    assert(headerLayout.valueRow === '2', 'mobile header value should stack onto the second row');
    await headerRows.nth(1).locator('.mf-header-remove').click();
    assert(await page.locator('#mf-headers .header-row').count() === 1, 'Remove header should delete the row');
    await page.click('#mf-add-header');
    headerRows = page.locator('#mf-headers .header-row');
    await headerRows.nth(1).locator('.mf-header-name').fill('X-Api-Key');
    await headerRows.nth(1).locator('.mf-header-value').fill('ui-secret-' + stamp);
    await page.click('#monitor-form button[type=submit]');
    await page.waitForFunction(() => location.pathname === '/monitors' && !document.querySelector('.modal'));
    const headerList = await apiCall(page, 'GET', '/api/monitors');
    const createdHeaderMon = ((headerList.data && headerList.data.monitors) || []).find((m) => m.name === headerName);
    assert(createdHeaderMon, 'header monitor should be created');
    assert(JSON.stringify(createdHeaderMon.headers) === JSON.stringify([
      { name: 'Host', value: 'virtual.example.test' },
      { name: 'X-Api-Key', value: 'ui-secret-' + stamp },
    ]), 'created monitor headers should persist in order: ' + JSON.stringify(createdHeaderMon.headers));

    await page.goto(base + '/monitors/' + createdHeaderMon.id + '/edit');
    await page.waitForSelector('#monitor-form');
    assert(await page.locator('#mf-headers .header-row').count() === 2, 'edit form should render saved header rows');
    headerRows = page.locator('#mf-headers .header-row');
    assert((await headerRows.nth(0).locator('.mf-header-name').inputValue()) === 'Host', 'edit form should restore Host header name');
    assert((await headerRows.nth(0).locator('.mf-header-value').inputValue()) === 'virtual.example.test', 'edit form should restore Host header value');
    assert((await headerRows.nth(1).locator('.mf-header-name').inputValue()) === 'X-Api-Key', 'edit form should restore secret header name');
    await headerRows.nth(0).locator('.mf-header-value').fill('virtual2.example.test');
    await headerRows.nth(1).locator('.mf-header-remove').click();
    assert(await page.locator('#mf-headers .header-row').count() === 1, 'edit remove should delete the saved header row');
    await page.click('#mf-add-header');
    headerRows = page.locator('#mf-headers .header-row');
    await headerRows.nth(1).locator('.mf-header-name').fill('X-Edited');
    await headerRows.nth(1).locator('.mf-header-value').fill('yes');
    await page.click('#monitor-form button[type=submit]');
    await page.waitForFunction(() => !document.querySelector('.modal'));
    const headerDetail = await apiCall(page, 'GET', '/api/monitors/' + createdHeaderMon.id);
    assert(JSON.stringify(headerDetail.data.monitor.headers) === JSON.stringify([
      { name: 'Host', value: 'virtual2.example.test' },
      { name: 'X-Edited', value: 'yes' },
    ]), 'edited monitor headers should persist changes: ' + JSON.stringify(headerDetail.data.monitor.headers));
    await page.goto(base + '/monitors');
    await page.waitForSelector('#add-monitor-btn');

    // Failed save keeps the editor and draft, re-enables submit, and retries.
    let retryAttempts = 0;
    const retryName = 'UI Retry ' + stamp;
    const retryHandler = async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      retryAttempts += 1;
      if (retryAttempts === 1) {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'simulated save failure' }),
        });
      } else {
        await new Promise((resolve) => setTimeout(resolve, 150));
        await route.continue();
      }
    };
    await page.route('**/api/monitors', retryHandler);
    await page.click('#add-monitor-btn');
    await page.waitForSelector('#monitor-form');
    await page.fill('#mf-name', retryName);
    await page.fill('#mf-target', base + '/api/health');
    await page.click('#monitor-form button[type=submit]');
    await page.waitForSelector('.toast.err');
    assert((await page.locator('.toast.err').last().innerText()).includes('simulated save failure'), 'save failure should surface an error');
    assert(await page.locator('#monitor-form').count() === 1, 'failed save should keep the modal open');
    assert((await page.inputValue('#mf-name')) === retryName, 'failed save should preserve input');
    const retryBtn = page.locator('#monitor-form button[type=submit]');
    assert(!(await retryBtn.isDisabled()), 'failed save should re-enable submit');
    assert((await retryBtn.innerText()) === 'Create monitor', 'failed save should restore submit label');
    await retryBtn.click();
    await page.waitForFunction(() => !document.querySelector('.modal'));
    assert(retryAttempts === 2, 'retry should send a second request');
    await page.unroute('**/api/monitors', retryHandler);

    // Same stale-response guard applies to the notification channel editor.
    await page.click('a.navlink:has-text("Notifications")');
    await page.waitForSelector('#add-channel-btn');
    let chanSeenResolve;
    let chanDoneResolve;
    const chanSeen = new Promise((resolve) => { chanSeenResolve = resolve; });
    const chanDone = new Promise((resolve) => { chanDoneResolve = resolve; });
    const chanHandler = async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      chanSeenResolve();
      await new Promise((resolve) => setTimeout(resolve, 800));
      await route.continue();
      chanDoneResolve();
    };
    await page.route('**/api/notifications', chanHandler);
    await page.click('#add-channel-btn');
    await page.waitForSelector('#channel-form');
    await page.fill('#cf-name', 'UI Slow Channel ' + stamp);
    await page.fill('#cf-topic', 'ui-test-' + stamp);
    await page.click('#channel-form button[type=submit]');
    await chanSeen;
    await page.goBack();
    await page.waitForFunction(() => location.pathname === '/notifications' && !document.querySelector('.modal'));
    await page.click('#add-channel-btn');
    await page.waitForSelector('#channel-form');
    await page.fill('#cf-name', 'Keep channel draft ' + stamp);
    await chanDone;
    await page.waitForTimeout(300);
    assert(await page.locator('#channel-form').count() === 1, 'late channel save should not close new editor');
    assert((await page.inputValue('#cf-name')) === 'Keep channel draft ' + stamp, 'new channel editor draft should be preserved');
    await page.click('#cf-cancel');
    await page.waitForFunction(() => !document.querySelector('.modal'));
    await page.unroute('**/api/notifications', chanHandler);

    // Notifications and status pages modals are URL-driven too.
    await page.click('#add-channel-btn');
    await page.waitForSelector('#channel-form');
    assert(page.url().endsWith('/notifications/new'), 'notification modal URL');
    await page.click('#cf-cancel');
    await page.waitForFunction(() => location.pathname === '/notifications' && !document.querySelector('.modal'));

    await page.click('a.navlink:has-text("Status pages")');
    await page.waitForSelector('#add-page-btn');
    await page.click('#add-page-btn');
    await page.waitForSelector('#page-form');
    assert(page.url().endsWith('/status-pages/new'), 'status page modal URL');
    await page.goBack();
    await page.waitForFunction(() => location.pathname === '/status-pages' && !document.querySelector('.modal'));

    // Status page editor also recovers from a failed save and retries cleanly.
    let pageAttempts = 0;
    const pageHandler = async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      pageAttempts += 1;
      if (pageAttempts === 1) {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'simulated page failure' }),
        });
      } else {
        await route.continue();
      }
    };
    await page.route('**/api/status-pages', pageHandler);
    await page.click('#add-page-btn');
    await page.waitForSelector('#page-form');
    await page.fill('#pf-title', 'UI Retry Page ' + stamp);
    await page.fill('#pf-slug', 'ui-retry-' + stamp);
    await page.click('#page-form button[type=submit]');
    await page.waitForSelector('.toast.err:has-text("simulated page failure")');
    assert(await page.locator('#page-form').count() === 1, 'failed status page save should keep editor open');
    assert((await page.inputValue('#pf-title')) === 'UI Retry Page ' + stamp, 'failed status page save should preserve input');
    const pageBtn = page.locator('#page-form button[type=submit]');
    assert(!(await pageBtn.isDisabled()), 'failed status page save should re-enable submit');
    assert((await pageBtn.innerText()) === 'Create page', 'failed status page save should restore submit label');
    await pageBtn.click();
    await page.waitForFunction(() => !document.querySelector('.modal'));
    assert(pageAttempts === 2, 'status page retry should send a second request');
    await page.unroute('**/api/status-pages', pageHandler);

    // Legacy hash bookmarks migrate to path URLs.
    await page.goto(base + '/#/settings');
    await page.waitForSelector('h1:has-text("Settings")');
    assert(!page.url().includes('#'), 'legacy hash should migrate to a path URL');

    // Service worker cache is versioned and contains the complete shell.
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForTimeout(300);
    const sw = await page.evaluate(async () => {
      const keys = await caches.keys();
      const cache = await caches.open('buptime-shell-v13');
      const paths = (await cache.keys()).map((r) => new URL(r.url).pathname);
      return { keys, paths, controller: !!navigator.serviceWorker.controller };
    });
    assert(sw.keys.includes('buptime-shell-v13'), 'expected service worker cache v13');
    for (const path of ['/index.html', '/styles.css', '/app.js', '/manifest.webmanifest', '/icons/icon-maskable-512.png']) {
      assert(sw.paths.includes(path), 'shell cache missing ' + path);
    }

    assert(pageErrors.length === 0, 'page errors: ' + pageErrors.join('; '));
    console.log('UI mobile regression checks passed.');
  } finally {
    // Clean up monitors and channels created by this run (including background
    // saves whose editor was dismissed before the response arrived).
    try {
      if (page.url().startsWith(base)) {
        const list = await apiCall(page, 'GET', '/api/monitors');
        const monitors = ((list.data && list.data.monitors) || []).filter((m) => String(m.name).includes(stamp));
        monitors.sort((a, b) => (a.kind === 'group' ? -1 : 0) - (b.kind === 'group' ? -1 : 0));
        for (const m of monitors) {
          await apiCall(page, 'DELETE', '/api/monitors/' + m.id);
        }
        const channels = await apiCall(page, 'GET', '/api/notifications');
        const chans = ((channels.data && channels.data.channels) || []).filter((c) => String(c.name).includes(stamp));
        for (const c of chans) {
          await apiCall(page, 'DELETE', '/api/notifications/' + c.id);
        }
        const pages = await apiCall(page, 'GET', '/api/status-pages');
        const matchedPages = ((pages.data && pages.data.status_pages) || []).filter((p) => String(p.title).includes(stamp));
        for (const p of matchedPages) {
          await apiCall(page, 'DELETE', '/api/status-pages/' + p.id);
        }
      }
    } catch (_) {}
    await browser.close();
  }
})().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
