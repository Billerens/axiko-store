// The holidays screen. Logic lives in the engine (modules/holidays/main.js); this page shows the
// dates of people ahead (contacts and the owner's own), a greeting sheet per person and the
// settings. Names and texts written by the owner or a model go in through ui.raw.
(function () {
  const MAIN = 'modules/holidays/main.js';
  const TABS = [['people', 'Даты'], ['settings', 'Настройки']];
  const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  const KINDS = [['birthday', 'День рождения'], ['anniversary', 'Годовщина'], ['other', 'Другая дата']];
  const h = ui.h;
  const $ = (id) => document.getElementById(id);
  const call = (fn, ...args) => axiko.call(MAIN, fn, ...args);

  const view = {
    tab: null,
    data: null,
    settings: null,
    closeSheet: null,
    asked: new URLSearchParams(location.search).get('person')
  };

  // ---- small helpers ----------------------------------------------------------------------------

  function errorText(error) {
    return String(error && error.message ? error.message : error).replace(/^Error:\s*/, '');
  }

  /** Calls the engine; a failure is told in a toast and gives null. */
  async function run(fn, ...args) {
    try {
      return await call(fn, ...args);
    } catch (error) {
      ui.toast(errorText(error));
      return null;
    }
  }

  function plural(n, one, few, many) {
    const tens = Math.abs(n) % 100;
    const units = tens % 10;
    if (tens > 10 && tens < 20) return many;
    if (units === 1) return one;
    if (units >= 2 && units <= 4) return few;
    return many;
  }

  function years(n) {
    return n + ' ' + plural(n, 'год', 'года', 'лет');
  }

  /** '2026-11-15' → '15 ноября'. */
  function isoText(iso) {
    const found = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
    return found ? Number(found[3]) + ' ' + MONTHS[Number(found[2]) - 1] : '';
  }

  function ageLine(person) {
    if (!person.age) return null;
    if (person.kind === 'anniversary') return ui.t('{} вместе', years(person.age));
    if (person.kind === 'other') return ui.t('прошло {}', years(person.age));
    return person.inDays < 0 ? ui.t('исполнилось {}', years(person.age)) : ui.t('исполняется {}', years(person.age));
  }

  function debounce(fn, ms) {
    let timer = null;
    return function () {
      clearTimeout(timer);
      timer = setTimeout(fn, ms);
    };
  }

  function closeAny() {
    if (view.closeSheet) {
      const close = view.closeSheet;
      view.closeSheet = null;
      close();
    }
  }

  function openSheet(content) {
    closeAny();
    view.closeSheet = ui.sheet(content, () => { view.closeSheet = null; });
  }

  function closeButton() {
    return h('button', { class: 'icon-btn', 'aria-label': 'Закрыть', onclick: closeAny }, ui.icon('close'));
  }

  // ---- the list of dates -----------------------------------------------------------------------

  async function loadPeople() {
    const data = await run('people');
    if (!data) return;
    view.data = data;
    renderAccess();
    renderPeople();
    document.body.dataset.ready = '1';
    if (view.asked) {
      const found = data.people.filter((person) => person.id === view.asked)[0];
      view.asked = null;
      if (found) openPerson(found);
    }
  }

  function renderAccess() {
    const box = $('access');
    if (view.data.permission.contacts) {
      box.replaceChildren();
      return;
    }
    box.replaceChildren(h('div', { class: 'card access-card' },
      h('div', { class: 'title' }, 'Контакты не подключены'),
      h('div', {}, h('button', { class: 'btn primary', onclick: grantContacts }, ui.icon('user'), 'Разрешить контакты'))));
  }

  async function grantContacts() {
    await run('requestAccess');
    await loadPeople();
    if (view.tab === 'settings') renderSettings();
  }

  function personRow(person) {
    const soon = person.inDays >= 0 && person.inDays <= view.data.soonDays;
    const icon = person.kind === 'birthday' ? 'heart' : 'calendar';
    const tags = [];
    if (person.sent) tags.push(h('span', { class: 'tag done' }, ui.icon('check'), 'Поздравлен'));
    if (person.muted) tags.push(h('span', { class: 'tag' }, ui.icon('bell'), 'Без напоминаний'));
    const age = ageLine(person);
    return h('button', { class: 'person', onclick: () => openPerson(person) },
      h('span', { class: 'person-ic' + (soon ? ' soon' : '') }, ui.icon(icon)),
      h('span', { class: 'text' },
        h('span', { class: 'name' }, ui.raw(person.name)),
        h('span', { class: 'sub' }, person.when, ' · ', isoText(person.next), age ? ' · ' : null, age),
        tags.length ? h('span', { class: 'tags' }, tags) : null));
  }

  function renderPeople() {
    const box = $('peopleList');
    const list = view.data.people;
    if (!list.length) {
      box.replaceChildren(h('div', { class: 'empty' }, 'Дат пока нет'),
        h('div', {}, h('button', { class: 'btn primary', onclick: () => openForm(null) }, ui.icon('plus'), 'Добавить дату')));
      return;
    }
    const soon = list.filter((person) => person.inDays <= view.data.soonDays);
    const later = list.filter((person) => person.inDays > view.data.soonDays);
    const parts = [];
    parts.push(h('h2', {}, ui.t('Ближайшие {} дн.', view.data.soonDays)));
    parts.push(soon.length ? h('div', { class: 'list' }, soon.map(personRow)) : h('div', { class: 'empty' }, 'Ближайших дат нет'));
    if (later.length) {
      parts.push(h('h2', {}, 'Дальше'));
      parts.push(h('div', { class: 'list' }, later.map(personRow)));
    }
    box.replaceChildren(...parts);
  }

  // ---- a person: the greeting ------------------------------------------------------------------

  function openPerson(start) {
    let person = start;
    let draft = null;
    const holder = h('div', { class: 'draft-box' });
    const actions = h('div', { class: 'sheet-actions' });
    const more = h('div', { class: 'sheet-actions' });
    const head = h('div', {});
    const text = h('textarea', {
      class: 'input',
      rows: 6,
      'aria-label': 'Текст поздравления',
      onchange: () => run('saveDraft', person.id, text.value)
    });

    const body = () => text.value.trim();

    function renderHead() {
      const age = ageLine(person);
      head.replaceChildren(
        h('div', { class: 'sheet-head' }, h('h3', {}, ui.raw(person.name)), closeButton()),
        h('div', { class: 'muted small' }, person.when, ' · ', isoText(person.next), age ? ' · ' : null, age));
    }

    async function refreshPerson() {
      await loadPeople();
      const fresh = view.data && view.data.people.filter((item) => item.id === person.id)[0];
      if (fresh) person = fresh;
      renderHead();
      renderActions();
    }

    async function write(again) {
      holder.replaceChildren(h('div', { class: 'draft-wait' }, h('div', { class: 'spinner' }), h('span', {}, 'Пишу черновик…')));
      draft = await run('draft', person.id, { again: Boolean(again) });
      if (draft) text.value = draft.text;
      holder.replaceChildren(text);
    }

    async function send() {
      if (!body()) return;
      await run('saveDraft', person.id, body());
      if (await run('sendSms', person.id, body())) {
        ui.toast('Сообщение подготовлено');
        refreshPerson();
      }
    }

    async function share() {
      if (!body()) return;
      await run('saveDraft', person.id, body());
      if (await run('share', person.id, body())) refreshPerson();
    }

    async function copy() {
      if (await run('copy', body())) ui.toast('Скопировано');
    }

    async function toggleSent() {
      await run(person.sent ? 'unmarkSent' : 'markSent', person.id);
      refreshPerson();
    }

    async function toggleMute() {
      await run('mute', person.id, !person.muted);
      refreshPerson();
    }

    async function remove() {
      if (!(await ui.confirm(ui.t('Удалить «{}»?', person.name), 'Удалить', true))) return;
      if (await run('removePerson', person.id)) {
        closeAny();
        loadPeople();
      }
    }

    function renderActions() {
      actions.replaceChildren(
        person.hasPhone ? h('button', { class: 'btn primary', onclick: send }, ui.icon('message'), 'Отправить SMS') : null,
        h('button', { class: 'btn' + (person.hasPhone ? '' : ' primary'), onclick: share }, ui.icon('share'), 'Поделиться'),
        h('button', { class: 'btn', onclick: copy }, ui.icon('copy'), 'Скопировать'),
        h('button', { class: 'btn', onclick: () => write(true) }, ui.icon('refresh'), 'Другой вариант'));
      more.replaceChildren(
        h('button', { class: 'btn soft', onclick: toggleSent }, ui.icon('check'), person.sent ? 'Снять отметку «поздравлен»' : 'Отметить поздравленным'),
        h('button', { class: 'btn soft', onclick: toggleMute }, ui.icon('bell'), person.muted ? 'Напоминать' : 'Не напоминать'),
        person.source === 'contacts'
          ? h('button', { class: 'btn soft', onclick: () => run('openContact', person.id) }, ui.icon('user'), 'Открыть контакт')
          : null,
        person.source === 'manual'
          ? h('button', { class: 'btn soft', onclick: () => openForm(person.id) }, ui.icon('edit'), 'Изменить')
          : null,
        person.source === 'manual'
          ? h('button', { class: 'btn soft danger', onclick: remove }, ui.icon('trash'), 'Удалить')
          : null);
    }

    renderHead();
    renderActions();
    openSheet([head, holder, actions, more]);
    write(false);
  }

  // ---- the owner's own dates ---------------------------------------------------------------------

  function dateField(birthday) {
    if (!birthday) return '';
    const pad = (n) => (n < 10 ? '0' : '') + n;
    return pad(birthday.day) + '.' + pad(birthday.month) + (birthday.year ? '.' + birthday.year : '');
  }

  async function openForm(id) {
    let entry = { name: '', kind: 'birthday', birthday: null, phone: '' };
    if (id) {
      const list = await run('manual');
      const found = list && list.filter((item) => item.id === id)[0];
      if (!found) return;
      entry = found;
    }
    const name = h('input', { class: 'input', maxlength: 80, value: entry.name, 'aria-label': 'Имя' });
    const date = h('input', { class: 'input', inputmode: 'numeric', placeholder: '14.06.1990', value: dateField(entry.birthday), 'aria-label': 'Дата' });
    const kind = h('select', { class: 'input', 'aria-label': 'Что за дата' },
      KINDS.map((option) => h('option', { value: option[0], selected: option[0] === entry.kind }, option[1])));
    const phone = h('input', { class: 'input', type: 'tel', inputmode: 'tel', value: entry.phone || '', 'aria-label': 'Номер для SMS' });
    const label = h('span', {}, 'Имя');
    const syncLabel = () => { label.textContent = ui.t(kind.value === 'other' ? 'Название' : 'Имя'); };
    kind.addEventListener('change', syncLabel);
    syncLabel();
    const save = async () => {
      const input = { name: name.value, date: date.value, kind: kind.value, phone: phone.value };
      const done = id ? await run('updatePerson', id, input) : await run('addPerson', input);
      if (!done) return;
      closeAny();
      ui.toast('Сохранено');
      loadPeople();
    };
    openSheet([
      h('div', { class: 'sheet-head' }, h('h3', {}, id ? 'Изменить дату' : 'Новая дата'), closeButton()),
      h('label', { class: 'field' }, h('span', {}, 'Что за дата'), kind),
      h('label', { class: 'field' }, label, name),
      h('label', { class: 'field' }, h('span', {}, 'Дата'), date),
      h('label', { class: 'field' }, h('span', {}, 'Номер для SMS'), phone),
      h('div', { class: 'sheet-actions' }, h('button', { class: 'btn primary', onclick: save }, ui.icon('check'), 'Сохранить'))
    ]);
  }

  // ---- settings ----------------------------------------------------------------------------------

  async function loadSettings() {
    view.settings = await run('settings');
    if (!view.data) await loadPeople();
    if (view.settings) renderSettings();
  }

  async function save(key, value, control) {
    const merged = await run('saveSettings', { [key]: value });
    if (!merged) return;
    view.settings.values = merged;
    if (control && control.type !== 'checkbox' && merged[key] !== undefined && String(control.value) !== String(merged[key])) control.value = merged[key];
    ui.toast('Сохранено');
  }

  function settingControl(item, values) {
    const value = values[item.key];
    if (item.type === 'bool') {
      return h('input', { type: 'checkbox', class: 'switch', checked: Boolean(value), 'aria-label': item.label, onchange: (event) => save(item.key, event.target.checked) });
    }
    if (item.type === 'select') {
      return h('select', { class: 'input', 'aria-label': item.label, onchange: (event) => save(item.key, event.target.value) },
        item.options.map((option) => h('option', { value: String(option[0]), selected: option[0] === value }, option[1])));
    }
    if (item.type === 'number') {
      const input = h('input', {
        type: 'number', class: 'input', inputmode: 'numeric', min: item.min, max: item.max, step: item.step, value: String(value), 'aria-label': item.label,
        onchange: (event) => save(item.key, Number(event.target.value), event.target)
      });
      return item.unit ? h('span', { class: 'row' }, input, h('span', { class: 'unit' }, item.unit)) : input;
    }
    if (item.type === 'time') {
      return h('input', { type: 'time', class: 'input', value: value, 'aria-label': item.label, onchange: (event) => save(item.key, event.target.value, event.target) });
    }
    if (item.type === 'area') {
      return h('textarea', {
        class: 'input', rows: 3, maxlength: item.max || 400, 'aria-label': item.label,
        onchange: (event) => save(item.key, event.target.value, event.target)
      }, ui.raw(value || ''));
    }
    return h('input', {
      type: 'text', class: 'input', value: value || '', 'aria-label': item.label, maxlength: item.max || 200,
      onchange: (event) => save(item.key, event.target.value, event.target)
    });
  }

  function renderSettings() {
    const data = view.settings;
    if (!data) return;
    const groups = [];
    const byGroup = {};
    data.schema.forEach((item) => {
      if (!byGroup[item.group]) {
        byGroup[item.group] = [];
        groups.push(item.group);
      }
      byGroup[item.group].push(item);
    });
    const cards = groups.map((group) => h('section', { class: 'card group' },
      h('h2', {}, group),
      byGroup[group].map((item) => {
        const stack = item.type === 'text' || item.type === 'area';
        return h('label', { class: 'setting' + (stack ? ' stack' : '') },
          h('span', { class: 'text' }, h('span', {}, item.label)),
          settingControl(item, data.values));
      })));
    const granted = Boolean(view.data && view.data.permission.contacts);
    cards.push(h('section', { class: 'card group' },
      h('h2', {}, 'Контакты'),
      h('div', { class: 'setting' },
        h('span', { class: 'text' }, h('span', {}, granted ? 'Доступ есть' : 'Доступа нет')),
        granted ? null : h('button', { class: 'btn', onclick: grantContacts }, 'Разрешить контакты'))));
    $('settingsView').replaceChildren(...cards);
  }

  // ---- tabs, events, start -------------------------------------------------------------------------

  function loadTab(id) {
    view.tab = id;
    if (id === 'people') loadPeople();
    else if (id === 'settings') loadSettings();
  }

  $('back').addEventListener('click', () => {
    if (view.closeSheet) {
      closeAny();
      return;
    }
    if (window.axiko && axiko.back) axiko.back();
    else history.back();
  });

  $('add').addEventListener('click', () => openForm(null));

  axiko.on('holidays.changed', debounce(() => {
    if (view.tab === 'people' && !view.closeSheet) loadPeople();
  }, 400));

  ui.tabs($('tabs'), TABS, loadTab);
})();
