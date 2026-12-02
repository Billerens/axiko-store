// Праздники: birthdays and other yearly dates of people, with a greeting draft for each.
//
// Dates come from the contacts (birthday and anniversary events) and from the owner's own list
// (data/holidays/people.json). Ahead of a date, at the time from the settings, the module reminds.
// The greeting is a draft written by the model in the owner's tone; the owner edits it, and one
// tap opens the message app with the contact's number and the text filled in. The module never
// sends anything itself: the owner taps send there. What went out is remembered per year.
//
// The agent reaches it through tools/holidays.js, written on start (see "the agent's tool").
//
// Pure rules are in calendar.js, birthdays.js, settings.js, awards.js (tested in node).
var axiko = require('lib/axiko');
var calendar = require('./calendar');
var birthdays = require('./birthdays');
var config = require('./settings');
var awards = require('./awards');
var achieve = require('./achieve');

var DIR = 'modules/holidays';
var MAIN = DIR + '/main.js';
var SCREEN = DIR + '/ui/index.html';
var DATA = 'data/holidays';
var SETTINGS = DATA + '/settings.json';
var STATE = DATA + '/state.json';
var PEOPLE = DATA + '/people.json';
var CONTACTS = DATA + '/contacts.json';
var SENT = DATA + '/sent.json';
var DRAFTS = DATA + '/drafts.json';
var GREETED = DATA + '/greeted.json';
var ACHIEVED = DATA + '/achievements.json';
var AWARD_KEY = 'holidays/not-forgotten';
var DAY_MS = 86400000;

// Screens, jobs and phone events call in from several threads: state changes go one at a time.
var lock = new java.util.concurrent.locks.ReentrantLock();

function locked(fn) {
  lock.lock();
  try {
    return fn();
  } finally {
    lock.unlock();
  }
}

// ---- small things ---------------------------------------------------------------------------

function shellHas(name) {
  try {
    var list = native('shell.features');
    return Array.isArray(list) && list.indexOf(name) >= 0;
  } catch (error) {
    return false;
  }
}

function readJson(path, fallback) {
  try {
    var value = axiko.files.readJson(path, fallback);
    return value === undefined || value === null ? fallback : value;
  } catch (error) {
    console.warn('holidays: не читается ' + path + ': ' + error);
    return fallback;
  }
}

function writeJson(path, value) {
  axiko.files.writeJson(path, value);
}

function today() {
  return calendar.today(new Date());
}

function nowMinutes() {
  var date = new Date();
  return date.getHours() * 60 + date.getMinutes();
}

function granted(name) {
  try {
    return context.checkSelfPermission('android.permission.' + name) === 0;
  } catch (error) {
    return false;
  }
}

function safely(what, fn) {
  try {
    return fn();
  } catch (error) {
    console.error('holidays: ' + what + ': ' + (error && error.message ? error.message : error));
    return null;
  }
}

function notify(options) {
  var payload = { title: options.title, text: options.text, open: options.open || SCREEN };
  // Buttons in the shade only when the shell can run them; otherwise a tap opens the screen.
  if (options.actions && shellHas('notify.actions')) payload.actions = options.actions;
  return safely('уведомление', function () { return axiko.notify(payload); });
}

function changed() {
  safely('событие', function () { emit('holidays.changed', { at: Date.now() }); });
  safely('виджет', function () { axiko.widget.refresh('holidays'); });
}

// ---- settings, state, records -----------------------------------------------------------------

function loadSettings() {
  return config.normalize(readJson(SETTINGS, {}));
}

function loadState() {
  var state = readJson(STATE, {});
  if (!state || typeof state !== 'object') state = {};
  state.sent = state.sent || {};
  return state;
}

function saveState(state) {
  // What was reminded is remembered for a year and a bit: enough to never repeat, small forever.
  var horizon = calendar.addDays(today(), -400);
  Object.keys(state.sent).forEach(function (key) {
    if (String(state.sent[key]) < horizon) delete state.sent[key];
  });
  writeJson(STATE, state);
}

/** What went out: { 'personId:YYYY-MM-DD': { day, way, text } }. */
function loadSent() {
  var sent = readJson(SENT, {});
  return sent && typeof sent === 'object' && !Array.isArray(sent) ? sent : {};
}

function sentKey(id, date) {
  return String(id) + ':' + date;
}

function isSent(id, date) {
  return Boolean(loadSent()[sentKey(id, date)]);
}

/** Drafts: { 'personId:YYYY-MM-DD': { text, by, at } }. */
function loadDrafts() {
  var drafts = readJson(DRAFTS, {});
  return drafts && typeof drafts === 'object' && !Array.isArray(drafts) ? drafts : {};
}

function prune(map, settings, stamp) {
  var horizon = Date.now() - settings.keepDays * DAY_MS;
  Object.keys(map).forEach(function (key) {
    if (Number(stamp(map[key])) < horizon) delete map[key];
  });
}

function saveSent(sent, settings) {
  prune(sent, settings, function (entry) { return Date.parse(entry.day); });
  writeJson(SENT, sent);
}

function saveDrafts(drafts, settings) {
  prune(drafts, settings, function (entry) { return entry.at; });
  writeJson(DRAFTS, drafts);
}

// ---- who has a date: contacts and the owner's own list ----------------------------------------

function readContacts() {
  if (!granted('READ_CONTACTS')) return null;
  return safely('контакты', function () {
    var events = axiko.rows('content://com.android.contacts/data', ['contact_id', 'display_name', 'data1', 'data2'],
      "mimetype = 'vnd.android.cursor.item/contact_event' and (data2 = 3 or data2 = 1)", null, null, 5000);
    var phones = axiko.rows('content://com.android.contacts/data', ['contact_id', 'data1', 'data2', 'is_primary', 'is_super_primary'],
      "mimetype = 'vnd.android.cursor.item/phone_v2'", null, null, 20000);
    return birthdays.fromRows(events, birthdays.pickPhones(phones));
  });
}

function manualList() {
  var list = readJson(PEOPLE, []);
  return birthdays.fromManual(Array.isArray(list) ? list : []);
}

function saveManual(list) {
  writeJson(PEOPLE, list);
}

/** { list: everyone with a date (muted marked), source, unreadable }. options.cached: the saved contacts when there are. */
function allPeople(settings, options) {
  options = options || {};
  var saved = readJson(CONTACTS, null);
  var list = options.cached && saved && Array.isArray(saved.list) ? saved.list : null;
  var source = list ? 'cache' : 'contacts';
  var unreadable = [];
  if (!list) {
    list = readContacts();
    if (list) {
      unreadable = list.unreadable || [];
      var plain = list.map(function (person) { return person; });
      if (!saved || JSON.stringify(saved.list) !== JSON.stringify(plain)) {
        safely('кэш контактов', function () { writeJson(CONTACTS, { at: Date.now(), list: plain }); });
      }
      list = plain;
    } else {
      list = saved && Array.isArray(saved.list) ? saved.list : [];
      source = saved ? 'cache' : 'none';
    }
  }
  list = list.map(function (person) {
    var copy = {};
    Object.keys(person).forEach(function (key) { copy[key] = person[key]; });
    copy.kind = copy.kind || 'birthday';
    copy.contact = copy.contact || copy.id;
    copy.phone = copy.phone || '';
    return copy;
  });
  return { list: birthdays.markMuted(list.concat(manualList()), settings), source: source, unreadable: unreadable };
}

/** Everyone with the date that matters now (next, inDays, age, sent). */
function scheduled(settings, day, options) {
  var found = allPeople(settings, options);
  var sent = loadSent();
  var list = birthdays.schedule(found.list, day, {
    late: settings.lateDays,
    sent: function (id, date) { return Boolean(sent[sentKey(id, date)]); }
  });
  return { list: list, source: found.source, unreadable: found.unreadable };
}

function findPerson(settings, who, options) {
  var list = scheduled(settings, today(), options || { cached: true }).list;
  var wanted = String(who === undefined || who === null ? '' : who).trim();
  var lower = wanted.toLowerCase();
  if (!wanted) return null;
  return list.filter(function (person) { return person.id === wanted; })[0] ||
    list.filter(function (person) { return person.name.toLowerCase() === lower; })[0] ||
    list.filter(function (person) { return person.name.toLowerCase().indexOf(lower) === 0; })[0] || null;
}

function needPerson(settings, who) {
  var person = findPerson(settings, who);
  if (!person) throw new Error('Не нашёл человека: ' + who);
  return person;
}

/** The owner's birthday: { birthday, source: 'settings' | 'profile' | null }. */
function ownerBirthday(settings) {
  if (settings.ownerBirthday) {
    var typed = birthdays.parse(settings.ownerBirthday);
    if (typed) return { birthday: typed, source: 'settings' };
  }
  if (granted('READ_CONTACTS')) {
    var found = safely('профиль', function () {
      var rows = axiko.rows('content://com.android.contacts/profile/data', ['data1', 'data2'],
        "mimetype = 'vnd.android.cursor.item/contact_event' and data2 = 3", null, null, 5);
      for (var i = 0; i < rows.length; i++) {
        var parsed = birthdays.parse(rows[i].data1);
        if (parsed) return parsed;
      }
      return null;
    });
    if (found) return { birthday: found, source: 'profile' };
  }
  return { birthday: null, source: null };
}

// ---- reminders, the owner's own day, the award --------------------------------------------------

/** Notifies of the dates exactly remindDays ahead (once each); → the names. */
function reminders(day, settings, state, list) {
  var names = [];
  if (nowMinutes() < config.minutes(settings.remindTime)) return names;
  var sent = loadSent();
  birthdays.due(list, day, settings.remindDays, function (id, date) { return Boolean(sent[sentKey(id, date)]); }).forEach(function (person) {
    var key = 'remind:' + person.id + ':' + person.next;
    if (state.sent[key]) return;
    state.sent[key] = day;
    var words = birthdays.reminder(person);
    notify({
      title: words.title,
      text: words.text,
      open: SCREEN + '?person=' + encodeURIComponent(person.id),
      actions: [{ title: 'Не напоминать', call: MAIN, fn: 'muteFromNotice', args: { person: person.id } }]
    });
    names.push(person.name);
  });
  return names;
}

var OWNER_SYSTEM = 'Ты — ассистент Axiko. Сегодня день рождения твоего владельца. Поздравь его в 2–3 предложениях, ' +
  'по-русски, тепло и без пафоса. Ничего не выдумывай про его год и не додумывай причин. Ответь только текстом поздравления.';

function cleanText(text) {
  var value = String(text || '').trim().replace(/^["«„“]+|["»“”]+$/g, '').trim();
  return value.length > 800 ? value.slice(0, 800) : value;
}

/** The owner's own greeting: from the model when it is on, else a short line. */
exports.greeting = function (kind) {
  var settings = loadSettings();
  var owner = ownerBirthday(settings).birthday;
  var age = owner ? birthdays.age(owner, today()) : null;
  var text = null;
  if (settings.greetModel) {
    text = safely('модель', function () {
      return cleanText(require('lib/ai').ask({ role: 'holidays.greeting', system: OWNER_SYSTEM, prompt: 'Факты: ' + JSON.stringify({ turns: age }) }));
    });
  }
  return text || 'С днём рождения! Пусть этот год будет добрым, а задуманное — сбывается.';
};

function greetOwner(day, settings, state) {
  if (!settings.ownerGreet) return false;
  if (nowMinutes() < config.minutes(settings.ownerTime)) return false;
  var owner = ownerBirthday(settings).birthday;
  if (!owner || calendar.onYear(owner.month, owner.day, calendar.parse(day).year) !== day) return false;
  var key = 'greet:' + day.slice(0, 4);
  if (state.sent[key]) return false;
  state.sent[key] = day;
  notify({ title: 'С днём рождения!', text: exports.greeting('owner'), open: SCREEN });
  return true;
}

/** A greeting went out for a date: counts for «Не забыл» when it is in time (awards.js). */
function rememberGreeting(person, day, date, settings) {
  var record = awards.normalize(readJson(GREETED, null), day);
  if (awards.remember(record, person.id, day, date, settings.awardEarlyDays)) writeJson(GREETED, record);
}

/** The daily check: every person's date of the last year had a greeting in time. Once. */
function forgotAward(day, settings, list) {
  if (achieve.given(axiko.files, ACHIEVED, AWARD_KEY)) return null;
  var record = awards.normalize(readJson(GREETED, null), day);
  if (!axiko.files.exists(GREETED)) writeJson(GREETED, record);   // the counting begins today
  var people = list.filter(function (person) { return person.kind === 'birthday'; }).map(function (person) {
    return { id: person.id, name: person.name, birthday: person.birthday, close: !person.muted };
  });
  var got = awards.check(people, record, day, settings.awardYearDays, settings.awardMinPeople);
  if (!got.ok) return null;
  return achieve.give(axiko.files, require, {
    key: AWARD_KEY, source: 'holidays', category: 'Жизнь', title: 'Не забыл', icon: 'calendar', rarity: 'epic',
    text: 'Поздравления всем близким за ' + settings.awardYearDays + ' дн. отправлены вовремя — ' + got.due + ' из ' + got.due,
    at: Date.now()
  }, ACHIEVED);
}

// ---- the daily check ------------------------------------------------------------------------

/**
 * Reminds of what is due, greets the owner on their day and looks at the award. dateIso — another
 * day (for checks); options.silent — nothing is notified; options.cached — contacts as last saved.
 */
exports.check = function (dateIso, options) {
  options = options || {};
  var result = locked(function () {
    var settings = loadSettings();
    var state = loadState();
    var now = today();
    var day = dateIso ? String(dateIso).slice(0, 10) : now;
    if (!calendar.parse(day)) throw new Error('Не дата: ' + dateIso);
    var live = day === now && !options.silent;
    var list = allPeople(settings, { cached: options.cached }).list;
    var reminded = [];
    var owner = false;
    if (live) {
      reminded = safely('напоминания', function () { return reminders(day, settings, state, list); }) || [];
      owner = Boolean(safely('поздравление', function () { return greetOwner(day, settings, state); }));
      safely('ачивки', function () { forgotAward(day, settings, list); });
    }
    saveState(state);
    return { day: day, reminded: reminded, owner: owner, people: list.length };
  });
  changed();
  return result;
};

function registerJobs(settings) {
  var run = function () { safely('проверка', function () { exports.check(); }); };
  job('holidays.remind', { at: settings.remindTime }, run);
  job('holidays.owner', { at: settings.ownerTime }, run);
}

// ---- what the version before did, taken off -----------------------------------------------------
// The first versions dressed the screens for the seasons. A phone that updates may still wear one:
// the decoration layer, a theme of the module's own, a line in the assistant's memory.

function dropLegacy() {
  var state = loadState();
  if (state.legacyDone) return;
  safely('украшения', function () {
    if (axiko.files.exists('themes/_decor.css') && String(axiko.files.read('themes/_decor.css')).indexOf('/* holidays') === 0) native('theme.decor', '');
  });
  safely('тема праздника', function () {
    var themes = native('theme.list') || [];
    var has = themes.some(function (theme) { return theme.id === 'holiday'; });
    if (!has) return;
    var active = themes.filter(function (theme) { return theme.active; })[0];
    if (active && active.id === 'holiday') {
      var previous = String(state.previous || '');
      if (!themes.some(function (theme) { return theme.id === previous; })) previous = '';
      native('theme.set', previous);
    }
    native('theme.remove', 'holiday');
  });
  safely('память ассистента', function () {
    var memory = 'agent/memory.md';
    if (!axiko.files.exists(memory)) return;
    var body = axiko.files.read(memory);
    if (body.indexOf('<!-- holidays -->') < 0) return;
    var lines = body.split('\n').filter(function (line) { return line.indexOf('<!-- holidays -->') < 0; });
    axiko.files.write(memory, lines.join('\n'));
  });
  safely('свои поводы', function () {
    // The owner's own occasions that came every year become dates in the new list.
    var own = readJson(DATA + '/own.json', []);
    var list = readJson(PEOPLE, []);
    (Array.isArray(own) ? own : []).forEach(function (occasion) {
      var found = occasion && occasion.rule && /^(\d{2})-(\d{2})$/.exec(String(occasion.rule.fixed || ''));
      if (!found) return;
      var entry = birthdays.cleanManual({
        id: String(occasion.id), name: occasion.title, kind: 'other',
        date: found[2] + '.' + found[1] + (occasion.since ? '.' + occasion.since : '')
      });
      if (entry && !list.some(function (item) { return item.id === entry.id; })) list.push(entry);
    });
    if (list.length) saveManual(list);
    ['own.json', 'history.json'].forEach(function (name) {
      if (axiko.files.exists(DATA + '/' + name)) axiko.files.remove(DATA + '/' + name);
    });
  });
  ['mode', 'css', 'applied', 'key', 'themeSig', 'previous', 'preview', 'offKey', 'ownerChose', 'ownerChoseKey', 'confettiOn',
    'firstOpen', 'unlockDay', 'firstSnow', 'weather', 'weatherAt', 'geo', 'at'].forEach(function (name) { delete state[name]; });
  state.legacyDone = true;
  saveState(state);
}

exports.start = function () {
  var settings = loadSettings();
  safely('прежнее оформление', function () { locked(dropLegacy); });
  registerJobs(settings);
  // The phone may have slept through the job: the first unlock of the evening catches up.
  on('screen', function (event) {
    if (event && event.state === 'unlocked') spawn(function () { safely('разблокировка', function () { exports.check(null, { cached: true }); }); });
  }, 'holidays.screen');
  safely('инструмент агента', writeTool);
  spawn(function () { safely('запуск', function () { exports.check(); }); });
  return true;
};

/** Stops the jobs and removes the agent's tool (before removing the module). */
exports.stop = function () {
  safely('задачи', function () {
    unjob('holidays.remind');
    unjob('holidays.owner');
  });
  safely('инструмент агента', function () { if (axiko.files.exists(TOOL_FILE)) axiko.files.remove(TOOL_FILE); });
  changed();
  return true;
};

// ---- the agent's tool ------------------------------------------------------------------------
// The agent on the phone never sees this module's README: what it can ask for by voice («какие дни
// рождения на этой неделе», «не напоминай про Петю», «напиши поздравление Ане») it learns from
// tools/holidays.js, written on every start when missing or different.

var TOOL_FILE = 'tools/holidays.js';

var TOOL = [
  '// Written by modules/holidays on start: the agents\' way to the holidays module.',
  "exports.name = 'holidays';",
  "exports.description = 'Дни рождения и другие даты людей. «Какие дни рождения на этой неделе» — upcoming с days 7 (без days — на срок из настроек). «Напиши поздравление Ане» — draft с who: черновик по тону владельца, он ничего не отправляет; текст владелец правит и отправляет сам на экране модуля. «Не напоминай про Петю» — mute с who, вернуть — unmute. «Поздравил Аню» — sent с who. Новая дата («день рождения Пети 02.03», «годовщина свадьбы 14.06») — add с name, date, kind (birthday, anniversary, other) и по желанию phone. Модуль никому не пишет сам.';",
  "exports.parameters = { type: 'object', properties: {",
  "  action: { type: 'string', enum: ['upcoming', 'draft', 'mute', 'unmute', 'sent', 'add'] },",
  "  days: { type: 'integer', description: 'upcoming: на сколько дней вперёд' },",
  "  who: { type: 'string', description: 'draft, mute, unmute, sent: имя человека' },",
  "  name: { type: 'string', description: 'add: имя человека или название даты' },",
  "  date: { type: 'string', description: 'add: дата 14.06 (каждый год) или 14.06.1990 (с годом)' },",
  "  kind: { type: 'string', enum: ['birthday', 'anniversary', 'other'], description: 'add: что за дата (по умолчанию день рождения)' },",
  "  phone: { type: 'string', description: 'add: номер для SMS (по желанию)' }",
  "}, required: ['action'] };",
  'exports.run = function (args) {',
  "  if (!require('lib/axiko').files.exists('modules/holidays/main.js')) return 'Модуль «Праздники» не установлен';",
  "  return require('modules/holidays/main.js').tool(args || {});",
  '};',
  ''
].join('\n');

function writeTool() {
  if (!axiko.files.exists(TOOL_FILE) || axiko.files.read(TOOL_FILE) !== TOOL) axiko.files.write(TOOL_FILE, TOOL);
}

/** What the tool says about a date: short. */
function brief(person) {
  var out = { name: person.name, kind: person.kind, date: person.next, inDays: person.inDays, when: birthdays.when(person.inDays) };
  if (person.age) out.age = person.age;
  if (person.sent) out.sent = true;
  if (person.muted) out.muted = true;
  return out;
}

/** tools/holidays.js: { action: 'upcoming' | 'draft' | 'mute' | 'unmute' | 'sent' | 'add', … }. */
exports.tool = function (args) {
  args = args || {};
  var days = args.days === undefined || args.days === null || args.days === '' || isNaN(Number(args.days)) ? null : Math.max(0, Math.round(Number(args.days)));
  switch (args.action) {
    case 'upcoming':
      return exports.upcoming(days);
    case 'draft':
      if (!args.who) return 'Нужно имя: who';
      var entry = exports.draft(args.who);
      return { name: entry.name, text: entry.text, note: 'Черновик не отправлен: владелец правит и отправляет его на экране «Праздники».' };
    case 'mute':
    case 'unmute':
      if (!args.who) return 'Нужно имя: who';
      return exports.mute(args.who, args.action === 'mute');
    case 'sent':
      if (!args.who) return 'Нужно имя: who';
      return exports.markSent(args.who, 'manual');
    case 'add':
      return exports.addPerson({ name: args.name, date: args.date, kind: args.kind, phone: args.phone });
  }
  return 'Неизвестное действие: ' + args.action;
};

// ---- what the screen and the agent call ----------------------------------------------------

/** Dates from today for that many days (the setting when not given), soonest first. */
exports.upcoming = function (days) {
  var settings = loadSettings();
  var limit = days === null || days === undefined ? settings.soonDays : days;
  return scheduled(settings, today()).list.filter(function (person) { return person.inDays <= limit; }).map(brief);
};

/** One row for the screen: the facts a card needs. */
function row(person, sent) {
  var year = calendar.parse(person.next).year;
  var mark = sent[sentKey(person.id, person.next)] || sent[sentKey(person.id, calendar.onYear(person.birthday.month, person.birthday.day, year))] || null;
  return {
    id: person.id,
    name: person.name,
    kind: person.kind,
    birthday: person.birthday,
    next: person.next,
    inDays: person.inDays,
    when: birthdays.when(person.inDays),
    age: person.age,
    muted: Boolean(person.muted),
    sent: Boolean(person.sent),
    way: mark ? mark.way : null,
    hasPhone: Boolean(person.phone),
    source: person.source
  };
}

/** The list for the screen, the owner's own date and the settings that shape the list. */
exports.people = function () {
  var settings = loadSettings();
  var day = today();
  var found = scheduled(settings, day);
  var sent = loadSent();
  var owner = ownerBirthday(settings);
  var ownerInfo = { birthday: owner.birthday, source: owner.source };
  if (owner.birthday) {
    ownerInfo.next = birthdays.next(owner.birthday, day);
    ownerInfo.inDays = calendar.diff(day, ownerInfo.next);
    ownerInfo.age = birthdays.age(owner.birthday, ownerInfo.next);
  }
  return {
    day: day,
    permission: { contacts: granted('READ_CONTACTS') },
    source: found.source,
    people: found.list.map(function (person) { return row(person, sent); }),
    unreadable: found.unreadable,
    owner: ownerInfo,
    soonDays: settings.soonDays,
    remindDays: settings.remindDays,
    remindTime: settings.remindTime
  };
};

/** Asks for access to the contacts (from the screen only — the system dialog needs it). */
exports.requestAccess = function () {
  var ok = Boolean(safely('разрешение', function () { return axiko.permission(['READ_CONTACTS']); }));
  if (ok) spawn(function () { safely('проверка', function () { exports.check(null, { silent: true }); }); });
  return { contacts: ok };
};

/** Mutes the reminders of a person (or brings them back). */
exports.mute = function (who, on) {
  var settings = loadSettings();
  var person = needPerson(settings, who);
  locked(function () {
    var raw = readJson(SETTINGS, {});
    raw.people = config.normalize(raw).people;
    if (on === false) delete raw.people[person.id];
    else raw.people[person.id] = { mute: true, name: person.name };
    writeJson(SETTINGS, config.normalize(raw));
  });
  changed();
  return { id: person.id, name: person.name, muted: on !== false };
};

/** The button of a reminder in the shade: no more reminders about this person. */
exports.muteFromNotice = function (args) {
  return exports.mute(args && args.person, true);
};

// ---- the greeting ----------------------------------------------------------------------------

var GREETING_SYSTEM = 'Ты помогаешь владельцу поздравить человека. Напиши черновик сообщения от лица владельца: ' +
  'по-русски, 2–4 предложения. Пиши в тоне владельца: он описан в поле tone; если есть toneSample — подражай манере ' +
  'владельца (длина, обращение, пунктуация), но не копируй пример. Опирайся только на факты; не выдумывай общих ' +
  'воспоминаний, событий и подробностей о человеке. Если в notes сказано, как владелец обращается к этому человеку, — ' +
  'обращайся так же. Если есть lastYear — не повторяй его. Если есть avoid — напиши иначе. Ответь только текстом сообщения, ' +
  'без кавычек и пояснений.';

var OCCASIONS = { birthday: 'день рождения', anniversary: 'годовщина', other: 'другой праздник' };

/** The text last year (or earlier) that went to this person, to not repeat it. */
function lastSentText(id, date) {
  var sent = loadSent();
  var best = null;
  Object.keys(sent).forEach(function (key) {
    var at = key.lastIndexOf(':');
    if (key.slice(0, at) !== String(id) || key.slice(at + 1) >= date || !sent[key].text) return;
    if (!best || key > best.key) best = { key: key, text: sent[key].text };
  });
  return best ? best.text : null;
}

function modelText(person, settings, avoid) {
  var first = person.name.split(/\s+/)[0];
  var notes = [];
  safely('память', function () {
    notes = require('lib/memory').search(first, 5).map(function (note) { return String(note.text); })
      .filter(function (note) { return note.toLowerCase().indexOf(first.toLowerCase()) >= 0; }).slice(0, 3);
  });
  var facts = { who: person.name, occasion: OCCASIONS[person.kind] || OCCASIONS.birthday, turns: person.age, date: person.next, tone: settings.tone, notes: notes };
  if (settings.toneSample) facts.toneSample = settings.toneSample;
  var last = lastSentText(person.id, person.next);
  if (last) facts.lastYear = last;
  if (avoid) facts.avoid = avoid;
  return cleanText(require('lib/ai').ask({ role: 'holidays.greeting', system: GREETING_SYSTEM, prompt: 'Факты: ' + JSON.stringify(facts) }));
}

function entryOf(person, draft) {
  return {
    id: person.id,
    name: person.name,
    kind: person.kind,
    date: person.next,
    text: draft.text,
    by: draft.by,
    at: draft.at,
    hasPhone: Boolean(person.phone),
    sent: Boolean(person.sent)
  };
}

/**
 * The draft for a person's date: the saved one, or a new one (options.again — another variant than
 * the saved). { id, name, kind, date, text, by: 'model' | 'template' | 'owner', at, hasPhone, sent }.
 * Never sent by the module.
 */
exports.draft = function (who, options) {
  options = options || {};
  var settings = loadSettings();
  var person = needPerson(settings, who);
  var key = sentKey(person.id, person.next);
  var drafts = loadDrafts();
  if (drafts[key] && !options.again) return entryOf(person, drafts[key]);
  var text = null;
  var by = 'template';
  if (settings.greetModel) {
    text = safely('модель', function () { return modelText(person, settings, drafts[key] ? drafts[key].text : null); });
    if (text) by = 'model';
  }
  if (!text) text = birthdays.template(person);
  var draft = { text: text, by: by, at: Date.now() };
  locked(function () {
    var fresh = loadDrafts();
    fresh[key] = draft;
    saveDrafts(fresh, settings);
  });
  return entryOf(person, draft);
};

/** The owner's own wording of a draft is kept for the date. */
exports.saveDraft = function (who, text) {
  var settings = loadSettings();
  var person = needPerson(settings, who);
  var clean = String(text || '').trim().slice(0, 1000);
  if (!clean) throw new Error('Текст пустой');
  locked(function () {
    var drafts = loadDrafts();
    drafts[sentKey(person.id, person.next)] = { text: clean, by: 'owner', at: Date.now() };
    saveDrafts(drafts, settings);
  });
  return true;
};

/** Opens the message app with the number and the text filled in. The owner taps send there. */
function composeSms(phone, text) {
  try {
    var intent = new android.content.Intent(android.content.Intent.ACTION_SENDTO, android.net.Uri.parse('smsto:' + phone));
    intent.putExtra('sms_body', String(text));
    intent.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
    context.startActivity(intent);
  } catch (error) {
    axiko.openUrl('sms:' + phone + '?body=' + encodeURIComponent(String(text)));
  }
}

/** Remembers that a greeting went out for the person's current date (the list marks «поздравлен»). */
function remember(person, way, text, settings) {
  var day = today();
  locked(function () {
    var sent = loadSent();
    sent[sentKey(person.id, person.next)] = { day: day, way: way, text: String(text || '') };
    saveSent(sent, settings);
  });
  if (person.kind === 'birthday' && !person.muted) safely('ачивки', function () { rememberGreeting(person, day, person.next, settings); });
  changed();
}

/** The message app with the draft: { ok, phone }. The owner taps send; the date is marked as greeted. */
exports.sendSms = function (who, text) {
  var settings = loadSettings();
  var person = needPerson(settings, who);
  if (!person.phone) throw new Error('У человека нет номера');
  var body = String(text || '').trim();
  if (!body) throw new Error('Текст пустой');
  composeSms(person.phone, body);
  remember(person, 'sms', body, settings);
  return { ok: true, phone: person.phone };
};

/** The system «share» sheet with the draft; the date is marked as greeted. */
exports.share = function (who, text) {
  var settings = loadSettings();
  var person = needPerson(settings, who);
  var body = String(text || '').trim();
  if (!body) throw new Error('Текст пустой');
  axiko.share(body, person.name);
  remember(person, 'share', body, settings);
  return { ok: true };
};

exports.copy = function (text) {
  axiko.clipboard.set(String(text || ''));
  return true;
};

/** Marks the date as greeted without sending anything from here (a call, a visit, another app). */
exports.markSent = function (who, way) {
  var settings = loadSettings();
  var person = needPerson(settings, who);
  var drafts = loadDrafts();
  var draft = drafts[sentKey(person.id, person.next)];
  remember(person, way || 'manual', draft ? draft.text : '', settings);
  return { id: person.id, name: person.name, date: person.next, sent: true };
};

/** Takes the «поздравлен» mark off the person's current date. */
exports.unmarkSent = function (who) {
  var settings = loadSettings();
  var person = needPerson(settings, who);
  locked(function () {
    var sent = loadSent();
    var year = calendar.parse(person.next).year;
    delete sent[sentKey(person.id, person.next)];
    delete sent[sentKey(person.id, calendar.onYear(person.birthday.month, person.birthday.day, year))];
    saveSent(sent, settings);
  });
  changed();
  return { id: person.id, name: person.name, sent: false };
};

/** Opens the person's card in Contacts. */
exports.openContact = function (id) {
  id = String(id || '').split(':')[0];
  if (!/^\d+$/.test(id)) return false;
  axiko.openUrl('content://com.android.contacts/contacts/' + id);
  return true;
};

// ---- the owner's own dates ---------------------------------------------------------------------

/**
 * Adds a date: { name, date: '14.06' | '14.06.1990', kind: 'birthday' | 'anniversary' | 'other',
 * phone }. Kept in data/holidays/people.json.
 */
exports.addPerson = function (input) {
  input = input || {};
  var entry = birthdays.cleanManual({ id: 'm-' + Date.now().toString(36), name: input.name, date: input.date, kind: input.kind, phone: input.phone });
  if (!entry) {
    if (!String(input.name || '').trim()) throw new Error('Нужно имя');
    throw new Error('Не понимаю дату «' + (input.date || '') + '». Пример: 14.06 или 14.06.1990');
  }
  locked(function () {
    var list = readJson(PEOPLE, []);
    list.push(entry);
    saveManual(list);
  });
  changed();
  return { id: entry.id, name: entry.name, kind: entry.kind };
};

/** Changes a date the owner added. */
exports.updatePerson = function (id, input) {
  var done = locked(function () {
    var list = readJson(PEOPLE, []);
    var at = -1;
    list.forEach(function (item, index) { if (item.id === id) at = index; });
    if (at < 0) return null;
    var old = list[at];
    var date = input && input.date !== undefined ? input.date : (old.birthday.year ? old.birthday.day + '.' + old.birthday.month + '.' + old.birthday.year : old.birthday.day + '.' + old.birthday.month);
    var entry = birthdays.cleanManual({
      id: id,
      name: input && input.name !== undefined ? input.name : old.name,
      date: date,
      kind: input && input.kind !== undefined ? input.kind : old.kind,
      phone: input && input.phone !== undefined ? input.phone : old.phone
    });
    if (!entry) return false;
    list[at] = entry;
    saveManual(list);
    return true;
  });
  if (done === null) throw new Error('Нет такой даты');
  if (done === false) throw new Error('Не понимаю дату «' + (input.date || '') + '». Пример: 14.06 или 14.06.1990');
  changed();
  return true;
};

exports.removePerson = function (id) {
  var removed = locked(function () {
    var list = readJson(PEOPLE, []);
    var left = list.filter(function (item) { return item.id !== id; });
    if (left.length === list.length) return false;
    saveManual(left);
    return true;
  });
  if (!removed) throw new Error('Нет такой даты');
  changed();
  return true;
};

/** The dates the owner added, as they are kept (for editing). */
exports.manual = function () {
  return manualList();
};

// ---- settings, the widget, other modules ---------------------------------------------------------

/** { values, schema } for the «Настройки» tab. */
exports.settings = function () {
  return { values: loadSettings(), schema: config.SCHEMA };
};

/** Saves the settings (the muted people stay unless given) and sets the jobs anew. */
exports.saveSettings = function (values) {
  var merged = locked(function () {
    var raw = readJson(SETTINGS, {});
    var next = {};
    Object.keys(raw).forEach(function (key) { next[key] = raw[key]; });
    Object.keys(values || {}).forEach(function (key) {
      if (key === 'people' && (!values.people || typeof values.people !== 'object')) return;
      next[key] = values[key];
    });
    var clean = config.normalize(next);
    writeJson(SETTINGS, clean);
    return clean;
  });
  registerJobs(merged);
  changed();
  return merged;
};

/** The home-screen widget: the next dates. */
exports.widget = function () {
  var settings = loadSettings();
  var list = scheduled(settings, today(), { cached: true }).list.filter(function (person) { return !person.muted; }).slice(0, 4);
  var lines = list.map(function (person) { return birthdays.when(person.inDays) + ': ' + person.name; });
  return { title: 'Праздники', text: lines.length ? lines.join('\n') : 'Дат пока нет', open: SCREEN };
};

/** For other modules (Обои дня, Сказки на ночь): the owner's own birthday is the occasion of the day. */
exports.occasionToday = function (dateIso) {
  var settings = loadSettings();
  var day = dateIso ? String(dateIso).slice(0, 10) : today();
  var owner = ownerBirthday(settings).birthday;
  if (!owner || !calendar.parse(day) || calendar.onYear(owner.month, owner.day, calendar.parse(day).year) !== day) return null;
  return { id: 'birthday-owner', title: 'Ваш день рождения', decor: null, wallpaper: 'festive lights bokeh' };
};
