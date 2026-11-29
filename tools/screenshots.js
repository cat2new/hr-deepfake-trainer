'use strict';
// Скриншоты всех экранов для README и презентации. Запуск: node tools/screenshots.js
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const D = require('../cases.js');

const PAGE = pathToFileURL(path.join(__dirname, '..', 'index.html')).href + '?seed=11';
const OUT = path.join(__dirname, '..', 'demo');
const byId = Object.fromEntries(D.cases.map((c) => [c.id, c]));

async function answer(page, good) {
  const id = await page.evaluate(() => { const s = window.__signal.state; return s[s.phase][s.i]; });
  const c = byId[id];
  await page.check(`input[name=signal][value="${good ? c.signal : (c.signal === 0 ? 1 : 0)}"]`);
  await page.check(`input[name=action][value="${c.actions.findIndex((a) => (good ? a.kind === 'safe' : a.kind === 'overreact'))}"]`);
}

(async () => {
  const browser = await chromium.launch();
  for (const [suffix, viewport] of [['', { width: 1366, height: 900 }], ['-mobile', { width: 390, height: 844 }]]) {
    const page = await browser.newPage({ viewport, deviceScaleFactor: suffix ? 2 : 1 });
    await page.goto(PAGE);
    const shot = (name) => page.screenshot({ path: path.join(OUT, `signal-${name}${suffix}.png`), fullPage: true });
    await shot('1-start');
    await page.click('#start');
    // в тесте «до» отвечаем с ошибками в двух звонках, чтобы итог показывал рост
    for (let i = 0; i < 4; i++) {
      await answer(page, i % 2 === 0);
      if (i === 0) await shot('2-case-before');
      await page.click('#quiz button[type=submit]');
      if (i === 0) await shot('3-saved');
      await page.click('#next');
    }
    await shot('4-cheatsheet');
    await page.click('#go');
    for (let i = 0; i < 4; i++) {
      await answer(page, i !== 1);
      await page.click('#quiz button[type=submit]');
      if (i === 1) await shot('5-feedback-after');
      await page.click('#next');
    }
    await shot('6-result');
    await page.close();
  }
  await browser.close();
  console.log('готово: demo/signal-*.png');
})();
