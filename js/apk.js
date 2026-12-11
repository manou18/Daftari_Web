// ============================================================
//  APK-only shims (never shipped in the web demo).
//
//  The Android wrapper loads this file before app.js. It adapts the
//  things a WebView does not provide:
//
//  1. window.SpeechRecognition  -> native Android SpeechRecognizer
//                                  (through window.AndroidBridge)
//  2. blob:/data: downloads     -> saved into the phone's Downloads
//                                  folder through the same bridge
//  3. service workers           -> disabled; every file is bundled
//
//  The Web Speech shim implements exactly the surface used by
//  js/voice.js: start/abort, lang, continuous, interimResults,
//  onresult (resultIndex, results[i].isFinal, results[i][0].transcript),
//  onerror and onend.
// ============================================================
(function () {
  'use strict';

  var bridge = window.AndroidBridge;
  if (!bridge) return;

  // ----------------------------------------------------------
  // 1. Service worker: the app is fully bundled, so a worker
  //    would only risk serving a stale copy.
  // ----------------------------------------------------------
  try {
    if (navigator.serviceWorker) {
      navigator.serviceWorker.register = function () {
        return Promise.reject(new Error('service worker disabled in the app'));
      };
    }
  } catch (e) { /* ignore */ }

  // ----------------------------------------------------------
  // 2. Native speech recognition
  // ----------------------------------------------------------
  var current = null;

  window.__androidSpeech = {
    onFinal: function (text) { if (current) current.__nativeFinal(text); },
    onInterim: function (text) { if (current) current.__nativeInterim(text); },
    onError: function (code) {
      if (code === 'audio-capture' || code === 'not-supported') {
        try { console.warn('[apk] speech error:', code, bridge.speechDiag()); } catch (e) { /* ignore */ }
      }
      if (current) current.__nativeError(code);
    },
    onEnd: function () { if (current) current.__nativeEnd(); }
  };

  function Recognition() {
    this.lang = 'ar-SA';
    this.continuous = true;
    this.interimResults = true;
    this.maxAlternatives = 3;
    this.onresult = null;
    this.onerror = null;
    this.onstart = null;
    this.onend = null;
    this._active = false;
  }

  Recognition.prototype.__emit = function (text, isFinal) {
    var alternative = { transcript: text, confidence: 0 };
    alternative[0] = alternative;
    var result = { isFinal: isFinal, length: 1 };
    result[0] = alternative;
    var results = [result];
    results.length = 1;
    if (typeof this.onresult === 'function') {
      this.onresult({ resultIndex: 0, results: results });
    }
  };

  Recognition.prototype.__nativeFinal = function (text) {
    if (!this._active || !text) return;
    this.__emit(text, true);
    // Android ends a recognition session after every phrase, like Chrome.
    this.__nativeEnd();
  };

  Recognition.prototype.__nativeInterim = function (text) {
    if (!this._active || !text) return;
    this.__emit(text, false);
  };

  Recognition.prototype.__nativeError = function (code) {
    if (!this._active) return;
    if (typeof this.onerror === 'function') this.onerror({ error: code });
    this.__nativeEnd();
  };

  Recognition.prototype.__nativeEnd = function () {
    if (!this._active) return;
    this._active = false;
    if (current === this) current = null;
    if (typeof this.onend === 'function') this.onend();
  };

  Recognition.prototype.start = function () {
    if (!bridge.speechAvailable()) {
      if (typeof this.onerror === 'function') this.onerror({ error: 'not-supported' });
      this.__nativeEnd();
      return;
    }
    current = this;
    this._active = true;
    try {
      bridge.speechStart();
    } catch (e) {
      this.__nativeError('start-failed');
    }
  };

  Recognition.prototype.stop = function () {
    if (current === this) {
      try { bridge.speechStop(); } catch (e) { /* ignore */ }
      this.__nativeEnd();
    } else {
      this._active = false;
    }
  };

  Recognition.prototype.abort = function () {
    if (current === this) {
      try { bridge.speechStop(); } catch (e) { /* ignore */ }
      this.__nativeEnd();
    } else {
      this._active = false;
    }
  };

  window.SpeechRecognition = Recognition;
  window.webkitSpeechRecognition = Recognition;

  document.addEventListener('DOMContentLoaded', function () {
    // Let the native expiry screen offer the owner's WhatsApp number.
    try {
      if (window.PaymentConfig && PaymentConfig.whatsapp) {
        bridge.setContact(String(PaymentConfig.whatsapp));
      }
    } catch (e) { /* ignore */ }

    // The native recogniser owns the microphone. WebView's getUserMedia
    // priming would keep the audio input busy and make SpeechRecognizer fail
    // with ERROR_AUDIO ("no working microphone"), so skip it in the app.
    try {
      if (typeof VoiceGrading !== 'undefined') {
        VoiceGrading._micReady = true;
        VoiceGrading.ensureMicrophone = function () { return Promise.resolve(true); };
      }
    } catch (e) { /* ignore */ }
  });

  // ----------------------------------------------------------
  // 3. Save exported files (XLSX/CSV) into Downloads.
  //    XLSX.writeFile and the CSV export both create an <a download>
  //    with a blob: URL and call click(); WebView has no download
  //    manager for blob URLs, so intercept it here.
  // ----------------------------------------------------------
  var WANTED = /\.(xlsx|xls|csv|txt|pdf)$/i;

  function saveHref(href, name, mime) {
    fetch(href).then(function (response) {
      return response.blob();
    }).then(function (blob) {
      var reader = new FileReader();
      reader.onload = function () {
        var data = String(reader.result || '');
        var comma = data.indexOf(',');
        bridge.saveFile(
          name,
          comma >= 0 ? data.slice(comma + 1) : data,
          mime || blob.type || 'application/octet-stream'
        );
      };
      reader.readAsDataURL(blob);
    }).catch(function () {
      // Nothing else to do: the export screen stays as it was.
    });
  }

  var originalClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    try {
      var href = this.href || '';
      var name = this.download || '';
      if (name && (href.indexOf('blob:') === 0 || href.indexOf('data:') === 0)) {
        saveHref(href, name, this.type || '');
        return;
      }
    } catch (e) { /* fall through to the normal click */ }
    return originalClick.apply(this, arguments);
  };

  // Some exporters use a synthetic event instead of click().
  document.addEventListener('click', function (event) {
    var node = event.target;
    if (!node || node.tagName !== 'A') return;
    var href = node.href || '';
    var name = node.download || '';
    if (!name || (href.indexOf('blob:') !== 0 && href.indexOf('data:') !== 0)) return;
    if (!WANTED.test(name)) return;
    event.preventDefault();
    saveHref(href, name, node.type || '');
  }, true);
})();
