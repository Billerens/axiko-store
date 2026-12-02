// node tests/settings.test.js — the settings schema, defaults and reading a saved file back.
var assert = require('assert');
var settings = require('../settings.js');
var t = require('./harness.js');

var TYPES = ['number', 'bool', 'select', 'time', 'text', 'area'];

t.test('схема: у каждой настройки ключ, группа, подпись, тип и значение по умолчанию', function () {
  var seen = {};
  settings.SCHEMA.forEach(function (item) {
    assert.ok(item.key && item.group && item.label, JSON.stringify(item));
    assert.ok(TYPES.indexOf(item.type) >= 0, item.key + ': тип ' + item.type);
    assert.ok(item.def !== undefined, item.key + ': нет def');
    assert.ok(!seen[item.key], item.key + ': повтор');
    seen[item.key] = true;
    if (item.type === 'number') {
      assert.ok(typeof item.min === 'number' && typeof item.max === 'number' && item.step > 0, item.key + ': границы');
      assert.ok(item.def >= item.min && item.def <= item.max, item.key + ': def вне границ');
    }
    if (item.type === 'select') {
      assert.ok(item.options.some(function (option) { return option[0] === item.def; }), item.key + ': def не из вариантов');
    }
  });
});

t.test('все числа модуля вынесены в настройки', function () {
  ['remindDays', 'soonDays', 'lateDays', 'keepDays', 'awardYearDays', 'awardEarlyDays', 'awardMinPeople'].forEach(function (key) {
    assert.ok(settings.SCHEMA.some(function (item) { return item.key === key && (item.type === 'number' || item.type === 'select'); }), key);
  });
});

t.test('по умолчанию: напоминание за день в 19:00, ближайшие на 30 дней, тон задан', function () {
  var values = settings.defaults();
  assert.strictEqual(values.remindDays, 1);
  assert.strictEqual(values.remindTime, '19:00');
  assert.strictEqual(values.soonDays, 30);
  assert.strictEqual(values.greetModel, true);
  assert.ok(values.tone);
  assert.deepStrictEqual(values.people, {});
});

t.test('напомнить можно в сам день, за 1, 3 или 7 дней; остальное — по умолчанию', function () {
  [0, 1, 3, 7].forEach(function (days) {
    assert.strictEqual(settings.normalize({ remindDays: days }).remindDays, days);
    assert.strictEqual(settings.normalize({ remindDays: String(days) }).remindDays, days);
  });
  assert.strictEqual(settings.normalize({ remindDays: 5 }).remindDays, 1);
  assert.strictEqual(settings.normalize({ remindDays: 'скоро' }).remindDays, 1);
});

t.test('числа зажимаются в границы, мусор — значение по умолчанию', function () {
  var values = settings.normalize({ soonDays: 500, lateDays: -4, keepDays: 'много', awardMinPeople: 2.6 });
  assert.strictEqual(values.soonDays, 90);
  assert.strictEqual(values.lateDays, 0);
  assert.strictEqual(values.keepDays, 800);
  assert.strictEqual(values.awardMinPeople, 3);
});

t.test('время и флаги', function () {
  var values = settings.normalize({ remindTime: '7:30', ownerTime: '25:00', greetModel: 'false', ownerGreet: 0 });
  assert.strictEqual(values.remindTime, '07:30');
  assert.strictEqual(values.ownerTime, '09:00');
  assert.strictEqual(values.greetModel, false);
  assert.strictEqual(values.ownerGreet, false);
});

t.test('тексты обрезаются по своему пределу', function () {
  var values = settings.normalize({ tone: new Array(300).join('я'), toneSample: new Array(900).join('я') });
  assert.strictEqual(values.tone.length, 120);
  assert.strictEqual(values.toneSample.length, 400);
});

t.test('отметки людей: «не напоминать» и имя; прежнее remind: false тоже', function () {
  var values = settings.normalize({ people: { 12: { mute: true, name: 'Аня', extra: 'x' }, 13: { remind: false }, 14: { remind: true, days: 3 } } });
  assert.deepStrictEqual(values.people, { '12': { mute: true, name: 'Аня' }, '13': { mute: true } });
});

t.test('пустой или сломанный файл — значения по умолчанию', function () {
  assert.deepStrictEqual(settings.normalize(null), settings.defaults());
  assert.deepStrictEqual(settings.normalize('мусор'), settings.defaults());
});

t.test('минуты от полуночи', function () {
  assert.strictEqual(settings.minutes('19:00'), 1140);
  assert.strictEqual(settings.minutes('00:05'), 5);
  assert.strictEqual(settings.minutes('нет'), 0);
});

t.done('settings');
