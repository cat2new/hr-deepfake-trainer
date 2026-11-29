'use strict';
// Сквозные и security-проверки в браузере (Playwright, Chromium). Запуск: npm test
// Страница открывается прямо из папки (file://), как у пользователя после «Download ZIP».
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const D = require('../cases.js');

const PAGE = pathToFileURL(path.join(__dirname, '..', 'index.html')).href;
const byId = Object.fromEntries(D.cases.map((c) => [c.id, c]));
let browser;

test.before(async () => { browser = await chromium.launch(); });
test.after(async () => { await browser.close(); });

/** Открыть страницу и собрать ошибки, внешние запросы и нарушения CSP. */
async function open(opts = {}) {
  const context = await browser.newContext(opts.context || {});
  const page = await context.newPage();
  const log = { errors: [], external: [], csp: [] };
  page.on('pageerror', (e) => log.errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') log.errors.push(m.text());
    if (/Content Security Policy/i.test(m.text())) log.csp.push(m.text());
  });
  page.on('request', (r) => { if (!r.url().startsWith('file:') && !r.url().startsWith('data:')) log.external.push(r.url()); });
  if (opts.init) await page.addInitScript(opts.init);
  await page.goto(PAGE + (opts.query || '?seed=7'));
  return { context, page, log };
}

/** Ответить на текущий звонок: mode = 'safe' | 'wrong'. */
async function answer(page, mode) {
  const id = await page.evaluate(() => { const s = window.__signal.state; return s[s.phase][s.i]; });
  const c = byId[id];
  const signal = mode === 'safe' ? c.signal : (c.signal === 0 ? 1 : 0);
  const action = c.actions.findIndex((a) => (mode === 'safe' ? a.kind === 'safe' : a.kind !== 'safe'));
  await page.check(`input[name=signal][value="${signal}"]`);
  await page.check(`input[name=action][value="${action}"]`);
  await page.click('#quiz button[type=submit]');
  return c;
}

async function runThrough(page, beforeMode, afterMode) {
  await page.click('#start');
  for (let i = 0; i < 4; i++) { await answer(page, beforeMode); await page.click('#next'); }
  await page.waitForSelector('#go');
  await page.click('#go');
  for (let i = 0; i < 4; i++) { await answer(page, afterMode); await page.click('#next'); }
  await page.waitForSelector('.metrics');
}

test('полное прохождение: старт → «до» → шпаргалка → «после» → итог, без ошибок JS', async () => {
  const { page, log, context } = await open();
  await runThrough(page, 'wrong', 'safe');
  const nums = await page.$$eval('.metric .nums', (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
  assert.deepEqual(nums, ['0%→100%', '0%→100%']);
  assert.match(await page.textContent('.errs'), /Пропуск/);
  assert.deepEqual(log.errors, []);
  await context.close();
});

test('в тесте «до» разбор не показывается, в тесте «после» показывается', async () => {
  const { page, context } = await open();
  await page.click('#start');
  await answer(page, 'wrong');
  assert.match(await page.textContent('#feedback'), /Ответ сохранён/);
  assert.equal(await page.locator('.note.bad').count(), 0);
  for (let i = 0; i < 3; i++) { await page.click('#next'); await answer(page, 'safe'); }
  await page.click('#next');
  await page.click('#go');
  await answer(page, 'wrong');
  assert.equal(await page.locator('#feedback .note.bad').count(), 2);
  await context.close();
});

test('кнопка ответа неактивна, пока не выбраны оба ответа; двойная отправка не дублирует ответ', async () => {
  const { page, context } = await open();
  await page.click('#start');
  const btn = page.locator('#quiz button[type=submit]');
  assert.equal(await btn.isDisabled(), true);
  await page.check('input[name=signal][value="0"]');
  assert.equal(await btn.isDisabled(), true);
  await page.check('input[name=action][value="0"]');
  assert.equal(await btn.isDisabled(), false);
  await page.evaluate(() => { const f = document.getElementById('quiz'); f.requestSubmit(); try { f.requestSubmit(); } catch (e) { /* форма уже заменена */ } });
  assert.equal(await page.evaluate(() => window.__signal.state.answers.before.length), 1);
  await context.close();
});

test('security: страница не делает ни одного внешнего запроса и не нарушает CSP', async () => {
  const { page, log, context } = await open();
  await runThrough(page, 'safe', 'safe');
  assert.deepEqual(log.external, []);
  assert.deepEqual(log.csp, []);
  await context.close();
});

test('security: на странице нет полей для ввода персональных данных', async () => {
  const { page, context } = await open();
  await page.click('#start');
  const inputs = await page.$$eval('input, textarea, select', (els) => els.map((e) => e.type || e.tagName));
  assert.ok(inputs.every((t) => t === 'radio'), `найдены поля: ${inputs}`);
  await context.close();
});

test('security: в localStorage сохраняются только дата и проценты', async () => {
  const { page, context } = await open();
  await runThrough(page, 'safe', 'wrong');
  const raw = await page.evaluate(() => localStorage.getItem('signal.history.v1'));
  const list = JSON.parse(raw);
  assert.equal(list.length, 1);
  assert.deepEqual(Object.keys(list[0]).sort(), ['after', 'before', 'date']);
  assert.deepEqual(Object.keys(list[0].before).sort(), ['actionPct', 'signalPct']);
  await page.click('#again');
  assert.match(await page.textContent('.hist'), /100% → 0%/);
  await context.close();
});

test('устойчивость: запрещённое хранилище (приватный режим) не ломает тренажёр', async () => {
  const { page, log, context } = await open({
    init: () => { Object.defineProperty(window, 'localStorage', { get() { throw new Error('SecurityError'); } }); }
  });
  await runThrough(page, 'safe', 'safe');
  assert.match(await page.textContent('.results'), /недоступна/);
  assert.deepEqual(log.errors, []);
  await context.close();
});

test('устойчивость: испорченная история в хранилище игнорируется', async () => {
  const { page, log, context } = await open({ init: () => { localStorage.setItem('signal.history.v1', '{"oops":'); } });
  assert.match(await page.textContent('#app'), /Пока пусто/);
  assert.deepEqual(log.errors, []);
  await context.close();
});

test('все видео и обложки на месте и открываются', async () => {
  const { page, context } = await open();
  for (const c of D.cases) {
    const ok = await page.evaluate(async (m) => {
      const v = document.createElement('video');
      v.muted = true;
      v.src = `media/${m}.webm`;
      return new Promise((res) => { v.onloadedmetadata = () => res(v.duration > 5); v.onerror = () => res(false); });
    }, c.media);
    assert.equal(ok, true, `видео ${c.media}.webm`);
  }
  await context.close();
});

test('доступность: у видео есть текстовая версия, звонок можно пройти с клавиатуры', async () => {
  const { page, context } = await open();
  await page.focus('#start');
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('details summary', { hasText: 'Текстовая версия' }).count(), 1);
  await page.focus('input[name=signal]');
  await page.keyboard.press('Space');
  await page.focus('input[name=action]');
  await page.keyboard.press('Space');
  await page.keyboard.press('Tab'); // переходим к кнопке
  await page.keyboard.press('Enter');
  assert.match(await page.textContent('#feedback'), /Ответ сохранён/);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'feedback');
  await context.close();
});

test('мобильная ширина 375 px: нет горизонтальной прокрутки', async () => {
  const { page, context } = await open({ context: { viewport: { width: 375, height: 812 }, isMobile: true } });
  for (const step of ['start', 'case']) {
    if (step === 'case') await page.click('#start');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 0, `${step}: горизонтальный сдвиг ${overflow}px`);
  }
  await context.close();
});
