/* Daftari — one filled SVG icon set (24x24, currentColor).
   Provides uiIcon(name[,size]) for JS-generated markup and hydrates
   static <span class="ui-icon" data-icon="name"></span> elements. */
(function (global) {
  'use strict';

  var PATHS = {
    home: 'M12 3 2 12h3v9h6v-6h4v6h6v-9h3L12 3z',
    file: 'M5 3h11l3 3v15H5V3zm2 2v14h10V7h-3V5H7zm2 6h6v2H9v-2zm0 4h6v2H9v-2z',
    doc: 'M5 3h11l3 3v15H5V3zm2 2v14h10V7h-3V5H7zm2 6h6v2H9v-2zm0 4h6v2H9v-2z',
    clipboard: 'M9 2h6v2h3v18H6V4h3V2zm0 4H8v14h8V6h-1v2H9V6zm1 4h6v2h-6v-2zm0 4h6v2h-6v-2z',
    book: 'M5 3h14v18H5V3zm2 2v14h10V5H7zm2 3h6v2H9V8zm0 4h6v2H9v-2z',
    bookstack: 'M4 5h12v2H4V5zm0 4h12v2H4V9zm0 4h9v2H4v-2zm14-8h2v14h-2V5z',
    more: 'M5 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm7 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm7 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
    mic: 'M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V22h2v-3.08A7 7 0 0 0 19 12h-2z',
    scan: 'M4 4h6v2H6v4H4V4zm10 0h6v6h-2V6h-4V4zM4 14h2v4h4v2H4v-6zm14 0h2v6h-6v-2h4v-4zM7 11h10v2H7v-2z',
    camera: 'M9 4 7 6H4v14h16V6h-3l-2-2H9zm3 4a5 5 0 1 1 0 10 5 5 0 0 1 0-10z',
    image: 'M4 5h16v14H4V5zm2 2v8l4-4 3 3 3-3 2 2V7H6zm2 1a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3z',
    refresh: 'M12 5V2L8 6l4 4V7a5 5 0 1 1-5 5H5a7 7 0 1 0 7-7z',
    save: 'M5 3h12l2 2v16H5V3zm2 2v6h8V5H7zm0 10v4h10v-4H7z',
    table: 'M4 4h16v16H4V4zm2 2v3h4V6H6zm6 0v3h6V6h-6zm-6 5v3h4v-3H6zm6 0v3h6v-3h-6zm-6 5v2h4v-2H6zm6 0v2h6v-2h-6z',
    upload: 'M12 3 7 8h3v8h4V8h3l-5-5zM5 18h14v2H5v-2z',
    voicewave: 'M3 10h2v4H3v-4zm4-3h2v10H7V7zm4-3h2v16h-2V4zm4 4h2v8h-2V8zm4 3h2v2h-2v-2z',
    close: 'M6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12 19 6.4 17.6 5 12 10.6 6.4 5z',
    back: 'M12 4 4 12l8 8v-5h8v-6h-8V4z',
    users: 'M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm8 0a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM8 13c-3 0-6 1.5-6 4v3h12v-3c0-2.5-3-4-6-4zm8 0c-.6 0-1.2 0-1.7.1 1.6 1 2.7 2.4 2.7 4.4v2.5h6v-3c0-2.5-3-4-7-4z',
    plus: 'M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6V5z',
    trash: 'M7 6h10l-1 14H8L7 6zm3-3h4l1 2H9l1-2z',
    edit: 'M4 20h4l10-10-4-4L4 16v4zm12-13 2-2 3 3-2 2-3-3z',
    copy: 'M8 4h10v14H8V4zm-3 4H4v13h11v-2H5V8z',
    check: 'M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4L9 16.2z',
    chat: 'M12 3a9 9 0 0 0-7.7 13.7L3 21l4.4-1.2A9 9 0 1 0 12 3z',
    lock: 'M7 8V6a5 5 0 0 1 10 0v2h2v13H5V8h2zm2 0h6V6a3 3 0 0 0-6 0v2z',
    unlock: 'M7 8V6a5 5 0 0 1 9.5-2.1l1.8-1A7 7 0 0 0 5 6v2H3v13h12v-2H5V8h2zm2 0h10v11H9V8z',
    key: 'M14 3a6 6 0 0 0-5.7 8L3 16.3V20h3.7l1.4-1.4V16h2v-2h2l1-1A6 6 0 1 0 14 3zm2 5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3z',
    gear: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zm9 4v-2l-2.4-.5a7 7 0 0 0-.7-1.7l1.4-2-1.4-1.4-2 1.4a7 7 0 0 0-1.7-.7L13.6 3h-3.2L9.9 5.1a7 7 0 0 0-1.7.7l-2-1.4L4.8 5.8l1.4 2a7 7 0 0 0-.7 1.7L3 10v3l2.5.5a7 7 0 0 0 .7 1.7l-1.4 2 1.4 1.4 2-1.4a7 7 0 0 0 1.7.7l.5 2.4h3.2l.5-2.4a7 7 0 0 0 1.7-.7l2 1.4 1.4-1.4-1.4-2a7 7 0 0 0 .7-1.7L21 12z',
    school: 'M12 3 2 8l10 5 10-5-10-5zM6 11v5c0 1.7 2.7 3 6 3s6-1.3 6-3v-5l-6 3-6-3z',
    bell: 'M12 22a2 2 0 0 0 2-2h-4a2 2 0 0 0 2 2zm6-5v-6a6 6 0 0 0-5-5.9V4a1 1 0 0 0-2 0v1.1A6 6 0 0 0 6 11v6l-2 2v1h16v-1l-2-2z',
    palette: 'M12 3a9 9 0 0 0 0 18c1.1 0 2-.9 2-2 0-.5-.2-1-.5-1.3-.3-.4-.5-.8-.5-1.2 0-1.1.9-2 2-2H18a3 3 0 0 0 3-3A9 9 0 0 0 12 3zM7 11a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3zm3-4a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3zm5 0a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3z',
    server: 'M4 4h16v6H4V4zm0 10h16v6H4v-6zm2-8v2h2V6H6zm0 10v2h2v-2H6z',
    robot: 'M12 3a7 7 0 0 0-7 7v4h14v-4a7 7 0 0 0-7-7zM9 9a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zm6 0a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zM6 16v3h12v-3H6z',
    database: 'M12 3c-4.4 0-8 1.3-8 3s3.6 3 8 3 8-1.3 8-3-3.6-3-8-3zM4 8v5c0 1.7 3.6 3 8 3s8-1.3 8-3V8c-1.3 1.2-4.3 2-8 2S5.3 9.2 4 8zm0 7v4c0 1.7 3.6 3 8 3s8-1.3 8-3v-4c-1.3 1.2-4.3 2-8 2s-6.7-.8-8-2z',
    shield: 'M12 2 4 5v6c0 5 3.4 9.4 8 11 4.6-1.6 8-6 8-11V5l-8-3zm0 4 5 2v5c0 3.5-2.2 6.6-5 7.9C9.2 19.6 7 16.5 7 13V8l5-2z',
    globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 2c1.2 0 2.3 2.6 2.8 6H9.2C9.7 7.6 10.8 5 12 5zM5.2 11h3.5a12 12 0 0 0 0 2H5.2a7 7 0 0 1 0-2zm1.8 4h3.1c.4 2.6 1.3 4.6 2.2 5.6A7 7 0 0 1 7 15zm9 0h2.9a7 7 0 0 1-5.1 5.6c.9-1 1.8-3 2.2-5.6zm.8-2h-3.5a12 12 0 0 0 0-2h3.5a7 7 0 0 1 0 2z',
    crown: 'M4 18h16v2H4v-2zm1-11 4 4 3-5 3 5 4-4-2 9H7l-2-9z',
    wrench: 'M21 6.5a5.5 5.5 0 0 1-7.2 5.2L6 19.5a2.1 2.1 0 0 1-3-3l7.8-7.8A5.5 5.5 0 0 1 16 1l-3 3 3 3 3-3a5.5 5.5 0 0 1 2 2.5z',
    card: 'M3 6h18v3H3V6zm0 5h18v8H3v-8zm2 3v3h6v-3H5z',
    calculator: 'M6 3h12v18H6V3zm2 2v3h8V5H8zm0 5v2h2v-2H8zm4 0v2h2v-2h-2zm4 0v2h2v-2h-2zM8 14v2h2v-2H8zm4 0v2h2v-2h-2zm4 0v2h2v-2h-2zM8 17v2h7v-2H8z',
    chart: 'M4 20h16v2H4v-2zm2-8h3v8H6v-8zm5-5h3v13h-3V7zm5 3h3v10h-3V10z',
    percent: 'M6.5 4a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zm11 11a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM19 4l1.5 1.5L5.5 20.5 4 19 19 4z',
    pin: 'M14 3 21 10l-3 1-1 3-3-3-4 4 2 2-3 1-5-5 1-3 2 2 4-4-3-3 3-1 3 1z',
    medal: 'M12 2a5 5 0 1 0 0 10 5 5 0 0 0 0-10zm0 2a3 3 0 1 1 0 6 3 3 0 0 1 0-6zM8 13l-3 8 7-3 7 3-3-8-4 3-4-3z',
    user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm0 2c-4 0-7 2-7 5v2h14v-2c0-3-3-5-7-5z',
    play: 'M8 5v14l11-7L8 5z',
    timer: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 2c3.9 0 7 3.1 7 7s-3.1 7-7 7-7-3.1-7-7 3.1-7 7-7zm-1 3v5l4 2 1-1.7-3-1.6V8h-2z',
    clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 2c3.9 0 7 3.1 7 7s-3.1 7-7 7-7-3.1-7-7 3.1-7 7-7zm-1 3v5l4 2 1-1.7-3-1.6V8h-2z',
    calendar: 'M7 2h2v3H7V2zm8 0h2v3h-2V2zM5 5h14v16H5V5zm2 2v3h10V7H7zm0 5v6h4v-6H7zm6 0v6h4v-6h-4z',
    sun: 'M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM11 1h2v3h-2V1zm0 19h2v3h-2v-3zM1 11h3v2H1v-2zm19 0h3v2h-3v-2zM4.2 5.6 5.6 4.2l2.1 2.1-1.4 1.4-2.1-2.1zm12.1 12.1 1.4-1.4 2.1 2.1-1.4 1.4-2.1-2.1zM18.4 4.2l1.4 1.4-2.1 2.1-1.4-1.4 2.1-2.1zM6.3 16.3l1.4 1.4-2.1 2.1-1.4-1.4 2.1-2.1z',
    cloud: 'M7 18a5 5 0 0 1-.5-10A6 6 0 0 1 18 9.5 4.3 4.3 0 0 1 17.5 18H7z',
    sunset: 'M12 4v3M5.6 7.6l2.1 2.1M18.4 7.6l-2.1 2.1M2 17h20M6 20h12M12 9a5 5 0 0 1 5 5H7a5 5 0 0 1 5-5z',
    moon: 'M20 15.5A8.5 8.5 0 0 1 8.5 4 8.5 8.5 0 1 0 20 15.5z',
    sparkles: 'M12 2l1.5 4.5L18 8l-4.5 1.5L12 14l-1.5-4.5L6 8l4.5-1.5L12 2zm7 12 .8 2.2L22 17l-2.2.8L19 20l-.8-2.2L16 17l2.2-.8L19 14z',
    location: 'M12 2a7 7 0 0 0-7 7c0 5 7 13 7 13s7-8 7-13a7 7 0 0 0-7-7zm0 10a3 3 0 1 1 0-6 3 3 0 0 1 0 6z',
    alert: 'M12 2 1 21h22L12 2zm0 6v7h-2V8h2zm0 10v2h-2v-2h2z',
    info: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm-1 4h2v2h-2V7zm0 4h2v6h-2v-6z',
    dice: 'M5 3h14v18H5V3zm3 3a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm8 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm-4 4a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm-4 4a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm8 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z',
    trophy: 'M7 4h10v2h3v3a4 4 0 0 1-4 4h-.4A5 5 0 0 1 13 15.9V18h3v2H8v-2h3v-2.1A5 5 0 0 1 8.4 13H8a4 4 0 0 1-4-4V6h3V4zm0 4H6v1a2 2 0 0 0 1 1.7V8zm10 0v2.7a2 2 0 0 0 1-1.7V8h-1z'
  };

  /* Legacy glyphs still present in dynamic strings are converted to the same
     filled set. Variation-selector forms are listed before base forms. */
  var GLYPH_ICON = {
    '\u2600\uFE0F': 'sun',
    '\u2600': 'sun',
    '\uD83C\uDF24\uFE0F': 'cloud',
    '\uD83C\uDF24': 'cloud',
    '\uD83C\uDF05': 'sunset',
    '\uD83C\uDF19': 'moon',
    '\uD83C\uDFA4': 'mic',
    '\u2713': 'check',
    '\uD83D\uDDD1\uFE0F': 'trash',
    '\uD83D\uDDD1': 'trash',
    '\uD83D\uDC65': 'users',
    '\uD83D\uDCC5': 'calendar',
    '\uD83E\uDD1D': 'users',
    '\uD83D\uDCCD': 'location',
    '\uD83D\uDCDD': 'file',
    '\uD83D\uDCD2': 'book',
    '\uD83D\uDCCC': 'pin',
    '\u270B': 'users',
    '\uD83E\uDD47': 'medal',
    '\uD83E\uDD48': 'medal',
    '\uD83E\uDD49': 'medal',
    '\uD83C\uDFB2': 'dice',
    '\u25B6\uFE0F': 'play',
    '\u25B6': 'play',
    '\uD83D\uDCE4': 'upload',
    '\u23F0': 'timer',
    '\u2728': 'sparkles'
  };

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function inlineIcon(name) {
    return '<span class="ui-icon ui-icon--sm ui-icon--inline" aria-hidden="true">' + svg(name) + '</span>';
  }

  /* Converts known legacy glyphs to SVG spans and escapes every other
     character, so dynamic Arabic text/user values stay text, not markup. */
  function richText(value) {
    var text = String(value == null ? '' : value);
    var out = '';
    var i = 0;
    while (i < text.length) {
      var matched = null;
      for (var key in GLYPH_ICON) {
        if (text.substr(i, key.length) === key) { matched = key; break; }
      }
      if (matched) {
        out += inlineIcon(GLYPH_ICON[matched]);
        i += matched.length;
      } else {
        out += escapeHtml(text.charAt(i));
        i += 1;
      }
    }
    return out;
  }

  function setText(el, value) {
    if (!el) return;
    el.innerHTML = richText(value);
  }

  function svg(name, cls) {
    var path = PATHS[name] || PATHS.file;
    return '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"' +
      (cls ? ' class="' + cls + '"' : '') + '><path d="' + path + '"/></svg>';
  }

  function uiIcon(name, size) {
    return '<span class="ui-icon' + (size ? ' ui-icon--' + size : '') +
      '" aria-hidden="true">' + svg(name) + '</span>';
  }

  function hydrate(root) {
    var nodes = (root || document).querySelectorAll('.ui-icon[data-icon]');
    for (var i = 0; i < nodes.length; i += 1) {
      if (!nodes[i].firstChild) {
        nodes[i].innerHTML = svg(nodes[i].getAttribute('data-icon'));
      }
    }
  }

  function hydrateNode(el) {
    if (!el || el.nodeType !== 1) return;
    if (el.matches && el.matches('.ui-icon[data-icon]') && !el.firstChild) {
      el.innerHTML = svg(el.getAttribute('data-icon'));
    }
    if (el.querySelectorAll) hydrate(el);
  }

  function init() {
    hydrate(document);
    if (typeof MutationObserver !== 'undefined') {
      var hydrating = false;
      var observer = new MutationObserver(function (records) {
        if (hydrating) return;
        hydrating = true;
        try {
          for (var r = 0; r < records.length; r += 1) {
            var added = records[r].addedNodes;
            for (var n = 0; n < added.length; n += 1) hydrateNode(added[n]);
          }
        } finally {
          hydrating = false;
        }
      });
      observer.observe(document.documentElement, { childList: true, subtree: true });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  global.Icons = {
    svg: svg,
    html: uiIcon,
    inline: inlineIcon,
    richText: richText,
    escapeHtml: escapeHtml,
    setText: setText,
    hydrate: hydrate,
    names: Object.keys(PATHS),
    glyphs: Object.keys(GLYPH_ICON)
  };
  global.uiIcon = uiIcon;
  global.setUiText = setText;
})(window);
