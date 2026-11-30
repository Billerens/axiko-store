(function () {
  'use strict';

  const renders = new WeakMap();
  const styles = {
    color: /^#[0-9a-f]{6}$/i,
    size: /^(?:small|normal|large|x-large)$/,
    font: /^(?:serif|sans|mono)$/
  };
  const task = /^\[([ xX])\][ \t]+/;
  const taskLine = /^(?:[ \t]*>[ \t]?)*[ \t]*(?:[-+*]|\d{1,9}[.)])[ \t]+\[[ xX]\][ \t]+/;
  const localImage = /^\/?data\/notes-studio\/images\/[a-z0-9_-]{1,72}\.(?:png|jpe?g|webp|gif|avif)$/i;
  const localSound = /^\/?data\/notes-studio\/sounds\/[a-z0-9_-]{1,72}\.(?:mp3|wav|ogg|oga|m4a|aac|flac|opus|weba)$/i;
  let markdownPromise;
  let mermaidPromise;
  let diagramViewer;
  let mermaidTheme;
  let diagramSerial = 0;
  let renderQueue = Promise.resolve();

  function imagePath(value) {
    return localImage.test(value) ? '/' + value.replace(/^\//, '') : '';
  }

  function soundPath(value) {
    return localSound.test(value) ? '/' + value.replace(/^\//, '') : '';
  }

  function linkAllowed(value) {
    if (imagePath(value) || soundPath(value) || /^#[\w%.-]+$/.test(value)) return true;
    if (!/^(?:https?:\/\/|mailto:)/i.test(value)) return false;
    try {
      const url = new URL(value);
      if (url.protocol === 'mailto:') return Boolean(url.pathname);
      return Boolean(url.hostname) && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
    } catch {
      return false;
    }
  }

  function styledText(state, silent) {
    if (!state.src.startsWith(':text[', state.pos)) return false;
    const match = /^:text\[([^\]\n]{1,64})\]\{/.exec(state.src.slice(state.pos, state.pos + 74));
    if (!match) return false;
    const values = {};
    for (const attribute of match[1].trim().split(/\s+/)) {
      const [key, value, extra] = attribute.split('=');
      if (!Object.hasOwn(styles, key) || Object.hasOwn(values, key) || extra !== undefined || !styles[key].test(value)) {
        return false;
      }
      values[key] = value;
    }
    const start = state.pos + match[0].length;
    let end = start;
    let depth = 1;
    for (; end < state.posMax && depth; end++) {
      if (state.src[end] === '\\') end++;
      else if (state.src[end] === '{') depth++;
      else if (state.src[end] === '}') depth--;
    }
    if (depth || end === start + 1 || (state.env.styleDepth || 0) >= 5) return false;
    if (!silent) {
      const token = state.push('notes_style', 'span', 0);
      token.meta = values;
      token.children = [];
      const inner = state.src.slice(start, end - 1);
      state.md.inline.parse(inner, state.md, { ...state.env, styleDepth: (state.env.styleDepth || 0) + 1 }, token.children);
    }
    state.pos = end;
    return true;
  }

  function configureMarkdown(Markdown) {
    const md = new Markdown({ html: false, linkify: true, maxNesting: 20 });
    md.validateLink = linkAllowed;
    md.inline.ruler.before('text', 'notes_style', styledText);
    md.renderer.rules.notes_style = (tokens, index, options, env, self) => {
      const token = tokens[index];
      const { color, size, font } = token.meta;
      const classes = [size && 'notes-size-' + size, font && 'notes-font-' + font].filter(Boolean).join(' ');
      return '<span' + (classes ? ' class="' + classes + '"' : '') + (color ? ' style="color:' + color + '"' : '') + '>' +
        self.renderInline(token.children, options, env) + '</span>';
    };
    // A sound alone in its paragraph, written as an image or a link, becomes a player.
    md.core.ruler.after('inline', 'notes_sounds', state => {
      for (let index = 1; index < state.tokens.length - 1; index++) {
        const token = state.tokens[index];
        if (token.type !== 'inline' || state.tokens[index - 1].type !== 'paragraph_open' ||
            state.tokens[index + 1].type !== 'paragraph_close') continue;
        const children = token.children || [];
        let src = '';
        let caption = [];
        if (children.length === 1 && children[0].type === 'image') {
          src = soundPath(children[0].attrGet('src') || '');
          caption = children[0].children || [];
        } else if (children.length > 2 && children[0].type === 'link_open' && children.at(-1).type === 'link_close' &&
            !children.slice(1, -1).some(child => child.type === 'link_open' || child.type === 'link_close')) {
          src = soundPath(children[0].attrGet('href') || '');
          caption = children.slice(1, -1);
        }
        if (!src) continue;
        const player = new state.Token('notes_audio', 'audio', 0);
        player.meta = { src };
        player.children = caption;
        token.children = [player];
        state.tokens[index - 1].hidden = true;
        state.tokens[index + 1].hidden = true;
      }
    });
    md.renderer.rules.notes_audio = (tokens, index, options, env, self) => {
      const token = tokens[index];
      const caption = self.renderInlineAsText(token.children, options, env).trim();
      return '<div class="notes-sound">' +
        (caption ? '<div class="notes-sound-caption">' + md.utils.escapeHtml(caption) + '</div>' : '') +
        '<audio controls preload="metadata" src="' + md.utils.escapeHtml(token.meta.src) + '"></audio></div>\n';
    };
    md.core.ruler.after('inline', 'notes_tasks', state => {
      const lines = state.src.split('\n');
      for (let index = 2; index < state.tokens.length; index++) {
        const token = state.tokens[index];
        if (token.type !== 'inline' || state.tokens[index - 2].type !== 'list_item_open') continue;
        const marker = task.exec(token.content);
        const line = token.map?.[0];
        if (!marker || !Number.isInteger(line) || !taskLine.test(lines[line] || '')) continue;
        const children = [];
        state.md.inline.parse(token.content.slice(marker[0].length), state.md, state.env, children);
        const checkbox = new state.Token('notes_task', 'input', 0);
        checkbox.meta = { line, checked: marker[1].toLowerCase() === 'x' };
        token.children = [checkbox, ...children];
      }
    });
    md.renderer.rules.notes_task = (tokens, index, _, env) => {
      const { line, checked } = tokens[index].meta;
      const text = md.renderer.renderInlineAsText(tokens.slice(index + 1), md.options, env);
      const label = text.trim() || (window.ui?.t || (value => value))('Checklist item');
      return '<input type="checkbox" class="notes-task-check" data-notes-task="' + line + '"' +
        ' aria-label="' + md.utils.escapeHtml(label) + '"' + (checked ? ' checked' : '') + (env.tasks ? '' : ' disabled') + '>';
    };
    md.renderer.rules.link_open = (tokens, index, options, _, self) => {
      const token = tokens[index];
      const href = token.attrGet('href') || '';
      if (/^(?:https?:|mailto:)/i.test(href)) {
        token.attrSet('target', '_blank');
        token.attrSet('rel', 'noopener noreferrer');
      }
      return self.renderToken(tokens, index, options);
    };
    md.renderer.rules.image = (tokens, index, options, env, self) => {
      const token = tokens[index];
      const alt = self.renderInlineAsText(token.children, options, env);
      const path = imagePath(token.attrGet('src') || '');
      return path
        ? '<img src="' + path + '" alt="' + md.utils.escapeHtml(alt) + '" loading="lazy" decoding="async">'
        : md.utils.escapeHtml(alt);
    };
    const defaultFence = md.renderer.rules.fence;
    md.renderer.rules.fence = (tokens, index, options, env, self) => {
      const token = tokens[index];
      if (token.info.trim().toLowerCase() !== 'mermaid') return defaultFence(tokens, index, options, env, self);
      const id = env.diagrams.push(token.content) - 1;
      return '<figure class="notes-diagram" data-notes-diagram="' + id + '"><pre><code>' +
        md.utils.escapeHtml(token.content) + '</code></pre></figure>';
    };
    return md;
  }

  function parser() {
    markdownPromise ||= import('./vendor/markdown-it.mjs').then(module => configureMarkdown(module.default));
    return markdownPromise;
  }

  function allowedDiagram(source) {
    // Mermaid configuration, link directives and image shapes can otherwise resolve URLs during layout.
    return source.length <= 50_000 &&
      !/^\s*---[\t ]*(?:\r?\n|$)/.test(source) &&
      !/%%\s*\{|^\s*(?:click|links?)\s+|\b(?:img|icon)\s*:\s*|\b(?:href|src)\s*=|@import\b|\burl\s*\(|<\/?(?:img|image|iframe|script|style|link)\b|(?:https?|javascript|file):\/|data:(?:image|text)|\/\/[^/\s]/im.test(source);
  }

  function imageForDiagram(blob, alt) {
    const image = document.createElement('img');
    image.className = 'notes-diagram-image';
    image.alt = alt;
    const uri = URL.createObjectURL(blob);
    const release = () => URL.revokeObjectURL(uri);
    image.addEventListener('load', release, { once: true });
    image.addEventListener('error', release, { once: true });
    image.src = uri;
    return image;
  }

  async function drawDiagram(figure, source, options, active) {
    const translate = window.ui?.t || (value => value);
    try {
      if (!allowedDiagram(source)) throw new Error('Unsupported diagram input');
      mermaidPromise ||= import('./vendor/mermaid.esm.mjs').then(module => module.default);
      const mermaid = await mermaidPromise;
      if (!active()) return;
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      const theme = options.theme === 'dark' || (!options.theme && prefersDark) ? 'dark' : 'default';
      if (mermaidTheme !== theme) {
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          logLevel: 'fatal',
          htmlLabels: false,
          suppressErrorRendering: true,
          maxTextSize: 50_000,
          maxEdges: 300,
          theme
        });
        mermaidTheme = theme;
      }
      const stage = document.createElement('div');
      stage.setAttribute('aria-hidden', 'true');
      stage.style.cssText = 'position:absolute;left:-100000px;top:0;visibility:hidden;pointer-events:none';
      document.body.append(stage);
      try {
        const { svg } = await mermaid.render('notes-diagram-' + ++diagramSerial, source, stage);
        if (!active()) return;
        const blob = new Blob([svg], { type: 'image/svg+xml' });
        const opener = document.createElement('button');
        opener.type = 'button';
        opener.className = 'notes-diagram-open';
        const label = translate('Open Mermaid diagram');
        opener.title = label;
        opener.setAttribute('aria-label', label);
        opener.setAttribute('aria-haspopup', 'dialog');
        const cue = document.createElement('span');
        cue.className = 'notes-diagram-expand-icon';
        cue.setAttribute('aria-hidden', 'true');
        const icon = window.ui?.icon?.('search');
        if (icon) cue.append(icon);
        else cue.textContent = '+';
        opener.append(imageForDiagram(blob, ''), cue);
        opener.addEventListener('click', async () => {
          if (opener.disabled) return;
          opener.disabled = true;
          try {
            diagramViewer ||= import('./diagram-viewer.mjs').catch(error => {
              diagramViewer = null;
              throw error;
            });
            const { openDiagram } = await diagramViewer;
            if (opener.isConnected) openDiagram(blob, opener, translate);
          } catch {
            window.ui?.toast(options.diagramError || translate('Could not render the Mermaid diagram.'));
          } finally {
            opener.disabled = false;
          }
        });
        figure.replaceChildren(opener);
      } finally {
        stage.remove();
      }
    } catch {
      if (!active()) return;
      const caption = document.createElement('figcaption');
      caption.textContent = options.diagramError || translate('Could not render the Mermaid diagram.');
      figure.prepend(caption);
    }
  }

  function clear(container) {
    renders.delete(container);
    container.replaceChildren();
  }

  async function render(container, markdown, options = {}) {
    const ticket = {};
    renders.set(container, ticket);
    const active = () => renders.get(container) === ticket && !options.signal?.aborted;
    if (!active()) return;
    const source = String(markdown ?? '');
    const env = { diagrams: [], tasks: typeof options.checkTask === 'function' };
    try {
      const md = await parser();
      if (!active()) return;
      const template = document.createElement('template');
      template.innerHTML = md.render(source, env);
      container.replaceChildren(template.content);
    } catch {
      if (active()) {
        const fallback = document.createElement('pre');
        fallback.textContent = source;
        container.replaceChildren(fallback);
      }
      return;
    }
    if (env.tasks) {
      for (const checkbox of container.querySelectorAll('[data-notes-task]')) {
        checkbox.addEventListener('change', () => {
          if (active()) options.checkTask(Number(checkbox.dataset.notesTask), checkbox.checked);
        });
      }
    }
    // Mermaid maintains one configuration per page. Serialize its theme changes and render calls.
    for (const figure of container.querySelectorAll('[data-notes-diagram]')) {
      if (!active()) break;
      const source = env.diagrams[Number(figure.dataset.notesDiagram)];
      const job = renderQueue.then(() => active() && drawDiagram(figure, source, options, active));
      renderQueue = job.catch(() => {});
      await job;
    }
  }

  window.NotesRender = { render, clear };
}());
