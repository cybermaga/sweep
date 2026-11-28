// SWEEP · one shared, zero-dependency safe-markup builder for every page (console, plan editor, demo, evidence, phone).
// SWEEP never renders arbitrary user HTML: templates are written by SWEEP and every dynamic value is esc()-escaped. This is a
// second, allowlist layer: markup is parsed inertly, then only known elements and attributes are rebuilt into the live DOM.
//   * elements outside the allowlist are unwrapped (text kept) or, for executable/resource elements, dropped with content;
//   * attributes are allowlisted (plus aria-* and data-*); URL attributes must be same-origin (or #fragment, blob:, data:image);
//   * no event handlers, srcdoc, javascript:/vbscript: URLs, <script>, <foreignObject>, <object>, <embed>, external resources.
// Entry points (classic-script globals, usable from ES modules and classic scripts): safeFill, safeAppend, safePrepend, SweepDOM.
(function (root) {
  'use strict';
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const DROP = new Set(['script', 'style', 'object', 'embed', 'frame', 'frameset', 'link', 'meta', 'base', 'foreignobject', 'template', 'noscript', 'applet', 'math']);
  const HTML_OK = new Set(('a abbr article aside b bdi br button canvas caption code col colgroup dd del details dfn div dl dt em fieldset figcaption figure ' +
    'footer form h1 h2 h3 h4 h5 h6 header hr i iframe img input ins kbd label legend li main mark meter nav ol optgroup option output p pre progress q s ' +
    'samp section select small span strong sub summary sup table tbody td textarea tfoot th thead time tr u ul var video audio source wbr').split(' '));
  const SVG_OK = new Set(('svg g path rect circle ellipse line polyline polygon text tspan textPath defs pattern clipPath mask linearGradient radialGradient stop ' +
    'marker symbol use title desc image').split(' ').map((t) => t.toLowerCase()));
  const ATTR_OK = new Set(('id class role title lang dir hidden tabindex style type value name placeholder for checked selected disabled readonly required ' +
    'multiple min max step maxlength minlength pattern size rows cols wrap autocomplete inputmode accept capture open label colspan rowspan scope headers ' +
    'width height alt href src target rel download datetime start reversed controls muted loop playsinline preload poster spellcheck draggable ' +
    'viewbox d x y x1 x2 y1 y2 cx cy r rx ry points fill stroke stroke-width stroke-dasharray stroke-dashoffset stroke-linecap stroke-linejoin stroke-opacity ' +
    'fill-opacity fill-rule clip-rule opacity transform font-size font-weight font-family font-style text-anchor dominant-baseline letter-spacing ' +
    'patternunits patterntransform patterncontentunits gradientunits gradienttransform offset stop-color stop-opacity shape-rendering vector-effect ' +
    'preserveaspectratio xmlns marker-end marker-start marker-mid markerwidth markerheight refx refy orient clip-path mask dx dy textlength ' +
    'paint-order visibility display pointer-events cursor focusable xlink:href').split(/\s+/));
  const URL_ATTR = new Set(['href', 'src', 'xlink:href', 'poster', 'action', 'formaction']);

  function safeUrl(v, tag) {
    const s = String(v).trim();
    if (s.startsWith('#')) return true;
    if (/^blob:/i.test(s)) return true;
    if (/^data:image\/(png|jpeg|gif|webp);base64,/i.test(s) && (tag === 'img' || tag === 'image')) return true;
    let u;
    try { u = new URL(s, root.location ? root.location.href : 'http://localhost/'); } catch { return false; }
    if (u.username || u.password) return false;
    return (u.protocol === 'http:' || u.protocol === 'https:') && (!root.location || u.origin === root.location.origin);
  }
  function safeStyle(v) { return !/url\s*\(|expression\s*\(|javascript:|@import|behavior\s*:/i.test(v); }

  function rebuild(src, svgCtx, doc) {
    const out = doc.createDocumentFragment();
    for (const n of Array.from(src.childNodes)) {
      if (n.nodeType === 3) { out.append(doc.createTextNode(n.data)); continue; }
      if (n.nodeType !== 1) continue;
      const tag = n.localName.toLowerCase();
      if (DROP.has(tag)) continue;
      const inSvg = svgCtx || tag === 'svg';
      const allowed = inSvg ? SVG_OK.has(tag) : HTML_OK.has(tag);
      if (!allowed) { out.append(rebuild(n, svgCtx, doc)); continue; }         // unknown element: keep its (sanitised) content only
      const el = inSvg ? doc.createElementNS(SVG_NS, n.localName) : doc.createElement(tag);
      for (const a of Array.from(n.attributes)) {
        const name = a.name.toLowerCase();
        if (!(ATTR_OK.has(name) || /^aria-[a-z-]+$/.test(name) || /^data-[a-z0-9_.-]+$/.test(name))) continue;
        if (URL_ATTR.has(name) && !safeUrl(a.value, tag)) continue;
        if (name === 'style' && !safeStyle(a.value)) continue;
        if (name === 'target' && a.value === '_blank') el.setAttribute('rel', 'noopener');
        try { el.setAttribute(a.name, a.value); } catch { /* invalid attribute name: skip */ }
      }
      if (tag === 'iframe' && !el.getAttribute('src')) continue;               // frames only with a validated same-origin src
      if (['img', 'image', 'source'].includes(tag) && !el.getAttribute('src') && !el.getAttribute('href') && !el.getAttribute('xlink:href')) continue;   // no resource without a validated URL
      el.append(rebuild(tag === 'template' ? n.content : n, inSvg, doc));
      out.append(el);
    }
    return out;
  }

  function fragment(node, html) {
    const markup = String(html ?? '');
    const doc = node.ownerDocument || document;
    const svg = node.namespaceURI === SVG_NS && node.localName !== 'foreignObject';
    let src = null;
    if (svg) {                                                                   // SVG targets: parse as SVG (XML), fall back to the HTML parser
      const x = new DOMParser().parseFromString('<svg xmlns="' + SVG_NS + '">' + markup + '</svg>', 'image/svg+xml');
      if (!x.getElementsByTagName('parsererror').length) src = x.documentElement;
    }
    if (!src) {
      const h = new DOMParser().parseFromString('<template>' + (svg ? '<svg>' + markup + '</svg>' : markup) + '</template>', 'text/html');
      const t = h.querySelector('template');
      src = t ? (svg ? t.content.firstElementChild : t.content) : null;
    }
    return src ? rebuild(src, svg, doc) : doc.createDocumentFragment();
  }
  function safeFill(node, html) { node.replaceChildren(fragment(node, html)); }
  function safeAppend(node, html) { node.append(fragment(node, html)); }
  function safePrepend(node, html) { node.prepend(fragment(node, html)); }
  // Dynamic audio/API URLs from this Mac's own responses: http(s), exact same origin, no credentials, canonical /api/ path.
  function apiPath(raw) {
    const base = root.location ? root.location.href : 'http://localhost/';
    const u = new URL(String(raw), base);
    const here = new URL(base);
    if (!/^https?:$/.test(u.protocol) || u.origin !== here.origin || u.username || u.password || !u.pathname.startsWith('/api/') || /%2e|%2f|\\/i.test(u.pathname)) {
      throw new Error('blocked: not this console\'s /api/ path');
    }
    return u.pathname + u.search;
  }
  root.SweepDOM = Object.freeze({ fragment, safeFill, safeAppend, safePrepend, safeUrl, apiPath });
  root.safeFill = safeFill; root.safeAppend = safeAppend; root.safePrepend = safePrepend;
})(typeof self !== 'undefined' ? self : this);
