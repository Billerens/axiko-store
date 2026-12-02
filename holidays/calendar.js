// Dates: pure arithmetic on ISO days, no Android. The same file runs in node (tests/) and in the
// Axiko engine (Rhino), so it keeps to what both understand: no classes, no async, no Intl.
//
// Days are ISO strings 'YYYY-MM-DD'. Arithmetic goes through day numbers counted in UTC, so a
// time zone or a change of summer time never moves a date.

var DAY = 86400000;

function pad(number) {
  return (number < 10 ? '0' : '') + number;
}

function iso(year, month, day) {
  return year + '-' + pad(month) + '-' + pad(day);
}

function parse(text) {
  var found = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(text || ''));
  if (!found) return null;
  return { year: Number(found[1]), month: Number(found[2]), day: Number(found[3]) };
}

function dayNumber(text) {
  var date = parse(text);
  if (!date) throw new Error('Не дата: ' + text);
  return Math.round(Date.UTC(date.year, date.month - 1, date.day) / DAY);
}

function fromNumber(number) {
  var date = new Date(number * DAY);
  return iso(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

function addDays(text, days) {
  return fromNumber(dayNumber(text) + days);
}

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function isLeap(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/** The day a yearly date falls on in that year; 29 February becomes 28 February in other years. */
function onYear(month, day, year) {
  if (month === 2 && day === 29 && !isLeap(year)) day = 28;
  return iso(year, month, day);
}

exports.iso = iso;
exports.parse = parse;
exports.dayNumber = dayNumber;
exports.fromNumber = fromNumber;
exports.addDays = addDays;
exports.daysInMonth = daysInMonth;
exports.isLeap = isLeap;
exports.onYear = onYear;

/** Days from a to b (positive when b is later). */
exports.diff = function (a, b) {
  return dayNumber(b) - dayNumber(a);
};

/** 1 = Monday … 7 = Sunday. */
exports.weekday = function (text) {
  return (new Date(dayNumber(text) * DAY).getUTCDay() + 6) % 7 + 1;
};

/** The local calendar day of a Date (or of milliseconds) as ISO. */
exports.today = function (date) {
  var at = date === undefined ? new Date() : (typeof date === 'number' ? new Date(date) : date);
  return iso(at.getFullYear(), at.getMonth() + 1, at.getDate());
};

/** 'MM-DD' of a day. */
exports.monthDay = function (text) {
  return String(text).slice(5, 10);
};

/** A date as people type it: '14.06', '14.06.2027', '2027-06-14', '06-14' → { year|null, month, day } or null. */
exports.parseUserDate = function (text) {
  var value = String(text || '').trim();
  var found;
  var year = null;
  var month;
  var day;
  if ((found = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(value))) {
    year = Number(found[1]);
    month = Number(found[2]);
    day = Number(found[3]);
  } else if ((found = /^(\d{1,2})-(\d{1,2})$/.exec(value))) {
    month = Number(found[1]);
    day = Number(found[2]);
  } else if ((found = /^(\d{1,2})[./](\d{1,2})(?:[./](\d{4}))?$/.exec(value))) {
    day = Number(found[1]);
    month = Number(found[2]);
    year = found[3] ? Number(found[3]) : null;
  } else {
    return null;
  }
  if (month < 1 || month > 12) return null;
  if (day < 1 || day > daysInMonth(year || 2000, month)) return null;
  return { year: year, month: month, day: day };
};
