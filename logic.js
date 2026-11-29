/* Сигнал: чистая логика тренажёра (без DOM). Работает в браузере (window.SignalLogic) и в Node (require). */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) { module.exports = api; }
  else { root.SignalLogic = api; }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var SIGNAL = { FAKE: 0, GLITCH: 1, UNKNOWN: 2 };
  var HISTORY_KEY = 'signal.history.v1';
  var HISTORY_MAX = 10;

  /** Детерминированный генератор случайных чисел (mulberry32): одинаковый seed даёт одинаковый порядок. */
  function rng(seed) {
    var a = (seed >>> 0) || 1;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** Перемешивание Фишера–Йетса, исходный массив не меняется. */
  function shuffle(list, random) {
    var a = list.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(random() * (i + 1));
      var tmp = a[i]; a[i] = a[j]; a[j] = tmp;
    }
    return a;
  }

  /**
   * Сессия «до/после»: из каждой пары сопоставимых кейсов один идёт в тест «до», другой — в тест «после».
   * Какой именно — решает случай (контрбалансировка сложности), порядок внутри теста тоже случайный.
   */
  function makeSession(pairs, random) {
    var before = [], after = [];
    pairs.forEach(function (pair) {
      if (pair.length !== 2) { throw new Error('Пара должна состоять из двух кейсов'); }
      var flip = random() < 0.5;
      before.push(flip ? pair[1] : pair[0]);
      after.push(flip ? pair[0] : pair[1]);
    });
    return { before: shuffle(before, random), after: shuffle(after, random) };
  }

  function correctActionIndex(item) {
    for (var i = 0; i < item.actions.length; i++) { if (item.actions[i].kind === 'safe') { return i; } }
    throw new Error('У кейса ' + item.id + ' нет безопасного действия');
  }

  /** Оценка одного ответа. answer = { signal: индекс, action: индекс в исходном списке item.actions }. */
  function scoreAnswer(item, answer) {
    var signalOk = answer.signal === item.signal;
    var actionKind = item.actions[answer.action] ? item.actions[answer.action].kind : 'none';
    var signalError = null;
    if (!signalOk) {
      if (answer.signal === SIGNAL.FAKE) { signalError = 'falseAlarm'; }       // увидел подмену там, где её нет
      else if (item.signal === SIGNAL.FAKE) { signalError = 'miss'; }          // пропустил подмену
      else { signalError = 'other'; }                                           // перепутал сбой и нехватку данных
    }
    return { id: item.id, signalOk: signalOk, actionOk: actionKind === 'safe', actionKind: actionKind, signalError: signalError };
  }

  function pct(part, total) { return total ? Math.round(part * 100 / total) : 0; }

  /** Итог по набору оценённых ответов. */
  function summarize(scored) {
    var s = { n: scored.length, signalOk: 0, actionOk: 0, falseAlarm: 0, miss: 0, overreact: 0, underreact: 0, unsafe: 0 };
    scored.forEach(function (r) {
      if (r.signalOk) { s.signalOk++; }
      if (r.actionOk) { s.actionOk++; }
      if (r.signalError === 'falseAlarm') { s.falseAlarm++; }
      if (r.signalError === 'miss') { s.miss++; }
      if (r.actionKind === 'overreact') { s.overreact++; }
      if (r.actionKind === 'underreact') { s.underreact++; }
      if (r.actionKind === 'unsafe') { s.unsafe++; }
    });
    s.signalPct = pct(s.signalOk, s.n);
    s.actionPct = pct(s.actionOk, s.n);
    return s;
  }

  function compare(before, after) {
    return {
      signal: after.signalPct - before.signalPct,
      action: after.actionPct - before.actionPct,
      errors: (after.n - after.actionOk) - (before.n - before.actionOk)
    };
  }

  /** История попыток в localStorage. Любая ошибка хранилища (приватный режим, запрет) не ломает тренажёр. */
  function loadHistory(storage) {
    try {
      var raw = storage && storage.getItem(HISTORY_KEY);
      var list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list.filter(validEntry) : [];
    } catch (e) { return []; }
  }

  function validEntry(e) {
    return e && typeof e.date === 'string' && e.before && e.after &&
      typeof e.before.signalPct === 'number' && typeof e.after.actionPct === 'number';
  }

  function saveAttempt(storage, entry) {
    var list = loadHistory(storage);
    // храним только даты и проценты — никаких имён и ответов по кейсам
    list.unshift({
      date: entry.date,
      before: { signalPct: entry.before.signalPct, actionPct: entry.before.actionPct },
      after: { signalPct: entry.after.signalPct, actionPct: entry.after.actionPct }
    });
    list = list.slice(0, HISTORY_MAX);
    try { storage.setItem(HISTORY_KEY, JSON.stringify(list)); return true; } catch (e) { return false; }
  }

  function clearHistory(storage) {
    try { storage.removeItem(HISTORY_KEY); return true; } catch (e) { return false; }
  }

  /** Проверка целостности набора кейсов (используется тестами и при старте). */
  function validateCases(cases, pairs, signalsCount) {
    var errors = [], ids = {};
    cases.forEach(function (c) {
      if (ids[c.id]) { errors.push('Повтор id ' + c.id); }
      ids[c.id] = c;
      if (!(c.signal >= 0 && c.signal < signalsCount)) { errors.push(c.id + ': неверный signal'); }
      var safe = c.actions.filter(function (a) { return a.kind === 'safe'; }).length;
      if (safe !== 1) { errors.push(c.id + ': безопасных действий ' + safe + ', нужно 1'); }
      ['title', 'context', 'transcript', 'evidence', 'why', 'media'].forEach(function (k) {
        if (!c[k]) { errors.push(c.id + ': пустое поле ' + k); }
      });
    });
    var used = {};
    pairs.forEach(function (p) {
      p.forEach(function (id) {
        if (!ids[id]) { errors.push('Пара ссылается на несуществующий кейс ' + id); }
        if (used[id]) { errors.push('Кейс ' + id + ' в двух парах'); }
        used[id] = true;
      });
      if (ids[p[0]] && ids[p[1]] && ids[p[0]].signal !== ids[p[1]].signal) {
        errors.push('Пара ' + p.join('/') + ': разные правильные наблюдения, тесты несопоставимы');
      }
    });
    return errors;
  }

  return {
    SIGNAL: SIGNAL, HISTORY_KEY: HISTORY_KEY, HISTORY_MAX: HISTORY_MAX,
    rng: rng, shuffle: shuffle, makeSession: makeSession, correctActionIndex: correctActionIndex,
    scoreAnswer: scoreAnswer, summarize: summarize, compare: compare, pct: pct,
    loadHistory: loadHistory, saveAttempt: saveAttempt, clearHistory: clearHistory, validateCases: validateCases
  };
}));
