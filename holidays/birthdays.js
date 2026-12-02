// Birthdays and other yearly dates of people: reading the dates contacts keep, the ones the owner
// types, ages, who to remind and when. Pure, for node and the engine.
var calendar = require('./calendar');

/** Years outside this range are not real birth years: iOS writes 1604 for "no year". */
var FIRST_YEAR = 1900;
var LAST_YEAR = 2100;

/** Kinds of a date: a birthday, an anniversary (contact event type 1), any other yearly date. */
exports.KINDS = ['birthday', 'anniversary', 'other'];

function make(year, month, day) {
  if (!(month >= 1 && month <= 12)) return null;
  if (!(day >= 1 && day <= calendar.daysInMonth(2000, month))) return null;
  if (year !== null && (year < FIRST_YEAR || year > LAST_YEAR)) year = null;
  if (year !== null && month === 2 && day === 29 && !calendar.isLeap(year)) return null;
  return { year: year, month: month, day: day };
}

/**
 * A date as a contact keeps it → { year | null, month, day }, or null when it is not a date.
 * Seen formats: '1996-11-15', '--11-15', '--1115', '19961115', '15.11.1996', '15.11', '15/11/96',
 * '1996-11-15T00:00:00.000Z'. A year like 1604 means the year was not given.
 */
exports.parse = function (text) {
  var value = String(text === null || text === undefined ? '' : text).trim();
  if (!value) return null;
  var found;
  if ((found = /^--(\d{2})-?(\d{2})$/.exec(value))) return make(null, Number(found[1]), Number(found[2]));
  if ((found = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:$|[T\s])/.exec(value))) return make(Number(found[1]), Number(found[2]), Number(found[3]));
  if ((found = /^(\d{4})(\d{2})(\d{2})$/.exec(value))) return make(Number(found[1]), Number(found[2]), Number(found[3]));
  if ((found = /^(\d{1,2})[./](\d{1,2})(?:[./](\d{2}|\d{4}))?$/.exec(value))) {
    var year = null;
    if (found[3]) {
      year = Number(found[3]);
      if (found[3].length === 2) year += year >= 30 ? 1900 : 2000;
    }
    return make(year, Number(found[2]), Number(found[1]));
  }
  return null;
};

/** The next occurrence on or after the day (ISO). */
exports.next = function (birthday, day) {
  var year = calendar.parse(day).year;
  var date = calendar.onYear(birthday.month, birthday.day, year);
  if (calendar.diff(day, date) < 0) date = calendar.onYear(birthday.month, birthday.day, year + 1);
  return date;
};

/** How old the person turns on that day (or how many years it has been); null when the year is not known. */
exports.age = function (birthday, onDay) {
  if (!birthday || !birthday.year) return null;
  var age = calendar.parse(onDay).year - birthday.year;
  return age > 0 && age < 130 ? age : null;
};

/** Russian plural: plural(5, 'год', 'года', 'лет') → 'лет'. */
exports.plural = function (number, one, few, many) {
  var n = Math.abs(Math.round(number)) % 100;
  var last = n % 10;
  if (n > 10 && n < 20) return many;
  if (last === 1) return one;
  if (last >= 2 && last <= 4) return few;
  return many;
};

/** '30 лет', '21 год', '22 года'. */
exports.years = function (age) {
  return age + ' ' + exports.plural(age, 'год', 'года', 'лет');
};

/** 'Сегодня', 'Завтра', 'Послезавтра', 'Через 5 дней', 'Вчера', '3 дня назад'. */
exports.when = function (days) {
  if (days === 0) return 'Сегодня';
  if (days === 1) return 'Завтра';
  if (days === 2) return 'Послезавтра';
  if (days === -1) return 'Вчера';
  if (days < 0) return (-days) + ' ' + exports.plural(-days, 'день', 'дня', 'дней') + ' назад';
  return 'Через ' + days + ' ' + exports.plural(days, 'день', 'дня', 'дней');
};

/** The phone number the way a message app wants it: digits and a leading plus. */
exports.cleanPhone = function (text) {
  var value = String(text === null || text === undefined ? '' : text).trim();
  var plus = value.charAt(0) === '+' ? '+' : '';
  var digits = value.replace(/[^\d]/g, '');
  return digits.length >= 3 ? plus + digits : '';
};

/**
 * Numbers by contact from rows of the Phone data kind: [{ contact_id, data1, data2, is_primary,
 * is_super_primary }] → { contactId: number }. The default number wins, then the first mobile one.
 */
exports.pickPhones = function (rows) {
  var best = {};
  (rows || []).forEach(function (row) {
    var number = exports.cleanPhone(row.data1);
    if (!number) return;
    var score = (Number(row.is_super_primary) === 1 ? 4 : 0) + (Number(row.is_primary) === 1 ? 2 : 0) + (Number(row.data2) === 2 ? 1 : 0);
    var id = String(row.contact_id);
    if (!best[id] || score > best[id].score) best[id] = { number: number, score: score };
  });
  var out = {};
  Object.keys(best).forEach(function (id) { out[id] = best[id].number; });
  return out;
};

/**
 * People from rows of the contacts provider (Data table, mimetype contact_event; type 3 = birthday,
 * type 1 = anniversary): [{ contact_id, display_name, data1, data2 }] → [{ id, contact, name, kind,
 * birthday, raw, phone, source }]. A birthday keeps the contact's id, an anniversary gets ':ann'
 * after it. One date per kind per contact; rows whose date cannot be read are counted in `unreadable`.
 */
exports.fromRows = function (rows, phones) {
  var byId = {};
  var order = [];
  var unreadable = [];
  (rows || []).forEach(function (row) {
    var type = row.data2 === undefined || row.data2 === null ? '3' : String(row.data2);
    if (type !== '3' && type !== '1') return;
    var kind = type === '1' ? 'anniversary' : 'birthday';
    var contact = String(row.contact_id);
    var id = kind === 'anniversary' ? contact + ':ann' : contact;
    if (byId[id]) return;
    var birthday = exports.parse(row.data1);
    if (!birthday) {
      unreadable.push({ id: id, name: row.display_name || '', raw: row.data1 });
      return;
    }
    byId[id] = {
      id: id,
      contact: contact,
      name: String(row.display_name || 'Без имени'),
      kind: kind,
      birthday: birthday,
      raw: String(row.data1),
      phone: (phones && phones[contact]) || '',
      source: 'contacts'
    };
    order.push(id);
  });
  var people = order.map(function (id) { return byId[id]; });
  people.unreadable = unreadable;
  return people;
};

/** One date the owner typed, made whole and safe, or null when it is not usable. */
exports.cleanManual = function (entry) {
  entry = entry || {};
  var name = String(entry.name || '').trim().slice(0, 80);
  var date = calendar.parseUserDate(entry.date);
  if (!name || !date) return null;
  var kind = exports.KINDS.indexOf(entry.kind) >= 0 ? entry.kind : 'birthday';
  if (date.year !== null && (date.year < FIRST_YEAR || date.year > LAST_YEAR)) date.year = null;
  return {
    id: String(entry.id || ''),
    name: name,
    kind: kind,
    birthday: { year: date.year, month: date.month, day: date.day },
    phone: exports.cleanPhone(entry.phone),
    source: 'manual'
  };
};

/** The owner's own dates (data/holidays/people.json) as people. */
exports.fromManual = function (list) {
  var out = [];
  (list || []).forEach(function (entry) {
    var clean = entry && entry.birthday ? entry : exports.cleanManual(entry);
    if (clean && clean.id) out.push(clean);
  });
  return out;
};

/** People with `muted` set from the owner's marks: settings.people[id].mute. */
exports.markMuted = function (people, settings) {
  var marks = (settings && settings.people) || {};
  return (people || []).map(function (person) {
    var copy = {};
    Object.keys(person).forEach(function (key) { copy[key] = person[key]; });
    copy.muted = Boolean(marks[person.id] && marks[person.id].mute);
    return copy;
  });
};

/**
 * People with the date that matters now: `next` (the day), `inDays`, `age`, `sent`; the soonest
 * first. A date that passed up to options.late days ago and was not greeted yet stays on (inDays
 * below zero). options.sent(id, day) tells whether a greeting went for that day.
 */
exports.schedule = function (people, day, options) {
  options = options || {};
  var late = Number(options.late) || 0;
  var sent = typeof options.sent === 'function' ? options.sent : function () { return false; };
  var year = calendar.parse(day).year;
  return (people || []).filter(function (person) { return person.birthday; }).map(function (person) {
    var target = exports.next(person.birthday, day);
    var thisYear = calendar.onYear(person.birthday.month, person.birthday.day, year);
    var back = calendar.diff(thisYear, day);
    if (late > 0 && back >= 1 && back <= late && !sent(person.id, thisYear)) target = thisYear;
    var copy = {};
    Object.keys(person).forEach(function (key) { copy[key] = person[key]; });
    copy.next = target;
    copy.inDays = calendar.diff(day, target);
    copy.age = exports.age(person.birthday, target);
    copy.sent = Boolean(sent(person.id, thisYear) || sent(person.id, target));
    return copy;
  }).sort(function (a, b) { return a.inDays - b.inDays || String(a.name).localeCompare(String(b.name)); });
};

/** People to remind today: not muted, not greeted yet, the date exactly `days` ahead. */
exports.due = function (people, day, days, sent) {
  return exports.schedule(people, day, { sent: sent }).filter(function (person) {
    return !person.muted && person.inDays === days && !person.sent;
  });
};

/** The text of a reminder: { title, text }. */
exports.reminder = function (person) {
  var when = exports.when(person.inDays);
  if (person.kind === 'anniversary') {
    return { title: when + ' годовщина', text: person.name + (person.age ? ' — ' + exports.years(person.age) : '') };
  }
  if (person.kind === 'other') {
    return { title: person.name, text: when + (person.age ? ' — ' + exports.years(person.age) : '') };
  }
  return { title: when + ' день рождения', text: person.name + (person.age ? ' — исполняется ' + exports.years(person.age) : '') };
};

/** A greeting to send when no model writes one. */
exports.template = function (person) {
  var name = String(person.name || '');
  var first = name.split(/\s+/)[0] || 'Привет';
  if (person.kind === 'anniversary') {
    return first + ', с годовщиной!' + (person.age ? ' ' + exports.years(person.age) + ' — это много.' : '') + ' Желаю тепла и согласия.';
  }
  if (person.kind === 'other') return 'Поздравляю: ' + name + '! Всего самого доброго.';
  return first + ', с днём рождения!' + (person.age ? ' ' + exports.years(person.age) + ' — отличный повод.' : '') +
    ' Желаю здоровья, радости и побольше хороших дней.';
};
