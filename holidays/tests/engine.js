// A pretend Axiko engine for main.js under node: the workspace files in memory, notifications,
// jobs, the message app and a clock that the test moves. Only what main.js touches is here.
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var ROOT = path.join(__dirname, '..');

function plain(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

/**
 * options: features ([] or null — null: the shell does not know the question), now ('2026-12-20T12:00'),
 * granted (permissions), contacts (event rows), phones (phone rows), profile (rows), model (text the
 * model answers, a function of the request, or null — no model), memory (notes the memory finds),
 * nativeSms (false — the Android intent is missing, the link is opened instead).
 */
exports.make = function (options) {
  options = options || {};
  var now = Date.parse(options.now || '2026-11-14T12:00:00');
  var disk = {};
  var queue = [];
  var log = { notify: [], native: [], jobs: {}, on: {}, emits: [], clip: null, opened: null, shared: null, sms: null, asked: [], granted: [], permission: [] };

  function native(method) {
    var args = Array.prototype.slice.call(arguments, 1);
    log.native.push([method].concat(args));
    switch (method) {
      case 'shell.features':
        if (!options.features) throw new Error('Нет операции shell.features');
        return plain(options.features);
      case 'theme.list':
        return plain(options.themes || []);
      case 'theme.set':
      case 'theme.remove':
      case 'theme.decor':
        return true;
      default:
        throw new Error('Нет операции ' + method);
    }
  }

  var files = {
    read: function (p) {
      if (!(p in disk)) throw new Error('нет файла ' + p);
      return disk[p];
    },
    write: function (p, text) { disk[p] = String(text); },
    exists: function (p) {
      return p in disk || Object.keys(disk).some(function (key) { return key.indexOf(p + '/') === 0; });
    },
    list: function (p) {
      return Object.keys(disk).filter(function (key) { return key.indexOf(p + '/') === 0; })
        .map(function (key) { return key.slice(p.length + 1); }).filter(function (name) { return name.indexOf('/') < 0; });
    },
    remove: function (p) {
      delete disk[p];
      return true;
    },
    readJson: function (p, fallback) { return p in disk ? JSON.parse(disk[p]) : fallback; },
    writeJson: function (p, value) { disk[p] = JSON.stringify(value, null, 2); }
  };

  var mocks = {
    'lib/axiko': {
      files: files,
      rows: function (uri, columns, where) {
        if (uri.indexOf('profile') >= 0) return plain(options.profile || []);
        if (uri.indexOf('contacts/data') >= 0) {
          if (/phone/.test(where)) return plain(options.phones || []);
          return plain(options.contacts || []);
        }
        return [];
      },
      permission: function (names) {
        log.permission.push(names);
        return true;
      },
      notify: function (payload) {
        log.notify.push(plain(payload));
        return log.notify.length;
      },
      clipboard: { set: function (text) { log.clip = String(text); } },
      openUrl: function (url) { log.opened = url; },
      share: function (text, title) { log.shared = { text: text, title: title }; },
      widget: { refresh: function () {} }
    },
    'lib/ai': {
      ask: function (request) {
        log.asked.push(plain(request));
        if (options.model === null) throw new Error('нет модели');
        if (typeof options.model === 'function') return options.model(request);
        return options.model || '«С днём рождения!»';
      }
    },
    'lib/memory': { search: function () { return plain(options.memory || []); } }
  };

  if (options.achievements) {
    // «Ачивки за жизнь» installed: achieve.js finds main.js on the disk and calls its grant().
    disk['modules/achievements/main.js'] = '// Ачивки';
    mocks['modules/achievements/main.js'] = {
      grant: function (item) {
        log.granted.push(plain(item));
        return { ok: true };
      }
    };
  }

  function FakeDate() {
    var args = Array.prototype.slice.call(arguments);
    if (!args.length) return new Date(now);
    return new (Function.prototype.bind.apply(Date, [null].concat(args)))();
  }
  FakeDate.now = function () { return now; };
  FakeDate.parse = Date.parse;
  FakeDate.UTC = Date.UTC;
  FakeDate.prototype = Date.prototype;

  var granted = options.granted || [];
  var context = {
    checkSelfPermission: function (name) { return granted.indexOf(name.replace('android.permission.', '')) >= 0 ? 0 : -1; },
    startActivity: function (intent) { log.sms = intent; }
  };

  // The Android classes the message app needs: an intent that remembers what was put into it.
  var android = {
    content: {
      Intent: function (action, uri) {
        this.action = action;
        this.uri = uri;
        this.extras = {};
        this.putExtra = function (key, value) { this.extras[key] = value; };
        this.addFlags = function () {};
      }
    },
    net: { Uri: { parse: function (text) { return String(text); } } }
  };
  android.content.Intent.ACTION_SENDTO = 'android.intent.action.SENDTO';
  android.content.Intent.FLAG_ACTIVITY_NEW_TASK = 268435456;

  var sandbox = {
    console: { log: function () {}, warn: function () {}, error: function (text) { log.errors = (log.errors || []).concat([String(text)]); } },
    Date: FakeDate,
    JSON: JSON,
    Math: Math,
    encodeURIComponent: encodeURIComponent,
    native: native,
    context: context,
    java: { util: { concurrent: { locks: { ReentrantLock: function () { this.lock = function () {}; this.unlock = function () {}; } } } } },
    job: function (key, when, fn) { log.jobs[key] = { when: when, fn: fn }; },
    unjob: function (key) { delete log.jobs[key]; },
    on: function (name, fn) { log.on[name] = fn; },
    spawn: function (fn) { queue.push(fn); },
    sleep: function () {},
    emit: function (name, data) { log.emits.push([name, data]); }
  };
  if (options.nativeSms !== false) sandbox.android = android;
  sandbox.require = function (name) {
    if (mocks[name]) return mocks[name];
    if (/^\.\//.test(name)) return require(path.join(ROOT, name.slice(2) + (/\.js(on)?$/.test(name) ? '' : '.js')));
    throw new Error('нет модуля ' + name);
  };
  sandbox.exports = {};
  sandbox.module = { exports: sandbox.exports };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8'), sandbox, { filename: 'main.js' });

  return {
    main: sandbox.exports,
    disk: disk,
    files: files,
    log: log,
    at: function (iso) { now = Date.parse(iso); },
    /** Runs what was spawned, as the engine's threads would. */
    drain: function () {
      for (var i = 0; i < 50 && queue.length; i++) queue.shift()();
    },
    state: function () { return files.readJson('data/holidays/state.json', {}); },
    settings: function (values) { disk['data/holidays/settings.json'] = JSON.stringify(values); }
  };
};
