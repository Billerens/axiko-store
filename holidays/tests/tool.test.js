// node tests/tool.test.js — инструмент агента tools/holidays.js на поддельном телефоне (tests/engine.js):
// start() пишет его, stop() убирает; «какие дни рождения на этой неделе», «напиши поздравление Ане»,
// «не напоминай про Петю», «поздравил Аню» и новая дата доходят до функций модуля.
var assert = require('assert');
var vm = require('vm');
var engine = require('./engine.js');
var t = require('./harness.js');

var CONTACTS = [
  { contact_id: 12, display_name: 'Аня Петрова', data1: '1996-11-15', data2: 3 },
  { contact_id: 31, display_name: 'Петя', data1: '--03-02', data2: 3 }
];

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

/** tools/holidays.js с диска поддельного телефона, каким его загрузит движок Axiko. */
function loadTool(phone, installed) {
  var sandbox = { exports: {} };
  sandbox.require = function (name) {
    if (name === 'lib/axiko') return { files: { exists: function (p) { return installed && p === 'modules/holidays/main.js'; } } };
    if (name === 'modules/holidays/main.js') return phone.main;
    throw new Error('нет модуля ' + name);
  };
  vm.createContext(sandbox);
  vm.runInContext(phone.disk['tools/holidays.js'], sandbox, { filename: 'tools/holidays.js' });
  return sandbox.exports;
}

function started(now, extra) {
  var options = { now: now, granted: ['READ_CONTACTS'], contacts: CONTACTS };
  Object.keys(extra || {}).forEach(function (key) { options[key] = extra[key]; });
  var phone = engine.make(options);
  phone.main.start();
  phone.drain();
  return phone;
}

t.test('start() пишет tools/holidays.js, повторный — чинит изменённый, stop() убирает', function () {
  var phone = engine.make({ now: '2026-11-14T12:00:00' });
  phone.main.start();
  var text = phone.disk['tools/holidays.js'];
  assert.ok(text && text.indexOf("exports.name = 'holidays';") > 0, 'инструмент записан');
  var tool = loadTool(phone, true);
  assert.strictEqual(tool.name, 'holidays');
  assert.deepStrictEqual(plain(tool.parameters.properties.action['enum']), ['upcoming', 'draft', 'mute', 'unmute', 'sent', 'add']);
  assert.ok(/на этой неделе/.test(tool.description) && /Не напоминай про Петю/.test(tool.description) && /поздравление Ане/.test(tool.description));
  assert.ok(!/снег|декор/i.test(tool.description), 'про оформление ни слова');
  phone.disk['tools/holidays.js'] = '// старое';
  phone.main.start();
  assert.strictEqual(phone.disk['tools/holidays.js'], text);
  phone.main.stop();
  assert.ok(!('tools/holidays.js' in phone.disk), 'после stop() инструмента нет');
});

t.test('модуль удалён — инструмент так и отвечает; чужое действие — понятный ответ', function () {
  var phone = engine.make({ now: '2026-11-14T12:00:00' });
  phone.main.start();
  assert.strictEqual(loadTool(phone, false).run({ action: 'upcoming' }), 'Модуль «Праздники» не установлен');
  assert.strictEqual(phone.main.tool({ action: 'greet' }), 'Неизвестное действие: greet');
  assert.strictEqual(phone.main.tool({ action: 'mute' }), 'Нужно имя: who');
  assert.strictEqual(phone.main.tool({ action: 'draft' }), 'Нужно имя: who');
});

t.test('«какие дни рождения на этой неделе» — upcoming на 7 дней, коротко; без days — на срок из настроек', function () {
  var phone = started('2026-11-12T12:00:00');
  var week = plain(loadTool(phone, true).run({ action: 'upcoming', days: 7 }));
  assert.deepStrictEqual(week, [{ name: 'Аня Петрова', kind: 'birthday', date: '2026-11-15', inDays: 3, when: 'Через 3 дня', age: 30 }]);
  assert.strictEqual(plain(phone.main.tool({ action: 'upcoming' })).length, 1, '30 дней из настроек');
  var later = started('2026-12-15T12:00:00');
  assert.strictEqual(plain(later.main.tool({ action: 'upcoming' })).length, 0);
  later.settings({ soonDays: 90 });
  assert.deepStrictEqual(plain(later.main.tool({ action: 'upcoming' })).map(function (item) { return item.name; }), ['Петя'], 'настройка шире');
});

t.test('«напиши поздравление Ане» — draft: текст есть, ничего не отправлено и не открыто', function () {
  var phone = started('2026-11-12T12:00:00', { model: 'Аня, с днём рождения!' });
  var answer = plain(phone.main.tool({ action: 'draft', who: 'Аня' }));
  assert.strictEqual(answer.name, 'Аня Петрова');
  assert.strictEqual(answer.text, 'Аня, с днём рождения!');
  assert.ok(/не отправлен/.test(answer.note));
  assert.strictEqual(phone.log.sms, null);
  assert.strictEqual(phone.log.opened, null);
  assert.strictEqual(phone.log.notify.length, 0);
});

t.test('«не напоминай про Петю» и обратно; «поздравил Аню» отмечает дату', function () {
  var phone = started('2026-11-12T12:00:00');
  assert.deepStrictEqual(plain(phone.main.tool({ action: 'mute', who: 'Петя' })), { id: '31', name: 'Петя', muted: true });
  assert.strictEqual(phone.main.people().people.filter(function (p) { return p.id === '31'; })[0].muted, true);
  assert.strictEqual(plain(phone.main.tool({ action: 'unmute', who: 'Петя' })).muted, false);
  assert.strictEqual(phone.main.people().people.filter(function (p) { return p.id === '31'; })[0].muted, false);
  var done = plain(phone.main.tool({ action: 'sent', who: 'Аня' }));
  assert.deepStrictEqual([done.id, done.date, done.sent], ['12', '2026-11-15', true]);
  assert.strictEqual(phone.main.people().people.filter(function (p) { return p.id === '12'; })[0].sent, true);
  assert.throws(function () { phone.main.tool({ action: 'mute', who: 'Незнакомец' }); }, /Не нашёл/);
});

t.test('новая дата: add с именем, датой, видом и номером', function () {
  var phone = started('2026-11-12T12:00:00');
  var added = plain(phone.main.tool({ action: 'add', name: 'Мама', date: '20.11.1960', kind: 'birthday', phone: '+7 999 000 11 22' }));
  assert.strictEqual(added.name, 'Мама');
  var mama = phone.main.people().people.filter(function (p) { return p.name === 'Мама'; })[0];
  assert.deepStrictEqual([mama.age, mama.hasPhone, mama.inDays], [66, true, 8]);
  var wedding = plain(phone.main.tool({ action: 'add', name: 'Годовщина свадьбы', date: '14.06', kind: 'other' }));
  assert.strictEqual(wedding.kind, 'other');
  assert.throws(function () { phone.main.tool({ action: 'add', name: 'Х', date: 'потом' }); }, /Не понимаю дату/);
});

t.done('tool');
