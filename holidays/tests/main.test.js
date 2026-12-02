// node tests/main.test.js — main.js on a pretend phone (tests/engine.js): reminders, the list, the
// greeting draft, the message app, marks of greeted people, the owner's own day, the old look taken off.
var assert = require('assert');
var engine = require('./engine.js');
var t = require('./harness.js');

// What main.js makes lives in the pretend engine's own realm: compared as plain data.
function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

var CONTACTS = [
  { contact_id: 12, display_name: 'Аня Петрова', data1: '1996-11-15', data2: 3 },
  { contact_id: 12, display_name: 'Аня Петрова', data1: '2020-11-20', data2: 1 },
  { contact_id: 31, display_name: 'Петя', data1: '--03-02', data2: 3 }
];

var PHONES = [
  { contact_id: 12, data1: '+7 (999) 111-22-33', data2: 2, is_primary: 1, is_super_primary: 0 }
];

function phoneAt(now, extra) {
  var options = { now: now, granted: ['READ_CONTACTS'], contacts: CONTACTS, phones: PHONES };
  Object.keys(extra || {}).forEach(function (key) { options[key] = extra[key]; });
  return engine.make(options);
}

t.test('напоминание: в 19:00 накануне, один раз, кнопка «Не напоминать» — только с notify.actions', function () {
  var phone = phoneAt('2026-11-14T18:00:00');
  phone.main.start();
  phone.drain();
  assert.strictEqual(phone.log.notify.length, 0, 'до 19:00 молчит');
  assert.ok(phone.log.jobs['holidays.remind'] && phone.log.jobs['holidays.owner'], 'задачи');
  assert.strictEqual(phone.log.jobs['holidays.remind'].when.at, '19:00');
  phone.at('2026-11-14T19:01:00');
  phone.log.jobs['holidays.remind'].fn();
  assert.strictEqual(phone.log.notify.length, 1);
  assert.strictEqual(phone.log.notify[0].title, 'Завтра день рождения');
  assert.strictEqual(phone.log.notify[0].text, 'Аня Петрова — исполняется 30 лет');
  assert.ok(!phone.log.notify[0].actions, 'без notify.actions — без кнопок');
  assert.ok(phone.log.notify[0].open.indexOf('?person=12') > 0);
  phone.log.jobs['holidays.remind'].fn();
  assert.strictEqual(phone.log.notify.length, 1, 'второй раз не напоминает');

  var withButtons = phoneAt('2026-11-14T19:30:00', { features: ['notify.actions'] });
  withButtons.main.check();
  assert.strictEqual(withButtons.log.notify[0].actions[0].fn, 'muteFromNotice');
  assert.deepStrictEqual(plain(withButtons.log.notify[0].actions[0].args), { person: '12' });
});

t.test('телефон проспал задачу: первая разблокировка после времени напоминания догоняет', function () {
  var phone = phoneAt('2026-11-14T17:00:00');
  phone.main.start();
  phone.drain();
  phone.main.people();
  phone.at('2026-11-14T21:30:00');
  phone.log.on.screen({ state: 'unlocked' });
  phone.drain();
  assert.strictEqual(phone.log.notify.length, 1);
  phone.log.on.screen({ state: 'unlocked' });
  phone.drain();
  assert.strictEqual(phone.log.notify.length, 1, 'один раз');
});

t.test('за сколько напомнить — настройка: 0, 1, 3, 7; время — тоже', function () {
  var phone = phoneAt('2027-02-23T19:30:00');
  phone.settings({ remindDays: 7 });
  phone.main.check();
  assert.strictEqual(phone.log.notify[0].title, 'Через 7 дней день рождения');
  assert.strictEqual(phone.log.notify[0].text, 'Петя');

  var onTheDay = phoneAt('2026-11-15T10:00:00');
  onTheDay.settings({ remindDays: 0, remindTime: '09:00' });
  onTheDay.main.check();
  assert.strictEqual(onTheDay.log.notify[0].title, 'Сегодня день рождения');

  var late = phoneAt('2026-11-14T19:30:00');
  late.settings({ remindTime: '21:00' });
  late.main.check();
  assert.strictEqual(late.log.notify.length, 0, 'раньше времени из настроек молчит');
  late.main.saveSettings({ remindTime: '20:00' });
  assert.strictEqual(late.log.jobs['holidays.remind'].when.at, '20:00', 'задача переставлена');
});

t.test('годовщина из контакта напоминает так же', function () {
  var phone = phoneAt('2026-11-19T19:30:00');
  phone.main.check();
  assert.strictEqual(phone.log.notify[0].title, 'Завтра годовщина');
  assert.strictEqual(phone.log.notify[0].text, 'Аня Петрова — 6 лет');
});

t.test('«не напоминать» у человека: молчит; вернуть — снова напоминает', function () {
  var phone = phoneAt('2026-11-14T19:30:00');
  var result = phone.main.mute('Аня', true);
  assert.deepStrictEqual(plain([result.id, result.muted]), ['12', true]);
  phone.main.check();
  assert.strictEqual(phone.log.notify.length, 0);
  assert.strictEqual(phone.main.people().people.filter(function (p) { return p.id === '12'; })[0].muted, true);
  phone.main.mute('12', false);
  phone.main.check();
  assert.strictEqual(phone.log.notify.length, 1);
  assert.throws(function () { phone.main.mute('Незнакомец', true); }, /Не нашёл/);
  phone.main.muteFromNotice({ person: '31' });
  assert.deepStrictEqual(Object.keys(plain(phone.files.readJson('data/holidays/settings.json', {}).people)), ['31']);
});

t.test('список: дни рождения и годовщины из контактов, свои даты, ближайшие первыми', function () {
  var phone = phoneAt('2026-12-03T10:00:00');
  phone.main.addPerson({ name: 'Мама', date: '20.12.1960', phone: '+7 999 000-11-22' });
  phone.main.addPerson({ name: 'Годовщина свадьбы', date: '14.06.2015', kind: 'other' });
  var list = phone.main.people();
  assert.strictEqual(list.permission.contacts, true);
  assert.deepStrictEqual(plain(list.people.map(function (p) { return p.name + ':' + p.inDays; })),
    ['Мама:17', 'Петя:89', 'Годовщина свадьбы:193', 'Аня Петрова:347', 'Аня Петрова:352'].sort(function (a, b) { return Number(a.split(':')[1]) - Number(b.split(':')[1]); }));
  var mama = list.people[0];
  assert.strictEqual(mama.age, 66);
  assert.strictEqual(mama.hasPhone, true);
  assert.strictEqual(mama.source, 'manual');
  assert.strictEqual(list.people.filter(function (p) { return p.id === '12'; })[0].hasPhone, true);
  assert.strictEqual(list.soonDays, 30);
});

t.test('свои даты: добавить, изменить, удалить; плохая дата — понятная ошибка', function () {
  var phone = phoneAt('2026-12-03T10:00:00');
  var added = phone.main.addPerson({ name: 'Сосед', date: '05.01', kind: 'birthday' });
  assert.ok(/^m-/.test(added.id));
  phone.main.updatePerson(added.id, { name: 'Сосед Иван', date: '06.01.1985', phone: '8 900 123 45 67' });
  var saved = phone.main.manual()[0];
  assert.deepStrictEqual(plain([saved.name, saved.birthday, saved.phone]), ['Сосед Иван', { year: 1985, month: 1, day: 6 }, '89001234567']);
  assert.throws(function () { phone.main.addPerson({ name: 'Х', date: '31.02' }); }, /Не понимаю дату/);
  assert.throws(function () { phone.main.addPerson({ name: '', date: '01.01' }); }, /Нужно имя/);
  assert.throws(function () { phone.main.updatePerson('нет', { name: 'Y' }); }, /Нет такой даты/);
  phone.main.removePerson(added.id);
  assert.strictEqual(phone.main.manual().length, 0);
  assert.throws(function () { phone.main.removePerson(added.id); }, /Нет такой даты/);
});

t.test('черновик: модель получает тон и пример владельца, повтор — тот же текст, «другой вариант» — новый', function () {
  var answers = ['«Аня, с днём рождения!»', 'Анечка, обнимаю!'];
  var phone = phoneAt('2026-11-14T20:00:00', { model: function () { return answers.shift(); }, memory: [{ text: 'Аня просит звать её Анечкой' }] });
  phone.settings({ tone: 'коротко и с юмором', toneSample: 'Ты лучшая, держись!' });
  var entry = phone.main.draft('12');
  assert.strictEqual(entry.text, 'Аня, с днём рождения!');
  assert.strictEqual(entry.by, 'model');
  assert.strictEqual(entry.hasPhone, true);
  assert.strictEqual(entry.date, '2026-11-15');
  assert.strictEqual(phone.log.asked[0].role, 'holidays.greeting');
  assert.ok(phone.log.asked[0].prompt.indexOf('коротко и с юмором') > 0, 'тон');
  assert.ok(phone.log.asked[0].prompt.indexOf('Ты лучшая, держись!') > 0, 'пример');
  assert.ok(phone.log.asked[0].prompt.indexOf('Анечкой') > 0, 'заметки памяти');
  assert.strictEqual(phone.main.draft('12').text, 'Аня, с днём рождения!');
  assert.strictEqual(phone.log.asked.length, 1, 'сохранённый черновик модель не гоняет');
  var again = phone.main.draft('12', { again: true });
  assert.strictEqual(again.text, 'Анечка, обнимаю!');
  assert.ok(phone.log.asked[1].prompt.indexOf('"avoid":"Аня, с днём рождения!"') > 0, 'просит иначе');
  assert.strictEqual(phone.main.draft('12').text, 'Анечка, обнимаю!', 'новый остался');
});

t.test('черновик: без модели или при её ошибке — шаблон; своя правка запоминается', function () {
  var off = phoneAt('2026-11-14T20:00:00', { model: null });
  var entry = off.main.draft('Аня');
  assert.strictEqual(entry.by, 'template');
  assert.ok(/^Аня, с днём рождения! 30 лет/.test(entry.text));
  var disabled = phoneAt('2026-11-14T20:00:00');
  disabled.settings({ greetModel: false });
  assert.strictEqual(disabled.main.draft('12').by, 'template');
  assert.strictEqual(disabled.log.asked.length, 0);
  disabled.main.saveDraft('12', '  Аня, ура!  ');
  var edited = disabled.main.draft('12');
  assert.strictEqual(edited.text, 'Аня, ура!');
  assert.strictEqual(edited.by, 'owner');
  assert.throws(function () { disabled.main.saveDraft('12', '  '); }, /Текст пустой/);
});

t.test('SMS: открывается приложение сообщений с номером и текстом; сама ничего не уходит', function () {
  var phone = phoneAt('2026-11-14T20:00:00');
  phone.main.draft('12');
  phone.main.check();
  assert.strictEqual(phone.log.sms, null, 'до нажатия ничего не открыто');
  var result = phone.main.sendSms('12', 'Аня, с днём рождения!');
  assert.deepStrictEqual(plain(result), { ok: true, phone: '+79991112233' });
  assert.strictEqual(phone.log.sms.action, 'android.intent.action.SENDTO');
  assert.strictEqual(phone.log.sms.uri, 'smsto:+79991112233');
  assert.strictEqual(phone.log.sms.extras.sms_body, 'Аня, с днём рождения!');
  assert.throws(function () { phone.main.sendSms('31', 'Привет'); }, /нет номера/);
  assert.throws(function () { phone.main.sendSms('12', '  '); }, /Текст пустой/);
});

t.test('SMS без системного интента — ссылкой sms: с текстом', function () {
  var phone = phoneAt('2026-11-14T20:00:00', { nativeSms: false });
  phone.main.sendSms('12', 'С днём рождения, Аня & co');
  assert.strictEqual(phone.log.opened, 'sms:+79991112233?body=' + encodeURIComponent('С днём рождения, Аня & co'));
});

t.test('«поздравлен»: после SMS или «поделиться» отметка в списке, копирование её не ставит, снять можно', function () {
  var phone = phoneAt('2026-11-14T20:00:00');
  var before = phone.main.people().people.filter(function (p) { return p.id === '12'; })[0];
  assert.strictEqual(before.sent, false);
  phone.main.copy('текст');
  assert.strictEqual(phone.log.clip, 'текст');
  assert.strictEqual(phone.main.people().people.filter(function (p) { return p.id === '12'; })[0].sent, false);
  phone.main.sendSms('12', 'Аня, с днём рождения!');
  var after = phone.main.people().people.filter(function (p) { return p.id === '12'; })[0];
  assert.strictEqual(after.sent, true);
  assert.strictEqual(after.way, 'sms');
  assert.strictEqual(plain(phone.files.readJson('data/holidays/sent.json', {}))['12:2026-11-15'].text, 'Аня, с днём рождения!');
  phone.main.check();
  assert.strictEqual(phone.log.notify.length, 0, 'поздравленному не напоминает');
  phone.main.unmarkSent('12');
  assert.strictEqual(phone.main.people().people.filter(function (p) { return p.id === '12'; })[0].sent, false);
  phone.main.share('Петя', 'Привет, Петя!');
  assert.deepStrictEqual(plain(phone.log.shared), { text: 'Привет, Петя!', title: 'Петя' });
  assert.strictEqual(phone.main.people().people.filter(function (p) { return p.id === '31'; })[0].way, 'share');
  phone.main.markSent('Аня', 'manual');
  assert.strictEqual(phone.main.people().people.filter(function (p) { return p.id === '12'; })[0].way, 'manual');
});

t.test('«поздравлен» держится до конца года; в следующем году — снова не поздравлен', function () {
  var phone = phoneAt('2026-11-15T08:00:00');
  phone.main.sendSms('12', 'Аня, с днём рождения!');
  phone.at('2026-12-03T10:00:00');
  var row = phone.main.people().people.filter(function (p) { return p.id === '12'; })[0];
  assert.strictEqual(row.sent, true);
  assert.strictEqual(row.next, '2027-11-15');
  phone.at('2027-11-14T10:00:00');
  row = phone.main.people().people.filter(function (p) { return p.id === '12'; })[0];
  assert.strictEqual(row.sent, false);
  assert.strictEqual(row.age, 31);
  phone.main.draft('12');
  assert.ok(phone.log.asked.length === 1);
});

t.test('не поздравленный вовремя остаётся в списке после даты; поздравление за опоздавший день', function () {
  var phone = phoneAt('2026-11-17T10:00:00');
  var row = phone.main.people().people.filter(function (p) { return p.id === '12'; })[0];
  assert.strictEqual(row.inDays, -2);
  assert.strictEqual(row.when, '2 дня назад');
  assert.strictEqual(phone.main.draft('12').date, '2026-11-15');
  phone.main.sendSms('12', 'Прости, что с опозданием!');
  row = phone.main.people().people.filter(function (p) { return p.id === '12'; })[0];
  assert.strictEqual(row.next, '2027-11-15');
  assert.strictEqual(row.sent, true);
  phone.at('2026-11-30T10:00:00');
  assert.strictEqual(phone.main.people().people.filter(function (p) { return p.id === '12'; })[0].inDays > 300, true);
});

t.test('старые отметки не хранятся дольше keepDays', function () {
  var phone = phoneAt('2026-11-15T08:00:00');
  phone.settings({ keepDays: 60 });
  phone.main.sendSms('12', 'Первое');
  phone.at('2027-03-01T08:00:00');
  phone.main.share('31', 'Второе');
  assert.deepStrictEqual(Object.keys(plain(phone.files.readJson('data/holidays/sent.json', {}))), ['31:2027-03-02']);
});

t.test('ваш день рождения: поздравление в своё время один раз; без даты, с выключателем или заранее — молчит', function () {
  var phone = engine.make({ now: '2026-06-20T08:00:00', model: 'С днём рождения! Пусть всё получится.' });
  phone.settings({ ownerBirthday: '20.06.1990' });
  phone.main.check();
  assert.strictEqual(phone.log.notify.length, 0, 'до 09:00');
  phone.at('2026-06-20T09:30:00');
  var result = phone.main.check();
  assert.strictEqual(result.owner, true);
  assert.strictEqual(phone.log.notify[0].title, 'С днём рождения!');
  assert.strictEqual(phone.log.notify[0].text, 'С днём рождения! Пусть всё получится.');
  assert.ok(phone.log.asked[0].prompt.indexOf('"turns":36') > 0);
  phone.main.check();
  assert.strictEqual(phone.log.notify.length, 1, 'один раз за год');
  assert.strictEqual(phone.main.occasionToday().id, 'birthday-owner');
  assert.strictEqual(phone.main.occasionToday('2026-06-21'), null);

  var off = engine.make({ now: '2026-06-20T10:00:00' });
  off.settings({ ownerBirthday: '20.06.1990', ownerGreet: false });
  off.main.check();
  assert.strictEqual(off.log.notify.length, 0);
  var none = engine.make({ now: '2026-06-20T10:00:00' });
  none.main.check();
  assert.strictEqual(none.log.notify.length, 0);
  var plainText = engine.make({ now: '2026-06-20T10:00:00', model: null });
  plainText.settings({ ownerBirthday: '20.06' });
  plainText.main.check();
  assert.ok(/^С днём рождения!/.test(plainText.log.notify[0].text));
});

t.test('дата владельца берётся из его карточки в контактах, когда в настройках пусто', function () {
  var phone = engine.make({ now: '2026-06-20T10:00:00', granted: ['READ_CONTACTS'], profile: [{ data1: '1990-06-20', data2: 3 }], model: null });
  assert.strictEqual(phone.main.people().owner.source, 'profile');
  assert.strictEqual(phone.main.check().owner, true);
});

t.test('без доступа к контактам: список из кэша и свои даты; доступ запрашивается с экрана', function () {
  var phone = engine.make({ now: '2026-11-14T10:00:00', contacts: CONTACTS });
  phone.main.addPerson({ name: 'Мама', date: '20.12.1960' });
  var list = phone.main.people();
  assert.strictEqual(list.permission.contacts, false);
  assert.deepStrictEqual(plain(list.people.map(function (p) { return p.name; })), ['Мама']);
  assert.deepStrictEqual(plain(phone.main.requestAccess()), { contacts: true });
  assert.deepStrictEqual(plain(phone.log.permission), [['READ_CONTACTS']]);
});

t.test('прежнее оформление снимается один раз: слой, тема, строка в памяти; свои поводы становятся датами', function () {
  var phone = phoneAt('2026-12-03T10:00:00', {
    themes: [{ id: 'midnight', active: false }, { id: 'holiday', active: true }]
  });
  phone.disk['themes/_decor.css'] = '/* holidays: new-year */ body::before {}';
  phone.disk['agent/memory.md'] = '- Привычка\n- Сегодня 1 апреля <!-- holidays -->\n';
  phone.disk['data/holidays/own.json'] = JSON.stringify([
    { id: 'own-1', title: 'Годовщина свадьбы', rule: { fixed: '06-14' }, since: 2015 },
    { id: 'own-2', title: 'Разовое', rule: { date: '2027-01-01' } }
  ]);
  phone.disk['data/holidays/history.json'] = '[]';
  phone.disk['data/holidays/state.json'] = JSON.stringify({ previous: 'midnight', mode: 'theme', css: 'x', sent: {} });
  phone.main.start();
  phone.drain();
  var calls = plain(phone.log.native).map(function (call) { return call.join(':'); });
  assert.ok(calls.indexOf('theme.decor:') >= 0, 'слой снят');
  assert.ok(calls.indexOf('theme.set:midnight') >= 0, 'тема владельца вернулась');
  assert.ok(calls.indexOf('theme.remove:holiday') >= 0, 'тема праздника удалена');
  assert.strictEqual(phone.disk['agent/memory.md'], '- Привычка\n');
  assert.strictEqual(phone.disk['data/holidays/own.json'], undefined);
  assert.strictEqual(phone.disk['data/holidays/history.json'], undefined);
  assert.deepStrictEqual(plain(phone.main.manual().map(function (p) { return [p.name, p.kind, p.birthday]; })),
    [['Годовщина свадьбы', 'other', { year: 2015, month: 6, day: 14 }]]);
  assert.strictEqual(phone.state().mode, undefined);
  assert.strictEqual(phone.state().legacyDone, true);
  var before = phone.log.native.length;
  phone.main.start();
  phone.drain();
  assert.strictEqual(phone.log.native.slice(before).filter(function (call) { return call[0] === 'theme.remove'; }).length, 0, 'второй раз не трогает');
});

t.test('виджет: ближайшие даты без заглушённых', function () {
  var phone = phoneAt('2026-11-14T10:00:00');
  phone.main.people();
  phone.main.mute('Петя', true);
  var widget = phone.main.widget();
  assert.strictEqual(widget.title, 'Праздники');
  assert.strictEqual(widget.text, 'Завтра: Аня Петрова\nЧерез 6 дней: Аня Петрова');
  assert.ok(widget.open.indexOf('ui/index.html') > 0);
});

t.test('stop() снимает задачи и инструмент', function () {
  var phone = phoneAt('2026-11-14T10:00:00');
  phone.main.start();
  phone.drain();
  assert.ok(phone.disk['tools/holidays.js']);
  phone.main.stop();
  assert.deepStrictEqual(Object.keys(phone.log.jobs), []);
  assert.strictEqual(phone.disk['tools/holidays.js'], undefined);
});

t.test('ошибок в журнале нет', function () {
  var phone = phoneAt('2026-11-14T19:30:00', { features: ['notify.actions'] });
  phone.main.start();
  phone.drain();
  phone.main.upcoming();
  phone.main.people();
  phone.main.draft('12');
  phone.main.settings();
  assert.deepStrictEqual(plain(phone.log.errors || []), []);
});

t.test('«Не забыл»: SMS всем близким вовремя за срок — в ящик ачивок без модуля, в grant() с ним', function () {
  [false, true].forEach(function (installed) {
    var phone = phoneAt('2026-11-14T20:00:00', { model: null, achievements: installed });
    phone.settings({ awardYearDays: 30, awardMinPeople: 1 });
    phone.main.check();
    assert.strictEqual(phone.disk['data/holidays/greeted.json'] !== undefined, true, 'счёт начат');
    phone.main.sendSms('12', 'Аня, с днём рождения!');
    phone.at('2026-12-15T12:00:00');
    phone.main.check();
    var box = phone.files.readJson('data/games/achievements-outbox.json', []);
    var got = installed ? phone.log.granted : box;
    assert.deepStrictEqual(plain(got.map(function (item) { return item.key; })), ['holidays/not-forgotten'], installed ? 'grant' : 'ящик');
    assert.strictEqual(installed ? box.length : phone.log.granted.length, 0);
    assert.strictEqual(got[0].category, 'Жизнь');
    phone.main.check();
    assert.strictEqual((installed ? phone.log.granted : phone.files.readJson('data/games/achievements-outbox.json', [])).length, 1, 'один раз');
  });
});

t.test('«Не забыл»: без поздравления, с опозданием или только черновик — ачивки нет', function () {
  var phone = phoneAt('2026-11-14T20:00:00', { model: null });
  phone.settings({ awardYearDays: 30, awardMinPeople: 1 });
  phone.main.check();
  phone.main.draft('12');
  phone.at('2026-11-16T12:00:00');
  phone.main.sendSms('12', 'С опозданием');   // after the birthday: does not count
  phone.at('2026-12-15T12:00:00');
  phone.main.check();
  assert.strictEqual(phone.disk['data/games/achievements-outbox.json'], undefined);
});

t.done('main');
