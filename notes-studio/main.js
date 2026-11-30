// Markdown stays in one database shared by the editor and the agent.
var axiko = require('lib/axiko');
var db = axiko.db('notes-studio');
var images = require('./images.js');
var sounds = require('./sounds.js');

var KINDS = ['document', 'note', 'plan', 'checklist'];
var MAX_BODY = 262144;
var DOCUMENT_FIELDS = 'id,title,kind,tags,pinned,archived,rev,created_at,updated_at,writer_agent,writer_thread';
var ORDER = 'pinned desc, updated_at desc, id desc';

db.exec('create table if not exists documents (' +
  'id integer primary key autoincrement, title text not null, body text not null, ' +
  'kind text not null, tags text not null, search_text text not null, ' +
  'pinned integer not null default 0, archived integer not null default 0, ' +
  'rev integer not null default 1, created_at integer not null, updated_at integer not null, ' +
  'writer_agent text, writer_thread text)');
db.exec('create index if not exists documents_order on documents (archived,pinned desc,updated_at desc,id desc)');

function transaction(run) {
  db.raw.beginTransactionNonExclusive();
  try {
    var result = run();
    db.raw.setTransactionSuccessful();
    return result;
  } finally {
    db.raw.endTransaction();
  }
}

function text(value) {
  return value == null ? '' : String(value);
}

function boundedText(value, limit, message) {
  var result = text(value);
  if (result.length > limit || result.indexOf('\u0000') !== -1) throw new Error(message);
  return result;
}

function fold(value) {
  var result = text(value);
  return (typeof result.normalize === 'function' ? result.normalize('NFC') : result).toLowerCase();
}

function normalizeTag(value) {
  return fold(value).trim().replace(/^#+/, '').replace(/[\s,;]+/g, '-').slice(0, 48);
}

function normalizeTags(value) {
  var list = Array.isArray(value) ? value : text(value).split(/[,;]+/);
  var tags = [];
  for (var i = 0; i < list.length && tags.length < 20; i++) {
    var tag = normalizeTag(list[i]);
    if (tag && tags.indexOf(tag) < 0) tags.push(tag);
  }
  return tags;
}

function storedTags(tags) {
  return tags.length ? ',' + tags.join(',') + ',' : '';
}

function asDocument(row) {
  var document = {
    id: Number(row.id),
    title: String(row.title),
    kind: String(row.kind),
    tags: text(row.tags).split(',').filter(Boolean),
    pinned: Boolean(Number(row.pinned)),
    archived: Boolean(Number(row.archived)),
    rev: Number(row.rev),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    writer: row.writer_agent && row.writer_thread ? { agent: String(row.writer_agent), thread: String(row.writer_thread) } : null
  };
  if (row.body !== undefined) document.body = String(row.body);
  if (row.excerpt !== undefined) document.excerpt = String(row.excerpt).trim();
  return document;
}

function kindOf(value) {
  if (KINDS.indexOf(value) < 0) throw new Error('Unknown document type.');
  return value;
}

function integer(value, low, high, fallback) {
  var amount = Number(value);
  if (value == null || value === '' || !isFinite(amount)) return fallback;
  return Math.max(low, Math.min(high, Math.floor(amount)));
}

function documentId(value) {
  var id = Number(value);
  if (!isFinite(id) || id < 1 || id > 9007199254740991 || Math.floor(id) !== id) {
    throw new Error('Invalid document ID.');
  }
  return id;
}

function read(id) {
  var rows = db.query('select ' + DOCUMENT_FIELDS + ',body from documents where id = ?', [id]);
  if (!rows.length) throw new Error('NOTES_NOT_FOUND: Document not found.');
  return asDocument(rows[0]);
}

function currentRevision(args) {
  var current = read(documentId(args.id));
  if (args.rev == null || current.rev !== Number(args.rev)) {
    throw new Error('NOTES_CONFLICT: This document changed. Reload the latest revision before saving.');
  }
  return current;
}

function publish(document) {
  if (typeof emit === 'function') {
    try { emit('notes-studio.changed', { id: document.id, rev: document.rev }); }
    catch (error) { /* A committed edit must stay successful if an observer disconnects. */ }
  }
  return document;
}

/** Active by default. Queries are literal Unicode-folded substrings, and tags match exactly. */
exports.list = function (args) {
  args = args || {};
  var conditions = ['archived = ?'];
  var values = [args.archived === true ? 1 : 0];
  var query = fold(boundedText(args.query, 1000, 'The search query is too long.')).trim();
  var tag = normalizeTag(args.tag);
  var limit = integer(args.limit, 1, 100, 30);
  var offset = integer(args.offset, 0, 9007199254740991, 0);
  if (query) {
    conditions.push('instr(search_text, ?) > 0');
    values.push(query);
  }
  if (tag) {
    conditions.push('instr(tags, ?) > 0');
    values.push(',' + tag + ',');
  }
  if (args.kind) {
    conditions.push('kind = ?');
    values.push(kindOf(args.kind));
  }
  var where = ' from documents where ' + conditions.join(' and ');
  return transaction(function () {
    var total = Number(db.query('select count(*) as total' + where, values)[0].total);
    var rows = db.query('select ' + DOCUMENT_FIELDS + ',substr(body,1,260) as excerpt' + where +
      ' order by ' + ORDER + ' limit ? offset ?', values.concat([limit, offset]));
    return { items: rows.map(asDocument), total: total };
  });
};

exports.get = function (args) {
  return read(documentId((args || {}).id));
};

function writerLink(value) {
  if (value == null) return [null, null];
  var agent = boundedText(value.agent, 160, 'Invalid agent link.').trim();
  var thread = boundedText(value.thread, 160, 'Invalid agent link.').trim();
  if (!agent || !thread || /[\r\n]/.test(agent + thread)) throw new Error('The agent link needs both an agent and a chat.');
  return [agent, thread];
}

function editable(value, current) {
  var title = value.title === undefined ? current.title : boundedText(value.title, 180, 'The title is too long or invalid.');
  var body = value.body === undefined ? current.body : boundedText(value.body, MAX_BODY, 'The Markdown document is too long or invalid.');
  var tags = value.tags === undefined ? current.tags : normalizeTags(value.tags);
  var kind = value.kind === undefined ? current.kind : kindOf(value.kind);
  title = title.trim() || 'Untitled document';
  body = body.replace(/\r\n?/g, '\n');
  return [title, body, kind, storedTags(tags), fold([title, body, tags.join(' ')].join('\n'))]
    .concat(writerLink(value.writer === undefined ? current.writer : value.writer));
}

/** Only explicitly supplied fields are replaced. Edits require the revision obtained by get(). */
exports.save = function (args) {
  args = args || {};
  return publish(transaction(function () {
    var now = Date.now();
    if (args.id == null) {
      var data = editable(args, { title: '', body: '', tags: [], kind: 'document' });
      db.exec('insert into documents (title,body,kind,tags,search_text,writer_agent,writer_thread,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)',
        data.concat([now, now]));
      return read(db.lastId());
    }
    var current = currentRevision(args);
    db.exec('update documents set title=?,body=?,kind=?,tags=?,search_text=?,writer_agent=?,writer_thread=?,updated_at=?,rev=rev+1 where id=? and rev=?',
      editable(args, current).concat([now, current.id, current.rev]));
    return read(current.id);
  }));
};

function setFlag(args, flag) {
  args = args || {};
  if (typeof args[flag] !== 'boolean') throw new Error('Set the requested document flag to true or false.');
  return publish(transaction(function () {
    var current = currentRevision(args);
    if (current[flag] === args[flag]) return current;
    db.exec('update documents set ' + flag + '=?,rev=rev+1 where id=? and rev=?',
      [args[flag] ? 1 : 0, current.id, current.rev]);
    return read(current.id);
  }));
}

exports.pin = function (args) { return setFlag(args, 'pinned'); };
exports.archive = function (args) { return setFlag(args, 'archived'); };

/** Works with a browser image upload or an image previously attached in the chat. */
exports.attachImage = images.attach;

/** Same sources as attachImage, for MP3, WAV, OGG, M4A, AAC, FLAC and Opus sounds up to 25 MiB. */
exports.attachSound = sounds.attach;
