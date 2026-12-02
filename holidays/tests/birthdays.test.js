// node tests/birthdays.test.js — reading dates from contacts and by hand, ages, reminders.
var assert = require('assert');
var birthdays = require('../birthdays.js');
var t = require('./harness.js');

t.test('ISO с годом', function () {
  assert.deepStrictEqual(birthdays.parse('1996-11-15'), { year: 1996, month: 11, day: 15 });
});

t.test('без года: --11-15 и --1115', function () {
  assert.deepStrictEqual(birthdays.parse('--11-15'), { year: null, month: 11, day: 15 });
  assert.deepStrictEqual(birthdays.parse('--1115'), { year: null, month: 11, day: 15 });
});

t.test('слитно: 19961115', function () {
  assert.deepStrictEqual(birthdays.parse('19961115'), { year: 1996, month: 11, day: 15 });
});

t.test('год 1604 (iOS без года) — без года', function () {
  assert.deepStrictEqual(birthdays.parse('1604-11-15'), { year: null, month: 11, day: 15 });
});

t.test('с временем: 1996-11-15T00:00:00.000Z', function () {
  assert.deepStrictEqual(birthdays.parse('1996-11-15T00:00:00.000Z'), { year: 1996, month: 11, day: 15 });
});

t.test('по-русски: 15.11.1996, 15.11, 15/11/96', function () {
  assert.deepStrictEqual(birthdays.parse('15.11.1996'), { year: 1996, month: 11, day: 15 });
  assert.deepStrictEqual(birthdays.parse('15.11'), { year: null, month: 11, day: 15 });
  assert.deepStrictEqual(birthdays.parse('15/11/96'), { year: 1996, month: 11, day: 15 });
  assert.deepStrictEqual(birthdays.parse('01.02.05'), { year: 2005, month: 2, day: 1 });
});

t.test('мусор и невозможные даты — null', function () {
  ['', null, 'завтра', '1996-13-01', '1996-02-30', '--02-30', '1997-02-29', '32.01'].forEach(function (value) {
    assert.strictEqual(birthdays.parse(value), null, String(value));
  });
  assert.deepStrictEqual(birthdays.parse('--02-29'), { year: null, month: 2, day: 29 });
  assert.deepStrictEqual(birthdays.parse('1996-02-29'), { year: 1996, month: 2, day: 29 });
});

t.test('следующий день рождения и возраст', function () {
  var anna = birthdays.parse('1996-11-15');
  assert.strictEqual(birthdays.next(anna, '2026-11-14'), '2026-11-15');
  assert.strictEqual(birthdays.next(anna, '2026-11-15'), '2026-11-15');
  assert.strictEqual(birthdays.next(anna, '2026-11-16'), '2027-11-15');
  assert.strictEqual(birthdays.age(anna, '2026-11-15'), 30);
  assert.strictEqual(birthdays.age(birthdays.parse('--11-15'), '2026-11-15'), null);
});

t.test('склонение лет', function () {
  assert.strictEqual(birthdays.years(30), '30 лет');
  assert.strictEqual(birthdays.years(21), '21 год');
  assert.strictEqual(birthdays.years(22), '22 года');
  assert.strictEqual(birthdays.years(11), '11 лет');
  assert.strictEqual(birthdays.years(112), '112 лет');
});

t.test('когда', function () {
  assert.strictEqual(birthdays.when(0), 'Сегодня');
  assert.strictEqual(birthdays.when(1), 'Завтра');
  assert.strictEqual(birthdays.when(2), 'Послезавтра');
  assert.strictEqual(birthdays.when(5), 'Через 5 дней');
  assert.strictEqual(birthdays.when(3), 'Через 3 дня');
  assert.strictEqual(birthdays.when(-1), 'Вчера');
  assert.strictEqual(birthdays.when(-3), '3 дня назад');
});

t.test('номер для SMS: цифры и плюс; короткое и пустое — ничего', function () {
  assert.strictEqual(birthdays.cleanPhone('+7 (999) 123-45-67'), '+79991234567');
  assert.strictEqual(birthdays.cleanPhone('8 999 123 45 67'), '89991234567');
  assert.strictEqual(birthdays.cleanPhone('12'), '');
  assert.strictEqual(birthdays.cleanPhone(null), '');
});

t.test('номера контактов: основной важнее мобильного, мобильный важнее прочих', function () {
  var phones = birthdays.pickPhones([
    { contact_id: 1, data1: '+7 111 111 11 11', data2: 1, is_primary: 0, is_super_primary: 0 },
    { contact_id: 1, data1: '+7 222 222 22 22', data2: 2, is_primary: 0, is_super_primary: 0 },
    { contact_id: 2, data1: '+7 333 333 33 33', data2: 2, is_primary: 0, is_super_primary: 0 },
    { contact_id: 2, data1: '+7 444 444 44 44', data2: 1, is_primary: 1, is_super_primary: 0 }
  ]);
  assert.deepStrictEqual(phones, { 1: '+72222222222', 2: '+74444444444' });
});

t.test('строки контактов → дни рождения и годовщины, по одной дате на вид и человека', function () {
  var people = birthdays.fromRows([
    { contact_id: 12, display_name: 'Аня Петрова', data1: '1996-11-15', data2: 3 },
    { contact_id: 12, display_name: 'Аня Петрова', data1: '2020-06-14', data2: 1 },
    { contact_id: 12, display_name: 'Аня Петрова', data1: '1990-01-01', data2: 3 },
    { contact_id: 31, display_name: 'Петя', data1: '--03-02', data2: 3 },
    { contact_id: 40, display_name: 'Коля', data1: 'когда-то', data2: 3 },
    { contact_id: 41, display_name: 'Другое', data1: '2000-01-01', data2: 0 }
  ], { 12: '+79990000000' });
  assert.deepStrictEqual(people.map(function (p) { return p.id; }), ['12', '12:ann', '31']);
  assert.strictEqual(people[0].kind, 'birthday');
  assert.strictEqual(people[1].kind, 'anniversary');
  assert.strictEqual(people[0].phone, '+79990000000');
  assert.strictEqual(people[2].phone, '');
  assert.deepStrictEqual(people.unreadable.map(function (p) { return p.id; }), ['40']);
});

t.test('даты, добавленные вручную: имя и дата обязательны, вид и номер чистятся', function () {
  var entry = birthdays.cleanManual({ id: 'm1', name: '  Мама ', date: '02.03.1960', kind: 'birthday', phone: '+7 999 111-22-33' });
  assert.deepStrictEqual(entry, { id: 'm1', name: 'Мама', kind: 'birthday', birthday: { year: 1960, month: 3, day: 2 }, phone: '+79991112233', source: 'manual' });
  assert.strictEqual(birthdays.cleanManual({ name: '', date: '02.03' }), null);
  assert.strictEqual(birthdays.cleanManual({ name: 'Х', date: '31.02' }), null);
  assert.strictEqual(birthdays.cleanManual({ name: 'Х', date: '02.03', kind: 'зачем' }).kind, 'birthday');
  assert.strictEqual(birthdays.fromManual([entry, { id: 'x', name: '', date: '' }]).length, 1);
});

var PEOPLE = [
  { id: '12', name: 'Аня', kind: 'birthday', birthday: { year: 1996, month: 11, day: 15 }, phone: '+79990000000' },
  { id: '31', name: 'Петя', kind: 'birthday', birthday: { year: null, month: 3, day: 2 }, phone: '' },
  { id: '12:ann', name: 'Аня', kind: 'anniversary', birthday: { year: 2020, month: 11, day: 20 }, phone: '' }
];

t.test('отметка «не напоминать» берётся из настроек', function () {
  var marked = birthdays.markMuted(PEOPLE, { people: { 31: { mute: true } } });
  assert.deepStrictEqual(marked.map(function (p) { return p.muted; }), [false, true, false]);
});

t.test('список: ближайшие первыми, возраст на дату, отметка «поздравлен»', function () {
  var list = birthdays.schedule(PEOPLE, '2026-11-14', { sent: function (id, day) { return id === '12' && day === '2026-11-15'; } });
  assert.deepStrictEqual(list.map(function (p) { return p.id + ':' + p.inDays; }), ['12:1', '12:ann:6', '31:108']);
  assert.strictEqual(list[0].age, 30);
  assert.strictEqual(list[0].sent, true);
  assert.strictEqual(list[1].sent, false);
});

t.test('прошедший не поздравленный день рождения держится в списке до lateDays', function () {
  var none = function () { return false; };
  var list = birthdays.schedule(PEOPLE, '2026-11-17', { late: 7, sent: none });
  assert.strictEqual(list[0].id, '12');
  assert.strictEqual(list[0].inDays, -2);
  assert.strictEqual(list[0].next, '2026-11-15');
  var gone = birthdays.schedule(PEOPLE, '2026-11-17', { late: 1, sent: none });
  assert.strictEqual(gone.filter(function (p) { return p.id === '12'; })[0].inDays, 363);
  var greeted = birthdays.schedule(PEOPLE, '2026-11-17', { late: 7, sent: function (id, day) { return id === '12' && day === '2026-11-15'; } });
  assert.strictEqual(greeted.filter(function (p) { return p.id === '12'; })[0].next, '2027-11-15');
  assert.strictEqual(greeted.filter(function (p) { return p.id === '12'; })[0].sent, true);
});

t.test('кому напомнить сегодня: ровно за remindDays, не заглушённым и не поздравленным', function () {
  var people = birthdays.markMuted(PEOPLE, { people: { 31: { mute: true } } });
  assert.deepStrictEqual(birthdays.due(people, '2026-11-14', 1).map(function (p) { return p.id; }), ['12']);
  assert.deepStrictEqual(birthdays.due(people, '2026-11-14', 0).map(function (p) { return p.id; }), []);
  assert.deepStrictEqual(birthdays.due(people, '2026-11-14', 1, function () { return true; }).map(function (p) { return p.id; }), []);
  assert.deepStrictEqual(birthdays.due(people, '2027-02-23', 7).map(function (p) { return p.id; }), [], 'Петя заглушён');
});

t.test('текст напоминания', function () {
  var due = birthdays.schedule(PEOPLE, '2026-11-14', {});
  assert.deepStrictEqual(birthdays.reminder(due[0]), { title: 'Завтра день рождения', text: 'Аня — исполняется 30 лет' });
  assert.deepStrictEqual(birthdays.reminder(due[1]), { title: 'Через 6 дней годовщина', text: 'Аня — 6 лет' });
  assert.deepStrictEqual(birthdays.reminder({ kind: 'other', name: 'Годовщина свадьбы', inDays: 3, age: null }), { title: 'Годовщина свадьбы', text: 'Через 3 дня' });
});

t.test('шаблон поздравления, когда модели нет', function () {
  assert.strictEqual(birthdays.template({ name: 'Аня Петрова', kind: 'birthday', age: 30 }),
    'Аня, с днём рождения! 30 лет — отличный повод. Желаю здоровья, радости и побольше хороших дней.');
  assert.ok(/с годовщиной/.test(birthdays.template({ name: 'Аня', kind: 'anniversary', age: null })));
  assert.ok(/Годовщина свадьбы/.test(birthdays.template({ name: 'Годовщина свадьбы', kind: 'other' })));
});

t.done('birthdays');
