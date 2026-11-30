const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { DatabaseSync } = require('node:sqlite');

const modulePath = path.join(__dirname, '..');

function fixture(t) {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  const events = [];
  let success;
  const axiko = { db: name => {
    assert.equal(name, 'notes-studio');
    return {
      exec: (sql, args = []) => sqlite.prepare(sql).run(...args),
      query: (sql, args = []) => sqlite.prepare(sql).all(...args),
      lastId: () => sqlite.prepare('select last_insert_rowid() as id').get().id,
      raw: {
        beginTransactionNonExclusive: () => { success = false; sqlite.exec('begin immediate'); },
        setTransactionSuccessful: () => { success = true; },
        endTransaction: () => sqlite.exec(success ? 'commit' : 'rollback')
      }
    };
  }, files: {} };
  function load(name) {
    if (name === 'lib/axiko') return axiko;
    assert.ok(['./images.js', './sounds.js', './main.js'].includes(name));
    const factory = vm.runInThisContext('(function(require,exports,emit){\n' +
      fs.readFileSync(path.join(modulePath, name), 'utf8') + '\n})', { filename: name });
    const exports = {};
    factory(load, exports, (name, data) => events.push({ name, data }));
    return exports;
  }
  return Object.assign(load('./main.js'), { events });
}

test('one fresh database accepts plain Markdown, plans and blank drafts', t => {
  const notes = fixture(t);
  assert.deepEqual(notes.list(), { items: [], total: 0 });
  const draft = notes.save({ title: 'Fresh draft', kind: 'plan', body: '' });
  assert.equal(draft.rev, 1);
  assert.equal(draft.body, '');
  assert.equal(draft.writer, null);
  const body = '# Project plan\r\n\r\n- [ ] Scope\r\n\r\n```mermaid\r\nflowchart TD\r\n A --> B\r\n```';
  const saved = notes.save({ id: draft.id, rev: draft.rev, body, tags: ['#Planning', 'Planning', 'Work items'] });
  assert.equal(saved.title, 'Fresh draft');
  assert.equal(saved.kind, 'plan');
  assert.equal(saved.body, body.replace(/\r\n/g, '\n'));
  assert.deepEqual(saved.tags, ['planning', 'work-items']);
  assert.equal(saved.rev, 2);
  assert.deepEqual(notes.get({ id: draft.id }), saved);
  assert.equal(notes.list().items[0].body, undefined);
  assert.equal(notes.list().items[0].excerpt, saved.body);
  assert.throws(() => notes.get({ id: 900 }), /NOTES_NOT_FOUND/);
});

test('literal Unicode search, exact tags and filtered pagination use the same rows', t => {
  const notes = fixture(t);
  const retained = notes.save({ title: 'ЦЕЛЬ: 100%', body: 'Проверить результат', kind: 'plan', tags: ['План'] });
  notes.save({ title: 'Цель: 1000', body: 'РЕЗУЛЬТАТ', kind: 'plan', tags: ['план-2'] });
  notes.save({ title: 'Цель: 100%', body: 'Результат', kind: 'checklist', tags: ['план'] });
  notes.save({ title: 'Без меток' });
  const percent = notes.list({ query: 'цель: 100%', kind: 'plan' });
  assert.deepEqual(percent.items.map(doc => doc.id), [retained.id]);
  assert.equal(percent.total, 1);
  const two = notes.list({ query: 'результат', tag: '#ПЛАН', limit: 1 });
  assert.equal(two.items.length, 1);
  assert.equal(two.total, 2);
  assert.notEqual(two.items[0].id, notes.list({ query: 'результат', tag: 'план', offset: 1, limit: 1 }).items[0].id);
  assert.deepEqual(notes.list({ query: 'результат', tag: 'план', offset: 2, limit: 1 }), { items: [], total: 2 });
  const edit = notes.save({ id: retained.id, rev: retained.rev, title: 'Edited', body: 'Заменено' });
  assert.equal(notes.list({ query: 'цель: 100%', kind: 'plan' }).total, 0);
  assert.equal(notes.list({ query: 'ЗАМЕНЕНО' }).items[0].rev, edit.rev);
});

test('revisions protect concurrent edits and preserve the writer link through archival', t => {
  const notes = fixture(t);
  const writer = { agent: 'codex', thread: 'notes-work' };
  const original = notes.save({ title: 'Research', kind: 'note', writer });
  const updated = notes.save({ id: original.id, rev: original.rev, body: 'Owner draft' });
  assert.deepEqual(updated.writer, writer);
  assert.deepEqual(notes.events, [1, 2].map(rev => ({ name: 'notes-studio.changed', data: { id: original.id, rev } })));
  assert.throws(() => notes.save({ id: original.id, rev: original.rev, body: 'Stale agent draft' }), /NOTES_CONFLICT/);
  assert.throws(() => notes.pin({ id: original.id, pinned: true }), /NOTES_CONFLICT/);
  assert.equal(notes.events.length, 2);
  assert.equal(notes.get({ id: original.id }).body, 'Owner draft');
  const pinned = notes.pin({ id: updated.id, rev: updated.rev, pinned: true });
  assert.equal(pinned.pinned, true);
  const archived = notes.archive({ id: pinned.id, rev: pinned.rev, archived: true });
  assert.equal(notes.list().total, 0);
  assert.deepEqual(notes.list({ archived: true }).items[0].writer, writer);
  assert.throws(() => notes.archive({ id: archived.id, rev: pinned.rev, archived: false }), /NOTES_CONFLICT/);
  const restored = notes.archive({ id: archived.id, rev: archived.rev, archived: false });
  assert.equal(restored.body, 'Owner draft');
  assert.equal(restored.pinned, true);
  assert.equal(notes.list().total, 1);
  assert.equal(notes.save({ id: restored.id, rev: restored.rev, writer: null }).writer, null);
});

test('bad request data rolls back and only local raster uploads are accepted', t => {
  const notes = fixture(t);
  assert.throws(() => notes.save({ title: 'Unsupported', kind: 'ghost' }), /Unknown document type/);
  assert.throws(() => notes.save({ title: 'Oversize', body: 'x'.repeat(262145) }), /too long/);
  assert.equal(notes.list().total, 0);
  assert.throws(() => notes.attachImage({ path: 'data/uploads/../../private' }), /Choose a file in data\/uploads/);
  assert.throws(() => notes.attachImage({ path: 'data/notes-studio.db' }), /Choose a file in data\/uploads/);
  assert.throws(() => notes.attachImage({ mime: 'image/svg+xml', base64: 'AAAA' }), /Choose a PNG/);
  assert.throws(() => notes.attachImage({ mime: 'image/png', base64: 'A'.repeat(1500000) }), /1 MiB/);
});

test('sounds accept only audio types, matching headers and the size limit', t => {
  const notes = fixture(t);
  assert.equal(typeof notes.attachSound, 'function');
  assert.throws(() => notes.attachSound({ path: 'data/uploads/../../private.mp3' }), /Choose a file in data\/uploads/);
  assert.throws(() => notes.attachSound({ path: 'data/notes-studio.db' }), /Choose a file in data\/uploads/);
  assert.throws(() => notes.attachSound({ path: 'data/uploads/notes.txt' }), /Choose an MP3/);
  assert.throws(() => notes.attachSound({ mime: 'image/png', base64: 'AAAA' }), /Choose an MP3/);
  assert.throws(() => notes.attachSound({ mime: 'audio/mpeg', base64: 'A'.repeat(35000000) }), /25 MiB/);
  assert.throws(() => notes.attachSound({ mime: 'audio/mpeg', base64: 'AAA' }), /25 MiB/);
  // A declared audio type must match the file header.
  globalThis.android = { util: { Base64: { NO_WRAP: 2, decode: value => Buffer.from(value, 'base64') } } };
  t.after(() => { delete globalThis.android; });
  const text = Buffer.from('plain text, not a sound').toString('base64');
  assert.throws(() => notes.attachSound({ mime: 'audio/mpeg', base64: text + 'A'.repeat((4 - text.length % 4) % 4) }), /Choose an MP3/);
  const wave = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVE')]).toString('base64');
  assert.throws(() => notes.attachSound({ mime: 'audio/mpeg', base64: wave }), /Choose an MP3/);
});
