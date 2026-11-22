// Runs inside the page: measures what is actually painted, in WCAG terms.
export const SCAN = () =>
  window.__darkScan(() => {
    // Chrome hands back whatever colour space was authored: these screens are
    // written in oklch/oklab, so a parser that only knows rgb() reads them as
    // nothing at all and the whole audit silently reports zero problems.
    const gamma = (c) => 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
    const oklab = (L, A, B) => {
      const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
      const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
      const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
      return {
        r: gamma(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
        g: gamma(-1.2684910968 * l + 2.6097575011 * m - 0.3413193807 * s),
        b: gamma(-0.0041994704 * l - 0.7034186147 * m + 1.707614701 * s),
      };
    };
    const hslToRgb = (h, s, l) => {
      const k = (n) => (n + h / 30) % 12;
      const a = s * Math.min(l, 1 - l);
      const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
      return { r: 255 * f(0), g: 255 * f(8), b: 255 * f(4) };
    };
    const num = (v, scale) => {
      const s = String(v);
      if (s.endsWith('%')) return parseFloat(s) / (scale === 1 ? 100 : 1);
      return parseFloat(s);
    };
    const parse = (c) => {
      if (!c || c === 'transparent') return null;
      const m = /([a-z-]+|color)\(([^)]+)\)/.exec(c);
      if (!m) return null;
      const fn = m[1];
      const parts = m[2].replace(/,/g, ' ').trim().split(/\s+/).filter(Boolean);
      let alpha = 1;
      if (parts.length && /\/\s*[\d.]+%?$/.test(m[2])) {
        const slash = m[2].indexOf('/');
        alpha = parseFloat(m[2].slice(slash + 1)) / (m[2].includes('%', slash) ? 100 : 1);
      }
      const p = parts.filter((x) => !x.startsWith('/'));
      if (p.length < 3) return null;
      if (fn === 'rgb' || fn === 'rgba') {
        const [r, g, b] = p.map((v) => num(v, 255));
        if ([r, g, b].some(Number.isNaN)) return null;
        const own = p.length > 3 ? parseFloat(p[3]) / (p[3].endsWith('%') ? 100 : 1) : alpha;
        return { r, g, b, a: Number.isNaN(own) ? 1 : own };
      }
      if (fn === 'hsl' || fn === 'hsla') {
        const h = parseFloat(p[0]);
        const s = parseFloat(p[1]) / 100;
        const l = parseFloat(p[2]) / 100;
        const rgb = hslToRgb(h, s, l);
        return { ...rgb, a: alpha };
      }
      if (fn === 'oklch') {
        const L = parseFloat(p[0]) / (p[0].endsWith('%') ? 100 : 1);
        const C = parseFloat(p[1]);
        const H = (parseFloat(p[2]) * Math.PI) / 180;
        const rgb = oklab(L, C * Math.cos(H), C * Math.sin(H));
        return { ...rgb, a: alpha };
      }
      if (fn === 'oklab') {
        const rgb = oklab(parseFloat(p[0]), parseFloat(p[1]), parseFloat(p[2]));
        return { ...rgb, a: alpha };
      }
      if (fn === 'color') {
        // display-p3 / srgb triples in 0..1 — close enough to screen contrast.
        const [r, g, b] = p.slice(1, 4).map((v) => parseFloat(v) * 255);
        return { r, g, b, a: alpha };
      }
      return null;
    };
    // WCAG relative luminance.
    const lum = (c) => {
      const p = parse(c);
      if (!p) return null;
      const f = (v) => {
        const s = Math.max(0, Math.min(255, v)) / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(p.r) + 0.7152 * f(p.g) + 0.0722 * f(p.b);
    };
    const ratio = (a, b) => {
      const [hi, lo] = a > b ? [a, b] : [b, a];
      return (hi + 0.05) / (lo + 0.05);
    };
    // Walk up the ancestor chain compositing each translucent background over
    // the one behind it, so a 10%-alpha border/overlay reports the colour the
    // eye actually sees rather than its raw rgba.
    const bgOf = (el) => {
      const stops = [];
      let node = el;
      while (node && node !== document.body) {
        const c = parse(getComputedStyle(node).backgroundColor);
        if (c && c.a > 0) stops.push(c);
        node = node.parentElement;
      }
      const base =
        parse(getComputedStyle(document.body).backgroundColor) ||
        parse(getComputedStyle(document.documentElement).backgroundColor) || { r: 255, g: 255, b: 255, a: 1 };
      let out = base;
      for (let i = stops.length - 1; i >= 0; i--) {
        const c = stops[i];
        out = { r: c.r * c.a + out.r * (1 - c.a), g: c.g * c.a + out.g * (1 - c.a), b: c.b * c.a + out.b * (1 - c.a), a: 1 };
      }
      return lum(`rgb(${out.r} ${out.g} ${out.b})`);
    };

    const out = { ink: [], icon: [], lightSurface: [], paint: [] };
    const seen = new Set();
    const key = (arr, o) => {
      const k = arr + o.cls + (o.txt || '');
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    };
    const clsOf = (el) => String(el.className?.baseVal ?? el.className ?? '').trim().slice(0, 160);

    for (const el of document.querySelectorAll('body *')) {
      if (el.closest('[data-receipt-template], .receipt-template')) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) continue;
      if (rect.bottom < 0 || rect.top > innerHeight || rect.right < 0 || rect.left > innerWidth) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) < 0.1) continue;
      const bg = bgOf(el);
      if (bg === null) continue;
      const cls = clsOf(el);

      // 1. A surface that should be dark is still light.
      const area = rect.width * rect.height;
      if (area > 1500 && bg > 0.55 && el.tagName !== 'SVG' && !el.closest('svg')) {
        const o = { cls, lum: +bg.toFixed(3), w: Math.round(rect.width), h: Math.round(rect.height) };
        if (key('s', o)) out.lightSurface.push(o);
      }

      // 2. Text painted in (almost) the background colour. AA for body text is
      //    4.5:1, so report the weak band too — that is what reads as "off".
      const ownText = Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim());
      if (ownText) {
        const fg = lum(cs.color);
        if (fg !== null && ratio(fg, bg) < 4.5) {
          const o = {
            cls,
            bg: +bg.toFixed(2),
            fg: +fg.toFixed(2),
            cr: +ratio(fg, bg).toFixed(2),
            sev: ratio(fg, bg) < 3 ? 'broken' : 'weak',
            txt: el.textContent.trim().slice(0, 40),
          };
          if (key('i', o)) out.ink.push(o);
        }
      }

      // 3. Icons: an svg glyph whose colour merges into its own background.
      //    3:1 is the WCAG non-text floor; 4.5 flags the merely-dim ones.
      if (el.matches('svg') && !el.closest('[data-receipt-template]')) {
        const fg = lum(cs.color);
        if (fg !== null && ratio(fg, bg) < 4.5) {
          const host = el.parentElement;
          const o = {
            cls: `${clsOf(host)} > svg`,
            bg: +bg.toFixed(2),
            fg: +fg.toFixed(2),
            cr: +ratio(fg, bg).toFixed(2),
            sev: ratio(fg, bg) < 3 ? 'broken' : 'weak',
          };
          if (key('x', o)) out.icon.push(o);
        }
      }
      // 4. Chart paint: the series colour of a bar/line/arc is set through the
      //    fill/stroke attribute or CSS, not `color`, so a hardcoded black
      //    series is invisible on a dark card and the icon test above never
      //    sees it. Measure the geometry's own paint against what is behind it.
      // SVG element tagName is lowercase, unlike HTML — matching 'PATH' never hits.
      if (/^(rect|path|circle|polygon|line)$/.test(el.tagName) && el.closest('svg')) {
        const paint = cs.fill && cs.fill !== 'none' ? cs.fill : cs.stroke && cs.stroke !== 'none' ? cs.stroke : null;
        const pl = paint ? parse(paint) : null;
        if (pl && pl.a > 0.6) {
          const fg = lum(paint);
          if (fg !== null && ratio(fg, bg) < 3) {
            const chart = el.closest('.recharts-wrapper, [class*="chart"], svg');
            const o = {
              cls: `${(chart?.className?.baseVal ?? chart?.className ?? '').toString().slice(0, 40)} ${el.tagName.toLowerCase()} ${paint.slice(0, 28)}`,
              bg: +bg.toFixed(2),
              fg: +fg.toFixed(2),
              cr: +ratio(fg, bg).toFixed(2),
              sev: 'broken',
            };
            if (key('p', o)) out.paint.push(o);
          }
        }
      }
    }
    const cap = (a) => a.slice(0, 40);
    return {
      lightSurface: cap(out.lightSurface),
      ink: cap(out.ink),
      icon: cap(out.icon),
      paint: cap(out.paint),
      counts: {
        lightSurface: out.lightSurface.length,
        ink: out.ink.length,
        icon: out.icon.length,
        paint: out.paint.length,
        nodes: document.querySelectorAll('body *').length,
      },
    };
  });

