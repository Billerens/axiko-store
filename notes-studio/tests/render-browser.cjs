'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const root = path.resolve(__dirname, '../ui');
const attachment = '/data/notes-studio/images/fixture-1234.png';
const syntheticImage = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const diagrams = [
  'flowchart TD\n  A[Write notes] --> B[Review]',
  'sequenceDiagram\n  User->>Assistant: Draft a note',
  'stateDiagram-v2\n  [*] --> Draft\n  Draft --> Published',
  'classDiagram\n  Document <|-- Note',
  'gantt\n  title Plan\n  dateFormat YYYY-MM-DD\n  section Work\n  Draft :2026-11-28, 3d',
  'erDiagram\n  NOTE ||--o{ ATTACHMENT : contains',
  'pie title Plan\n  "Draft" : 2\n  "Review" : 1'
];

function fence(diagram) {
  return '```mermaid\n' + diagram + '\n```';
}

const server = http.createServer(async (request, response) => {
  try {
    const name = new URL(request.url, 'http://localhost').pathname;
    if (name === '/') {
      response.setHeader('Content-Type', 'text/html; charset=utf-8');
      response.end(`<!doctype html><html lang="en"><head>
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'">
</head><body><main id="preview"></main><script src="/render.js"></script></body></html>`);
      return;
    }
    if (name === attachment) {
      response.setHeader('Content-Type', 'image/png');
      response.end(syntheticImage);
      return;
    }
    const filename = path.resolve(root, '.' + name);
    if (!filename.startsWith(root + path.sep) || !/\.(?:js|mjs)$/.test(filename)) {
      response.writeHead(404).end();
      return;
    }
    const file = await fs.readFile(filename);
    response.setHeader('Content-Type', 'text/javascript; charset=utf-8');
    response.end(file);
  } catch {
    response.writeHead(404).end();
  }
});

async function main() {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined });
  try {
    const page = await browser.newPage();
    const external = [];
    page.on('request', request => {
      if (!request.url().startsWith(url + '/') && !request.url().startsWith('blob:')) external.push(request.url());
    });
    await page.goto(url);
    const markdown = [
      '# Project plan', '', 'Plain sentence and :text[color=#FF7171 size=large font=serif]{a **styled** phrase}.',
      '', '- [ ] Draft the note', '- [x] Gather sources', '', '> A quotation',
      '', '| Task | Status |', '| --- | --- |', '| Draft | Ready |',
      '', '![Local diagram image](' + attachment + ')', '',
      '![Remote photo](https://outside.invalid/private.png)', '',
      '<script>window.unexpectedMarkup = true;</script>', '',
      '[Open official docs](https://mermaid.js.org/)', '',
      ':text[font=unrecognized]{ordinary text}', '',
      ...diagrams.map(fence), '',
      fence('flowchart TD\n  A --> B\n  click A "https://outside.invalid/diagram"')
    ].join('\n');
    await page.evaluate(async source => {
      window.checkedTasks = [];
      await window.NotesRender.render(document.getElementById('preview'), source, {
        theme: 'dark', checkTask: (line, checked) => window.checkedTasks.push([line, checked])
      });
    }, markdown);
    assert.equal(await page.locator('h1').textContent(), 'Project plan');
    assert.equal(await page.locator('table tbody td').first().textContent(), 'Draft');
    const styled = page.locator('.notes-size-large.notes-font-serif');
    assert.equal(await styled.locator('strong').textContent(), 'styled');
    assert.match(await styled.getAttribute('style'), /color:#FF7171/);
    assert.ok((await page.locator('#preview').textContent()).includes(':text[font=unrecognized]{ordinary text}'));
    assert.equal(await page.locator('#preview script').count(), 0);
    assert.equal(await page.evaluate(() => window.unexpectedMarkup), undefined);
    assert.equal(await page.locator('img[alt="Remote photo"]').count(), 0);
    assert.equal(await page.locator('img[alt="Local diagram image"]').getAttribute('src'), attachment);
    assert.equal(await page.locator('a[href="https://mermaid.js.org/"]').count(), 1);
    await page.locator('.notes-task-check').first().check();
    assert.deepEqual(await page.evaluate(() => window.checkedTasks), [[4, true]]);
    const facts = await page.locator('figure.notes-diagram').evaluateAll(figures => figures.map(figure => ({
      image: Boolean(figure.querySelector('img')),
      message: figure.querySelector('figcaption')?.textContent || ''
    })));
    for (let index = 0; index < diagrams.length; index++) {
      assert.ok(facts[index].image, diagrams[index].split('\n')[0] + ': ' + facts[index].message);
    }
    assert.equal(facts[diagrams.length].image, false);
    assert.match(facts[diagrams.length].message, /Could not render/);
    await page.waitForFunction(expected => {
      const images = [...document.querySelectorAll('figure img')];
      return images.length === expected && images.every(image => image.complete && image.naturalWidth > 0);
    }, diagrams.length);
    assert.deepEqual(external, []);

    await page.evaluate(async () => {
      const target = document.getElementById('preview');
      const controller = new AbortController();
      const previous = window.NotesRender.render(target, '```mermaid\nflowchart LR\nA --> B\n```', { signal: controller.signal });
      controller.abort();
      await window.NotesRender.render(target, '# Current draft');
      await previous;
    });
    assert.equal(await page.locator('h1').textContent(), 'Current draft');
    assert.equal(await page.locator('figure').count(), 0);
    console.log(JSON.stringify({ markdown: true, style: true, checklist: true, attachments: true,
      nativeDiagrams: diagrams.map(diagram => diagram.split(/[\n ]/)[0]), noExternalRequests: true, draftRendering: true }));
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(error => {
  console.error(error);
  server.close();
  process.exitCode = 1;
});
