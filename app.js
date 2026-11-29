/* Сигнал: экраны тренажёра. Сервер, регистрация и внешние запросы не нужны: всё работает из папки. */
(function () {
  'use strict';
  var L = window.SignalLogic;
  var D = window.SIGNAL_DATA;
  var byId = function (id) { return document.getElementById(id); };
  var CASES = {};
  D.cases.forEach(function (c) { CASES[c.id] = c; });

  var problems = L.validateCases(D.cases, D.pairs, D.signals.length);
  if (problems.length) { throw new Error('Ошибка в данных кейсов: ' + problems.join('; ')); }

  // ?seed=123 — повторяемый порядок (для тестов и записи демо); без параметра — случайный
  var seedParam = Number(new URLSearchParams(location.search).get('seed'));
  var seed = seedParam > 0 ? seedParam : Math.floor(Math.random() * 1e9) + 1;
  var random = L.rng(seed);
  var store = (function () { try { return window.localStorage; } catch (e) { return null; } }());

  var state;

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function newSession() {
    var s = L.makeSession(D.pairs, random);
    state = { phase: 'start', before: s.before, after: s.after, i: 0, answers: { before: [], after: [] }, order: {} };
    // порядок вариантов действия тоже перемешиваем, чтобы нельзя было запомнить «второй вариант»
    D.cases.forEach(function (c) { state.order[c.id] = L.shuffle(c.actions.map(function (_, k) { return k; }), random); });
  }

  var STEPS = [['before', 'Тест «до»'], ['cheat', 'Шпаргалка'], ['after', 'Тест «после»'], ['result', 'Итог']];
  function progress() {
    var cur = STEPS.findIndex(function (s) { return s[0] === state.phase; });
    byId('progress').innerHTML = state.phase === 'start' ? '' : STEPS.map(function (s, k) {
      var label = s[1];
      if ((s[0] === 'before' || s[0] === 'after') && s[0] === state.phase) {
        label += ' · ' + (state.i + 1) + ' из ' + state[s[0]].length;
      }
      return '<div class="step ' + (k <= cur ? 'on' : '') + '"' + (k === cur ? ' aria-current="step"' : '') + '>' +
        (k < cur ? '✓ ' : '') + esc(label) + '</div>';
    }).join('');
  }

  function heading(title, intro) {
    var h = document.querySelector('h1');
    h.textContent = title;
    byId('intro').textContent = intro;
  }

  function focusTop() {
    var h = document.querySelector('h1');
    h.focus();
    window.scrollTo(0, 0);
  }

  // ---------- старт ----------
  function renderStart() {
    state.phase = 'start';
    progress();
    heading('Собеседование под наблюдением',
      'Восемь коротких учебных звонков. Сначала проверьте себя, потом прочитайте шпаргалку и пройдите сопоставимые звонки ещё раз.');
    var hist = L.loadHistory(store);
    byId('app').innerHTML =
      '<div class="grid"><article class="card"><p class="kicker">Как это устроено</p><h2>15 минут, без регистрации</h2>' +
      '<ol class="howto"><li><b>Тест «до»</b>: 4 звонка. Ответы сохраняются, разбор будет в конце.</li>' +
      '<li><b>Шпаргалка</b>: признаки подмены, признаки обычного сбоя и правило безопасного действия.</li>' +
      '<li><b>Тест «после»</b>: 4 похожих, но других звонка, с разбором после каждого ответа.</li>' +
      '<li><b>Итог</b>: доля верных наблюдений и безопасных действий до и после.</li></ol>' +
      '<p class="small">В каждом звонке два вопроса: что видно или слышно и что вы сделаете дальше. Часть звонков без всякой подмены: тренажёр учит и не отказывать честным кандидатам зря.</p>' +
      '<button id="start">Начать тест «до»</button></article>' +
      '<article class="card"><p class="kicker">Ваши прошлые попытки</p>' +
      (hist.length ? historyTable(hist) + '<button class="link" id="clear">Очистить историю на этом устройстве</button>'
        : '<p class="small">Пока пусто. История хранится только в этом браузере: дата и проценты, без имени и ответов.</p>') +
      '</article></div>';
    byId('start').onclick = function () { state.phase = 'before'; state.i = 0; renderCase(); focusTop(); };
    var clr = byId('clear');
    if (clr) { clr.onclick = function () { L.clearHistory(store); renderStart(); }; }
  }

  function historyTable(hist) {
    return '<table class="hist"><caption class="sr">Прошлые попытки</caption><thead><tr><th scope="col">Дата</th><th scope="col">Наблюдения</th><th scope="col">Действия</th></tr></thead><tbody>' +
      hist.map(function (h) {
        return '<tr><td>' + esc(h.date) + '</td><td>' + h.before.signalPct + '% → ' + h.after.signalPct + '%</td><td>' +
          h.before.actionPct + '% → ' + h.after.actionPct + '%</td></tr>';
      }).join('') + '</tbody></table>';
  }

  // ---------- звонок ----------
  function group(name, heading, items) {
    return '<fieldset><legend>' + heading + '</legend>' + items.map(function (it) {
      return '<label><input type="radio" name="' + name + '" value="' + it.value + '"><span>' + esc(it.text) + '</span></label>';
    }).join('') + '</fieldset>';
  }

  function renderCase() {
    var phase = state.phase, list = state[phase], c = CASES[list[state.i]];
    progress();
    heading(phase === 'before' ? 'Тест «до»: проверьте себя' : 'Тест «после»: применяем шпаргалку',
      phase === 'before' ? 'Посмотрите звонок и ответьте как обычно. Правильные ответы покажем в конце.'
        : 'Посмотрите звонок, оцените признаки и выберите следующий шаг. После ответа будет разбор.');
    var signals = D.signals.map(function (t, k) { return { value: k, text: t }; });
    var actions = state.order[c.id].map(function (k) { return { value: k, text: c.actions[k].text }; });
    byId('app').innerHTML =
      '<div class="grid"><article class="card"><p class="kicker">Звонок ' + (state.i + 1) + ' из ' + list.length + '</p>' +
      '<h2>' + esc(c.title) + '</h2>' +
      '<video controls playsinline preload="metadata" poster="media/' + c.media + '.jpg" aria-describedby="ctx-' + c.id + '">' +
      '<source src="media/' + c.media + '.webm" type="video/webm"><source src="media/' + c.media + '.mp4" type="video/mp4">' +
      'Ваш браузер не воспроизводит видео. Откройте текстовую версию звонка ниже.</video>' +
      '<p class="context" id="ctx-' + c.id + '">' + esc(c.context) + '</p>' +
      '<details><summary>Текстовая версия звонка</summary><p>' + esc(c.transcript) + '</p></details></article>' +
      '<article class="card"><p class="kicker">Решение рекрутера</p><h2>Как вы поступите?</h2><div id="decision">' +
      '<form id="quiz" novalidate>' + group('signal', '1. Что видно или слышно?', signals) +
      group('action', '2. Какой следующий шаг?', actions) +
      '<button type="submit" disabled>' + (phase === 'before' ? 'Сохранить ответ' : 'Проверить ответ') + '</button></form>' +
      '</div></article></div>';
    var form = byId('quiz');
    form.addEventListener('change', function () {
      form.querySelector('button').disabled = !(form.elements.signal.value !== '' && form.elements.action.value !== '');
    });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (form.elements.signal.value === '' || form.elements.action.value === '') { return; }
      var answers = state.answers[phase];
      if (answers.length !== state.i) { return; } // защита от двойной отправки
      var a = { id: c.id, signal: Number(form.elements.signal.value), action: Number(form.elements.action.value) };
      answers.push(a);
      if (phase === 'before') { showSaved(); } else { showFeedback(c, a); }
    });
  }

  function nextButton() {
    var list = state[state.phase], last = state.i === list.length - 1;
    var label = !last ? 'Следующий звонок' : (state.phase === 'before' ? 'Открыть шпаргалку' : 'Посмотреть итог');
    return '<button id="next">' + label + '</button>';
  }

  function goNext() {
    var list = state[state.phase];
    if (state.i < list.length - 1) { state.i++; renderCase(); }
    else if (state.phase === 'before') { renderCheat(); }
    else { renderResult(); }
    focusTop();
  }

  function showSaved() {
    byId('decision').innerHTML = '<div role="status" tabindex="-1" id="feedback" class="note neutral"><strong>Ответ сохранён</strong>' +
      '<p>Разбор этого звонка будет на итоговом экране, после второго теста. Так замер «до» не смешивается с обучением.</p></div>' + nextButton();
    byId('feedback').focus();
    byId('next').onclick = goNext;
  }

  function entry(ok, title, chosen, expected, detail) {
    return '<div class="note ' + (ok ? '' : 'bad') + '"><strong>' + title + ': ' + (ok ? 'верно' : 'стоит пересмотреть') + '</strong>' +
      '<p>Ваш ответ: ' + esc(chosen) + '</p>' + (ok ? '' : '<p><b>Верный ответ:</b> ' + esc(expected) + '</p>') + '<p>' + esc(detail) + '</p></div>';
  }

  function showFeedback(c, a) {
    var r = L.scoreAnswer(c, a), safe = L.correctActionIndex(c);
    byId('decision').innerHTML = '<div role="status" tabindex="-1" id="feedback">' +
      entry(r.signalOk, 'Наблюдение', D.signals[a.signal], D.signals[c.signal], c.evidence) +
      entry(r.actionOk, 'Действие', c.actions[a.action].text, c.actions[safe].text, c.why) + '</div>' + nextButton();
    byId('feedback').focus();
    byId('next').onclick = goNext;
  }

  // ---------- шпаргалка ----------
  function renderCheat() {
    state.phase = 'cheat';
    progress();
    heading('Шпаргалка рекрутера', 'Две минуты чтения. Потом четыре новых звонка, похожих на те, что вы уже видели.');
    byId('app').innerHTML =
      '<div class="cheat">' +
      '<article class="card"><p class="kicker">Признаки возможной подмены</p><ul>' +
      '<li>На новый вопрос звучит тот же ответ с той же интонацией.</li>' +
      '<li>Губы и голос расходятся, а картинка при этом чёткая.</li>' +
      '<li>Голова поворачивается, а лицо остаётся смотреть в камеру; по краю лица кромка или мерцание.</li>' +
      '<li>Рука или предмет перед лицом не закрывают черты лица.</li></ul></article>' +
      '<article class="card"><p class="kicker">Признаки обычного сбоя</p><ul>' +
      '<li>Зависает или рассыпается вся картинка, а не только лицо.</li>' +
      '<li>Звук пропадает вместе с изображением.</li>' +
      '<li>После восстановления человек сам замечает сбой и отвечает по смыслу.</li></ul>' +
      '<p class="kicker gap">Мало данных</p><ul><li>Нет камеры, очень темно, слишком короткий фрагмент: вывод делать рано.</li></ul></article>' +
      '<article class="card wide"><p class="kicker">Правило безопасного действия</p><ol>' +
      '<li><b>Не обвинять на звонке.</b> Если вы ошиблись, пострадает честный кандидат; если нет, злоумышленник просто уйдёт.</li>' +
      '<li><b>Не давать доступ</b> к почте, системам и данным, пока сомнение не снято.</li>' +
      '<li><b>Перепроверить через независимый канал:</b> контакт из исходной заявки или официальный канал компании.</li>' +
      '<li><b>Сбой или нехватка данных</b>: продолжить или перенести этап, но не отказывать только из-за этого.</li>' +
      '<li><b>Документы</b> запрашивать только через официальный канал, не в личном мессенджере.</li></ol>' +
      '<p class="small">Простые проверки на звонке: попросить повернуть голову, провести рукой перед лицом, задать уточняющий вопрос.</p>' +
      '<button id="go">Начать тест «после»</button></article></div>';
    byId('go').onclick = function () { state.phase = 'after'; state.i = 0; renderCase(); focusTop(); };
  }

  // ---------- итог ----------
  function scoreAll(phase) {
    return state.answers[phase].map(function (a) { return L.scoreAnswer(CASES[a.id], a); });
  }

  function metric(title, b, a) {
    var d = a - b;
    var sign = d > 0 ? '+' + d : String(d);
    return '<div class="metric"><p class="kicker">' + title + '</p><p class="nums"><span>' + b + '%</span><span class="arrow" aria-hidden="true">→</span><span>' + a + '%</span></p>' +
      '<p class="delta ' + (d > 0 ? 'up' : d < 0 ? 'down' : '') + '">до → после: ' + sign + ' п.п.</p></div>';
  }

  function renderResult() {
    state.phase = 'result';
    progress();
    var sb = L.summarize(scoreAll('before')), sa = L.summarize(scoreAll('after'));
    var date = new Date().toLocaleDateString('ru-RU') + ' ' + new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    var saved = store ? L.saveAttempt(store, { date: date, before: sb, after: sa }) : false;
    heading('Результат практикума', 'Сравнение двух сопоставимых наборов звонков: до шпаргалки и после неё.');
    var review = function (phase) {
      return state.answers[phase].map(function (a) {
        var c = CASES[a.id], r = L.scoreAnswer(c, a);
        return '<div class="resultrow"><strong>' + esc(c.title) + '</strong><p>Наблюдение ' + (r.signalOk ? '✓' : '✗') +
          ' · Действие ' + (r.actionOk ? '✓' : '✗') + '</p><p class="small">Верно: ' + esc(D.signals[c.signal]) + ' ' +
          esc(c.actions[L.correctActionIndex(c)].text) + '</p>' + (phase === 'before' ? '<p class="small">' + esc(c.evidence) + '</p>' : '') + '</div>';
      }).join('');
    };
    var errRow = function (label, b, a) { return '<tr><th scope="row">' + label + '</th><td>' + b + '</td><td>' + a + '</td></tr>'; };
    byId('app').innerHTML =
      '<article class="card results"><p class="kicker">Учебная попытка</p><div class="metrics">' +
      metric('Верные наблюдения', sb.signalPct, sa.signalPct) + metric('Безопасные действия', sb.actionPct, sa.actionPct) + '</div>' +
      '<table class="errs"><caption>Типы ошибок (число звонков из 4)</caption><thead><tr><th scope="col">Ошибка</th><th scope="col">До</th><th scope="col">После</th></tr></thead><tbody>' +
      errRow('Ложная тревога: подмена там, где её нет', sb.falseAlarm, sa.falseAlarm) +
      errRow('Пропуск: подмену не заметили', sb.miss, sa.miss) +
      errRow('Обвинение или отказ без проверки', sb.overreact, sa.overreact) +
      errRow('Допуск без проверки', sb.underreact, sa.underreact) +
      errRow('Небезопасный канал для документов', sb.unsafe, sa.unsafe) + '</tbody></table>' +
      '<p class="small">Это замер одной попытки на учебных звонках, а не доказанный эффект обучения. ' +
      (saved ? 'Результат сохранён в истории на этом устройстве.' : 'История на этом устройстве недоступна, результат не сохранён.') + '</p>' +
      '<details open><summary>Разбор теста «до»</summary>' + review('before') + '</details>' +
      '<details><summary>Разбор теста «после»</summary>' + review('after') + '</details>' +
      '<div class="actions"><button id="again">Пройти ещё раз</button></div></article>';
    byId('again').onclick = function () { newSession(); renderStart(); focusTop(); };
  }

  newSession();
  renderStart();
  window.__signal = { seed: seed, get state() { return state; } }; // для автотестов и отладки
}());
