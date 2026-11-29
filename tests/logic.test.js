'use strict';
// Функциональные тесты логики подсчёта (без браузера). Запуск: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../logic.js');
const D = require('../cases.js');

const byId = Object.fromEntries(D.cases.map((c) => [c.id, c]));
const safeAnswer = (c) => ({ id: c.id, signal: c.signal, action: L.correctActionIndex(c) });
const kindIndex = (c, kind) => c.actions.findIndex((a) => a.kind === kind);

class MemoryStorage {
  constructor() { this.m = new Map(); }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); }
  removeItem(k) { this.m.delete(k); }
}
class BrokenStorage { getItem() { throw new Error('denied'); } setItem() { throw new Error('denied'); } removeItem() { throw new Error('denied'); } }

test('набор кейсов целостный: 8 кейсов, 4 пары, у каждого ровно одно безопасное действие', () => {
  assert.equal(D.cases.length, 8);
  assert.equal(D.pairs.length, 4);
  assert.deepEqual(L.validateCases(D.cases, D.pairs, D.signals.length), []);
});

test('в парах одинаковые правильные наблюдения — тесты «до» и «после» сопоставимы', () => {
  for (const [a, b] of D.pairs) assert.equal(byId[a].signal, byId[b].signal, `${a}/${b}`);
});

test('не меньше трети кейсов — без подмены (учим не отказывать зря)', () => {
  const notFake = D.cases.filter((c) => c.signal !== L.SIGNAL.FAKE).length;
  assert.ok(notFake >= D.cases.length / 3, `кейсов без подмены: ${notFake}`);
});

test('validateCases ловит ошибки данных', () => {
  const broken = JSON.parse(JSON.stringify(D.cases));
  broken[0].actions.forEach((a) => { a.kind = 'overreact'; });
  broken[1].signal = 7;
  const errs = L.validateCases(broken, [['c1', 'c2'], ['c3', 'zz']], D.signals.length);
  assert.ok(errs.some((e) => e.includes('безопасных действий 0')));
  assert.ok(errs.some((e) => e.includes('неверный signal')));
  assert.ok(errs.some((e) => e.includes('несуществующий кейс zz')));
});

test('makeSession: в каждом тесте по одному кейсу из каждой пары, без повторов', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const s = L.makeSession(D.pairs, L.rng(seed));
    assert.equal(s.before.length, 4);
    assert.equal(s.after.length, 4);
    const all = [...s.before, ...s.after];
    assert.equal(new Set(all).size, 8, `seed ${seed}`);
    for (const pair of D.pairs) {
      assert.equal(pair.filter((id) => s.before.includes(id)).length, 1, `seed ${seed}`);
    }
  }
});

test('makeSession: распределение по парам контрбалансировано (оба варианта встречаются)', () => {
  let firstInBefore = 0;
  for (let seed = 1; seed <= 400; seed++) {
    if (L.makeSession(D.pairs, L.rng(seed)).before.includes('c1')) firstInBefore++;
  }
  assert.ok(firstInBefore > 120 && firstInBefore < 280, `c1 в тесте «до»: ${firstInBefore} из 400`);
});

test('rng детерминирован: одинаковый seed — одинаковая сессия', () => {
  assert.deepEqual(L.makeSession(D.pairs, L.rng(42)), L.makeSession(D.pairs, L.rng(42)));
});

test('shuffle не теряет элементы и не меняет исходный массив', () => {
  const src = [1, 2, 3, 4, 5];
  const out = L.shuffle(src, L.rng(5));
  assert.deepEqual([...out].sort(), [1, 2, 3, 4, 5]);
  assert.deepEqual(src, [1, 2, 3, 4, 5]);
});

test('scoreAnswer: верный ответ', () => {
  const c = byId.c4;
  assert.deepEqual(L.scoreAnswer(c, safeAnswer(c)), { id: 'c4', signalOk: true, actionOk: true, actionKind: 'safe', signalError: null });
});

test('scoreAnswer: ложная тревога и резкая реакция на честном сбое', () => {
  const c = byId.c5; // сбой связи
  const r = L.scoreAnswer(c, { signal: L.SIGNAL.FAKE, action: kindIndex(c, 'overreact') });
  assert.equal(r.signalError, 'falseAlarm');
  assert.equal(r.actionKind, 'overreact');
  assert.equal(r.actionOk, false);
});

test('scoreAnswer: пропуск подмены и допуск без проверки', () => {
  const c = byId.c7;
  const r = L.scoreAnswer(c, { signal: L.SIGNAL.GLITCH, action: kindIndex(c, 'underreact') });
  assert.equal(r.signalError, 'miss');
  assert.equal(r.actionKind, 'underreact');
});

test('scoreAnswer: несуществующий индекс действия не засчитывается', () => {
  const r = L.scoreAnswer(byId.c1, { signal: 0, action: 99 });
  assert.equal(r.actionOk, false);
  assert.equal(r.actionKind, 'none');
});

test('summarize и compare: проценты и разница до/после', () => {
  const before = ['c1', 'c2', 'c3', 'c7'].map((id) => {
    const c = byId[id];
    return L.scoreAnswer(c, id === 'c1' ? safeAnswer(c) : { signal: L.SIGNAL.FAKE, action: kindIndex(c, 'overreact') });
  });
  const after = ['c4', 'c5', 'c6', 'c8'].map((id) => L.scoreAnswer(byId[id], safeAnswer(byId[id])));
  const sb = L.summarize(before);
  const sa = L.summarize(after);
  assert.equal(sb.signalPct, 50); // c1 верно, c7 — подмена и ответ «подмена» тоже верен
  assert.equal(sb.actionPct, 25);
  assert.equal(sb.falseAlarm, 2); // c2 и c3
  assert.equal(sb.overreact, 3);
  assert.equal(sa.signalPct, 100);
  assert.equal(sa.actionPct, 100);
  assert.deepEqual(L.compare(sb, sa), { signal: 50, action: 75, errors: -3 });
});

test('summarize пустого набора не делит на ноль', () => {
  const s = L.summarize([]);
  assert.equal(s.signalPct, 0);
  assert.equal(s.actionPct, 0);
});

test('история: сохраняются только дата и проценты, не больше 10 записей', () => {
  const st = new MemoryStorage();
  for (let i = 0; i < 12; i++) {
    assert.equal(L.saveAttempt(st, { date: `d${i}`, before: { signalPct: i, actionPct: i, secret: 'x' }, after: { signalPct: 100, actionPct: 100 }, name: 'Иван' }), true);
  }
  const h = L.loadHistory(st);
  assert.equal(h.length, L.HISTORY_MAX);
  assert.equal(h[0].date, 'd11');
  const raw = st.getItem(L.HISTORY_KEY);
  assert.ok(!raw.includes('Иван') && !raw.includes('secret'), 'лишние поля не должны попадать в хранилище');
});

test('история: испорченные или чужие данные в хранилище не ломают загрузку', () => {
  const st = new MemoryStorage();
  st.setItem(L.HISTORY_KEY, '{не json');
  assert.deepEqual(L.loadHistory(st), []);
  st.setItem(L.HISTORY_KEY, JSON.stringify([{ date: 1 }, { date: 'ok', before: { signalPct: 1, actionPct: 1 }, after: { signalPct: 2, actionPct: 2 } }, '<script>']));
  assert.equal(L.loadHistory(st).length, 1);
});

test('история: недоступное хранилище (приватный режим) не вызывает исключений', () => {
  const st = new BrokenStorage();
  assert.deepEqual(L.loadHistory(st), []);
  assert.equal(L.saveAttempt(st, { date: 'x', before: { signalPct: 1, actionPct: 1 }, after: { signalPct: 1, actionPct: 1 } }), false);
  assert.equal(L.clearHistory(st), false);
  assert.deepEqual(L.loadHistory(null), []);
});
