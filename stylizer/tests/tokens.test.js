// node tests/tokens.test.js — reading the kit's tokens, their kinds and groups, tints, what a theme keeps.
var assert = require('assert');
var path = require('path');
var fs = require('fs');
var T = require('../ui/tokens.js');

var passed = 0;
var failed = 0;
function test(name, fn) {
  try {
    fn();
    passed += 1;
  } catch (error) {
    failed += 1;
    console.log('FAILED: ' + name + '\n  ' + (error && error.stack ? error.stack.split('\n').slice(0, 3).join('\n  ') : error));
  }
}
process.on('exit', function () {
  console.log((failed ? 'FAILURES' : 'ok') + ': passed ' + passed + ', failed ' + failed + ' — ' + path.basename(process.argv[1]));
  if (failed) process.exitCode = 1;
});

var KIT = [
  '/* The shared look. */',
  ':root {',
  '  --bg: #101010;',
  '  --surface: #1A1A1A;',
  '  --surface-2: #252525;',
  '  --ink: #EDEDED;',
  '  --ink-2: #A6A6A6;',
  '  --ink-3: #707070;',
  '  --accent: #8B7CFF;',
  '  --accent-soft: #24213A;',
  '  --accent-ink: #0F0E17;',
  '  --radius: 16px;',
  '  --shadow: 0 0 0 1px var(--line);',
  '  --font: system-ui, Roboto, sans-serif;',
  '  --mono: ui-monospace, "Roboto Mono", Menlo, monospace;',
  '  /* Font sizes */',
  '  --text-small: 14px;',
  '  --text-body: 16px;',
  '  --space-1: 2px;',
  '  --space-8: 16px;',
  '  color-scheme: dark;',
  '}',
  '* { scrollbar-color: var(--scrollbar, color-mix(in srgb, var(--ink-3) 45%, var(--line))) transparent; }',
  '.x { color: var(--accent); }',
].join('\n');

test('reads the kit\'s own :root in its order', function () {
  var tokens = T.parse(KIT);
  var names = tokens.map(function (t) { return t.name; });
  assert.deepStrictEqual(names.slice(0, 4), ['bg', 'surface', 'surface-2', 'ink']);
  assert.strictEqual(tokens.find(function (t) { return t.name === 'mono'; }).value, 'ui-monospace, "Roboto Mono", Menlo, monospace');
  assert.ok(names.indexOf('color-scheme') < 0, 'a plain property is not a token');
});

test('a token read only with a fallback is offered with the fallback as its value', function () {
  var scrollbar = T.parse(KIT).find(function (t) { return t.name === 'scrollbar'; });
  assert.ok(scrollbar, 'scrollbar found');
  assert.strictEqual(scrollbar.declared, false);
  assert.strictEqual(scrollbar.value, 'color-mix(in srgb, var(--ink-3) 45%, var(--line))');
});

test('the theme the shell appends is not taken for the defaults', function () {
  var served = KIT + '\n/* theme: ocean */\n:root {\n  --bg: #001122;\n  --extra: 3px;\n}\n';
  var tokens = T.parse(served);
  assert.strictEqual(tokens.find(function (t) { return t.name === 'bg'; }).value, '#101010');
  assert.ok(!tokens.some(function (t) { return t.name === 'extra'; }));
});

test('kinds by value and name', function () {
  assert.strictEqual(T.kind('bg', '#101010'), 'color');
  assert.strictEqual(T.kind('x', 'rgba(0, 0, 0, .4)'), 'color');
  assert.strictEqual(T.kind('text-body', '16px'), 'length');
  assert.strictEqual(T.kind('font', 'system-ui, Roboto, sans-serif'), 'font');
  assert.strictEqual(T.kind('mono', 'ui-monospace, monospace'), 'font');
  assert.strictEqual(T.kind('heading', 'Georgia, serif'), 'font');
  assert.strictEqual(T.kind('shadow', '0 0 0 1px var(--line)'), 'text');
});

test('groups come in a fixed order and keep the kit\'s order inside', function () {
  var list = T.groups(T.parse(KIT));
  assert.deepStrictEqual(list.map(function (g) { return g.id; }), ['colors', 'fonts', 'type', 'spacing', 'radius', 'other']);
  var type = list.find(function (g) { return g.id === 'type'; });
  assert.deepStrictEqual(type.tokens.map(function (t) { return t.name; }), ['text-small', 'text-body']);
});

test('slider ends hold the value even beyond the usual range', function () {
  assert.deepStrictEqual(T.range('type', 16), [8, 48]);
  assert.deepStrictEqual(T.range('type', 60), [8, 60]);
  assert.deepStrictEqual(T.range('spacing', 2), [0, 64]);
});

test('colours for the picker', function () {
  assert.strictEqual(T.hex6('#abc'), '#AABBCC');
  assert.strictEqual(T.hex6('#8b7cff'), '#8B7CFF');
  assert.strictEqual(T.hex6('#8b7cff80'), null);
  assert.strictEqual(T.hex6('rgb(1, 2, 3)'), null);
});

test('tints follow a main colour unless set by hand', function () {
  var values = { bg: '#101010', surface: '#1A1A1A', ink: '#EDEDED', accent: '#FFD166', 'accent-soft': '#24213A', 'accent-ink': '#0F0E17', 'ink-2': '#A6A6A6', 'ink-3': '#707070', 'surface-2': '#252525' };
  var follow = T.tints(values, 'accent', {});
  assert.strictEqual(follow['accent-soft'], T.mix('#FFD166', '#101010', 0.2));
  assert.strictEqual(follow['accent-ink'], '#0F0E17', 'dark text on a bright accent');
  assert.ok(!('ink-2' in follow), 'tints of other colours stay');
  var kept = T.tints(values, 'accent', { 'accent-soft': true });
  assert.ok(!('accent-soft' in kept), 'a tint set by hand stays');
  assert.deepStrictEqual(T.tints(Object.assign({}, values, { bg: 'rgb(0,0,0)' }), 'accent', {})['accent-soft'], undefined);
});

test('a theme keeps only what differs from the kit, and tokens the kit lacks', function () {
  var defaults = { bg: '#101010', 'text-body': '16px' };
  var tokens = T.diff({ bg: '#101010', 'text-body': '17px', 'mascot-body': '#FFAACC', empty: ' ' }, defaults);
  assert.deepStrictEqual(tokens, { 'text-body': '17px', 'mascot-body': '#FFAACC' });
  assert.deepStrictEqual(T.diff({ bg: '#101010 ' }, { bg: '#101010' }), {});
  assert.deepStrictEqual(T.diff({ bg: '#ABCDEF' }, { bg: '#abcdef' }), {});
});

test('a whole scale grows from the kit\'s steps in whole pixels', function () {
  var tokens = [{ name: 'space-1', value: '2px' }, { name: 'space-8', value: '16px' }, { name: 'odd', value: 'auto' }];
  assert.deepStrictEqual(T.scale(tokens, 125), { 'space-1': '3px', 'space-8': '20px' });
  assert.deepStrictEqual(T.scale(tokens, 70), { 'space-1': '1px', 'space-8': '11px' });
});

test('theme ids are what the shell accepts', function () {
  assert.ok(/^[a-z0-9][a-z0-9-]{0,40}$/.test(T.themeId(Date.now())));
});

test('the real kit of Axiko, when it is next to the store', function () {
  var kit = path.resolve(__dirname, '../../../Assi/app/src/main/assets/factory/ui/kit/kit.css');
  if (!fs.existsSync(kit)) return;
  var list = T.groups(T.parse(fs.readFileSync(kit, 'utf8')));
  var ids = list.map(function (g) { return g.id; });
  assert.ok(ids.indexOf('colors') >= 0 && ids.indexOf('type') >= 0 && ids.indexOf('spacing') >= 0, ids.join(','));
  var type = list.find(function (g) { return g.id === 'type'; }).tokens.map(function (t) { return t.name; });
  assert.ok(type.indexOf('text-body') >= 0, type.join(','));
});
