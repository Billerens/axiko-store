'use strict';

// Collect the exact upstream notices for the dependencies embedded in the browser sources.
// Usage: node collect-licenses.cjs <absolute directory containing node_modules>
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { gunzipSync } = require('node:zlib');

const vendor = path.resolve(__dirname, '../ui/vendor');
const inventory = JSON.parse(fs.readFileSync(path.join(vendor, 'dependencies.json'), 'utf8'));
const npm = path.join(path.resolve(process.argv[2]), 'node_modules');
const licenseFilename = /^(?:licen[cs]e|copying|notice)(?:[.-].*)?$/i;
const installed = new Map();

function collectInstalled(directory, isScope = false) {
  if (!fs.existsSync(directory)) return;
  for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
    if (!item.isDirectory() || item.name.startsWith('.')) continue;
    const child = path.join(directory, item.name);
    if (!isScope && item.name.startsWith('@')) {
      collectInstalled(child, true);
      continue;
    }
    const descriptorPath = path.join(child, 'package.json');
    if (!fs.existsSync(descriptorPath)) continue;
    const descriptor = JSON.parse(fs.readFileSync(descriptorPath, 'utf8'));
    const key = descriptor.name + '@' + descriptor.version;
    if (!installed.has(key)) installed.set(key, child);
    collectInstalled(path.join(child, 'node_modules'));
  }
}

function licenseFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true })
    .filter(item => item.isFile() && licenseFilename.test(item.name))
    .map(item => [item.name, fs.readFileSync(path.join(directory, item.name), 'utf8')]);
}

function licenseFilesFromTar(buffer) {
  const archive = gunzipSync(buffer);
  const files = [];
  let readmeLicense;
  for (let offset = 0; offset + 512 <= archive.length;) {
    const header = archive.subarray(offset, offset + 512);
    const entry = header.subarray(0, 100).toString('utf8').split('\0', 1)[0];
    if (!entry) break;
    const size = parseInt(header.subarray(124, 136).toString('ascii'), 8);
    assert.ok(Number.isSafeInteger(size) && size >= 0, 'Unexpected license tar member size');
    const name = entry.startsWith('package/') ? entry.slice(8) : '';
    if (licenseFilename.test(name) && !name.includes('/')) {
      files.push([name, archive.subarray(offset + 512, offset + 512 + size).toString('utf8')]);
    } else if (/^readme\.md$/i.test(name)) {
      const readme = archive.subarray(offset + 512, offset + 512 + size).toString('utf8');
      const section = /^## License\s*\r?\n([\s\S]+)$/im.exec(readme);
      if (section && section[1].includes('Permission is hereby granted, free of charge')) {
        readmeLicense = [name + ', License section', section[1]];
      }
    }
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  return files.length || !readmeLicense ? files : [readmeLicense];
}

async function request(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(25_000) });
  assert.ok(response.ok, response.status + ' reading ' + url);
  return response;
}

async function collectLicense(key) {
  let files = installed.has(key) ? licenseFiles(installed.get(key)) : [];
  if (!files.length) {
    const at = key.lastIndexOf('@');
    const name = key.slice(0, at);
    const version = key.slice(at + 1);
    const url = 'https://registry.npmjs.org/' + encodeURIComponent(name) + '/' + version;
    const metadata = await (await request(url)).json();
    assert.equal(metadata.name + '@' + metadata.version, key);
    const archive = Buffer.from(await (await request(metadata.dist.tarball)).arrayBuffer());
    const integrity = 'sha512-' + createHash('sha512').update(archive).digest('base64');
    assert.equal(integrity, metadata.dist.integrity);
    files = licenseFilesFromTar(archive);
  }
  assert.ok(files.length, 'No upstream license file found for ' + key);
  return files.sort(([a], [b]) => a.localeCompare(b))
    .map(([name, text]) => key + ' (' + name + ')\n\n' + text.trim()).join('\n\n');
}

async function main() {
  collectInstalled(npm);
  const keys = Object.keys(inventory);
  const sections = [];
  for (let offset = 0; offset < keys.length; offset += 6) {
    sections.push(...await Promise.all(keys.slice(offset, offset + 6).map(collectLicense)));
  }
  const notice = 'Third-party license texts for Notes\n\n' +
    sections.join('\n\n' + '-'.repeat(72) + '\n\n') + '\n';
  fs.writeFileSync(path.join(vendor, 'THIRD-PARTY-LICENSES.txt'), notice, 'utf8');
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
