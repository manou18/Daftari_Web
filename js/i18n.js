/* Daftari — runtime Arabic ↔ French interface switch.
   Loaded after js/i18n-fr.js and (when present) js/teacher-i18n.js.
   Only UI strings from AppI18nFR are rewritten. Student names, grades, phone
   numbers and any other user data are never translated. */
(function (global) {
  'use strict';
  if (global.AppI18n && global.AppI18n.ready) return;

  var KEY = 'appUiLanguage';
  var AR = /[\u0600-\u06FF]/;
  var ATTRS = ['placeholder', 'title', 'aria-label', 'alt', 'inputmode-hint'];
  var SKIP_TAGS = { SCRIPT: 1, STYLE: 1, TEXTAREA: 1, NOSCRIPT: 1 };
  var applying = false;
  var knownText = typeof WeakMap !== 'undefined' ? new WeakMap() : null;
  var knownAttrs = typeof WeakMap !== 'undefined' ? new WeakMap() : null;
  var fallbackText = [];
  var fallbackAttrs = [];
  var originalTitle = null;
  var observer = null;
  var dict = global.AppI18nFR || {};
  var keys = Object.keys(dict).sort(function (a, b) { return b.length - a.length; });
  function lang() {
    if (global.TeacherI18n && typeof global.TeacherI18n.lang === 'function') {
      var v = global.TeacherI18n.lang();
      return v === 'fr' ? 'fr' : 'ar';
    }
    try { return global.localStorage.getItem(KEY) === 'fr' ? 'fr' : 'ar'; }
    catch (e) { return 'ar'; }
  }

  function set(value) {
    // Only Arabic and French are fully translated. A stored 'en' (offered by
    // an older selector) must not leave the interface in Arabic with an LTR
    // layout, so unsupported values fall back to Arabic.
    var next = value === 'fr' ? 'fr' : 'ar';
    if (global.TeacherI18n && typeof global.TeacherI18n.set === 'function') {
      global.TeacherI18n.set(next);
    } else {
      try { global.localStorage.setItem(KEY, next); } catch (e) { /* storage disabled */ }
    }
    try {
      document.documentElement.lang = next;
      document.documentElement.dir = next === 'ar' ? 'rtl' : 'ltr';
    } catch (e) { /* non-DOM harness */ }
    apply(next);
    return next;
  }

  function translateString(raw) {
    var text = String(raw == null ? '' : raw);
    if (!AR.test(text)) return null;
    var exact = dict[text] || dict[text.replace(/\s+/g, ' ').trim()];
    if (exact) return exact;
    var out = text;
    for (var i = 0; i < keys.length; i++) {
      if (keys[i].length >= 4 && out.indexOf(keys[i]) !== -1) {
        out = out.split(keys[i]).join(dict[keys[i]]);
      }
    }
    // Never show a half-translated sentence: only accept a composed string
    // when every Arabic word in it is covered by the dictionary.
    if (out === text || AR.test(out)) return null;
    return out;
  }

  function skipEl(el) {
    return !el || SKIP_TAGS[el.tagName] || el.hasAttribute && (el.hasAttribute('data-no-i18n') || el.getAttribute('translate') === 'no') || el.isContentEditable;
  }

  function textNode(node, restore) {
    if (!node.nodeValue) return;
    var original = null;
    if (knownText) {
      original = knownText.has(node) ? knownText.get(node) : null;
    } else {
      for (var i = 0; i < fallbackText.length; i++) {
        if (fallbackText[i].node === node) { original = fallbackText[i].text; break; }
      }
    }
    if (original === null && !AR.test(node.nodeValue)) return;
    if (original === null) {
      original = node.nodeValue;
      if (knownText) knownText.set(node, original);
      else fallbackText.push({ node: node, text: original });
    }
    if (restore) {
      if (node.nodeValue !== original) node.nodeValue = original;
      return;
    }
    var translated = translateString(original);
    if (translated && translated !== node.nodeValue) node.nodeValue = translated;
  }

  function attributes(el, restore) {
    if (!el || !el.getAttribute) return;
    var entry = null;
    if (knownAttrs) {
      entry = knownAttrs.get(el) || null;
    } else {
      for (var i = 0; i < fallbackAttrs.length; i++) {
        if (fallbackAttrs[i].el === el) { entry = fallbackAttrs[i]; break; }
      }
    }
    if (!entry) {
      entry = { el: el, values: {} };
      if (knownAttrs) knownAttrs.set(el, entry);
      else fallbackAttrs.push(entry);
    }
    ATTRS.forEach(function (name) {
      var current = el.getAttribute(name);
      var original = Object.prototype.hasOwnProperty.call(entry.values, name) ? entry.values[name] : current;
      if (!restore && !Object.prototype.hasOwnProperty.call(entry.values, name)) entry.values[name] = current;
      if (!original || !AR.test(original)) return;
      if (restore) {
        if (current !== original) el.setAttribute(name, original);
        return;
      }
      var translated = translateString(original);
      if (translated && translated !== current) el.setAttribute(name, translated);
    });
  }

  function walk(node, restore) {
    if (!node) return;
    if (node.nodeType === 3) { textNode(node, restore); return; }
    if (node.nodeType !== 1 || skipEl(node)) return;
    attributes(node, restore);
    var child = node.firstChild;
    while (child) {
      walk(child, restore);
      child = child.nextSibling;
    }
  }

  function apply(value) {
    var current = value || lang();
    applying = true;
    try {
      if (typeof document !== 'undefined' && document.body) walk(document.body, current !== 'fr');
      if (typeof document !== 'undefined' && document.title) {
        if (originalTitle === null) originalTitle = document.title;
        if (current === 'fr') {
          var translatedTitle = translateString(originalTitle);
          if (translatedTitle) document.title = translatedTitle;
        } else if (document.title !== originalTitle) {
          document.title = originalTitle;
        }
      }
    } finally {
      applying = false;
    }
    return current;
  }

  function start() {
    if (typeof document === 'undefined' || !document.body) return;
    apply();
    if (typeof MutationObserver !== 'undefined' && !observer) {
      observer = new MutationObserver(function (records) {
        if (applying) return;
        applying = true;
        try {
          var restore = lang() !== 'fr';
          records.forEach(function (record) {
            if (record.type === 'characterData') { textNode(record.target, restore); return; }
            if (record.type === 'attributes') {
              if (ATTRS.indexOf(record.attributeName) !== -1) attributes(record.target, restore);
              return;
            }
            Array.prototype.forEach.call(record.addedNodes, function (node) { walk(node, restore); });
          });
        } finally {
          applying = false;
        }
      });
      observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
    }
    document.addEventListener('change', function (event) {
      var el = event.target;
      if (el && el.id === 'setting-language') set(el.value);
    }, true);
  }

  global.AppI18n = {
    ready: true,
    lang: lang,
    set: set,
    apply: apply,
    t: function (text) { return lang() === 'fr' ? (translateString(text) || text) : text; },
    dictionary: dict
  };

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
  }
})(typeof window !== 'undefined' ? window : this);
