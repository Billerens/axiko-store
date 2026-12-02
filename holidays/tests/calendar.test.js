// node tests/calendar.test.js — dates: arithmetic on ISO days and typed dates.
var assert = require('assert');
var calendar = require('../calendar.js');
var t = require('./harness.js');

t.test('арифметика дней через границы месяца и года', function () {
  assert.strictEqual(calendar.addDays('2026-12-31', 1), '2027-01-01');
  assert.strictEqual(calendar.addDays('2026-03-01', -1), '2026-02-28');
  assert.strictEqual(calendar.diff('2026-11-14', '2026-12-04'), 20);
  assert.strictEqual(calendar.diff('2026-12-04', '2026-11-14'), -20);
});

t.test('29 февраля в невисокосный год — 28-е', function () {
  assert.strictEqual(calendar.onYear(2, 29, 2027), '2027-02-28');
  assert.strictEqual(calendar.onYear(2, 29, 2028), '2028-02-29');
});

t.test('локальный день по дате', function () {
  assert.strictEqual(calendar.today(new Date(2026, 10, 14, 23, 59)), '2026-11-14');
});

t.test('день недели', function () {
  assert.strictEqual(calendar.weekday('2026-11-14'), 6);
  assert.strictEqual(calendar.weekday('2026-11-16'), 1);
});

t.test('разбор даты, как её пишут люди', function () {
  assert.deepStrictEqual(calendar.parseUserDate('14.06'), { year: null, month: 6, day: 14 });
  assert.deepStrictEqual(calendar.parseUserDate('14.06.2027'), { year: 2027, month: 6, day: 14 });
  assert.deepStrictEqual(calendar.parseUserDate('2027-06-14'), { year: 2027, month: 6, day: 14 });
  assert.deepStrictEqual(calendar.parseUserDate('06-14'), { year: null, month: 6, day: 14 });
  assert.strictEqual(calendar.parseUserDate('31.02'), null);
  assert.strictEqual(calendar.parseUserDate('завтра'), null);
});

t.done('calendar');
