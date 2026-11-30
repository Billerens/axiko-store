(() => {
  'use strict';

  const main = 'modules/notes-studio/main.js';
  const pageSize = 30;
  const maxBody = 262144;
  const maxUpload = 700 * 1024;
  const maxSound = 25 * 1024 * 1024;
  const soundTypes = /^audio\/(?:mpeg|mp3|wav|x-wav|wave|ogg|opus|mp4|x-m4a|m4a|aac|flac|x-flac|webm)$/;
  const soundNames = /\.(?:mp3|wav|ogg|oga|m4a|aac|flac|opus|weba)$/i;
  const imageTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
  const taskMarker = /^((?:[ \t]*>[ \t]?)*[ \t]*(?:[-+*]|\d{1,9}[.)])[ \t]+\[)([ xX])(?=\][ \t]+)/;
  const byId = id => document.getElementById(id);
  const h = window.ui.h;
  const t = window.ui.t;
  const call = (method, value) => window.axiko.call(main, method, value);
  const workspace = byId('workspace');
  const documentPane = byId('document');
  const readingTitle = byId('reading-title');
  const readingTags = byId('reading-tags');
  const title = byId('title');
  const tags = byId('tags');
  const editor = byId('body');
  const article = byId('markdown');
  const isWide = matchMedia('(min-width: 1100px)');
  const isMobile = matchMedia('(max-width: 760px)');

  let draft = null;
  let saved = '';
  let saveInFlight = false;
  let readerSaveError = false;
  let actionInFlight = false;
  let imageInFlight = false;
  let conflict = false;
  let pendingRemote = null;
  let remoteRead = 0;
  let edited = 0;
  let openRequest = 0;
  let activeView = 'edit';
  let renderTimer = 0;
  let renderController;
  let listTimer = 0;
  let listRequest = 0;
  let listBusy = false;
  let collection = 'active';
  let documents = [];
  let total = 0;
  let undo = [];
  let redo = [];
  let lastInput = 0;
  let inputGroup = '';
  let beforeInput = null;
  let imageSelection = null;
  let soundUpload = false;

  const readerIssueText = h('p');
  const readerRetry = h('button', { class: 'btn small', type: 'button', onclick: saveReadingTasks }, 'Retry');
  const readerEdit = h('button', { class: 'btn small', type: 'button', onclick: openEditor }, 'Edit');
  const readerIssue = h('div', { class: 'conflict reading-only', role: 'alert', hidden: true },
    readerIssueText, h('div', { class: 'conflict-actions' }, readerRetry, readerEdit));
  documentPane.querySelector('.document-body').before(readerIssue);

  function fields() {
    return {
      title: title.value,
      body: editor.value,
      tags: tags.value.split(',').map(value => value.trim()).filter(Boolean),
    };
  }

  function signature(value) {
    return JSON.stringify([value.title, value.body.replace(/\r\n?/g, '\n'), value.tags]);
  }

  function isDirty() {
    return Boolean(draft) && signature(fields()) !== saved;
  }

  function status(label, state = '') {
    const node = byId('document-status');
    node.textContent = t(label);
    node.dataset.state = state;
  }

  function syncActions() {
    const busy = saveInFlight || actionInFlight || imageInFlight;
    const dirty = isDirty();
    byId('save').disabled = !draft || busy || conflict || Boolean(draft.id && !dirty);
    byId('read-document').hidden = !draft?.id;
    byId('read-document').disabled = busy;
    byId('edit-document').disabled = readerEdit.disabled = isReading() && saveInFlight;
    byId('save-copy').disabled = busy;
    byId('reload').disabled = busy;
    byId('pin').disabled = !draft?.id || busy || conflict;
    byId('archive').disabled = !draft?.id || busy || conflict;
    byId('pin-label').textContent = t(draft?.pinned ? 'Unpin' : 'Pin');
    byId('archive-label').textContent = t(draft?.archived ? 'Restore from archive' : 'Move to archive');
    byId('agent-thread').hidden = !draft?.writer;
    byId('undo').disabled = !undo.length;
    byId('redo').disabled = !redo.length;
    byId('image').disabled = imageInFlight;
    byId('sound').disabled = imageInFlight;
    byId('upload-status').hidden = !imageInFlight || soundUpload;
    byId('upload-sound-status').hidden = !imageInFlight || !soundUpload;
    byId('conflict').hidden = !conflict;
    readerIssue.hidden = !dirty || !(readerSaveError || conflict);
    if (!readerIssue.hidden) {
      const message = t(conflict ? 'This document changed in another session. Save a copy to keep your draft.' : 'Could not save this document.');
      if (readerIssueText.textContent !== message) readerIssueText.textContent = message;
    }
    readerRetry.hidden = conflict;
    readerRetry.disabled = busy;
  }

  function documentStatus() {
    if (!draft) return;
    if (saveInFlight) status('Saving…');
    else if (conflict) status('Unsaved changes', 'error');
    else if (isDirty()) status('Unsaved changes');
    else if (draft.id) status('Saved', 'saved');
    else status('New document');
    syncActions();
  }

  function isReading() {
    return documentPane.dataset.mode === 'read';
  }

  function view() {
    if (isReading()) return 'preview';
    return !isWide.matches && activeView === 'split' ? 'edit' : activeView;
  }

  function showView() {
    const current = view();
    documentPane.dataset.view = current;
    documentPane.querySelectorAll('button[data-view]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.view === current));
    });
    byId('preview-empty').textContent = t(isReading() ? 'This document is empty.' : 'Your formatted document will appear here.');
    schedulePreview(0);
  }

  function setDocumentMode(mode) {
    documentPane.dataset.mode = mode;
    if (mode === 'edit') activeView = 'edit';
    showView();
  }

  function openEditor() {
    setDocumentMode('edit');
    documentPane.querySelector('button[data-view="edit"]').focus();
  }

  function showDocument() {
    workspace.dataset.screen = 'document';
    setBackLabel();
    byId('studio-empty').hidden = true;
    documentPane.hidden = false;
    if (isMobile.matches) window.scrollTo(0, 0);
  }

  function showLibrary() {
    workspace.dataset.screen = 'library';
    setBackLabel();
    if (isMobile.matches) window.scrollTo(0, 0);
    drawList();
  }

  function setBackLabel() {
    const label = t(isMobile.matches && workspace.dataset.screen === 'document' ? 'Back to documents' : 'Back');
    byId('back').setAttribute('aria-label', label);
    byId('back').title = label;
  }

  function useDocument(value, { mode, focus = false } = {}) {
    draft = {
      ...value,
      tags: Array.isArray(value.tags) ? value.tags : [],
    };
    title.value = draft.title || '';
    tags.value = draft.tags.join(', ');
    readingTitle.textContent = draft.title || t('Untitled document');
    readingTags.textContent = draft.tags.join(' · ');
    readingTags.hidden = !draft.tags.length;
    editor.value = draft.body || '';
    editor.setSelectionRange(0, 0);
    editor.scrollTop = 0;
    saved = signature(fields());
    conflict = false;
    readerSaveError = false;
    pendingRemote = null;
    undo = [];
    redo = [];
    beforeInput = null;
    inputGroup = '';
    edited++;
    documentStatus();
    if (mode) {
      showDocument();
      article.replaceChildren();
      article.parentElement.scrollTop = 0;
      setDocumentMode(mode);
    } else showView();
    drawList();
    if (focus) title.focus();
  }

  function query(offset = 0) {
    return {
      query: byId('search').value.trim(),
      tag: byId('filter-tag').value.trim(),
      archived: collection === 'archive',
      offset,
      limit: pageSize,
    };
  }

  function buttonRow(item) {
    const name = item.title || t('Untitled document');
    const active = item.id === draft?.id;
    const row = h('button', {
        type: 'button',
        class: 'document-row' + (active ? ' is-active' : ''),
        'data-raw': true,
        'aria-current': active ? 'true' : 'false',
        onclick: () => openDocument(item.id),
      },
      h('span', { class: 'document-row-icon', 'aria-hidden': 'true' }, ui.icon('file')),
      h('span', {},
        h('span', { class: 'document-row-title' }, ui.raw(name)),
        item.excerpt ? h('span', { class: 'document-row-excerpt' }, ui.raw(item.excerpt)) : null,
        item.tags?.length ? h('span', { class: 'document-row-tags' }, ui.raw(item.tags.map(tag => '#' + tag).join('  '))) : null,
      ),
      item.pinned ? h('span', { title: t('Pinned'), 'aria-label': t('Pinned') }, ui.icon('pin')) : null);
    row.setAttribute('aria-label', name);
    return h('li', { class: 'document-list-item' }, row);
  }

  function drawList() {
    const node = byId('document-list');
    node.replaceChildren(...documents.map(buttonRow));
    byId('library-count').textContent = t('Documents ({})', total);
    const loadMore = byId('load-more');
    loadMore.hidden = documents.length >= total;
    loadMore.disabled = listBusy;
  }

  async function loadList(request, append) {
    if (request !== listRequest) return;
    listBusy = true;
    byId('load-more').disabled = true;
    byId('retry-list').hidden = true;
    const feedback = byId('library-feedback');
    if (!append && !documents.length) {
      feedback.textContent = t('Loading documents…');
      feedback.hidden = false;
    }
    try {
      const options = query(append ? documents.length : 0);
      const result = await call('list', options);
      if (request !== listRequest) return;
      const items = Array.isArray(result?.items) ? result.items : [];
      documents = append ? documents.concat(items) : items;
      total = Number(result?.total) || 0;
      feedback.hidden = Boolean(documents.length);
      if (!documents.length) {
        feedback.textContent = t(options.query || options.tag
          ? 'No matching documents.'
          : options.archived ? 'No archived documents.' : 'No documents yet.');
      }
    } catch {
      if (request !== listRequest) return;
      feedback.textContent = t('Could not load documents.');
      feedback.hidden = false;
      byId('retry-list').hidden = false;
    } finally {
      if (request === listRequest) {
        listBusy = false;
        drawList();
      }
    }
  }

  function refreshList(delay = 0) {
    const request = ++listRequest;
    clearTimeout(listTimer);
    listBusy = true;
    byId('load-more').disabled = true;
    listTimer = setTimeout(() => loadList(request, false), delay);
  }

  function changeCollection(next) {
    collection = next;
    document.querySelectorAll('[data-collection]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.collection === collection));
    });
    refreshList();
  }

  async function canLeaveDraft() {
    if (saveInFlight || actionInFlight || imageInFlight) return false;
    return !isDirty() || window.ui.confirm('Discard unsaved changes?', 'Discard changes', true);
  }

  async function openDocument(id, reopen = false) {
    if (id == null) return;
    const request = ++openRequest;
    if (!reopen && draft?.id === id && (workspace.dataset.screen === 'document' || isDirty())) {
      showDocument();
      return;
    }
    if (!await canLeaveDraft() || request !== openRequest) return;
    const version = edited;
    try {
      const result = await call('get', { id });
      if (request !== openRequest || version !== edited) return;
      if (!result || result.id !== id) throw new Error('missing note');
      useDocument(result, { mode: 'read' });
    } catch {
      if (request === openRequest) ui.toast('Could not open this document.');
    }
  }

  async function reloadCurrent() {
    if (!draft?.id || !await canLeaveDraft()) return;
    const owner = draft;
    const edit = edited;
    try {
      const latest = await call('get', { id: owner.id });
      if (draft === owner && edited === edit && latest?.id === owner.id) useDocument(latest);
    } catch {
      ui.toast('Could not open this document.');
    }
  }

  async function newDocument(initial = {}) {
    const request = ++openRequest;
    if (!await canLeaveDraft() || request !== openRequest) return;
    useDocument({
      id: null,
      title: initial.title || '',
      body: initial.body ?? '',
      tags: [],
    }, { mode: 'edit', focus: true });
  }

  function changed() {
    edited++;
    documentStatus();
    schedulePreview();
  }

  function saveProblem(error, fallback) {
    conflict = String(error?.message || error).includes('NOTES_CONFLICT:');
    status(conflict ? 'Unsaved changes' : fallback, 'error');
    syncActions();
  }

  async function saveDocument({ copy = false, bodyOnly = false } = {}) {
    if (!draft || saveInFlight || actionInFlight || imageInFlight) return false;
    const fieldValues = bodyOnly ? { body: editor.value } : fields();
    if (!bodyOnly && !fieldValues.title.trim()) {
      status('Enter a title before saving.', 'error');
      title.focus();
      return false;
    }
    if (fieldValues.body.length > maxBody) {
      status('This document is too long.', 'error');
      return false;
    }
    if (!copy && draft.id && !isDirty()) return !conflict;
    if (!copy && conflict) return false;
    const editing = draft;
    const revision = edited;
    const data = fieldValues;
    if (copy) data.title = t('{} (copy)', fieldValues.title.slice(0, 140));
    else if (draft.id) Object.assign(data, { id: draft.id, rev: draft.rev });
    saveInFlight = true;
    documentStatus();
    let persisted = false;
    try {
      const result = await call('save', data);
      if (!result?.id) throw new Error('Missing saved document');
      if (draft !== editing) return false;
      const changedWhileSaving = revision !== edited;
      draft = { ...result };
      conflict = false;
      readerSaveError = false;
      saved = signature(result);
      if (!changedWhileSaving) {
        title.value = result.title;
        tags.value = result.tags.join(', ');
        if (editor.value !== result.body) {
          const start = editor.selectionStart, end = editor.selectionEnd;
          editor.value = result.body;
          editor.setSelectionRange(start, end);
          schedulePreview();
        }
      }
      refreshList();
      persisted = true;
      return true;
    } catch (error) {
      if (draft === editing) saveProblem(error, 'Could not save this document.');
      return false;
    } finally {
      saveInFlight = false;
      if (persisted) documentStatus();
      else syncActions();
      checkPendingUpdate();
    }
  }

  // One write at a time. Taps made during a write remain in the draft and use its new revision.
  async function saveReadingTasks() {
    if (!draft?.id || !isReading() || saveInFlight || actionInFlight || imageInFlight || conflict) return;
    const id = draft.id;
    while (draft?.id === id && isReading() && isDirty() && !conflict) {
      if (!await saveDocument({ bodyOnly: true })) {
        if (draft?.id === id && isReading() && isDirty()) {
          readerSaveError = true;
          syncActions();
          ui.toast(conflict ? 'Unsaved changes' : 'Could not save this document.');
        }
        return;
      }
    }
  }

  async function setDocumentFlag(method, key) {
    if (!draft?.id || actionInFlight || saveInFlight || imageInFlight || conflict) return;
    if (isDirty() && !await saveDocument({ bodyOnly: isReading() })) return;
    const editing = draft;
    const revision = edited;
    actionInFlight = true;
    syncActions();
    try {
      const result = await call(method, { id: editing.id, rev: editing.rev, [key]: !editing[key] });
      if (!result || draft !== editing) return;
      draft = { ...result };
      saved = signature(result);
      if (edited === revision) documentStatus();
      refreshList();
      if (key === 'archived') ui.toast(result.archived ? 'Moved to archive' : 'Restored from archive');
    } catch (error) {
      if (draft === editing) saveProblem(error, 'Could not change this document.');
    } finally {
      actionInFlight = false;
      syncActions();
      checkPendingUpdate();
      if (!readerSaveError) saveReadingTasks();
    }
  }

  function checkPendingUpdate() {
    if (saveInFlight || actionInFlight || imageInFlight) return;
    const next = pendingRemote;
    pendingRemote = null;
    if (next) onDocumentChange(next);
  }

  async function onDocumentChange(event) {
    refreshList();
    if (!draft?.id || event?.id !== draft.id || !(Number(event.rev) > Number(draft.rev))) return;
    if (saveInFlight || actionInFlight || imageInFlight) {
      if (!pendingRemote || event.rev > pendingRemote.rev) pendingRemote = event;
      return;
    }
    if (isDirty()) {
      conflict = true;
      documentStatus();
      return;
    }
    const owner = draft;
    const request = ++remoteRead;
    const revision = edited;
    try {
      const latest = await call('get', { id: owner.id });
      if (request !== remoteRead || draft !== owner || latest?.id !== owner.id) return;
      if (edited !== revision || isDirty()) {
        conflict = true;
        documentStatus();
        return;
      }
      const position = snapshot();
      useDocument(latest);
      editor.setSelectionRange(position.start, position.end);
    } catch {
      // The next update can retry. The local source remains usable.
    }
  }

  function snapshot() {
    return { text: editor.value, start: editor.selectionStart, end: editor.selectionEnd };
  }

  function remember(previous, group = '') {
    const now = performance.now();
    if (!group || group !== inputGroup || now - lastInput > 600 || !undo.length) {
      undo.push(previous);
      if (undo.length > 40) undo.shift();
      let characters = 0;
      for (let index = undo.length - 1; index >= 0; index--) {
        characters += undo[index].text.length;
        if (characters > 1050000) {
          undo.splice(0, index + 1);
          break;
        }
      }
    }
    lastInput = now;
    inputGroup = group;
    redo = [];
  }

  function restoreEdit(forward) {
    const from = forward ? redo : undo;
    if (!from.length) return;
    const to = forward ? undo : redo;
    to.push(snapshot());
    const value = from.pop();
    inputGroup = '';
    editor.value = value.text;
    editor.setSelectionRange(value.start, value.end);
    changed();
  }

  function replaceText(replacement, start, end, selectStart = replacement.length, selectEnd = selectStart, focus = true) {
    if (!draft) return;
    remember(snapshot());
    editor.setRangeText(replacement, start, end, 'end');
    if (focus) editor.focus({ preventScroll: true });
    editor.setSelectionRange(start + selectStart, start + selectEnd);
    changed();
  }

  function wrapText(prefix, suffix, placeholder, selected = null) {
    const range = selected ?? snapshot();
    const text = range.text.slice(range.start, range.end) || t(placeholder);
    replaceText(prefix + text + suffix, range.start, range.end, prefix.length, prefix.length + text.length);
  }

  function transformLines(transform, placeholder = 'Item') {
    const value = editor.value;
    const start = editor.selectionStart ? value.lastIndexOf('\n', editor.selectionStart - 1) + 1 : 0;
    const last = editor.selectionEnd;
    const anchor = last > editor.selectionStart && value[last - 1] === '\n' ? last - 1 : last;
    const nextLine = value.indexOf('\n', anchor);
    const end = nextLine === -1 ? value.length : nextLine;
    const source = value.slice(start, end) || t(placeholder);
    const formatted = source.split('\n').map(transform).join('\n');
    replaceText(formatted, start, end, formatted.length);
  }

  function insertBlock(content) {
    const selection = snapshot();
    const prefix = selection.start && !selection.text.slice(0, selection.start).endsWith('\n\n') ? '\n\n' : '';
    replaceText(prefix + content + '\n\n', selection.start, selection.end);
  }

  function applyStyle(key, value) {
    const selected = snapshot();
    const text = (selected.text.slice(selected.start, selected.end) || t('Text')).replace(/}/g, '\\}');
    const prefix = ':text[' + key + '=' + value + ']{';
    replaceText(prefix + text + '}', selected.start, selected.end, prefix.length, prefix.length + text.length);
  }

  function writeLink() {
    const selection = snapshot();
    const url = h('input', { class: 'input', type: 'url', placeholder: 'https://example.com', 'aria-label': 'Link address' });
    const text = h('input', { class: 'input', type: 'text', value: selection.text.slice(selection.start, selection.end), placeholder: 'Link text', 'aria-label': 'Link text' });
    const error = h('p', { class: 'document-status', role: 'alert', 'data-state': 'error' });
    const form = h('form', { class: 'section' },
      h('label', { class: 'field' }, h('span', {}, 'Link text'), text),
      h('label', { class: 'field' }, h('span', {}, 'Link address'), url),
      error,
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'btn', onclick: () => close() }, 'Cancel'),
        h('button', { type: 'submit', class: 'btn primary' }, 'Insert link')));
    const editing = draft;
    const close = ui.sheet(form);
    form.onsubmit = event => {
      event.preventDefault();
      const link = url.value.trim();
      if (!/^https?:\/\/\S+$/i.test(link) || /[<>]/.test(link)) {
        error.textContent = t('Enter a valid HTTP or HTTPS address.');
        return;
      }
      if (draft !== editing) { close(); return; }
      const label = (text.value.trim() || link).replace(/[\\[\]\r\n]/g, ' ');
      const current = selection.text === editor.value ? selection : snapshot();
      close();
      replaceText('[' + label + '](<' + link + '>)', current.start, current.end);
    };
    url.focus();
  }

  const fence = String.fromCharCode(96).repeat(3);
  const formats = {
    bold: () => wrapText('**', '**', 'Text'),
    italic: () => wrapText('*', '*', 'Text'),
    strike: () => wrapText('~~', '~~', 'Text'),
    list: () => transformLines(line => '- ' + line),
    ordered: () => transformLines((line, index) => (index + 1) + '. ' + line),
    task: () => transformLines(line => '- [ ] ' + line, 'Task'),
    link: writeLink,
    table: () => insertBlock('| ' + t('Column one') + ' | ' + t('Column two') + ' |\n| --- | --- |\n|  |  |'),
    code: () => insertBlock(fence + '\n' + editor.value.slice(editor.selectionStart, editor.selectionEnd) + '\n' + fence),
    diagram: () => insertBlock(fence + 'mermaid\nflowchart LR\n  A[' + t('Start') + '] --> B[' + t('Finish') + ']\n' + fence),
  };

  function formatterSelect(id, action) {
    const select = byId(id);
    select.onchange = () => {
      if (select.value) action(select.value);
      select.value = '';
    };
  }

  function taskChanged(markdown, line, checked, reading) {
    const original = markdown.split('\n')[line];
    if (!original) return;
    const current = editor.value.split('\n');
    let actual = line;
    if (reading) {
      // Reader edits retain line numbers. Ignore only the marker so a second tap can use the same rendered task.
      if (current[actual]?.replace(taskMarker, '$1 ') !== original.replace(taskMarker, '$1 ')) {
        schedulePreview(0);
        return;
      }
    } else if (current[actual] !== original) {
      actual = current.indexOf(original);
      if (actual < 0 || actual !== current.lastIndexOf(original)) {
        schedulePreview(0);
        return;
      }
    }
    const match = taskMarker.exec(current[actual] || '');
    if (!match) return;
    const mark = checked ? 'x' : ' ';
    if (match[2].toLowerCase() === mark) return;
    const position = current.slice(0, actual).reduce((length, text) => length + text.length + 1, 0) + match[1].length;
    if (reading) {
      editor.setRangeText(mark, position, position + 1, 'preserve');
      edited++;
      documentStatus();
      saveReadingTasks();
    } else {
      const selection = snapshot();
      replaceText(mark, position, position + 1, 1, 1, false);
      editor.setSelectionRange(selection.start, selection.end);
    }
  }

  function schedulePreview(delay = 110) {
    clearTimeout(renderTimer);
    if (!draft || view() === 'edit') {
      renderController?.abort();
      return;
    }
    renderTimer = setTimeout(() => {
      renderController?.abort();
      const text = editor.value;
      const owner = draft;
      const reading = isReading();
      byId('preview-empty').hidden = Boolean(text.trim());
      article.hidden = !text.trim();
      if (!text.trim()) { article.replaceChildren(); return; }
      const renderer = window.NotesRender;
      if (!renderer) {
        article.textContent = text;
        return;
      }
      const controller = new AbortController();
      renderController = controller;
      const options = {
        signal: controller.signal,
        theme: getComputedStyle(document.documentElement).colorScheme.includes('dark') ? 'dark' : 'light',
        diagramError: t('Could not render this Mermaid diagram.'),
      };
      if (!reading || owner.id) {
        options.checkTask = (line, checked) => {
          if (reading ? isReading() && draft?.id === owner.id : !isReading() && draft === owner) {
            taskChanged(text, line, checked, reading);
          }
        };
      }
      try {
        Promise.resolve(renderer.render(article, text, options)).catch(() => {
          if (!controller.signal.aborted) article.textContent = text;
        });
      } catch {
        if (!controller.signal.aborted) article.textContent = text;
      }
    }, delay);
  }

  function blobBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).slice(String(reader.result).indexOf(',') + 1));
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  async function preparedImage(file) {
    if (!file.type.startsWith('image/') || file.size > 24 * 1024 * 1024) throw new Error('image-size');
    if (imageTypes.includes(file.type) && file.size <= maxUpload) return file;
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      if (!image.naturalWidth || !image.naturalHeight) throw new Error('empty-image');
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      for (const side of [1600, 1300, 1000, 760]) {
        const scale = Math.min(1, side / Math.max(image.naturalWidth, image.naturalHeight));
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        const result = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', .86));
        if (result && result.size <= maxUpload && imageTypes.includes(result.type)) return result;
      }
      throw new Error('image-size');
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function uploadImages(files, initialSelection = null) {
    if (!draft || imageInFlight || !files.length) return;
    const editing = draft;
    let insertAt = initialSelection;
    imageInFlight = true;
    syncActions();
    try {
      for (const file of files.slice(0, 4)) {
        const image = await preparedImage(file);
        const result = await call('attachImage', {
          name: file.name, mime: image.type, base64: await blobBase64(image),
        });
        if (draft !== editing) break;
        const path = result?.url;
        if (!/^\/data\/notes-studio\/images\/[A-Za-z0-9_.-]+$/.test(path || '')) throw new Error('image path');
        const name = String(file.name || result.name || t('Image')).replace(/[\\[\]\r\n]/g, ' ').slice(0, 96);
        const selection = insertAt?.text === editor.value ? insertAt : snapshot();
        const content = '\n\n![' + name + '](' + path + ')\n\n';
        replaceText(content, selection.start, selection.end);
        insertAt = null;
      }
    } catch {
      ui.toast('Could not add this image. Choose a smaller JPEG, PNG, GIF or WebP.');
    } finally {
      imageInFlight = false;
      syncActions();
      checkPendingUpdate();
    }
  }

  async function uploadSounds(files, initialSelection = null) {
    if (!draft || imageInFlight || !files.length) return;
    const editing = draft;
    let insertAt = initialSelection;
    imageInFlight = true;
    soundUpload = true;
    syncActions();
    try {
      for (const file of files.slice(0, 4)) {
        if (file.size < 1 || file.size > maxSound || !(soundTypes.test(file.type) || soundNames.test(file.name))) throw new Error('sound-size');
        const result = await call('attachSound', {
          name: file.name, mime: file.type, base64: await blobBase64(file),
        });
        if (draft !== editing) break;
        const path = result?.url;
        if (!/^\/data\/notes-studio\/sounds\/[A-Za-z0-9_.-]+$/.test(path || '')) throw new Error('sound path');
        const name = String(file.name || result.name || t('Sound')).replace(/[\\[\]\r\n]/g, ' ').slice(0, 96);
        const selection = insertAt?.text === editor.value ? insertAt : snapshot();
        const content = '\n\n![' + name + '](' + path + ')\n\n';
        replaceText(content, selection.start, selection.end);
        insertAt = null;
      }
    } catch {
      ui.toast('Could not add this sound. Choose an MP3, WAV, OGG, M4A, AAC, FLAC or Opus file up to 25 MB.');
    } finally {
      imageInFlight = false;
      soundUpload = false;
      syncActions();
      checkPendingUpdate();
    }
  }

  async function importMarkdown(file) {
    if (!file) return;
    try {
      if (file.size > maxBody * 4) throw new Error('large file');
      const text = await file.text();
      if (text.length > maxBody || text.includes('\0')) throw new Error('invalid file');
      await newDocument({ title: file.name.replace(/\.(md|markdown)$/i, '').slice(0, 160), body: text });
    } catch {
      ui.toast('Could not import this Markdown file.');
    }
  }

  async function copyMarkdown() {
    const text = '# ' + (title.value.trim() || t('Untitled document')) + '\n\n' + editor.value;
    try {
      await navigator.clipboard.writeText(text);
      ui.toast('Markdown copied');
    } catch {
      const copy = h('textarea', { class: 'input', 'aria-label': 'Markdown to copy', rows: 12, readonly: '' });
      copy.value = text;
      ui.sheet(h('div', { class: 'section' }, h('p', {}, 'Select and copy this Markdown.'), copy));
      copy.focus();
      copy.select();
    }
  }

  async function launchAgent() {
    if (!window.NotesAgent) return;
    await window.NotesAgent.open({
      onDraft: async document => {
        refreshList();
        if (!document?.id) return;
        const request = ++openRequest;
        if (!await canLeaveDraft() || request !== openRequest) return;
        useDocument(document, { mode: 'edit' });
      },
      onUpdated: document => {
        if (document?.id && draft?.id === document.id && Number(document.rev) > Number(draft.rev) &&
            !isDirty() && !saveInFlight && !actionInFlight && !imageInFlight) {
          useDocument(document);
        }
        refreshList();
      },
    });
  }

  function closeMenus(except) {
    document.querySelectorAll('details.menu[open]').forEach(menu => {
      if (!except || !menu.contains(except)) menu.open = false;
    });
  }

  document.querySelectorAll('[data-action="new"]').forEach(button => {
    button.onclick = () => newDocument();
  });
  byId('import').onclick = () => byId('markdown-file').click();
  byId('markdown-file').onchange = event => {
    importMarkdown(event.target.files[0]);
    event.target.value = '';
  };
  byId('image').onclick = () => {
    imageSelection = snapshot();
    byId('image-file').click();
  };
  byId('image-file').onchange = event => {
    uploadImages([...event.target.files], imageSelection);
    event.target.value = '';
    imageSelection = null;
  };
  byId('sound').onclick = () => {
    imageSelection = snapshot();
    byId('sound-file').click();
  };
  byId('sound-file').onchange = event => {
    uploadSounds([...event.target.files], imageSelection);
    event.target.value = '';
    imageSelection = null;
  };
  editor.addEventListener('paste', event => {
    const files = [...(event.clipboardData?.files || [])].filter(file => file.type.startsWith('image/'));
    if (!files.length) return;
    event.preventDefault();
    uploadImages(files, snapshot());
  });
  byId('save').onclick = () => saveDocument();
  byId('edit-document').onclick = openEditor;
  byId('read-document').onclick = () => openDocument(draft?.id, true);
  byId('save-copy').onclick = () => saveDocument({ copy: true });
  byId('reload').onclick = reloadCurrent;
  byId('archive').onclick = () => setDocumentFlag('archive', 'archived');
  byId('pin').onclick = () => setDocumentFlag('pin', 'pinned');
  byId('copy').onclick = copyMarkdown;
  byId('agent-thread').onclick = () => {
    if (draft?.writer) window.NotesAgent?.openChat(draft.writer);
  };
  document.querySelectorAll('[data-action="agent"]').forEach(button => {
    button.onclick = () => launchAgent().catch(() => ui.toast('Could not open the agent.'));
  });

  for (const field of [title, tags]) field.addEventListener('input', changed);
  editor.addEventListener('beforeinput', event => {
    if (['historyUndo', 'historyRedo'].includes(event.inputType) && event.cancelable) {
      event.preventDefault();
      restoreEdit(event.inputType === 'historyRedo');
      return;
    }
    beforeInput = snapshot();
  });
  editor.addEventListener('input', event => {
    if (beforeInput) {
      const group = ['insertText', 'deleteContentBackward', 'deleteContentForward'].includes(event.inputType)
        ? event.inputType : '';
      remember(beforeInput, group);
    }
    beforeInput = null;
    changed();
  });

  document.querySelectorAll('[data-format]').forEach(button => {
    button.addEventListener('pointerdown', event => event.preventDefault());
    button.onclick = formats[button.dataset.format];
  });
  formatterSelect('heading-style', level => transformLines(line =>
    (level === 'paragraph' ? '' : '#'.repeat(Number(level)) + ' ') + line.replace(/^\s*#{1,6}\s+/, ''), 'Heading'));
  formatterSelect('font-color', value => applyStyle('color', value));
  formatterSelect('font-size', value => applyStyle('size', value));
  formatterSelect('font-family', value => applyStyle('font', value));
  byId('undo').onclick = () => restoreEdit(false);
  byId('redo').onclick = () => restoreEdit(true);
  documentPane.querySelectorAll('button[data-view]').forEach(button => {
    button.onclick = () => {
      activeView = button.dataset.view;
      showView();
    };
  });
  isWide.addEventListener('change', showView);

  byId('filters').onsubmit = event => {
    event.preventDefault();
    refreshList();
  };
  byId('search').oninput = () => refreshList(180);
  byId('filter-tag').oninput = () => refreshList(180);
  document.querySelectorAll('[data-collection]').forEach(button => {
    button.onclick = () => changeCollection(button.dataset.collection);
  });
  byId('load-more').onclick = () => {
    if (!listBusy) loadList(++listRequest, true);
  };
  byId('retry-list').onclick = () => refreshList();
  byId('back').onclick = async () => {
    openRequest++;
    if (isMobile.matches && workspace.dataset.screen === 'document') showLibrary();
    else if (await canLeaveDraft()) axiko.back();
  };
  isMobile.addEventListener('change', setBackLabel);
  document.addEventListener('click', event => {
    if (event.target.closest('.menu-panel button')) closeMenus();
    else closeMenus(event.target);
  });
  document.addEventListener('keydown', event => {
    if (!draft || documentPane.hidden || isReading() || !(event.ctrlKey || event.metaKey) || event.altKey || event.isComposing) return;
    const key = event.key.toLowerCase();
    if (key === 's') {
      event.preventDefault();
      saveDocument();
    } else if (event.target === editor) {
      if (key === 'z' || key === 'y') {
        event.preventDefault();
        restoreEdit(event.shiftKey || key === 'y');
      } else if (['b', 'i', 'k'].includes(key)) {
        event.preventDefault();
        formats[{ b: 'bold', i: 'italic', k: 'link' }[key]]();
      }
    }
  });
  window.addEventListener('beforeunload', event => {
    if (isDirty()) {
      event.preventDefault();
      event.returnValue = true;
    }
  });

  window.axiko.on?.('notes-studio.changed', onDocumentChange);
  refreshList();
})();
