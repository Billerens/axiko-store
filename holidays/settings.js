// The module's settings: what they are, their defaults, and how a saved file is read back safely.
// The screen draws its «Настройки» tab from SCHEMA; every tunable number of the module is here.
// Pure: runs in node (tests) and in the engine.

exports.SCHEMA = [
  { key: 'remindDays', group: 'Напоминания', label: 'Напоминать', type: 'select', def: 1,
    options: [[0, 'В сам день'], [1, 'За 1 день'], [3, 'За 3 дня'], [7, 'За 7 дней']] },
  { key: 'remindTime', group: 'Напоминания', label: 'Время напоминания', type: 'time', def: '19:00' },
  { key: 'soonDays', group: 'Напоминания', label: 'Сначала показывать ближайшие на', type: 'number', def: 30, min: 7, max: 90, step: 1, unit: 'дн.' },
  { key: 'lateDays', group: 'Напоминания', label: 'Не поздравленных держать в списке после даты', type: 'number', def: 7, min: 0, max: 30, step: 1, unit: 'дн.' },

  { key: 'greetModel', group: 'Поздравление', label: 'Черновик пишет модель', type: 'bool', def: true },
  { key: 'tone', group: 'Поздравление', label: 'Тон поздравлений', type: 'text', def: 'Тепло, просто, на «ты»', max: 120 },
  { key: 'toneSample', group: 'Поздравление', label: 'Пример, как вы поздравляете', type: 'area', def: '', max: 400 },

  { key: 'ownerBirthday', group: 'Ваш день рождения', label: 'Ваша дата рождения', type: 'text', def: '', max: 20 },
  { key: 'ownerGreet', group: 'Ваш день рождения', label: 'Поздравлять вас', type: 'bool', def: true },
  { key: 'ownerTime', group: 'Ваш день рождения', label: 'Время поздравления', type: 'time', def: '09:00' },

  { key: 'keepDays', group: 'Хранение', label: 'Хранить отметки и черновики', type: 'number', def: 800, min: 60, max: 3650, step: 1, unit: 'дн.' },

  { key: 'awardYearDays', group: 'Ачивки', label: 'Ачивка «Не забыл»: поздравить всех за', type: 'number', def: 365, min: 30, max: 730, step: 1, unit: 'дн.' },
  { key: 'awardEarlyDays', group: 'Ачивки', label: 'Поздравление вовремя — не раньше чем за', type: 'number', def: 14, min: 0, max: 60, step: 1, unit: 'дн.' },
  { key: 'awardMinPeople', group: 'Ачивки', label: 'Людей с датой за это время — хотя бы', type: 'number', def: 3, min: 1, max: 100, step: 1 }
];

function byKey() {
  var map = {};
  exports.SCHEMA.forEach(function (item) { map[item.key] = item; });
  return map;
}

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

exports.defaults = function () {
  var out = { people: {} };
  exports.SCHEMA.forEach(function (item) { out[item.key] = clone(item.def); });
  return out;
};

function time(value, fallback) {
  var found = /^(\d{1,2}):(\d{2})$/.exec(String(value || '').trim());
  if (!found) return fallback;
  var hours = Number(found[1]);
  var minutes = Number(found[2]);
  if (hours > 23 || minutes > 59) return fallback;
  return (hours < 10 ? '0' : '') + hours + ':' + found[2];
}

/** The owner's marks by person: { mute: true } and the name for the screen. An old `remind: false` means mute. */
function people(value) {
  var out = {};
  if (!value || typeof value !== 'object') return out;
  Object.keys(value).forEach(function (id) {
    var mark = value[id] || {};
    var clean = {};
    if (mark.mute === true || mark.remind === false) clean.mute = true;
    if (mark.name) clean.name = String(mark.name).slice(0, 120);
    if (clean.mute) out[String(id)] = clean;
  });
  return out;
}

/** A saved (or sent from the screen) set of values made whole and safe: defaults, limits, formats. */
exports.normalize = function (raw) {
  raw = raw && typeof raw === 'object' ? raw : {};
  var schema = byKey();
  var out = exports.defaults();
  Object.keys(schema).forEach(function (key) {
    var item = schema[key];
    var value = raw[key];
    if (value === undefined || value === null) return;
    if (item.type === 'number') {
      var number = Number(value);
      if (!isFinite(number)) return;
      if (item.step && item.step >= 1) number = Math.round(number);
      if (item.min !== undefined) number = Math.max(item.min, number);
      if (item.max !== undefined) number = Math.min(item.max, number);
      out[key] = number;
    } else if (item.type === 'bool') {
      out[key] = value === true || value === 'true' || value === 1;
    } else if (item.type === 'time') {
      out[key] = time(value, item.def);
    } else if (item.type === 'select') {
      var chosen = item.options.filter(function (option) { return String(option[0]) === String(value); })[0];
      if (chosen) out[key] = chosen[0];
    } else {
      out[key] = String(value).trim().slice(0, item.max || 200);
    }
  });
  out.people = people(raw.people);
  return out;
};

/** 'ЧЧ:ММ' → minutes since midnight. */
exports.minutes = function (value) {
  var found = /^(\d{1,2}):(\d{2})$/.exec(String(value || ''));
  return found ? Number(found[1]) * 60 + Number(found[2]) : 0;
};
