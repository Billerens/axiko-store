'use strict';

// Reproduce the vendored browser sources with an isolated npm installation:
// mermaid@12.4.0, markdown-it@15.0.3, dayjs@1.11.21, esbuild@0.28.2.
// Usage: node prepare-vendor.cjs <absolute directory containing node_modules>
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const npm = path.join(path.resolve(process.argv[2]), 'node_modules');
const vendor = path.resolve(__dirname, '../ui/vendor');
const dist = path.join(npm, 'mermaid/dist');
const chunks = path.join(dist, 'chunks/mermaid.esm');
const target = path.join(vendor, 'chunks/mermaid.esm');
const esbuild = require(path.join(npm, 'esbuild'));
const dependencies = new Map();
const datePlugins = ['isoWeek', 'customParseFormat', 'advancedFormat', 'duration'];

function version(name, expected) {
  const descriptor = JSON.parse(fs.readFileSync(path.join(npm, name, 'package.json'), 'utf8'));
  assert.equal(descriptor.version, expected);
}

version('mermaid', '12.4.0');
version('markdown-it', '15.0.3');
version('dayjs', '1.11.21');
version('esbuild', '0.28.2');
fs.mkdirSync(target, { recursive: true });

function replaceRequired(text, before, after, description) {
  const replaced = text.replace(before, after);
  assert.notEqual(replaced, text, description + ' changed upstream; review before rebundling');
  return replaced;
}

function write(file, text) {
  fs.writeFileSync(file, text.replace(/\/\/# sourceMappingURL=[^\r\n]*(?:\r?\n)?$/gm, ''), 'utf8');
}

function replaceCommonJs(text, name, imported) {
  const marker = 'var require_' + name + ' = __commonJS({';
  const start = text.indexOf(marker);
  const end = text.indexOf('\n});\n', start);
  const comment = text.lastIndexOf('\n// ', start);
  assert.ok(start >= 0 && end > start && comment >= 0, 'Review embedded Day.js ' + name + ' code');
  return text.slice(0, comment) + '\nvar getDate' + name + ' = () => ' + imported + ';\n' + text.slice(end + 4);
}

function capturePublishedDependencies(sourceMap) {
  const document = JSON.parse(fs.readFileSync(sourceMap, 'utf8'));
  for (const source of document.sources) {
    const dependency = /\/\.pnpm\/([^/]+)\/node_modules\//.exec(source)?.[1];
    const match = dependency && /^(.+)@(\d.+)$/.exec(dependency.split('_', 1)[0]);
    if (match) dependencies.set(match[1].replace('+', '/') + '@' + match[2], 'Mermaid');
  }
}

write(path.join(vendor, 'mermaid.esm.mjs'), fs.readFileSync(path.join(dist, 'mermaid.esm.mjs'), 'utf8'));
capturePublishedDependencies(path.join(dist, 'mermaid.esm.mjs.map'));
for (const name of fs.readdirSync(chunks)) {
  // The optional ELK implementation exceeds the single-file size limit. Mermaid has Dagre fallback.
  if (!name.endsWith('.mjs') || /^elk-/.test(name)) continue;
  const original = path.join(chunks, name);
  capturePublishedDependencies(original + '.map');
  let text = fs.readFileSync(original, 'utf8');
  if (text.includes('var elkLayoutLoaders =')) {
    text = replaceRequired(text, /\/\/ src\/rendering-util\/layout-algorithms\/elk\/algorithms\.ts[\s\S]*?\n\n(?=\/\/ src\/rendering-util\/render\.ts)/,
      '', 'The ELK algorithm list');
    text = replaceRequired(text, /var elkLayoutLoaders = [\s\S]*?\n}, "elkLayoutLoaders"\);\r?\n/, '', 'The ELK loader');
    text = replaceRequired(text, /,\r?\n\s*\.\.\.elkLayoutLoaders\(\)/, '', 'The ELK registration');
  }
  if (text.includes('var require_dayjs_min =')) {
    text = 'import dayjs from "../../dayjs.mjs";\n\n' + replaceCommonJs(text, 'dayjs_min', 'dayjs');
  }
  if (text.includes('var require_isoWeek =')) {
    text = 'import { ' + datePlugins.join(', ') + ' } from "../../dayjs.mjs";\n\n' + text;
    for (const plugin of datePlugins) {
      text = replaceCommonJs(text, plugin, plugin).replaceAll('require_' + plugin, 'getDate' + plugin);
    }
  }
  text = text.replaceAll('require_dayjs_min', 'getDatedayjs_min').replaceAll('getDatedayjs_min', 'getDayjs');
  assert.ok(!/import\(["']\.\/elk-/.test(text), 'Unresolved optional ELK import in ' + name);
  if (/^sequenceDiagram-/.test(name)) {
    // Separate the generated sequence lexer regex rules into readable lines.
    text = esbuild.transformSync(text, { format: 'esm', minify: false, lineLimit: 100, legalComments: 'inline' }).code;
  }
  write(path.join(target, name), text);
}

const dateInput = [
  'export { default } from "./dayjs/esm/index.js";',
  ...datePlugins.map(plugin => 'export { default as ' + plugin + ' } from "./dayjs/esm/plugin/' + plugin + '/index.js";')
].join('\n');
const bundling = { bundle: true, format: 'esm', platform: 'browser', minify: false, legalComments: 'inline', target: 'es2020' };
esbuild.buildSync({
  ...bundling,
  stdin: { contents: dateInput, resolveDir: npm, sourcefile: 'dayjs-readable-entry.js' },
  outfile: path.join(vendor, 'dayjs.mjs')
});
const markdownBuild = esbuild.buildSync({
  ...bundling,
  absWorkingDir: path.dirname(npm),
  entryPoints: ['node_modules/markdown-it/dist/markdown-it.mjs'],
  outfile: path.join(vendor, 'markdown-it.mjs'),
  metafile: true
});
const markdownFile = path.join(vendor, 'markdown-it.mjs');
const markdownSource = fs.readFileSync(markdownFile, 'utf8');
// uc.micro's symbol table has a literal U+0060 inside a regex. Spell it as a
// Unicode escape so readers and lexical source scanners distinguish it from a template delimiter.
const markdownReadable = replaceRequired(markdownSource, /^var S = \/[^\r\n]+$/m,
  line => line.replace('`', '\\u0060'), 'Markdown-it Unicode symbol table');
write(markdownFile, markdownReadable);
for (const source of Object.keys(markdownBuild.metafile.inputs)) {
  const segments = source.split('/');
  const index = segments.lastIndexOf('node_modules') + 1;
  if (index <= 0) continue;
  const packageLength = segments[index].startsWith('@') ? 2 : 1;
  const root = path.join(path.dirname(npm), ...segments.slice(0, index + packageLength));
  const descriptor = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  dependencies.set(descriptor.name + '@' + descriptor.version, 'Markdown-it');
}
dependencies.set('mermaid@12.4.0', 'Mermaid');
// Parser source is included in the upstream ESM, with its own published dependency version.
const parser = JSON.parse(fs.readFileSync(path.join(npm, '@mermaid-js/parser/package.json'), 'utf8'));
dependencies.set(parser.name + '@' + parser.version, 'Mermaid');
fs.writeFileSync(path.join(vendor, 'dependencies.json'), JSON.stringify(Object.fromEntries([...dependencies].sort()), null, 2) + '\n');
fs.copyFileSync(path.join(npm, 'mermaid/THIRD_PARTY_NOTICES'), path.join(vendor, 'Mermaid-NOTICES.txt'));
