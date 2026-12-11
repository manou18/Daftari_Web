// ============================================================
//  Phase 28 — durable teacher sync outbox.
//
//  Local-first data is never removed because a sync failed. Operations are
//  queued before the caller reports a write as complete, retried on reconnect,
//  and removed only after a real server response marks them successful.
//  Rejected items stay visible with their server reason. No background-sync
//  claim is made: the service worker still ignores all non-GET requests.
// ============================================================
const TeacherSync = {
  OUTBOX: 'teacherSyncOutbox',
  MAP: 'teacherSyncMap',
  CURSOR: 'teacherSyncCursor',
  STATUS: 'teacherSyncStatus',
  _applying: false,
  _draining: false,
  SETTINGS_ALLOWLIST: ['teacherName', 'schoolName', 'subject', 'theme', 'voiceLang'],
  ENTITIES: ['class', 'student', 'attendance', 'grade', 'note'],
  STATUS_MAP: {
    'حاضر': 'present', 'غائب': 'absent', 'متأخر': 'late', 'معذور': 'excused',
    present: 'present', absent: 'absent', late: 'late', excused: 'excused'
  },
  REVERSE_STATUS_MAP: {
    present: 'حاضر', absent: 'غائب', late: 'متأخر', excused: 'معذور',
    'حاضر': 'حاضر', 'غائب': 'غائب', 'متأخر': 'متأخر', 'معذور': 'معذور'
  },
  ENTITY_ORDER: { class: 1, student: 2, attendance: 3, grade: 3, note: 3, settings: 4 },

  read(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return parsed == null ? fallback : parsed;
    } catch (e) { return fallback; }
  },

  write(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* storage disabled */ }
    return value;
  },

  outbox() {
    const items = this.read(this.OUTBOX, []);
    return Array.isArray(items) ? items : [];
  },

  saveOutbox(items) { return this.write(this.OUTBOX, Array.isArray(items) ? items : []); },

  map() {
    const value = this.read(this.MAP, {});
    return value && typeof value === 'object' ? value : {};
  },

  key(entity, clientId) { return String(entity) + '|' + String(clientId); },

  entry(entity, clientId) {
    return this.map()[this.key(entity, clientId)] || null;
  },

  serverId(entity, clientId) {
    const value = this.entry(entity, clientId);
    return value ? value.serverId || null : null;
  },

  setServerId(entity, clientId, id) {
    const map = this.map();
    const key = this.key(entity, clientId);
    map[key] = { ...(map[key] || {}), serverId: id, at: new Date().toISOString() };
    return this.write(this.MAP, map);
  },

  setLocalId(entity, clientId, localId) {
    const map = this.map();
    const key = this.key(entity, clientId);
    map[key] = { ...(map[key] || {}), localId, at: new Date().toISOString() };
    return this.write(this.MAP, map);
  },

  serverIdForLocal(entity, localId) {
    if (!localId) return null;
    const entries = Object.keys(this.map())
      .filter(key => key.indexOf(String(entity) + '|') === 0)
      .map(key => this.map()[key]);
    const found = entries.find(entry => String(entry.localId) === String(localId) && entry.serverId);
    return found ? found.serverId : null;
  },

  localIdForServer(entity, serverId) {
    if (!serverId) return null;
    const entries = Object.keys(this.map())
      .filter(key => key.indexOf(String(entity) + '|') === 0)
      .map(key => this.map()[key]);
    const found = entries.find(entry => String(entry.serverId) === String(serverId) && entry.localId);
    return found ? found.localId : null;
  },

  newId() {
    try {
      if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
    } catch (e) { /* fallback below */ }
    return 'c-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  },

  // Call BEFORE the local write is reported complete by the caller.
  enqueue(entity, op, payload, clientId) {
    const id = String(clientId || this.newId());
    const items = this.outbox();
    const existing = items.find(item => item.clientId === id && item.entity === entity);
    if (existing) {
      existing.payload = payload || {};
      existing.op = op === 'delete' ? 'delete' : 'upsert';
      existing.updatedAt = new Date().toISOString();
      existing.error = null;
      existing.retryable = true;
      this.saveOutbox(items);
      return id;
    }
    items.push({
      clientId: id,
      entity: String(entity),
      op: op === 'delete' ? 'delete' : 'upsert',
      payload: payload || {},
      attempts: 0,
      createdAt: new Date().toISOString()
    });
    this.saveOutbox(items);
    return id;
  },

  dismissOutboxItem(clientId) {
    const id = String(clientId || '');
    const next = this.outbox().filter(item => String(item.clientId) !== id);
    this.saveOutbox(next);
    return next;
  },

  // Translate local ids/statuses to the server's canonical values. Local rows
  // keep their ids so references inside the notebook remain valid offline.
  resolvePayload(entity, payload) {
    const out = { ...(payload || {}) };
    if (entity === 'student' && out.classId) {
      out.classId = this.serverIdForLocal('class', out.classId) || out.classId;
    }
    if (entity === 'attendance' || entity === 'grade') {
      if (out.classId) out.classId = this.serverIdForLocal('class', out.classId) || out.classId;
      if (out.studentId) out.studentId = this.serverIdForLocal('student', out.studentId) || out.studentId;
    }
    if (entity === 'note' && out.studentId) {
      out.studentId = this.serverIdForLocal('student', out.studentId) || out.studentId;
    }
    if (entity === 'attendance' && out.status) {
      out.status = this.STATUS_MAP[out.status] || out.status;
    }
    return out;
  },

  status() {
    const base = this.read(this.STATUS, {});
    const items = this.outbox();
    return {
      online: typeof TeacherApi !== 'undefined' ? TeacherApi.online() : true,
      configured: typeof TeacherApi !== 'undefined' && TeacherApi.enabled(),
      pending: items.length,
      errors: items.filter(item => item.error).length,
      lastSyncAt: base.lastSyncAt || '',
      lastError: base.lastError || '',
      message: base.message || ''
    };
  },

  setStatus(patch) {
    const next = { ...(this.read(this.STATUS, {}) || {}), ...(patch || {}) };
    return this.write(this.STATUS, next);
  },

  async drain() {
    if (this._draining) return { ok: true, reason: 'busy', results: [] };
    const status = this.status();
    if (!status.configured) {
      this.setStatus({ message: 'not_configured' });
      return { ok: false, reason: 'not_configured', results: [] };
    }
    if (!status.online) {
      this.setStatus({ message: 'offline', lastError: '' });
      return { ok: false, reason: 'offline', results: [] };
    }
    if (typeof TeacherApi === 'undefined' || !TeacherApi.token()) {
      this.setStatus({ message: 'not_signed_in' });
      return { ok: false, reason: 'not_signed_in', results: [] };
    }

    this._draining = true;
    let results = [];
    try {
      // Group operations by dependency phase (classes -> students -> dependent records)
      // and chunk to <= 100 ops so foreign keys resolve cleanly and never exceed the 200-op server cap.
      const phases = [1, 2, 3, 4];
      for (const phase of phases) {
        const snapshotItems = this.outbox().filter(item =>
          (this.ENTITY_ORDER[item.entity] || 3) === phase &&
          !(item.error && item.retryable === false)
        );
        for (let offset = 0; offset < snapshotItems.length; offset += 100) {
          const batch = snapshotItems.slice(offset, offset + 100);
          if (!batch.length) continue;
          let response;
          try {
            response = await TeacherApi.syncPush(batch.map(item => ({
              clientId: item.clientId, entity: item.entity, op: item.op,
              payload: this.resolvePayload(item.entity, item.payload)
            })));
          } catch (err) {
            // No response proves nothing reached the server: keep every operation.
            this.setStatus({ lastError: String(err && err.message || err) });
            return { ok: false, reason: 'network', results };
          }
          const batchResults = Array.isArray(response.results) ? response.results : [];
          results = results.concat(batchResults);
          const byClient = new Map(batchResults.map(r => [String(r.clientId), r]));
          const batchByKey = new Map(batch.map(item => [this.key(item.entity, item.clientId), item]));
          // Merge against LIVE outbox so mutations enqueued during the network call are never lost.
          const current = this.outbox();
          const kept = [];
          current.forEach(liveItem => {
            const k = this.key(liveItem.entity, liveItem.clientId);
            const sentItem = batchByKey.get(k);
            if (!sentItem) { kept.push(liveItem); return; }
            const result = byClient.get(String(liveItem.clientId));
            if (result && result.ok) {
              if (result.serverId) this.setServerId(liveItem.entity, liveItem.clientId, result.serverId);
              // Keep if user modified it again while request was in flight
              if (liveItem.updatedAt && liveItem.updatedAt !== sentItem.updatedAt) kept.push(liveItem);
              return;
            }
            const next = { ...liveItem };
            next.attempts = Number(liveItem.attempts || 0) + 1;
            next.error = result ? (result.message || result.error || 'rejected') : 'no_response';
            next.retryable = !!(result && result.retryable);
            kept.push(next);
          });
          this.saveOutbox(kept);
        }
      }

      try {
        const since = String(this.read(this.CURSOR, '') || '');
        const snapshot = await TeacherApi.syncPull(since);
        this.apply(snapshot);
        this.write(this.CURSOR, String(snapshot.cursor || new Date().toISOString()));
        this.setStatus({ lastSyncAt: new Date().toISOString(), lastError: '', message: '' });
        return { ok: true, results, snapshot };
      } catch (err) {
        this.setStatus({ lastError: String(err && err.message || err) });
        return { ok: false, reason: 'pull_failed', results, error: String(err && err.message || err) };
      }
    } finally {
      this._draining = false;
    }
  },

  normalizeIncoming(entity, item) {
    const out = { ...(item || {}) };
    if (out.class_id !== undefined && out.classId === undefined) out.classId = out.class_id;
    if (out.student_id !== undefined && out.studentId === undefined) out.studentId = out.student_id;
    if (out.full_name !== undefined && out.name === undefined) out.name = out.full_name;
    if (out.full_name !== undefined && out.fullName === undefined) out.fullName = out.full_name;
    if (out.max_grade !== undefined && out.maxGrade === undefined) out.maxGrade = out.max_grade;
    if (out.created_at !== undefined && out.createdAt === undefined) out.createdAt = out.created_at;
    if (out.updated_at !== undefined && out.updatedAt === undefined) out.updatedAt = out.updated_at;
    if (entity === 'attendance' && out.status) {
      out.status = this.REVERSE_STATUS_MAP[out.status] || out.status;
    }
    if (entity === 'grade' && !out.type && typeof out.subject === 'string' && out.subject.includes(' — ')) {
      const parts = out.subject.split(' — ');
      out.subject = parts[0];
      out.type = parts.slice(1).join(' — ');
      if (!out.title) out.title = out.type;
    }
    return out;
  },

  // The server snapshot is authoritative. Matching is by the stable clientId;
  // local ids are preserved so offline references keep working, while server
  // ids are remembered in the mapping for later writes.
  apply(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return;
    this._applying = true;
    try {
    const direct = {
      classes: 'class', students: 'student', attendance: 'attendance',
      grades: 'grade', notes: 'note'
    };
    const touched = {};
    Object.keys(direct).forEach(listKey => {
      const entity = direct[listKey];
      const incoming = Array.isArray(snapshot[listKey]) ? snapshot[listKey] : [];
      if (!incoming.length) return;
      const local = Array.isArray(DB.get(listKey)) ? DB.get(listKey).slice() : [];
      const indices = [];
      incoming.forEach(rawItem => {
        const item = this.normalizeIncoming(entity, rawItem);
        const clientId = String(item.clientId || item.client_id || '');
        const serverId = String(item.id || '');
        let index = local.findIndex(row =>
          (clientId && String(row.clientId || '') === clientId) ||
          (serverId && String(row.serverId || '') === serverId));
        let merged;
        if (index >= 0) {
          merged = { ...local[index], ...item, id: local[index].id };
        } else {
          merged = { ...item, clientId, serverId: item.id };
          index = local.length;
          local.push(merged);
        }
        merged.clientId = clientId;
        merged.serverId = item.id;
        local[index] = merged;
        indices.push(index);
        if (clientId && item.id) {
          this.setServerId(entity, clientId, Number(item.id));
          this.setLocalId(entity, clientId, merged.id);
        }
      });
      touched[entity] = { listKey, local, indices };
      DB.set(listKey, local);
    });

    // Translate server foreign keys back to the preserved local ids only on
    // the rows that came from this snapshot.
    Object.keys(touched).forEach(entity => {
      const group = touched[entity];
      group.indices.forEach(index => {
        const row = group.local[index];
        if (!row) return;
        let changed = false;
        const translate = (field, target) => {
          if (!row[field]) return;
          const localId = this.localIdForServer(target, row[field]);
          if (localId && String(localId) !== String(row[field])) {
            row[field] = localId;
            changed = true;
          }
        };
        if (entity === 'student') translate('classId', 'class');
        if (entity === 'attendance' || entity === 'grade') {
          translate('classId', 'class');
          translate('studentId', 'student');
        }
        if (entity === 'note') translate('studentId', 'student');
        if (changed) DB.set(group.listKey, group.local);
      });
    });

    const history = Array.isArray(snapshot.attendanceHistory) ? snapshot.attendanceHistory : [];
    if (history.length) {
      const local = Array.isArray(DB.get('attendanceHistory')) ? DB.get('attendanceHistory').slice() : [];
      history.forEach(item => {
        if (!local.some(row => String(row.superseded_at || row.supersededAt) === String(item.superseded_at))) {
          local.push(item);
        }
      });
      DB.set('attendanceHistory', local);
    }

    const tombstoneLists = {
      class: 'classes', student: 'students', attendance: 'attendance',
      grade: 'grades', note: 'notes'
    };
    const tombstones = Array.isArray(snapshot.tombstones) ? snapshot.tombstones : [];
    tombstones.forEach(tomb => {
      const listKey = tombstoneLists[tomb.entity] || '';
      if (!listKey) return;
      const clientId = String(tomb.client_id || tomb.clientId || '');
      const serverId = String(tomb.server_id || tomb.serverId || '');
      const local = Array.isArray(DB.get(listKey)) ? DB.get(listKey) : [];
      const kept = local.filter(row =>
        !(clientId && String(row.clientId || '') === clientId) &&
        !(serverId && String(row.serverId || '') === serverId));
      if (kept.length !== local.length) DB.set(listKey, kept);
    });

    if (snapshot.settings && typeof snapshot.settings === 'object') {
      // Write directly: using DB.saveSetting here would re-enqueue the value
      // that the server just sent and create a sync loop.
      const settings = typeof DB.getSettings === 'function' ? DB.getSettings() : {};
      let changed = false;
      Object.keys(snapshot.settings).forEach(key => {
        if (this.SETTINGS_ALLOWLIST.indexOf(key) !== -1 && settings[key] !== snapshot.settings[key]) {
          settings[key] = snapshot.settings[key];
          changed = true;
        }
      });
      if (changed) DB.set('settings', settings);
    }

    this.write('teacherSyncProfile', snapshot.profile || {});
    this.write('teacherSyncSubscription', snapshot.subscription || {});
    this.write('teacherSyncDevices', snapshot.devices || {});
    this.write('teacherSyncNotifications', snapshot.notifications || []);
    if (Array.isArray(snapshot.reminders)) this.write('teacherSyncReminders', snapshot.reminders);
    } finally {
      this._applying = false;
    }
  },

  clear() {
    try {
      [this.OUTBOX, this.MAP, this.CURSOR, this.STATUS].forEach(key => localStorage.removeItem(key));
    } catch (e) { /* storage disabled */ }
  }
};
