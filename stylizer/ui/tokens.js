// What the stylizer knows about the kit's tokens. It reads them from the kit's own stylesheet, so a
// token the kit gains later shows up here by itself: its kind (a colour, a size, a font, anything
// else) is told by its value, its group by its name. Runs on the page and under node for the tests.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.StylizerTokens = factory();
})(this, function () {
  'use strict';

  // Where the shell appends the worn theme to the kit's stylesheet as it serves it.
  const THEME_MARK = '/* theme: ';

  /** The kit's own part of the served stylesheet: whatever theme follows it is not a default. */
  function ownPart(css) {
    const at = css.indexOf(THEME_MARK);
    return at >= 0 ? css.slice(0, at) : css;
  }

  function stripComments(css) {
    return css.replace(/\/\*[\s\S]*?\*\//g, '');
  }

  /** The text inside the parentheses that open at `from`, nested ones included. */
  function balanced(text, from) {
    let depth = 0;
    for (let at = from; at < text.length; at += 1) {
      if (text[at] === '(') depth += 1;
      else if (text[at] === ')') {
        depth -= 1;
        if (depth === 0) return text.slice(from + 1, at);
      }
    }
    return null;
  }

  /**
   * The tokens of the kit, in the order the kit declares them: [{name, value, declared}].
   * `declared` is false for a token the kit only reads with a fallback (var(--x, fallback)):
   * a theme may set it, and the fallback is what shows until then.
   */
  function parse(css) {
    const own = stripComments(ownPart(String(css || '')));
    const tokens = [];
    const seen = {};
    const rule = /:root\s*\{([^}]*)\}/.exec(own);
    if (rule) {
      const declaration = /(--[a-zA-Z0-9-]+)\s*:\s*([^;]+);?/g;
      let match;
      while ((match = declaration.exec(rule[1]))) {
        const name = match[1].slice(2);
        if (seen[name]) continue;
        seen[name] = true;
        tokens.push({ name, value: match[2].trim(), declared: true });
      }
    }
    const read = /var\(\s*--([a-zA-Z0-9-]+)\s*,/g;
    let use;
    while ((use = read.exec(own))) {
      const name = use[1];
      if (seen[name]) continue;
      const inside = balanced(own, use.index + 3);
      if (inside === null) continue;
      const fallback = inside.slice(inside.indexOf(',') + 1).trim();
      if (!fallback) continue;
      seen[name] = true;
      tokens.push({ name, value: fallback, declared: false });
    }
    return tokens;
  }

  const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
  const COLOR_FUNCTION = /^(?:rgba?|hsla?|color-mix|oklab|oklch|lab|lch)\(/i;
  const PX = /^(-?\d*\.?\d+)px$/;
  const GENERIC_FONT = /(?:^|,)\s*(?:serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-monospace|ui-serif|ui-sans-serif|ui-rounded)\s*(?:,|$)/i;

  /** 'color', 'length', 'font' or 'text': what editor the value takes. */
  function kind(name, value) {
    const text = String(value || '').trim();
    if (HEX.test(text) || COLOR_FUNCTION.test(text)) return 'color';
    if (PX.test(text)) return 'length';
    if (/(?:^|-)(?:font|mono|family)(?:-|$)/.test(name) || (GENERIC_FONT.test(text) && !/[()]/.test(text))) return 'font';
    return 'text';
  }

  /** The group a token goes into; the page names the groups. */
  function group(name, value) {
    const sort = kind(name, value);
    if (sort === 'color') return 'colors';
    if (sort === 'font') return 'fonts';
    if (/^text-/.test(name) && sort === 'length') return 'type';
    if (/^space-/.test(name) && sort === 'length') return 'spacing';
    if (/^radius/.test(name) && sort === 'length') return 'radius';
    return 'other';
  }

  const GROUP_ORDER = ['colors', 'fonts', 'type', 'spacing', 'radius', 'other'];

  /** [{id, tokens: [...]}] in a fixed order of groups, each in the kit's order; empty groups left out. */
  function groups(tokens) {
    const by = {};
    tokens.forEach((token) => {
      const id = group(token.name, token.value);
      (by[id] = by[id] || []).push(token);
    });
    return GROUP_ORDER.filter((id) => by[id]).map((id) => ({ id, tokens: by[id] }));
  }

  /** The slider's ends for a size: wide enough for the group, and for the value it holds now. */
  function range(groupId, px) {
    const ends = { type: [8, 48], spacing: [0, 64], radius: [0, 40] }[groupId] || [0, 64];
    return [Math.min(ends[0], Math.floor(px)), Math.max(ends[1], Math.ceil(px))];
  }

  function px(value) {
    const match = PX.exec(String(value || '').trim());
    return match ? Number(match[1]) : null;
  }

  /** A colour as #RRGGBB for the colour picker, or null when it is not one it can show. */
  function hex6(value) {
    const text = String(value || '').trim();
    if (!HEX.test(text)) return null;
    let digits = text.slice(1);
    if (digits.length === 3 || digits.length === 4) digits = digits.slice(0, 3).split('').map((d) => d + d).join('');
    if (digits.length === 8) return null;
    return '#' + digits.toUpperCase();
  }

  const rgb = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  const toHex = (parts) => '#' + parts.map((part) => Math.round(part).toString(16).padStart(2, '0')).join('').toUpperCase();
  const mix = (a, b, share) => toHex(rgb(a).map((part, index) => part * share + rgb(b)[index] * (1 - share)));
  const bright = (color) => {
    const [r, g, b] = rgb(color);
    return (r * 299 + g * 587 + b * 114) / 1000 > 140;
  };

  // The tints of the kit that follow from its main colours, as the settings' theme editor makes them.
  const TINTS = {
    'accent-soft': { from: ['accent', 'bg'], make: (v) => mix(v.accent, v.bg, 0.2) },
    'accent-ink': { from: ['accent'], make: (v) => (bright(v.accent) ? '#0F0E17' : '#FFFFFF') },
    'surface-2': { from: ['ink', 'surface'], make: (v) => mix(v.ink, v.surface, 0.06) },
    'ink-2': { from: ['ink', 'bg'], make: (v) => mix(v.ink, v.bg, 0.66) },
    'ink-3': { from: ['ink', 'bg'], make: (v) => mix(v.ink, v.bg, 0.4) },
    'danger-soft': { from: ['danger', 'bg'], make: (v) => mix(v.danger, v.bg, 0.16) },
  };

  /**
   * The tints to set after `changed` was edited: only those the owner has not set by hand
   * (`manual`), only where every colour they follow from is a plain #RRGGBB.
   */
  function tints(values, changed, manual) {
    const out = {};
    Object.keys(TINTS).forEach((name) => {
      const tint = TINTS[name];
      if (manual[name] || tint.from.indexOf(changed) < 0 || !(name in values)) return;
      const plain = {};
      for (const source of tint.from) {
        const colour = hex6(values[source]);
        if (!colour) return;
        plain[source] = colour;
      }
      out[name] = tint.make(plain);
    });
    return out;
  }

  function same(a, b) {
    return String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
  }

  /** What a theme must hold: every value that differs from the kit's, tokens the kit lacks included. */
  function diff(values, defaults) {
    const out = {};
    Object.keys(values).forEach((name) => {
      const value = String(values[name]).trim();
      if (!value) return;
      if (name in defaults && same(value, defaults[name])) return;
      out[name] = value;
    });
    return out;
  }

  /** Every size of a group grown or shrunk by `percent` from the kit's own, in whole pixels. */
  function scale(tokens, percent) {
    const out = {};
    tokens.forEach((token) => {
      const size = px(token.value);
      if (size === null) return;
      out[token.name] = Math.max(size > 0 ? 1 : 0, Math.round((size * percent) / 100)) + 'px';
    });
    return out;
  }

  /** A theme file's id: latin letters, digits and dashes, as the shell takes them. */
  function themeId(now) {
    return 's' + Number(now).toString(36);
  }

  return { parse, kind, group, groups, range, px, hex6, mix, bright, tints, diff, scale, themeId, GROUP_ORDER };
});
