// The Stylizer screen. It reads the tokens from the kit's own stylesheet and draws an editor for
// each by its kind, so a token the kit gains later can be edited here without a new version.
// Every change is worn at once by this screen itself; saving writes a theme (themes/<id>.json)
// with only what differs from the kit and puts it on.
(function () {
  const T = window.StylizerTokens;
  const h = ui.h;
  const $ = (id) => document.getElementById(id);
  const TINTS_KEY = 'stylizer.tints';

  const GROUP_TITLES = {
    colors: 'Цвета',
    fonts: 'Шрифты',
    type: 'Размеры шрифта',
    spacing: 'Отступы',
    radius: 'Скругления',
    other: 'Прочее',
  };

  const LABELS = {
    bg: 'Фон',
    surface: 'Карточки',
    'surface-2': 'Карточки, второй слой',
    ink: 'Текст',
    'ink-2': 'Текст второстепенный',
    'ink-3': 'Текст приглушённый',
    line: 'Линии',
    accent: 'Акцент',
    'accent-ink': 'Текст на акценте',
    'accent-soft': 'Акцент, мягкий фон',
    danger: 'Опасное действие',
    'danger-soft': 'Опасное, мягкий фон',
    ok: 'Готово, успех',
    radius: 'Скругление',
    'radius-s': 'Скругление малое',
    shadow: 'Обводка карточек',
    font: 'Шрифт',
    mono: 'Моноширинный шрифт',
    scrollbar: 'Полоса прокрутки',
    'mascot-light': 'Огоньки маскота',
    'text-tiny': 'Крошечный',
    'text-caption': 'Подпись',
    'text-small': 'Мелкий',
    'text-body': 'Основной текст',
    'text-subtitle': 'Подзаголовок',
    'text-title': 'Заголовок',
    'text-display': 'Крупный заголовок',
  };

  const FONTS = [
    ['Системный', 'system-ui, Roboto, sans-serif'],
    ['С засечками', 'Georgia, "Noto Serif", serif'],
    ['Округлый', 'ui-rounded, "SF Pro Rounded", "Nunito", system-ui, sans-serif'],
    ['Узкий', '"Roboto Condensed", "Arial Narrow", sans-serif'],
    ['Моноширинный', 'ui-monospace, "Roboto Mono", Menlo, monospace'],
  ];

  const state = {
    tokens: [],
    defaults: {},
    themes: [],
    base: null,
    values: {},
    manual: {},
    dirty: false,
    tints: localStorage.getItem(TINTS_KEY) !== 'off',
  };

  const labelOf = (name) => (LABELS[name] ? LABELS[name] : /^space-\d+$/.test(name) ? ui.t('Шаг {}', name.slice(6)) : ui.raw(name));
  const valueOf = (name) => (name in state.values ? state.values[name] : state.defaults[name]);

  // ---- wearing the draft ------------------------------------------------------------------------

  /** This screen wears the draft over whatever theme is on, so it is its own preview. */
  function wear() {
    const style = document.documentElement.style;
    state.tokens.forEach((token) => style.setProperty('--' + token.name, valueOf(token.name)));
    Object.keys(state.values).forEach((name) => {
      if (!(name in state.defaults)) style.setProperty('--' + name, state.values[name]);
    });
  }

  function set(name, value, byHand) {
    state.values[name] = value;
    if (byHand) state.manual[name] = true;
    state.dirty = true;
    if (state.tints && byHand) {
      const follow = T.tints(Object.assign({}, state.defaults, state.values), name, state.manual);
      Object.keys(follow).forEach((tint) => {
        state.values[tint] = follow[tint];
        refreshRow(tint);
      });
    }
    wear();
    refreshRow(name);
    drawSave();
  }

  // ---- the base the draft starts from -----------------------------------------------------------

  function startFrom(theme) {
    state.base = theme;
    state.values = Object.assign({}, theme && theme.tokens ? theme.tokens : {});
    state.manual = {};
    state.dirty = false;
    document.documentElement.removeAttribute('style');
    wear();
    drawBases();
    drawGroups();
    drawSave();
  }

  async function chooseBase(theme) {
    if (state.dirty && !(await ui.confirm('Начать с другой основы? Несохранённые правки пропадут.', 'Начать'))) return;
    startFrom(theme);
  }

  /** A small picture of a theme: its background, a card on it, the accent and the text. */
  function palette(tokens) {
    const pick = (name) => (tokens && tokens[name]) || state.defaults[name] || 'transparent';
    return h('span', { class: 'stylizer-palette', style: 'background: ' + pick('bg') },
      h('span', { class: 'card-bit', style: 'background: ' + pick('surface') + '; border-color: ' + pick('line') },
        h('span', { class: 'ink-bit', style: 'background: ' + pick('ink') }),
        h('span', { class: 'accent-bit', style: 'background: ' + pick('accent') })));
  }

  function drawBases() {
    const all = [{ id: '', name: 'Исходная', tokens: {} }].concat(state.themes);
    const current = state.base ? state.base.id : '';
    $('bases').replaceChildren(...all.map((theme) =>
      h('button', {
        class: 'stylizer-base-item' + (theme.id === current ? ' on' : ''),
        'aria-pressed': theme.id === current ? 'true' : 'false',
        onclick: () => chooseBase(theme.id ? theme : null),
      }, palette(theme.tokens), h('span', { class: 'name' }, theme.id ? ui.raw(theme.name) : theme.name),
      theme.active ? h('span', { class: 'worn' }, 'надета') : null)));
  }

  // ---- editors ----------------------------------------------------------------------------------

  const rows = {};

  function resetButton(name) {
    return h('button', {
      class: 'icon-btn stylizer-reset', 'aria-label': ui.t('Как в наборе: {}', state.defaults[name]),
      onclick: () => {
        delete state.manual[name];
        set(name, state.defaults[name], false);
      },
    }, ui.icon('undo'));
  }

  function colorEditor(token) {
    const text = h('input', { class: 'input mono', value: valueOf(token.name), spellcheck: 'false', 'aria-label': ui.t('Значение {}', token.name) });
    const picker = h('input', { type: 'color', 'aria-label': ui.t('Выбрать цвет {}', token.name) });
    const swatch = h('label', { class: 'stylizer-swatch' }, picker);
    text.onchange = () => set(token.name, text.value.trim() || state.defaults[token.name], true);
    picker.oninput = () => set(token.name, picker.value.toUpperCase(), true);
    return {
      node: h('div', { class: 'stylizer-color' }, swatch, text),
      update(value) {
        if (document.activeElement !== text) text.value = value;
        swatch.style.background = value;
        const plain = T.hex6(value);
        picker.disabled = !plain;
        if (plain) picker.value = plain.toLowerCase();
      },
    };
  }

  function lengthEditor(token, groupId) {
    const size = T.px(valueOf(token.name)) || 0;
    const [min, max] = T.range(groupId, Math.max(size, T.px(token.value) || 0));
    const slider = h('input', { type: 'range', min: String(min), max: String(max), step: '1', 'aria-label': ui.t('Размер {}', token.name) });
    const shown = h('output', { class: 'stylizer-px' });
    slider.oninput = () => set(token.name, slider.value + 'px', true);
    const sample = groupId === 'type' ? h('span', { class: 'stylizer-sample', style: 'font-size: var(--' + token.name + ')' }, 'Аа') : null;
    const bar = groupId === 'spacing' || groupId === 'radius'
      ? h('span', { class: 'stylizer-bar ' + groupId, style: (groupId === 'spacing' ? 'width: ' : 'border-radius: ') + 'var(--' + token.name + ')' })
      : null;
    return {
      node: h('div', { class: 'stylizer-length' }, sample || bar, slider, shown),
      update(value) {
        const now = T.px(value);
        if (now !== null) slider.value = String(now);
        shown.textContent = String(value);
      },
    };
  }

  function fontEditor(token) {
    const text = h('input', { class: 'input mono', value: valueOf(token.name), spellcheck: 'false', 'aria-label': ui.t('Шрифты {}', token.name) });
    text.onchange = () => set(token.name, text.value.trim() || state.defaults[token.name], true);
    const chips = FONTS.map(([title, family]) => h('button', {
      class: 'chip stylizer-font', style: 'font-family: ' + family, 'data-family': family,
      onclick: () => set(token.name, family, true),
    }, h('span', { class: 'glyphs' }, 'Аа Bb'), title));
    return {
      node: h('div', { class: 'stylizer-fonts' }, h('div', { class: 'chips' }, chips), text),
      update(value) {
        if (document.activeElement !== text) text.value = value;
        chips.forEach((chip) => chip.classList.toggle('on', chip.dataset.family === value));
      },
    };
  }

  function textEditor(token) {
    const text = h('input', { class: 'input mono', value: valueOf(token.name), spellcheck: 'false', 'aria-label': ui.t('Значение {}', token.name) });
    text.onchange = () => set(token.name, text.value.trim() || state.defaults[token.name], true);
    return {
      node: h('div', { class: 'stylizer-text' }, text),
      update(value) {
        if (document.activeElement !== text) text.value = value;
      },
    };
  }

  function tokenRow(token, groupId) {
    const sort = T.kind(token.name, token.value);
    const editor = sort === 'color' ? colorEditor(token)
      : sort === 'length' ? lengthEditor(token, groupId)
        : sort === 'font' ? fontEditor(token)
          : textEditor(token);
    const reset = resetButton(token.name);
    const row = h('div', { class: 'stylizer-token' + (sort === 'font' || sort === 'text' ? ' wide' : '') },
      h('div', { class: 'stylizer-label' },
        h('div', { class: 'title' }, labelOf(token.name)),
        h('div', { class: 'small muted mono' }, ui.raw('--' + token.name))),
      editor.node, reset);
    rows[token.name] = { editor, reset, row };
    refreshRow(token.name);
    return row;
  }

  function refreshRow(name) {
    const row = rows[name];
    if (!row) return;
    const value = valueOf(name);
    row.editor.update(value);
    const changed = String(value).trim().toLowerCase() !== String(state.defaults[name]).trim().toLowerCase();
    row.reset.classList.toggle('off', !changed);
    row.reset.tabIndex = changed ? 0 : -1;
    row.row.classList.toggle('changed', changed);
  }

  /** Grows or shrinks a whole scale of sizes at once, from the kit's own steps. */
  function scaleControl(group) {
    const slider = h('input', { type: 'range', min: '70', max: '150', step: '5', value: '100', 'aria-label': ui.t('Вся группа «{}»', GROUP_TITLES[group.id]) });
    const shown = h('output', { class: 'stylizer-px' }, '100 %');
    slider.oninput = () => {
      shown.textContent = slider.value + ' %';
      const sizes = T.scale(group.tokens, Number(slider.value));
      Object.keys(sizes).forEach((name) => {
        state.values[name] = sizes[name];
        delete state.manual[name];
        refreshRow(name);
      });
      state.dirty = true;
      wear();
      drawSave();
    };
    return h('div', { class: 'stylizer-scale' }, h('span', { class: 'grow' }, 'Вся группа от исходной'), slider, shown);
  }

  function tintSwitch() {
    const box = h('input', { type: 'checkbox', class: 'switch', checked: state.tints });
    box.onchange = () => {
      state.tints = box.checked;
      localStorage.setItem(TINTS_KEY, box.checked ? 'on' : 'off');
    };
    return h('label', { class: 'stylizer-scale' },
      h('span', { class: 'grow' }, 'Подбирать оттенки к основным цветам'), box);
  }

  function drawGroups() {
    Object.keys(rows).forEach((name) => delete rows[name]);
    const list = T.groups(state.tokens);
    $('groups').replaceChildren(...list.map((group) => h('section', { class: 'section stylizer-group', 'data-group': group.id },
      h('h2', {}, GROUP_TITLES[group.id]),
      group.id === 'colors' ? tintSwitch() : null,
      group.id === 'type' || group.id === 'spacing' || group.id === 'radius' ? scaleControl(group) : null,
      group.tokens.map((token) => tokenRow(token, group.id)))));
    ui.icons($('groups'));
  }

  // ---- the preview ------------------------------------------------------------------------------

  function drawPreview() {
    const toggle = h('input', { type: 'checkbox', class: 'switch', checked: true, 'aria-label': 'Пример переключателя' });
    $('preview').replaceChildren(
      h('h2', {}, 'Пример'),
      h('div', { class: 'card stylizer-sample-card' },
        h('div', { class: 'stylizer-display' }, 'Крупный заголовок'),
        h('h3', {}, 'Заголовок карточки'),
        h('p', {}, 'Основной текст: так выглядят сообщения, описания и всё, что читают подряд.'),
        h('p', { class: 'small muted' }, 'Мелкий второстепенный текст под ним'),
        h('div', { class: 'stylizer-caption' }, 'Подпись · 12:40'),
        h('div', { class: 'chips' },
          h('button', { class: 'chip on' }, 'Выбрано'),
          h('button', { class: 'chip' }, 'Другое'),
          h('span', { class: 'badge' }, 'метка')),
        h('input', { class: 'input', placeholder: 'Поле ввода' }),
        h('label', { class: 'row' }, h('span', { class: 'grow' }, 'Переключатель'), toggle),
        h('div', { class: 'stylizer-actions' },
          h('button', { class: 'btn primary' }, 'Главное'),
          h('button', { class: 'btn' }, 'Обычное'),
          h('button', { class: 'btn danger' }, 'Удалить')),
        h('pre', { class: 'mono stylizer-code' }, ui.raw('axiko.native("theme.set", id)'))));
  }

  // ---- saving -----------------------------------------------------------------------------------

  /** How many tokens differ from the kit: the save button says it. */
  function drawSave() {
    const changes = Object.keys(T.diff(state.values, state.defaults)).length;
    $('save').classList.toggle('stylizer-dirty', state.dirty);
    $('save').setAttribute('aria-label', changes ? ui.t('Сохранить тему, отличий от исходной: {}', changes) : ui.t('Сохранить тему'));
  }

  function openSave() {
    const base = state.base;
    const name = h('input', { class: 'input', value: base ? base.name : '', placeholder: 'Название темы' });
    const changes = Object.keys(T.diff(state.values, state.defaults)).length;
    let close = null;
    const run = async (asNew) => {
      if (await save(asNew, name.value.trim())) close();
    };
    close = ui.sheet([
      h('h3', {}, 'Сохранить тему'),
      h('label', { class: 'field' }, h('span', {}, 'Название'), name),
      h('p', { class: 'small muted' }, changes ? ui.t('Отличий от исходной: {}', changes) : 'Как исходная'),
      h('div', { class: 'stylizer-actions' },
        base ? h('button', { class: 'btn', onclick: () => run(true) }, 'Как новую тему') : null,
        h('button', { class: 'btn primary', onclick: () => run(!base) }, 'Сохранить и надеть')),
    ]);
  }

  async function save(asNew, typed) {
    const base = state.base;
    const id = asNew || !base ? T.themeId(Date.now()) : base.id;
    const name = typed || (base && !asNew ? base.name : ui.t('Своя тема'));
    const theme = { name, tokens: T.diff(state.values, state.defaults), css: base && base.css ? base.css : '' };
    try {
      await axiko.native('theme.save', id, theme);
      await axiko.native('theme.set', id);
    } catch (error) {
      ui.toast(error.message || String(error));
      return false;
    }
    state.dirty = false;
    await loadThemes();
    const saved = state.themes.find((item) => item.id === id);
    startFrom(saved || Object.assign({ id }, theme));
    ui.toast(ui.t('Тема «{}» надета', name));
    return true;
  }
  // ---- start ------------------------------------------------------------------------------------

  async function loadThemes() {
    state.themes = await axiko.native('theme.list').catch(() => []);
  }

  async function loadKit() {
    const css = await fetch('/ui/kit/kit.css?' + Date.now()).then((response) => response.text());
    state.tokens = T.parse(css);
    state.defaults = {};
    state.tokens.forEach((token) => { state.defaults[token.name] = token.value; });
  }

  $('back').onclick = async () => {
    if (state.dirty && !(await ui.confirm('Выйти без сохранения? Правки пропадут.', 'Выйти'))) return;
    axiko.back();
  };
  $('save').onclick = openSave;
  $('undo').onclick = async () => {
    if (state.dirty && !(await ui.confirm('Вернуть всё как в основе?', 'Вернуть'))) return;
    startFrom(state.base);
  };

  axiko.on('theme', async () => {
    await loadThemes();
    drawBases();
  });

  (async function start() {
    await Promise.all([loadKit(), loadThemes()]);
    drawPreview();
    startFrom(state.themes.find((theme) => theme.active) || null);
    ui.icons(document.body);
  })();
})();
