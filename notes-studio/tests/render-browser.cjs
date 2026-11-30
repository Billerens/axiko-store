'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const root = path.resolve(__dirname, '../ui');
const attachment = '/data/notes-studio/images/fixture-1234.png';
const sound = '/data/notes-studio/sounds/fixture-5678.mp3';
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
<link rel="stylesheet" href="/style.css"></head><body><main class="markdown-preview" id="preview"></main><script src="/render.js"></script></body></html>`);
      return;
    }
    if (name === sound) {
      response.setHeader('Content-Type', 'audio/mpeg');
      response.end(Buffer.from('ID3'));
      return;
    }
    if (name === attachment) {
      response.setHeader('Content-Type', 'image/png');
      response.end(syntheticImage);
      return;
    }
    const filename = path.resolve(root, '.' + name);
    if (!filename.startsWith(root + path.sep) || !/\.(?:js|mjs|css)$/.test(filename)) {
      response.writeHead(404).end();
      return;
    }
    const file = await fs.readFile(filename);
    response.setHeader('Content-Type', filename.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8');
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
      '![Spoken intro](' + sound + ')', '',
      '[Theme music](' + sound.replace('.mp3', '.ogg') + ')', '',
      '![Remote sound](https://outside.invalid/voice.mp3)', '',
      '[Hidden sound](https://outside.invalid/voice.wav)', '',
      'A sentence with ![inline](' + sound + ') inside.', '',
      '![](/data/notes-studio/sounds/../images/x.mp3)', '',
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
    assert.equal(await page.locator('.notes-sound audio').count(), 2);
    assert.equal(await page.locator('.notes-sound audio').first().getAttribute('src'), sound);
    assert.equal(await page.locator('.notes-sound audio').first().getAttribute('preload'), 'metadata');
    assert.ok(await page.locator('.notes-sound audio').first().evaluate(node => node.controls));
    assert.equal(await page.locator('.notes-sound-caption').first().textContent(), 'Spoken intro');
    assert.equal(await page.locator('.notes-sound-caption').nth(1).textContent(), 'Theme music');
    assert.equal(await page.locator('#preview p:has(.notes-sound)').count(), 0);
    assert.equal(await page.locator('audio[src*="outside.invalid"]').count(), 0);
    assert.equal(await page.locator('a[href*="outside.invalid/voice"]').count(), 0);
    await page.getByRole('checkbox', { name: 'Draft the note' }).check();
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
    const opener = page.getByRole('button', { name: 'Open Mermaid diagram' }).first();
    await opener.focus();
    await page.keyboard.press('Enter');
    const viewer = page.getByRole('dialog', { name: 'Mermaid diagram' });
    const zoomIn = viewer.getByRole('button', { name: 'Zoom in' });
    const zoomOut = viewer.getByRole('button', { name: 'Zoom out' });
    const scale = viewer.locator('.notes-diagram-scale');
    const expanded = viewer.locator('.notes-diagram-expanded');
    const canvas = viewer.getByRole('region', { name: 'Diagram canvas' });
    await zoomIn.click();
    const originalWidth = await expanded.evaluate(image => image.getBoundingClientRect().width);
    assert.equal(await scale.textContent(), '125%');
    await canvas.press('+');
    assert.equal(await scale.textContent(), '156%');
    assert.ok(await expanded.evaluate(image => image.getBoundingClientRect().width) > originalWidth);
    await zoomOut.click();
    assert.equal(await scale.textContent(), '125%');
    await viewer.getByRole('button', { name: 'Fit diagram' }).click();
    assert.equal(await scale.textContent(), '100%');
    await page.keyboard.press('Escape');
    await viewer.waitFor({ state: 'detached' });
    assert.ok(await opener.evaluate(button => button === document.activeElement));

    await page.setViewportSize({ width: 375, height: 700 });
    await opener.click();
    const cdp = await page.context().newCDPSession(page);
    const sendTouch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
    const viewport = await canvas.boundingBox();
    const x = Math.round(viewport.x + viewport.width / 2);
    const y = Math.round(viewport.y + viewport.height / 2);
    const fingers = distance => [{ id: 0, x: x - distance, y }, { id: 1, x: x + distance, y }];
    await sendTouch('touchStart', fingers(35));
    await sendTouch('touchMove', fingers(90));
    await sendTouch('touchEnd', []);
    assert.ok(parseInt(await scale.textContent(), 10) > 200);
    await zoomIn.click();
    await zoomIn.click();
    await zoomIn.click();
    assert.ok(await canvas.evaluate(node => node.scrollHeight > node.clientHeight));
    await canvas.evaluate(node => { node.scrollTop = 0; });
    const beforePan = await canvas.evaluate(node => node.scrollTop);
    await sendTouch('touchStart', [{ id: 0, x, y }]);
    await sendTouch('touchMove', [{ id: 0, x, y: y - 70 }]);
    await sendTouch('touchEnd', []);
    assert.ok(await canvas.evaluate(node => node.scrollTop) > beforePan);
    for (const button of await viewer.getByRole('button').all()) {
      const bounds = await button.boundingBox();
      assert.ok(bounds.width >= 44 && bounds.height >= 44 && bounds.x + bounds.width <= 375);
    }
    await viewer.getByRole('button', { name: 'Close' }).click();
    await viewer.waitFor({ state: 'detached' });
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
      diagramZoom: true, touchPinchAndPan: true, nativeDiagrams: diagrams.map(diagram => diagram.split(/[\n ]/)[0]), noExternalRequests: true, draftRendering: true }));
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
