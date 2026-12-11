/* Native Android document picker bridge for scan -> Excel filling.
 *
 * In the APK, `ExcelNative` is injected by the WebView and implements a real
 * ACTION_OPEN_DOCUMENT picker plus content-URI reading. In a browser (tests,
 * desktop) the same API falls back to a hidden <input type="file"> so the
 * exact same application code path is exercised with a real File object.
 */
(function (global) {
  'use strict';

  var pickPending = null;
  var savePending = null;

  function hasNative() {
    return !!(global.ExcelNative && typeof global.ExcelNative.pickExcel === 'function');
  }

  function ensureCallbacks() {
    if (global.__excelNativeCallbacks) return;
    global.__excelNativeCallbacks = {
      onPicked: function (payload) {
        var p = pickPending; pickPending = null;
        if (!p) return;
        var info = null;
        try { info = typeof payload === 'string' ? JSON.parse(payload) : payload; }
        catch (err) { p.reject(new Error('invalid-payload')); return; }
        if (!info || !info.base64) { p.reject(new Error('lean-file')); return; }
        var bytes = base64ToBytes(info.base64);
        p.resolve({ name: info.name || 'workbook.xlsx', buffer: bytes.buffer,
          mime: info.mime || '', source: 'android-picker', uri: info.uri || '' });
      },
      onCancelled: function () {
        var p = pickPending; pickPending = null;
        if (p) p.reject({ cancelled: true });
      },
      onSaved: function (payload) {
        var p = savePending; savePending = null;
        if (!p) return;
        var info = null;
        try { info = typeof payload === 'string' ? JSON.parse(payload) : payload; }
        catch (err) { p.reject(new Error('invalid-payload')); return; }
        p.resolve(info || {});
      },
      onError: function (message) {
        if (pickPending) { var p = pickPending; pickPending = null; p.reject(new Error(message)); }
        if (savePending) { var s = savePending; savePending = null; s.reject(new Error(message)); }
      }
    };
  }

  function base64ToBytes(b64) {
    var binary = global.atob(b64);
    var out = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  }

  function bytesToBase64(buffer) {
    var bytes = new Uint8Array(buffer);
    var chunk = 0x8000, parts = [];
    for (var i = 0; i < bytes.length; i += chunk) {
      parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + chunk)));
    }
    return global.btoa(parts.join(''));
  }

  function pickBrowserWorkbook() {
    return new Promise(function (resolve, reject) {
      var settled = false;
      var input = document.createElement('input');
      input.type = 'file';
      input.accept = '.xlsx,.xlsm,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      input.style.display = 'none';
      function cleanup() {
        if (typeof window !== 'undefined') window.removeEventListener('focus', onFocus);
        if (input.parentNode) input.parentNode.removeChild(input);
      }
      function finishReject(err) {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      }
      function onFocus() {
        setTimeout(function () {
          if (!settled && (!input.files || !input.files.length)) finishReject({ cancelled: true });
        }, 400);
      }
      input.addEventListener('cancel', function () { finishReject({ cancelled: true }); });
      input.addEventListener('change', function () {
        var file = input.files && input.files[0];
        if (!file) { finishReject({ cancelled: true }); return; }
        settled = true;
        cleanup();
        file.arrayBuffer().then(function (buffer) {
          resolve({ name: file.name, buffer: buffer, mime: file.type || '', source: 'browser-picker' });
        }).catch(reject);
      });
      if (typeof window !== 'undefined') window.addEventListener('focus', onFocus);
      document.body.appendChild(input);
      input.click();
    });
  }

  function pickWorkbook() {
    if (!hasNative()) return pickBrowserWorkbook();
    return new Promise(function (resolve, reject) {
      ensureCallbacks();
      pickPending = { resolve: resolve, reject: reject };
      try { global.ExcelNative.pickExcel(); }
      catch (e) { pickPending = null; reject(e); }
    });
  }

  function saveWorkbook(name, buffer, mime) {
    var type = mime || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    if (hasNative() && typeof global.ExcelNative.saveCompleted === 'function') {
      return new Promise(function (resolve, reject) {
        ensureCallbacks();
        savePending = { resolve: resolve, reject: reject };
        try { global.ExcelNative.saveCompleted(name, bytesToBase64(buffer), type); }
        catch (e) { savePending = null; reject(e); }
      });
    }
    var blob = new Blob([buffer], { type: type });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(url); if (a.parentNode) a.parentNode.removeChild(a); }, 3000);
    return Promise.resolve({ name: name, uri: '', source: 'browser-download' });
  }

  function openSaved(uri) {
    if (uri && hasNative() && typeof global.ExcelNative.openCompleted === 'function') {
      global.ExcelNative.openCompleted(uri);
    }
  }

  function shareSaved(uri) {
    if (uri && hasNative() && typeof global.ExcelNative.shareCompleted === 'function') {
      global.ExcelNative.shareCompleted(uri);
    }
  }

  global.WorkbookBridge = {
    hasNative: hasNative,
    pickWorkbook: pickWorkbook,
    saveWorkbook: saveWorkbook,
    openSaved: openSaved,
    shareSaved: shareSaved
  };
})(typeof window !== 'undefined' ? window : globalThis);
