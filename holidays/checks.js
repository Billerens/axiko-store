// Checks of the holidays module on the phone (module_check holidays). The date checks are pure; the
// rest reads the list and the settings as they are and changes nothing. Nothing is sent, the model
// is not called, no message app is opened.
var files = require('lib/axiko').files;
var DIR = 'modules/holidays';
var SCREEN = DIR + '/ui/index.html';

function holidays() {
  return require(DIR + '/main.js');
}

function birthdays() {
  return require(DIR + '/birthdays.js');
}

exports['даты рождения из контактов: с годом, без года, iOS-1604'] = function (t) {
  var parse = birthdays().parse;
  t.equal(parse('1996-11-15'), { year: 1996, month: 11, day: 15 }, 'ISO');
  t.equal(parse('--11-15'), { year: null, month: 11, day: 15 }, 'без года');
  t.equal(parse('1604-11-15'), { year: null, month: 11, day: 15 }, 'iOS без года');
  t.equal(parse('15.11.1996'), { year: 1996, month: 11, day: 15 }, 'по-русски');
  t.equal(parse('когда-то'), null, 'мусор');
};

exports['напоминание и возраст на дату'] = function (t) {
  var lib = birthdays();
  var people = [{ id: 'x', name: 'Проверка', kind: 'birthday', birthday: { year: 1990, month: 11, day: 15 } }];
  var list = lib.schedule(people, '2026-11-14', {});
  t.equal(list[0].inDays, 1, 'до даты');
  t.equal(list[0].age, 36, 'возраст');
  t.equal(lib.reminder(list[0]).title, 'Завтра день рождения', 'заголовок');
  t.equal(lib.due(people, '2026-11-14', 1).length, 1, 'за день');
  t.equal(lib.due(people, '2026-11-14', 3).length, 0, 'не за три');
};

exports['список дат читается, у каждой есть день и срок'] = function (t) {
  var data = holidays().people();
  t.ok(Array.isArray(data.people), 'нет списка');
  data.people.forEach(function (person) {
    t.ok(person.name && /^\d{4}-\d{2}-\d{2}$/.test(person.next), 'дата: ' + JSON.stringify(person));
    t.ok(typeof person.inDays === 'number', 'срок: ' + person.name);
  });
  for (var i = 1; i < data.people.length; i++) t.ok(data.people[i - 1].inDays <= data.people[i].inDays, 'порядок по сроку');
};

exports['настройки читаются целиком и сохраняются как есть'] = function (t) {
  var now = holidays().settings();
  t.ok([0, 1, 3, 7].indexOf(now.values.remindDays) >= 0, 'за сколько напомнить: ' + now.values.remindDays);
  t.ok(/^\d{2}:\d{2}$/.test(now.values.remindTime), 'время напоминания');
  t.equal(holidays().saveSettings({}).remindDays, now.values.remindDays, 'пустое сохранение ничего не меняет');
};

exports['виджет'] = function (t) {
  var widget = holidays().widget();
  t.equal(widget.title, 'Праздники');
  t.ok(typeof widget.text === 'string' && widget.text.length > 0, 'текст');
  t.equal(widget.open, SCREEN);
};

exports['инструмент агента tools/holidays.js записан и отвечает'] = function (t) {
  t.ok(files.exists('tools/holidays.js'), 'инструмент агента не записан (start() при запуске Axiko)');
  var tool = require('tools/holidays.js');
  t.equal(tool.name, 'holidays', 'имя инструмента');
  t.ok(typeof tool.run === 'function', 'у инструмента нет run');
  t.equal(tool.parameters.properties.action['enum'], ['upcoming', 'draft', 'mute', 'unmute', 'sent', 'add'], 'действия');
  var week = holidays().tool({ action: 'upcoming', days: 7 });
  t.ok(Array.isArray(week), 'upcoming: ' + JSON.stringify(week));
  week.forEach(function (item) {
    t.ok(item.name && item.inDays <= 7, 'дата недели: ' + JSON.stringify(item));
  });
  t.equal(holidays().tool({ action: 'нет-такого' }), 'Неизвестное действие: нет-такого', 'чужое действие');
};

exports['экран открывается и показывает даты'] = function (t) {
  var expected = holidays().people().people.length;
  var page = t.screen(SCREEN + '?tab=people');
  for (var tries = 0; tries < 30 && page.eval('document.body.dataset.ready || ""', 0) !== '1'; tries++) t.wait(200);
  t.equal(page.eval('document.body.dataset.ready || ""', 0), '1', 'список не загрузился');
  t.equal(page.count('#peopleList .person'), expected, 'дат на экране');
  t.ok(page.count('#tabs .chip') === 2, 'вкладок');
};
