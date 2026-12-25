/**
 * Build-time fallbacks for old Android WebViews (e.g. Huawei WebView 10 / Chromium < 84).
 * Modern browsers keep using the original declarations; the extras are inert or
 * only apply when the page is flagged with `html.no-flex-gap` (see index.html).
 *
 *  - flex `gap`      -> sibling margins, only under `.no-flex-gap`
 *  - `aspect-ratio`  -> padding-top spacer, only inside `@supports not (aspect-ratio: 1)`
 *  - `cqw` units     -> calc(N * var(--cq)); BookCover sets --cq (= 1% of its width)
 *  - `dvh` units     -> a `vh` declaration is inserted before it
 */

function splitTop(value) {
  const parts = [];
  let depth = 0;
  let current = '';
  for (const ch of value.trim()) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (/\s/.test(ch) && depth === 0) {
      if (current) parts.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  if (current) parts.push(current);
  return parts;
}

const isZero = (v) => /^0(px|rem|em)?$/.test(v);

function legacyPlugin() {
  return {
    postcssPlugin: 'goread-legacy-webview',
    Once(root, { Rule, AtRule, Declaration }) {
      // Pass 1: what display / direction does each selector ever use?
      const info = new Map();
      root.walkRules((rule) => {
        const entry = info.get(rule.selector) ?? { flex: false, grid: false, column: false, wrap: false };
        rule.walkDecls((decl) => {
          if (decl.parent !== rule) return;
          const value = decl.value.trim();
          if (decl.prop === 'display') {
            if (/^(inline-)?flex$/.test(value)) entry.flex = true;
            if (/^(inline-)?grid$/.test(value)) entry.grid = true;
          }
          if (decl.prop === 'flex-direction' && value.startsWith('column')) entry.column = true;
          if (decl.prop === 'flex-wrap' && value.startsWith('wrap')) entry.wrap = true;
        });
        info.set(rule.selector, entry);
      });

      const additions = [];

      root.walkRules((rule) => {
        const safeSelectors = rule.selectors.filter((s) => !s.includes('::') && !/:(before|after)\b/.test(s));
        const entry = info.get(rule.selector);

        let rowGap = null;
        let colGap = null;
        let marginLeftAuto = false;
        let marginTopAuto = false;
        let ratio = null;
        let hasHeight = false;
        let displayDecl = null;
        let placeCenterDecl = null;
        let hasGridTemplate = false;

        rule.each((decl) => {
          if (decl.type !== 'decl') return;
          const value = decl.value.trim();
          if (decl.prop === 'gap') {
            const parts = splitTop(value);
            rowGap = parts[0];
            colGap = parts[1] ?? parts[0];
          } else if (decl.prop === 'row-gap') {
            rowGap = value;
          } else if (decl.prop === 'column-gap') {
            colGap = value;
          } else if (decl.prop === 'margin-left' && value === 'auto') {
            marginLeftAuto = true;
          } else if (decl.prop === 'margin-top' && value === 'auto') {
            marginTopAuto = true;
          } else if (decl.prop === 'margin') {
            const p = splitTop(value);
            const left = p.length === 4 ? p[3] : p.length >= 2 ? p[1] : p[0];
            const top = p[0];
            if (left === 'auto') marginLeftAuto = true;
            if (top === 'auto') marginTopAuto = true;
          } else if (decl.prop === 'aspect-ratio') {
            const m = value.match(/^([\d.]+)\s*(?:\/\s*([\d.]+))?$/);
            if (m) ratio = Number(m[2] ?? 1) / Number(m[1]);
          } else if (decl.prop === 'height' || decl.prop === 'min-height') {
            hasHeight = true;
          } else if (decl.prop === 'display') {
            displayDecl = decl;
          } else if (decl.prop === 'place-items' && value === 'center') {
            placeCenterDecl = decl;
          } else if (decl.prop.startsWith('grid-template')) {
            hasGridTemplate = true;
          }

          // inset -> top/right/bottom/left fallback (Chromium < 87).
          if (decl.prop === 'inset' && !decl.__legacyDone) {
            const p = splitTop(value);
            const top = p[0];
            const right = p.length >= 2 ? p[1] : p[0];
            const bottom = p.length >= 3 ? p[2] : p[0];
            const left = p.length === 4 ? p[3] : right;
            for (const [k, v] of [['top', top], ['right', right], ['bottom', bottom], ['left', left]]) {
              const fb = decl.clone({ prop: k, value: v });
              fb.__legacyDone = true;
              rule.insertBefore(decl, fb);
            }
            decl.__legacyDone = true;
          }

          // dvh -> vh fallback right before the dvh declaration.
          if (/\d(dvh)\b/.test(value) && !decl.__legacyDone) {
            const fallback = decl.clone({ value: value.replace(/dvh\b/g, 'vh') });
            fallback.__legacyDone = true;
            decl.__legacyDone = true;
            rule.insertBefore(decl, fallback);
          }

          // cqw -> custom property based units.
          if (/cqw\b/.test(value)) {
            decl.value = value.replace(/(-?[\d.]+)cqw\b/g, (_, n) => `calc(${n} * var(--cq, 3px))`);
          }
        });

        // Chromium < 79 fails to center SVG children inside <button> with display: grid; place-items: center.
        if (displayDecl && placeCenterDecl && !hasGridTemplate && /^(inline-)?grid$/.test(displayDecl.value.trim())) {
          const isInline = displayDecl.value.trim().startsWith('inline-');
          displayDecl.value = isInline ? 'inline-flex' : 'flex';
          placeCenterDecl.prop = 'align-items';
          placeCenterDecl.value = 'center';
          const jc = placeCenterDecl.clone({ prop: 'justify-content', value: 'center' });
          rule.insertAfter(placeCenterDecl, jc);
        }

        if (entry && entry.flex && !entry.grid && !entry.wrap && safeSelectors.length) {
          const base = safeSelectors.map((s) => `.no-flex-gap ${s} > * + *`).join(', ');
          if (entry.column) {
            if (rowGap && !isZero(rowGap)) additions.push([rule, base, 'margin-top', rowGap]);
          } else if (colGap && !isZero(colGap)) {
            additions.push([rule, base, 'margin-left', colGap]);
          }
        }

        // Do not let the sibling-margin fallback clobber intentional auto margins.
        if ((marginLeftAuto || marginTopAuto) && safeSelectors.length) {
          const sel = safeSelectors.map((s) => `.no-flex-gap ${s}`).join(', ');
          if (marginLeftAuto) additions.push([rule, sel, 'margin-left', 'auto !important']);
          if (marginTopAuto) additions.push([rule, sel, 'margin-top', 'auto !important']);
        }

        if (ratio && !hasHeight && safeSelectors.length && rule.parent) {
          const sel = safeSelectors.map((s) => `${s}::before`).join(', ');
          additions.push([rule, sel, '__ratio', `${(ratio * 100).toFixed(4)}%`]);
        }
      });

      for (const [rule, selector, prop, value] of additions) {
        const parent = rule.parent;
        if (prop === '__ratio') {
          const supports = new AtRule({ name: 'supports', params: 'not (aspect-ratio: 1)' });
          const inner = new Rule({ selector });
          inner.append(new Declaration({ prop: 'content', value: '""' }));
          inner.append(new Declaration({ prop: 'display', value: 'block' }));
          inner.append(new Declaration({ prop: 'padding-top', value }));
          supports.append(inner);
          parent.insertAfter(rule, supports);
        } else {
          const important = value.endsWith('!important');
          const added = new Rule({ selector });
          const cleaned = value.replace(/\s*!important$/, '').replace(/(-?[\d.]+)cqw\b/g, (_, n) => `calc(${n} * var(--cq, 3px))`);
          added.append(new Declaration({ prop, value: cleaned, important }));
          parent.insertAfter(rule, added);
        }
      }
    },
  };
}
legacyPlugin.postcss = true;

export default {
  plugins: [legacyPlugin()],
};
