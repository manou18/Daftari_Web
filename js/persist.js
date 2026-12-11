/*
 * Daftari — durable record mirror (Phase 16)
 *
 * The historic DB object stores academic records in localStorage. localStorage
 * is persistent in the WebView, but it is the *only* store, so a wiped origin
 * (or a failed write) could lose attendance/grades. This module adds a genuine
 * transactional database (IndexedDB) that mirrors every core write and can
 * restore localStorage from the mirror on the next launch.
 *
 * It never sends anything anywhere: both stores live on the device. It is
 * intentionally independent of DB so it can be loaded before db.js.
 */
const Persist = {
  DB_NAME: 'daftari-records',
  STORE: 'records',
  VERSION: 1,
  CORE_KEYS: [
    'classes', 'students', 'grades', 'attendance', 'attendanceHistory',
    'timetable', 'timetablePhoto', 'lessons', 'meetings', 'notes',
    'settings', 'workHours',
    'unassignedMarks'
  ],
  // Device secrets and AI consent/privacy fields are local-only. Never export
  // or restore them from backups; never pre-authorise external AI destinations.
  SECRET_KEYS: [
    'geminiApiKey', 'openaiApiKey', 'licenseServerUrl',
    'geminiApiKeyRef', 'openaiApiKeyRef'
  ],
  PRIVACY_KEYS: [
    'scanAiEnabled', 'scanAiProvider', 'scanAiBaseUrl', 'scanAiModel',
    'scanAiReverseColumns', 'scanAiSendNames', 'scanAiAllowedHosts',
    'geminiEnabled', 'openaiEnabled', 'openaiBaseUrl', 'openaiModel',
    'geminiModel', 'offlineOcrEnabled', 'ocrMode',
    'aiConsentGiven', 'aiConsentAt', 'aiConsentSignature',
    'aiConsentProvider', 'aiConsentHost', 'aiConsentSendNames',
    'geminiLastTest', 'openaiLastTest', 'geminiTestStatus', 'openaiTestStatus'
  ],
  protectedSettingKeys() {
    return this.SECRET_KEYS.concat(this.PRIVACY_KEYS);
  },
  _opening: null,

  available() {
    return typeof indexedDB !== 'undefined' && indexedDB && typeof indexedDB.open === 'function';
  },

  open() {
    if (!this.available()) return Promise.resolve(null);
    if (this._opening) return this._opening;
    this._opening = new Promise((resolve) => {
      let request;
      try { request = indexedDB.open(this.DB_NAME, this.VERSION); }
      catch { resolve(null); return; }
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(this.STORE)) {
          db.createObjectStore(this.STORE, { keyPath: 'key' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => { this._opening = null; resolve(null); };
      request.onblocked = () => { this._opening = null; resolve(null); };
    });
    return this._opening;
  },

  /** Mirror one whole key. Fire-and-forget from DB.set; failures never block the UI. */
  put(key, data) {
    const marker = localStorage.getItem('_mirrorAt:' + key) || String(Date.now());
    if (!this.available()) return Promise.resolve(false);
    return this.open().then(db => {
      if (!db) return false;
      return new Promise(resolve => {
        let tx;
        try {
          tx = db.transaction(this.STORE, 'readwrite');
          tx.objectStore(this.STORE).put({ key, data, updatedAt: marker });
        } catch { resolve(false); return; }
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      });
    }).catch(() => false);
  },

  /** Read the full mirror snapshot: { key: { data, updatedAt } }. */
  readAll() {
    if (!this.available()) return Promise.resolve({});
    return this.open().then(db => {
      if (!db) return {};
      return new Promise(resolve => {
        const out = {};
        let tx;
        try {
          tx = db.transaction(this.STORE, 'readonly');
          const store = tx.objectStore(this.STORE);
          store.openCursor().onsuccess = (e) => {
            const cursor = e.target.result;
            if (cursor) {
              out[cursor.key] = { data: cursor.value.data, updatedAt: cursor.value.updatedAt };
              cursor.continue();
            }
          };
          tx.oncomplete = () => resolve(out);
          tx.onerror = () => resolve(out);
          tx.onabort = () => resolve(out);
        } catch { resolve(out); }
      });
    }).catch(() => ({}));
  },

  /** Remove one mirrored key. Used by DB.clear() so a deleted key stays deleted. */
  remove(key) {
    if (!this.available()) return Promise.resolve(false);
    return this.open().then(db => {
      if (!db) return false;
      return new Promise(resolve => {
        let tx;
        try { tx = db.transaction(this.STORE, 'readwrite'); tx.objectStore(this.STORE).delete(key); }
        catch { resolve(false); return; }
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      });
    }).catch(() => false);
  },

  /** Copy settings without device secrets or AI consent/privacy fields. Accepts only plain objects. */
  sanitizeSettings(source) {
    const out = {};
    if (!source || typeof source !== 'object' || Array.isArray(source)) return out;
    const blocked = this.protectedSettingKeys();
    Object.keys(source).forEach(key => {
      if (blocked.indexOf(key) === -1) out[key] = source[key];
    });
    return out;
  },

  /**
   * Restore localStorage from the mirror when a key is missing, empty, or has
   * no local write marker (i.e. the app data was cleared but the DB survived).
   * A pending clear marker makes recovery skip the old snapshot, which prevents
   * a reload racing an IndexedDB clear from resurrecting deleted records.
   * Returns the snapshot so db.js can decide what to seed/migrate.
   */
  recover() {
    try {
      if (localStorage.getItem('_mirrorClearPending')) {
        return Promise.resolve({ snapshot: {}, restored: [], skipped: true });
      }
    } catch { /* storage disabled — continue with normal recovery */ }
    return this.readAll().then(snapshot => {
      const restored = [];
      this.CORE_KEYS.forEach(key => {
        const entry = snapshot[key];
        if (!entry || entry.data === undefined || entry.data === null) return;
        let raw = null;
        try { raw = localStorage.getItem(key); } catch { raw = null; }
        const marker = localStorage.getItem('_mirrorAt:' + key);
        const empty = !raw || raw === '[]' || raw === '{}';
        const mirroredEmpty = Array.isArray(entry.data) && entry.data.length === 0;
        try {
          if (empty && !mirroredEmpty) {
            localStorage.setItem(key, JSON.stringify(entry.data));
            localStorage.setItem('_mirrorAt:' + key, String(entry.updatedAt || Date.now()));
            restored.push(key);
          } else if (!marker) {
            // Existing local data without a marker = pre-Phase-16 install.
            // Keep it and adopt the mirror timestamp instead of overwriting.
            localStorage.setItem('_mirrorAt:' + key, String(entry.updatedAt || Date.now()));
          }
        } catch { /* quota / disabled storage — keep going */ }
      });
      return { snapshot, restored };
    }).catch(() => ({ snapshot: {}, restored: [] }));
  },

  /** Additive metadata export. Never include API keys or licence secrets. */
  backup() {
    return this.readAll().then(snapshot => {
      const data = {};
      this.CORE_KEYS.forEach(key => {
        // Settings must reflect the current saved values, not a possibly
        // in-flight mirror write. Other keys keep the mirror-first behaviour.
        if (key === 'settings') return;
        if (snapshot[key] && snapshot[key].data !== undefined) data[key] = snapshot[key].data;
        else {
          try {
            const raw = localStorage.getItem(key);
            if (raw) data[key] = JSON.parse(raw);
          } catch { /* skip unreadable key */ }
        }
      });
      let savedSettings = null;
      try {
        const raw = localStorage.getItem('settings');
        if (raw) savedSettings = JSON.parse(raw);
      } catch { /* fall back to the mirrored copy */ }
      const mirroredSettings = snapshot.settings && snapshot.settings.data;
      // Phase 18 fix: export the real settings (theme, teacher name, etc.)
      // while still removing device secrets and Phase 19 AI/consent fields.
      data.settings = this.sanitizeSettings(savedSettings || mirroredSettings);
      return {
        format: 'daftari-backup',
        version: 1,
        exportedAt: new Date().toISOString(),
        data
      };
    });
  },

  clearMirror() {
    if (!this.available()) return Promise.resolve(false);
    return this.open().then(db => {
      if (!db) return false;
      return new Promise(resolve => {
        let tx;
        try { tx = db.transaction(this.STORE, 'readwrite'); tx.objectStore(this.STORE).clear(); }
        catch { resolve(false); return; }
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      });
    }).catch(() => false);
  }
};

if (typeof window !== 'undefined') window.Persist = Persist;
