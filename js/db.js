const DB = {
  get(key) {
    try {
      const data = localStorage.getItem(key);
      return data ? JSON.parse(data) : [];
    } catch {
      return [];
    }
  },

  set(key, data) {
    localStorage.setItem(key, JSON.stringify(data));
    // Write marker + transactional mirror so core records are never stored in
    // localStorage alone. Mirroring is asynchronous and never blocks the write.
    try {
      localStorage.setItem('_mirrorAt:' + key, String(Date.now()));
      if (typeof Persist !== 'undefined' && Persist.available()) Persist.put(key, data);
    } catch { /* the localStorage write above already succeeded */ }
  },

  // ==================== Phase 28 — additive sync hooks ====================
  // Hooks are inert unless a real teacher session AND a configured HTTPS
  // server are present. Local-first/offline writes keep their exact behaviour.
  SYNC_KEYS: { classes: 'class', students: 'student', attendance: 'attendance', grades: 'grade', notes: 'note' },

  syncEnabled() {
    return typeof TeacherSync !== 'undefined' && typeof TeacherApi !== 'undefined' &&
      TeacherApi.enabled() && !!TeacherApi.token() && !TeacherSync._applying;
  },

  _idSeq: 0,
  _genId() {
    this._idSeq = (this._idSeq + 1) % 1000;
    return Date.now() * 1000 + this._idSeq;
  },

  _isoDate(raw) {
    const s = String(raw || '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    const dmy = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
    if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
    return new Date().toISOString().slice(0, 10);
  },

  syncPayload(entity, item) {
    if (entity === 'class') {
      return { name: item.name || '', subject: item.subject || '', year: item.year || '' };
    }
    if (entity === 'student') {
      return { fullName: item.fullName || item.name || '', classId: item.classId || 0,
               matricule: item.matricule || '' };
    }
    if (entity === 'attendance') {
      return { classId: item.classId || 0, studentId: item.studentId || 0,
               date: this._isoDate(item.date), subject: item.subject || '', status: item.status || '' };
    }
    if (entity === 'grade') {
      const baseSubject = String(item.subject || (this.getSettings && this.getSettings().subject) || 'عام').trim() || 'عام';
      const gradeType = String(item.type || item.title || '').trim();
      const syncSubject = gradeType && !baseSubject.includes(gradeType) ? `${baseSubject} — ${gradeType}` : baseSubject;
      return { classId: item.classId || 0, studentId: item.studentId || 0,
               subject: syncSubject, type: gradeType, grade: item.grade, maxGrade: item.maxGrade || 20,
               date: this._isoDate(item.date || item.createdAt) };
    }
    if (entity === 'note') {
      return { body: item.body || item.text || '', title: item.title || '',
               subject: item.subject || '', studentId: item.studentId || 0,
               kind: item.kind || 'general' };
    }
    return {};
  },

  track(key, op, item) {
    if (!this.syncEnabled()) return;
    const entity = this.SYNC_KEYS[key];
    if (!entity) return;
    const clientId = String(item.clientId || (item.clientId = TeacherSync.newId()));
    TeacherSync.enqueue(entity, op, this.syncPayload(entity, item), clientId);
    if (op === 'upsert') TeacherSync.setLocalId(entity, clientId, item.id);
  },

  add(key, item) {
    const data = this.get(key);
    const hasUniqueId = item.id !== undefined && item.id !== null && item.id !== '' &&
      !data.some(x => String(x.id) === String(item.id));
    if (!hasUniqueId) item.id = this._genId();
    if (!item.createdAt) item.createdAt = new Date().toISOString();
    if (this.syncEnabled() && this.SYNC_KEYS[key] && !item.clientId) {
      item.clientId = TeacherSync.newId();
    }
    data.push(item);
    this.set(key, data);
    this.track(key, 'upsert', item);
    return item;
  },

  update(key, id, updates) {
    const data = this.get(key);
    const index = data.findIndex(item => String(item.id) === String(id));
    if (index === -1) return null;
    data[index] = { ...data[index], ...updates, id: data[index].id };
    this.set(key, data);
    this.track(key, 'upsert', data[index]);
    return data[index];
  },

  remove(key, id) {
    const data = this.get(key);
    const row = data.find(item => String(item.id) === String(id));
    this.set(key, data.filter(item => String(item.id) !== String(id)));
    if (row) this.track(key, 'delete', row);
  },

  find(key, id) {
    return this.get(key).find(item => String(item.id) === String(id)) || null;
  },

  clear(key) {
    localStorage.removeItem(key);
    localStorage.removeItem('_mirrorAt:' + key);
    // Phase 18: a cleared key must not be restored from the mirror later.
    if (typeof Persist !== 'undefined' && Persist.remove) Persist.remove(key);
  },

  /**
   * Clear every application record from localStorage AND from the IndexedDB
   * mirror. The pending marker prevents a reload during the async IndexedDB
   * clear from restoring the old snapshot before the clear finishes.
   */
  clearAll() {
    const keys = new Set([
      'classes', 'students', 'grades', 'attendance', 'attendanceHistory',
      'timetable', 'timetablePhoto', 'lessons', 'meetings', 'notes',
      'settings', 'workHours',
      'unassignedMarks'
    ]);
    if (typeof Persist !== 'undefined' && Array.isArray(Persist.CORE_KEYS)) {
      Persist.CORE_KEYS.forEach(key => keys.add(key));
    }
    try { localStorage.setItem('_mirrorClearPending', String(Date.now())); } catch { /* storage disabled */ }
    keys.forEach(key => {
      localStorage.removeItem(key);
      localStorage.removeItem('_mirrorAt:' + key);
    });
    if (typeof Persist !== 'undefined' && Persist.clearMirror) {
      return Persist.clearMirror().then(ok => {
        if (ok) {
          try { localStorage.removeItem('_mirrorClearPending'); } catch { /* storage disabled */ }
        }
        return ok;
      }).catch(() => false);
    }
    try { localStorage.removeItem('_mirrorClearPending'); } catch { /* storage disabled */ }
    return Promise.resolve(true);
  },

  getGradesByClass(classId) {
    return this.get('grades').filter(g => String(g.classId) === String(classId));
  },

  getGradesByStudent(studentId) {
    return this.get('grades').filter(g => String(g.studentId) === String(studentId));
  },

  getStudentAverage(studentId, classId, subject) {
    const grades = this.get('grades').filter(g =>
      String(g.studentId) === String(studentId) &&
      String(g.classId) === String(classId) &&
      (!subject || g.subject === subject)
    );
    // null = aucune note ; 0 = notes saisies avec une moyenne réelle de 0.
    if (grades.length === 0) return null;
    const sum = grades.reduce((acc, g) => acc + (g.grade / (g.maxGrade || 20)) * 20, 0);
    return Math.round((sum / grades.length) * 100) / 100;
  },

  getClassAverage(classId, subject) {
    const grades = this.get('grades').filter(g =>
      String(g.classId) === String(classId) && (!subject || g.subject === subject)
    );
    if (grades.length === 0) return 0;
    const sum = grades.reduce((acc, g) => acc + (g.grade / (g.maxGrade || 20)) * 20, 0);
    return Math.round((sum / grades.length) * 100) / 100;
  },

  getAssignmentGrades(classId, assignmentId) {
    return this.get('grades').filter(g =>
      String(g.classId) === String(classId) && String(g.assignmentId) === String(assignmentId)
    );
  },

  getStudentsByClass(classId) {
    return this.get('students').filter(s => String(s.classId) === String(classId));
  },

  getSettings() {
    const defaults = {
      teacherName: "استاذ",
      schoolName: "ثانوية ابن خلدون",
      subject: "علوم طبيعية",
      theme: "light",
      voiceLang: "ar-SA",
      language: "ar",
      notificationsEnabled: true,
      // OCR / AI - all opt-in, local OCR is default/fallback.
      offlineOcrEnabled: true,
      ocrMode: "offline-first",
      scanAiEnabled: false,
      scanAiProvider: "gemini",
      scanAiSendNames: false,
      scanAiReverseColumns: false,
      scanAiAllowedHosts: "",
      geminiEnabled: false,
      openaiEnabled: false,
      geminiApiKey: "",
      openaiApiKey: "",
      openaiBaseUrl: "",
      openaiModel: "",
      geminiModel: "gemini-3.5-flash-lite",
      aiConsentGiven: false,
      aiConsentAt: "",
      aiConsentSignature: "",
      aiConsentProvider: "",
      aiConsentHost: "",
      aiConsentSendNames: false,
      geminiLastTest: "",
      openaiLastTest: "",
      geminiTestStatus: "not-configured",
      openaiTestStatus: "not-configured"
    };
    try {
      const saved = localStorage.getItem('settings');
      return saved ? { ...defaults, ...JSON.parse(saved) } : defaults;
    } catch {
      return defaults;
    }
  },

  saveSetting(key, value) {
    const settings = this.getSettings();
    settings[key] = value;
    this.set('settings', settings);
    if (this.syncEnabled() && typeof TeacherSync !== 'undefined' && Array.isArray(TeacherSync.SETTINGS_ALLOWLIST) && TeacherSync.SETTINGS_ALLOWLIST.includes(key)) {
      const payload = {};
      payload[key] = value;
      TeacherSync.enqueue('settings', 'upsert', payload, 'settings-' + key);
    }
  },

  saveSettings(patch) {
    if (!patch || typeof patch !== 'object') return;
    const settings = this.getSettings();
    Object.assign(settings, patch);
    this.set('settings', settings);
    if (this.syncEnabled() && typeof TeacherSync !== 'undefined' && Array.isArray(TeacherSync.SETTINGS_ALLOWLIST)) {
      const syncPatch = {};
      Object.keys(patch).forEach(k => {
        if (TeacherSync.SETTINGS_ALLOWLIST.includes(k)) syncPatch[k] = patch[k];
      });
      if (Object.keys(syncPatch).length) {
        TeacherSync.enqueue('settings', 'upsert', syncPatch, 'settings-main');
      }
    }
  },

  // ==================== Phase 16 — attendance persistence ====================

  ATTENDANCE_STATUSES: ['حاضر', 'غائب', 'متأخر', 'معذور'],

  attendanceKey(classId, studentId, date, subject) {
    return [String(classId), String(studentId), String(date || ''), String(subject || '')].join('|');
  },

  /**
   * Additive, non-destructive migration. Old rows keep their data; duplicates
   * are marked superseded and copied to attendanceHistory instead of deleted.
   */
  migrate() {
    const now = new Date().toISOString();
    const settings = this.getSettings();
    if (Number(settings.schemaVersion) !== 17) {
      // Google retired the Gemini 2.x IDs (2.0 shut down, 2.5 no longer served
      // to new keys). Remap a stored model that the API now rejects so the
      // scan does not fail with "model is no longer available".
      const retiredGemini = /^gemini-(1\.5|2\.0|2\.5)(-|$)/i;
      ['geminiModel', 'scanAiModel'].forEach((key) => {
        if (retiredGemini.test(String(settings[key] || '').trim())) {
          settings[key] = 'gemini-3.5-flash-lite';
        }
      });
      settings.schemaVersion = 17;
      this.set('settings', settings);
    }

    const attendance = this.get('attendance');
    if (!Array.isArray(attendance)) { this.set('attendance', []); return; }

    const classes = this.get('classes') || [];
    const historyRaw = this.get('attendanceHistory');
    const history = Array.isArray(historyRaw) ? historyRaw.slice() : [];
    let changed = !Array.isArray(historyRaw);
    const seen = new Map();
    const normalized = [];

    attendance.forEach((original, index) => {
      if (!original || original.studentId === undefined || !original.date) {
        history.push({ ...(original || {}), supersededAt: now, reason: 'invalid-record' });
        changed = true;
        return;
      }
      const cls = classes.find(c => String(c.id) === String(original.classId));
      const record = {
        ...original,
        id: original.id || `att-${original.classId}-${original.studentId}-${String(original.date).replace(/[^0-9]/g, '')}-${index}`,
        // Keep an empty subject as-is: "all subjects" attendance is stored
        // with no subject so the same filter can restore it later.
        subject: original.subject || '',
        year: original.year || (cls && cls.year) || '',
        createdAt: original.createdAt || now,
        updatedAt: original.updatedAt || original.createdAt || now
      };
      if (!original.id || original.subject === undefined || !original.createdAt || !original.updatedAt) changed = true;
      const key = this.attendanceKey(record.classId, record.studentId, record.date, record.subject);
      if (seen.has(key)) {
        const previous = seen.get(key);
        const takeNew = String(record.updatedAt) >= String(previous.updatedAt);
        const kept = takeNew ? record : previous;
        const dropped = takeNew ? previous : record;
        const at = normalized.indexOf(previous);
        if (at >= 0) normalized[at] = kept; else normalized.push(kept);
        seen.set(key, kept);
        history.push({ ...dropped, supersededAt: now, reason: 'duplicate-migration' });
        changed = true;
      } else {
        seen.set(key, record);
        normalized.push(record);
      }
    });

    if (changed) {
      this.set('attendance', normalized);
      this.set('attendanceHistory', history);
    }
  },

  /** Active (non-superseded) attendance rows, optionally filtered. */
  getAttendance(classId, date, subject) {
    return (this.get('attendance') || []).filter(a =>
      a && !a.superseded &&
      (!classId || String(a.classId) === String(classId)) &&
      (!date || a.date === date) &&
      (subject === undefined || subject === null || String(a.subject || '') === String(subject))
    );
  },

  getAttendanceRecord(classId, studentId, date, subject) {
    return this.getAttendance(classId, date, subject)
      .find(a => String(a.studentId) === String(studentId)) || null;
  },

  getAttendanceDates(classId) {
    return [...new Set(this.getAttendance(classId).map(a => a.date))].sort();
  },

  /**
   * Persist one day's attendance. Returns a result object; it never throws at
   * the caller and it verifies the write by reading it back.
   * Old rows are superseded into attendanceHistory, never erased.
   */
  saveAttendanceBatch(options) {
    const opts = options || {};
    const classId = opts.classId;
    const date = opts.date;
    const records = opts.records;
    if (!classId) return { ok: false, error: 'اختر القسم أولاً' };
    if (!date) return { ok: false, error: 'اختر التاريخ أولاً' };
    if (!records || typeof records !== 'object') return { ok: false, error: 'لا توجد سجلات للحفظ' };

    // Phase 18 fix: reject unknown statuses before writing anything. A batch
    // containing one invalid status must never be reported as a partial success.
    const requested = Object.keys(records).map(studentId => ({ studentId, status: records[studentId] }));
    const invalid = requested.filter(item =>
      item.status !== null && item.status !== '' && this.ATTENDANCE_STATUSES.indexOf(item.status) === -1
    );
    if (invalid.length) {
      return {
        ok: false,
        error: 'حالة حضور غير صالحة — لم يتم حفظ أي سجل',
        invalid: invalid.map(item => ({ studentId: item.studentId, status: item.status })),
        saved: 0, edited: 0, removed: 0, replaced: 0, total: 0
      };
    }

    const cls = (this.get('classes') || []).find(c => String(c.id) === String(classId));
    // An empty subject means class-wide attendance and must round-trip as ''.
    const subject = opts.subject || '';
    const year = opts.year || (cls && cls.year) || '';
    const all = (this.get('attendance') || []).slice();
    const history = (this.get('attendanceHistory') || []).slice();
    const now = new Date().toISOString();

    const existing = all.filter(a => a && !a.superseded &&
      String(a.classId) === String(classId) && a.date === date &&
      String(a.subject || '') === String(subject));

    if (existing.length && !opts.overwrite) {
      return { ok: false, needsConfirmation: true, existing: existing.length, existingRecords: existing };
    }

    let saved = 0, edited = 0, removed = 0;
    const touched = [];
    const removedRows = [];
    Object.keys(records).forEach(studentId => {
      const status = records[studentId];
      const key = this.attendanceKey(classId, studentId, date, subject);
      const idx = all.findIndex(a => a && !a.superseded &&
        this.attendanceKey(a.classId, a.studentId, a.date, a.subject) === key);

      if (status === null || status === '') {
        if (idx >= 0) {
          history.push({ ...all[idx], supersededAt: now, reason: 'cleared' });
          removedRows.push(all[idx]);
          all.splice(idx, 1);
          removed++;
        }
        return;
      }
      if (this.ATTENDANCE_STATUSES.indexOf(status) === -1) return;

      if (idx >= 0) {
        const prev = all[idx];
        history.push({ ...prev, supersededAt: now, reason: prev.status === status ? 're-saved' : 'edited' });
        all[idx] = { ...prev, status, updatedAt: now };
        touched.push(all[idx]);
        edited++;
      } else {
        const rec = {
          id: `att-${classId}-${studentId}-${String(date).replace(/[^0-9]/g, '')}-${this._genId().toString(36)}`,
          classId, studentId, date, subject, year, status,
          createdAt: now, updatedAt: now
        };
        all.push(rec);
        touched.push(rec);
        saved++;
      }
    });

    try {
      this.set('attendance', all);
      this.set('attendanceHistory', history);
    } catch (e) {
      return { ok: false, error: 'تعذّر الكتابة في قاعدة البيانات: ' + (e && e.message ? e.message : e) };
    }
    touched.forEach(rec => this.track('attendance', 'upsert', rec));
    removedRows.forEach(rec => this.track('attendance', 'delete', rec));

    const verify = this.getAttendance(classId, date, subject);
    const expected = Object.keys(records).filter(sid => this.ATTENDANCE_STATUSES.indexOf(records[sid]) >= 0);
    const confirmed = expected.every(sid => verify.some(a =>
      String(a.studentId) === String(sid) && a.status === records[sid]));
    if (!confirmed) {
      return { ok: false, error: 'لم يتم تأكيد الحفظ في قاعدة البيانات. أعد المحاولة.' };
    }
    return { ok: true, saved, edited, removed, replaced: existing.length, total: verify.length, subject, year };
  },

  backupData() {
    if (typeof Persist !== 'undefined' && Persist.backup) return Persist.backup();
    return Promise.resolve(null);
  },

  /**
   * Validate + merge a backup. Existing local-only records are preserved, but
   * for a matching id the backup value wins: a corrected backup can repair a
   * stale or damaged local record. Every incoming value is read back and
   * verified before ok:true is returned.
   */
  restoreData(payload, options) {
    if (!payload || (typeof payload.format !== 'string' || !/-backup$/.test(payload.format)) || !payload.data || typeof payload.data !== 'object' || Array.isArray(payload.data)) {
      return { ok: false, error: 'ملف النسخة الاحتياطية غير صالح' };
    }

    const knownKeys = ['classes', 'students', 'grades', 'attendance', 'attendanceHistory',
      'timetable', 'timetablePhoto', 'lessons', 'meetings', 'notes', 'settings', 'workHours'];
    if (typeof Persist !== 'undefined' && Array.isArray(Persist.CORE_KEYS)) {
      Persist.CORE_KEYS.forEach(key => { if (knownKeys.indexOf(key) === -1) knownKeys.push(key); });
    }
    const merge = !options || options.merge !== false;
    const presentKeys = knownKeys.filter(key => payload.data[key] !== undefined);

    // Validate the whole payload before touching any stored data.
    const prepared = {};
    for (const key of presentKeys) {
      const incoming = payload.data[key];
      if (key === 'settings') {
        if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
          return { ok: false, error: 'إعدادات النسخة الاحتياطية غير صالحة', key };
        }
        prepared[key] = (typeof Persist !== 'undefined' && Persist.sanitizeSettings)
          ? Persist.sanitizeSettings(incoming)
          : this.sanitizeSettings(incoming);
      } else if (key === 'timetablePhoto') {
        if (incoming !== null && (typeof incoming !== 'object' || Array.isArray(incoming))) {
          return { ok: false, error: 'صورة الجدول في النسخة الاحتياطية غير صالحة', key };
        }
        if (incoming && incoming.dataUrl && !/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(String(incoming.dataUrl))) {
          return { ok: false, error: 'صيغة صورة الجدول غير صالحة', key };
        }
        prepared[key] = incoming ? { dataUrl: String(incoming.dataUrl || ''), savedAt: String(incoming.savedAt || '') } : null;
      } else {
        if (!Array.isArray(incoming)) {
          return { ok: false, error: 'بيانات النسخة الاحتياطية غير صالحة', key };
        }
        if (incoming.some(item => !item || typeof item !== 'object' || Array.isArray(item))) {
          return { ok: false, error: 'سجلات النسخة الاحتياطية غير صالحة', key };
        }
        prepared[key] = incoming.slice();
      }
    }

    const recordKey = item => (item && item.id !== undefined)
      ? String(item.id)
      : JSON.stringify(item);
    const sameValue = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const findRestored = (list, item) => {
      if (item && item.id !== undefined) {
        return list.find(x => x && x.id !== undefined && String(x.id) === String(item.id));
      }
      return list.find(x => x && Object.keys(item).every(prop => sameValue(x[prop], item[prop])));
    };

    const protectedKeys = (typeof Persist !== 'undefined' && Persist.protectedSettingKeys)
      ? Persist.protectedSettingKeys()
      : ['geminiApiKey', 'licenseServerUrl', 'scanAiEnabled', 'scanAiProvider',
         'scanAiBaseUrl', 'scanAiModel', 'scanAiReverseColumns', 'scanAiSendNames',
         'scanAiAllowedHosts', 'aiConsentGiven', 'aiConsentAt', 'aiConsentSignature',
         'aiConsentProvider', 'aiConsentHost', 'aiConsentSendNames'];
    const counts = {}, replaced = {}, added = {}, preserved = {}, localProtected = {};
    try {
      presentKeys.forEach(key => {
        const incoming = prepared[key];
        let result = incoming;
        if (key === 'settings') {
          const localSettings = this.getSettings();
          const base = merge ? localSettings : {};
          // Incoming secrets and AI consent/privacy fields were already removed
          // from `prepared`. Keep the device's own values untouched instead of
          // wiping them on restore — even when merge:false is requested.
          protectedKeys.forEach(protectedKey => {
            if (Object.prototype.hasOwnProperty.call(localSettings, protectedKey)) {
              localProtected[protectedKey] = localSettings[protectedKey];
            }
          });
          result = { ...base, ...incoming };
          // Re-apply device-local protected fields after the spread so a
          // merge:false restore cannot silently drop them.
          protectedKeys.forEach(protectedKey => {
            if (Object.prototype.hasOwnProperty.call(localProtected, protectedKey)) {
              result[protectedKey] = localProtected[protectedKey];
            }
          });
        } else if (key === 'timetablePhoto') {
          result = incoming;
        } else if (merge) {
          const current = Array.isArray(this.get(key)) ? this.get(key) : [];
          const byId = new Map();
          const currentKeys = [];
          current.forEach(item => {
            if (!item) return;
            const id = recordKey(item);
            currentKeys.push(id);
            byId.set(id, item);
          });
          let replacedCount = 0;
          incoming.forEach(item => {
            if (!item) return;
            const id = recordKey(item);
            if (byId.has(id)) replacedCount++;
            // Backup wins for matching ids. Local-only records stay untouched.
            byId.set(id, item);
          });
          result = [...byId.values()];
          replaced[key] = replacedCount;
          added[key] = incoming.filter(Boolean).length - replacedCount;
          preserved[key] = Math.max(0, currentKeys.length - replacedCount);
        }
        this.set(key, result);
        counts[key] = Array.isArray(result) ? result.length : 1;
      });

      // Migrations add harmless metadata; run them before verification.
      this.migrate();

      // Read back every incoming value. If anything is missing or different,
      // the restore is a failure and must never be presented as successful.
      const failures = [];
      presentKeys.forEach(key => {
        if (key === 'settings') {
          const actual = this.getSettings();
          Object.keys(prepared[key]).forEach(prop => {
            if (!sameValue(actual[prop], prepared[key][prop])) failures.push(key + '.' + prop);
          });
          // Device secrets and AI consent/privacy fields must be exactly as
          // they were before the restore: never taken from the backup, never
          // deleted by the backup either.
          protectedKeys.forEach(protectedKey => {
            const expected = Object.prototype.hasOwnProperty.call(localProtected, protectedKey);
            const present = Object.prototype.hasOwnProperty.call(actual, protectedKey);
            if (expected !== present ||
                (expected && !sameValue(actual[protectedKey], localProtected[protectedKey]))) {
              failures.push(key + '.' + protectedKey);
            }
          });
        } else if (key === 'timetablePhoto') {
          const actualPhoto = this.get('timetablePhoto');
          if (!sameValue(actualPhoto, prepared[key])) failures.push(key);
        } else {
          const stored = Array.isArray(this.get(key)) ? this.get(key) : [];
          prepared[key].forEach(item => {
            if (!item) return;
            const found = findRestored(stored, item);
            if (!found) { failures.push(key + ':' + recordKey(item)); return; }
            Object.keys(item).forEach(prop => {
              if (!sameValue(found[prop], item[prop])) failures.push(key + ':' + recordKey(item) + '.' + prop);
            });
          });
        }
      });
      if (failures.length) {
        return { ok: false, error: 'تعذّر تأكيد استعادة كل السجلات', failures, counts };
      }
      return { ok: true, counts, replaced, added, preserved, verified: true, merge };
    } catch (e) {
      return { ok: false, error: 'تعذّر الاستعادة: ' + (e && e.message ? e.message : e) };
    }
  },

  sanitizeSettings(source) {
    const out = {};
    if (!source || typeof source !== 'object' || Array.isArray(source)) return out;
    const blocked = (typeof Persist !== 'undefined' && Persist.protectedSettingKeys)
      ? Persist.protectedSettingKeys()
      : ['geminiApiKey', 'licenseServerUrl', 'scanAiEnabled', 'scanAiProvider',
         'scanAiBaseUrl', 'scanAiModel', 'scanAiReverseColumns', 'scanAiSendNames',
         'scanAiAllowedHosts', 'aiConsentGiven', 'aiConsentAt', 'aiConsentSignature',
         'aiConsentProvider', 'aiConsentHost', 'aiConsentSendNames'];
    Object.keys(source).forEach(key => { if (blocked.indexOf(key) === -1) out[key] = source[key]; });
    return out;
  },

  // Production editions start empty. The generated edition flag is off in
  // source tests and the protected presentation demo is explicitly allowed by
  // its body class, so neither legacy behaviour is changed.
  productionEditionWithoutDemo() {
    const edition = (typeof window !== 'undefined' && window.TEACHER_EDITION) ||
      (typeof TEACHER_EDITION !== 'undefined' ? TEACHER_EDITION : '');
    const presentation = typeof document !== 'undefined' && document.body &&
      document.body.classList && document.body.classList.contains('presentation-demo');
    return (edition === 'apk' || edition === 'play') && !presentation;
  },

  initSampleData(options = {}) {
    if (this.productionEditionWithoutDemo() && options.force !== true) return;
    if (this.get('classes').length > 0) return;

    this.set('classes', [
      { id: 1, name: "3AS علوم تجريبية", year: "2025-2026", subject: "علوم طبيعية", studentCount: 32 },
      { id: 2, name: "2AS آداب وفلسفة", year: "2025-2026", subject: "فلسفة", studentCount: 28 },
      { id: 3, name: "1AS رياضيات", year: "2025-2026", subject: "رياضيات", studentCount: 30 }
    ]);

    this.set('students', [
      { id: 101, name: "أحمد بن محمد", classId: 1, createdAt: "2025-09-01T08:00:00.000Z" },
      { id: 102, name: "سارة ياسين", classId: 1, createdAt: "2025-09-01T08:00:00.000Z" },
      { id: 103, name: "محمد أمين", classId: 1, createdAt: "2025-09-01T08:00:00.000Z" },
      { id: 104, name: "فاطمة الزهراء", classId: 1, createdAt: "2025-09-01T08:00:00.000Z" },
      { id: 105, name: "يوسف بوعلام", classId: 1, createdAt: "2025-09-01T08:00:00.000Z" },
      { id: 106, name: "نور الهدى", classId: 1, createdAt: "2025-09-01T08:00:00.000Z" },
      { id: 107, name: "عبد الرحمن", classId: 1, createdAt: "2025-09-01T08:00:00.000Z" },
      { id: 108, name: "مريم خالد", classId: 1, createdAt: "2025-09-01T08:00:00.000Z" },
      { id: 109, name: "ياسين عمر", classId: 1, createdAt: "2025-09-01T08:00:00.000Z" },
      { id: 110, name: "هدى بن علي", classId: 1, createdAt: "2025-09-01T08:00:00.000Z" },

      { id: 201, name: "كريم بن يوسف", classId: 2, createdAt: "2025-09-01T08:00:00.000Z" },
      { id: 202, name: "نادية مرابط", classId: 2, createdAt: "2025-09-01T08:00:00.000Z" },
      { id: 203, name: "سامي بوزيد", classId: 2, createdAt: "2025-09-01T08:00:00.000Z" },
      { id: 204, name: "ليلى حمدان", classId: 2, createdAt: "2025-09-01T08:00:00.000Z" },
      { id: 205, name: "عمر بلخير", classId: 2, createdAt: "2025-09-01T08:00:00.000Z" },

      { id: 301, name: "عبد القادر بن عمر", classId: 3, createdAt: "2025-09-01T08:00:00.000Z" },
      { id: 302, name: "حياة بوخريصة", classId: 3, createdAt: "2025-09-01T08:00:00.000Z" },
      { id: 303, name: "رشيد مقراني", classId: 3, createdAt: "2025-09-01T08:00:00.000Z" },
      { id: 304, name: "إيمان بوزيد", classId: 3, createdAt: "2025-09-01T08:00:00.000Z" },
      { id: 305, name: "كريمي والي", classId: 3, createdAt: "2025-09-01T08:00:00.000Z" }
    ]);

    this.set('grades', [
      { id: 1001, studentId: 101, classId: 1, assignmentId: 1, subject: "علوم طبيعية", title: "الفرض", grade: 15, maxGrade: 20, date: "2025-10-15" },
      { id: 1002, studentId: 102, classId: 1, assignmentId: 1, subject: "علوم طبيعية", title: "الفرض", grade: 17, maxGrade: 20, date: "2025-10-15" },
      { id: 1003, studentId: 103, classId: 1, assignmentId: 1, subject: "علوم طبيعية", title: "الفرض", grade: 12, maxGrade: 20, date: "2025-10-15" },
      { id: 1004, studentId: 104, classId: 1, assignmentId: 1, subject: "علوم طبيعية", title: "الفرض", grade: 18, maxGrade: 20, date: "2025-10-15" },
      { id: 1005, studentId: 105, classId: 1, assignmentId: 1, subject: "علوم طبيعية", title: "الفرض", grade: 14, maxGrade: 20, date: "2025-10-15" },
      { id: 1006, studentId: 106, classId: 1, assignmentId: 1, subject: "علوم طبيعية", title: "الفرض", grade: 16, maxGrade: 20, date: "2025-10-15" },
      { id: 1007, studentId: 107, classId: 1, assignmentId: 1, subject: "علوم طبيعية", title: "الفرض", grade: 11, maxGrade: 20, date: "2025-10-15" },
      { id: 1008, studentId: 108, classId: 1, assignmentId: 1, subject: "علوم طبيعية", title: "الفرض", grade: 19, maxGrade: 20, date: "2025-10-15" },
      { id: 1009, studentId: 109, classId: 1, assignmentId: 1, subject: "علوم طبيعية", title: "الفرض", grade: 13, maxGrade: 20, date: "2025-10-15" },
      { id: 1010, studentId: 110, classId: 1, assignmentId: 1, subject: "علوم طبيعية", title: "الفرض", grade: 15, maxGrade: 20, date: "2025-10-15" },

      { id: 1021, studentId: 101, classId: 1, assignmentId: 3, subject: "علوم طبيعية", title: "اختبار", grade: 14, maxGrade: 20, date: "2025-12-20" },
      { id: 1022, studentId: 102, classId: 1, assignmentId: 3, subject: "علوم طبيعية", title: "اختبار", grade: 16, maxGrade: 20, date: "2025-12-20" },
      { id: 1023, studentId: 103, classId: 1, assignmentId: 3, subject: "علوم طبيعية", title: "اختبار", grade: 11, maxGrade: 20, date: "2025-12-20" },
      { id: 1024, studentId: 104, classId: 1, assignmentId: 3, subject: "علوم طبيعية", title: "اختبار", grade: 17, maxGrade: 20, date: "2025-12-20" },
      { id: 1025, studentId: 105, classId: 1, assignmentId: 3, subject: "علوم طبيعية", title: "اختبار", grade: 13, maxGrade: 20, date: "2025-12-20" },
      { id: 1026, studentId: 106, classId: 1, assignmentId: 3, subject: "علوم طبيعية", title: "اختبار", grade: 15, maxGrade: 20, date: "2025-12-20" },
      { id: 1027, studentId: 107, classId: 1, assignmentId: 3, subject: "علوم طبيعية", title: "اختبار", grade: 9, maxGrade: 20, date: "2025-12-20" },
      { id: 1028, studentId: 108, classId: 1, assignmentId: 3, subject: "علوم طبيعية", title: "اختبار", grade: 18, maxGrade: 20, date: "2025-12-20" },
      { id: 1029, studentId: 109, classId: 1, assignmentId: 3, subject: "علوم طبيعية", title: "اختبار", grade: 12, maxGrade: 20, date: "2025-12-20" },
      { id: 1030, studentId: 110, classId: 1, assignmentId: 3, subject: "علوم طبيعية", title: "اختبار", grade: 14, maxGrade: 20, date: "2025-12-20" }
    ]);

    // The timetable is empty on a fresh install: the user chooses the days
    // and every lesson. No built-in days or sample schedule are seeded.
    this.set('timetable', []);

    this.set('lessons', [
      { id: 3001, classId: 1, subject: "علوم طبيعية", title: "الوراثة والتطور", date: "2025-10-01", notes: "دراسة المlich Inheritspeats وال SELECTIVITY طرق الوراثة", createdAt: "2025-10-01T08:00:00.000Z" },
      { id: 3002, classId: 1, subject: "علوم طبيعية", title: "التنفس الخلوي", date: "2025-10-08", notes: "شرح مراحل التحلل الأيضي وإنتاج الطاقة", createdAt: "2025-10-08T08:00:00.000Z" },
      { id: 3003, classId: 2, subject: "فلسفة", title: "الفكر الفلسفية عند ابن خلدون", date: "2025-10-05", notes: "دراسة المقدمة والمنهج النقدي عند ابن خلدون", createdAt: "2025-10-05T08:00:00.000Z" }
    ]);

    this.set('notes', [
      { id: 4001, title: "اجتماع أولياء الأمور", body: "اجتماع في 20 نوفمبر 2025 بخصوص نتائج الفصل الأول", pinned: true, createdAt: "2025-11-01T08:00:00.000Z" },
      { id: 4002, title: "تحضير العروض", body: "تحضير عرض بحثي حول التكنولوجيا الحديثة في التعليم", pinned: false, createdAt: "2025-11-10T08:00:00.000Z" }
    ]);

    this.set('settings', {
      teacherName: "استاذ",
      schoolName: "ثانوية ابن خلدون",
      subject: "علوم طبيعية",
      theme: "light",
      voiceLang: "ar-SA"
    });

    this.set('workHours', []);
    this.set('meetings', []);
    this.set('attendance', []);
  }
};

// Restore the transactional mirror before seeding/migrating. This promise is
// awaited by App.init(), so no screen renders against half-restored data.
DB.ready = (typeof Persist !== 'undefined' && Persist.available())
  ? Persist.recover().then(({ restored }) => {
      DB.migrate();
      DB.initSampleData();
      return { restored: restored || [] };
    }).catch(() => {
      DB.migrate();
      DB.initSampleData();
      return { restored: [] };
    })
  : Promise.resolve((DB.migrate(), DB.initSampleData(), { restored: [] }));
