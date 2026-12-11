// ============================================================
//  Phase 28 — teacher account / sync user interface.
//
//  Every result shown here comes from a real server response. Offline and
//  provider-unconfigured states are stated explicitly; nothing is marked
//  "sent", "synced" or "activated" without server proof. All generated content
//  is escaped through TeacherI18n.esc before it reaches innerHTML.
// ============================================================
const TeacherIntegration = {
  started: false,

  start() {
    this.bind();
    if (typeof TeacherI18n !== 'undefined') TeacherI18n.apply();
    this.renderNotice();
    this.renderStatus();
    // Reading account state is safe while the app is still locked: it uses a
    // real teacher session and never changes the license gate. Notebook sync
    // itself stays locked until activation succeeds.
    if (this.apiReady()) this.refresh();
  },

  apiReady() {
    return typeof TeacherApi !== 'undefined' && TeacherApi.enabled() && !!TeacherApi.token();
  },

  ready() {
    return this.apiReady() && !(typeof License !== 'undefined' && License.isLocked());
  },

  // Hook called only after a real, server-verified activation response.
  async activated(result) {
    if (!result) return;
    if (typeof TeacherI18n !== 'undefined') TeacherI18n.apply();
    if (this.apiReady()) await this.refresh();
  },

  t(key) {
    return typeof TeacherI18n !== 'undefined' ? TeacherI18n.t(key) : String(key);
  },

  esc(value) {
    if (typeof TeacherI18n !== 'undefined' && TeacherI18n.esc) return TeacherI18n.esc(value);
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  },

  value(id) {
    const el = document.getElementById(id);
    return el ? String(el.value || '').trim() : '';
  },

  bind() {
    if (this._bound) return;
    this._bound = true;
    const on = (id, fn) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('click', fn);
    };
    on('btn-acc-sync-now', () => this.syncNow());
    on('btn-acc-login', () => this.login());
    on('btn-acc-register', () => this.register());
    on('btn-acc-recovery-request', () => this.requestRecovery()); on('btn-acc-recovery-question', () => this.requestRecovery());
    on('btn-acc-recovery-confirm', () => this.confirmRecovery());
    on('btn-acc-photo', () => this.uploadPhoto());
    on('btn-acc-name-change', () => this.changeName());
    on('btn-acc-logout', () => this.logout());
    on('btn-acc-replace-device', () => this.replaceDevice());
    on('btn-acc-refresh', () => this.refresh());
    document.addEventListener('click', event => {
      const target = event.target && event.target.closest ? event.target : null;
      if (!target) return;
      const remove = target.getAttribute && target.getAttribute('data-remove-device');
      if (remove) this.removeDevice(remove);
      const read = target.getAttribute && target.getAttribute('data-read-notification');
      if (read) this.markNotification(read);
      const resubmit = target.getAttribute && target.getAttribute('data-resubmit-payment');
      if (resubmit) this.resubmitPayment(resubmit);
      const dismissSync = target.getAttribute && target.getAttribute('data-dismiss-sync');
      if (dismissSync && typeof TeacherSync !== 'undefined' && TeacherSync.dismissOutboxItem) {
        TeacherSync.dismissOutboxItem(dismissSync);
        this.renderStatus();
      }
    });
    window.addEventListener('online', () => this.syncNow());
    window.addEventListener('offline', () => this.renderStatus());
    if (typeof App !== 'undefined' && App.setupEventListeners) {
      // The language selector may already be bound; a delegated change is safe.
      document.addEventListener('change', event => {
        const el = event.target;
        if (el && el.id === 'setting-language') {
          const selected = el.value === 'fr' || el.value === 'en' ? el.value : 'ar';
          if (typeof TeacherI18n !== 'undefined') TeacherI18n.set(selected);
          if (typeof AppI18n !== 'undefined') AppI18n.set(selected);
          this.renderNotice();
          this.renderStatus();
          this.render();
        }
      });
    }
  },

  async call(fn, successMessage) {
    try {
      const result = await fn();
      if (successMessage) this.toast(successMessage, 'success');
      this.renderNotice();
      return result;
    } catch (err) {
      this.toast(this.friendly(err), 'error');
      this.renderNotice();
      throw err;
    }
  },

  friendly(err) {
    const message = String(err && err.message || err || '');
    if (err && err.code === 'offline') return this.t('offlineNotice');
    if (err && err.code === 'not_configured') return this.t('notConfigured');
    if (err && err.code === 'device_limit') return this.t('deviceLimit');
    return message || this.t('errors');
  },

  toast(message, tone) {
    if (typeof App !== 'undefined' && App.showToast) App.showToast(message, tone);
  },

  // Drop queued operations when the account changes: they belong to the
  // previous teacher and must never be replayed under a different session.
  resetQueue() {
    if (typeof TeacherSync !== 'undefined' && TeacherSync.clear) TeacherSync.clear();
    // Payment and receipt outboxes carry the old account's identity. Drop them
    // so a login, logout or account switch cannot replay them as another user.
    if (typeof Payment !== 'undefined' && Payment.clearOutboxes) Payment.clearOutboxes();
    this.renderStatus();
  },

  renderNotice() {
    const nodes = typeof document !== 'undefined' && document.querySelectorAll
      ? document.querySelectorAll('.acc-notice') : [];
    if (!nodes || !nodes.length) return;
    const configured = typeof TeacherApi !== 'undefined' && TeacherApi.enabled();
    const online = typeof TeacherApi !== 'undefined' && TeacherApi.online();
    let text = this.t('savedLocally');
    if (!configured) text = this.t('notConfigured');
    else if (!online) text = this.t('offlineNotice');
    nodes.forEach(el => {
      el.textContent = text;
      el.classList.toggle('integration-warning', !configured || !online);
    });
  },

  renderStatus() {
    const status = typeof TeacherSync !== 'undefined' ? TeacherSync.status() : null;
    if (!status) return;
    const badge = document.getElementById('sync-badge');
    if (badge) {
      badge.textContent = status.online ? this.t('online') : this.t('offline');
      badge.className = 'integration-badge ' + (status.online ? 'is-online' : 'is-offline');
    }
    const pending = document.getElementById('sync-pending');
    if (pending) pending.textContent = String(status.pending);
    const errors = document.getElementById('sync-errors');
    if (errors) errors.textContent = String(status.errors);
    const last = document.getElementById('sync-last');
    if (last) last.textContent = status.lastSyncAt || this.t('never');
    const summary = document.getElementById('sync-status-text');
    if (summary) {
      summary.textContent = status.message === 'offline'
        ? this.t('offlineNotice')
        : status.message === 'not_configured'
          ? this.t('notConfigured')
          : status.errors
            ? `${status.errors} ${this.t('errors')}`
            : `${status.pending} ${this.t('queuedNotice')}`;
    }
    const box = document.getElementById('acc-sync-status');
    if (box) {
      const items = typeof TeacherSync !== 'undefined' ? TeacherSync.outbox() : [];
      box.innerHTML = items.length
        ? items.map(item => {
          const label = this.esc(item.entity) + ' · ' + this.esc(item.clientId);
          const state = item.error
            ? `<span class="integration-error">${this.t('notSynced')}: ${this.esc(item.error)} — ${this.t('correctOrRemove')}</span> <button class="btn btn-outline btn-sm" data-dismiss-sync="${this.esc(item.clientId)}">×</button>`
            : `<span class="integration-pending">${this.t('pending')}</span>`;
          return `<div class="integration-row"><span>${label}</span>${state}</div>`;
        }).join('')
        : `<div class="integration-muted">${this.t('empty')}</div>`;
    }
  },

  async refresh() {
    if (!this.apiReady()) { this.renderStatus(); return; }
    const results = await Promise.allSettled([
      TeacherApi.profile(),
      TeacherApi.subscription(),
      TeacherApi.devices(),
      TeacherApi.notifications(),
      typeof TeacherApi.paymentMine === 'function' &&
        (typeof TEACHER_EDITION === 'undefined' || TEACHER_EDITION !== 'play')
        ? TeacherApi.paymentMine() : Promise.resolve({ requests: [] })
    ]);
    if (results[0].status === 'fulfilled') this.write('teacherProfile', results[0].value);
    if (results[1].status === 'fulfilled') this.write('teacherSubscription', results[1].value);
    if (results[2].status === 'fulfilled') this.write('teacherDevices', results[2].value);
    if (results[3].status === 'fulfilled') this.write('teacherNotifications', results[3].value);
    if (results[4].status === 'fulfilled') this.write('teacherPayments', results[4].value);
    const failed = results.filter(r => r.status === 'rejected');
    if (failed.length) this.setStatus({ lastError: this.friendly(failed[0].reason) });
    // If the teacher's subscription is active on the server while the app is still locked,
    // automatically claim a server-signed offline RSA license token so approved teachers unlock seamlessly.
    const subState = results[1].status === 'fulfilled' && results[1].value && results[1].value.subscription;
    if (subState && subState.status === 'active' && typeof License !== 'undefined' && License.isLocked() &&
        typeof TeacherApi.claimLicenseToken === 'function' && typeof LicenseClient !== 'undefined') {
      try {
        const claimed = await TeacherApi.claimLicenseToken();
        if (claimed && claimed.token) {
          const payload = await LicenseClient.verifyToken(claimed.token);
          if (payload) {
            License.save({
              id: payload.id,
              plan: payload.plan || subState.plan || 'year',
              expiresAt: payload.exp,
              token: claimed.token
            });
            License._serverValid = true;
            License.unlockUi();
            if (typeof App !== 'undefined' && App.navigate) App.navigate('home');
            if (typeof Payment !== 'undefined' && Payment.init) Payment.init();
          }
        }
      } catch (e) { /* keep locked if token claim/verify fails */ }
    }
    this.render();
    await this.syncNow();
  },

  write(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* storage disabled */ }
  },

  read(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) { return fallback; }
  },

  setStatus(patch) {
    if (typeof TeacherSync !== 'undefined') TeacherSync.setStatus(patch);
    this.renderStatus();
  },

  async syncNow() {
    this.renderStatus();
    if (!this.ready()) return;
    try {
      const result = await TeacherSync.drain();
      if (!result.ok) this.setStatus({ lastError: result.reason || '' });
      this.render();
    } catch (err) {
      this.setStatus({ lastError: this.friendly(err) });
    }
  },

  // Shared tail of every successful sign-in (password, Google, Telegram).
  async finishLogin(result) {
    this.resetQueue();
    TeacherApi.token(result.token || '');
    if (result.deviceLimit) this.toast(this.t('deviceLimit'), 'error');
    await this.refresh();
    if (typeof License !== 'undefined' && License.isLocked() &&
        typeof App !== 'undefined' && App.navigate) App.navigate('payment');
    return result;
  },

  login() {
    const phone = this.value('acc-login-phone') || this.value('acc-reg-phone');
    const password = this.value('acc-login-password') || this.value('acc-reg-password');
    if (!phone || !password) { this.toast(this.t('phone') + ' / ' + this.t('password'), 'error'); return Promise.resolve(null); }
    // Password is read from the field, sent over TLS, and never persisted here.
    return this.call(async () => {
      const result = await TeacherApi.login({ phone, password });
      this.resetQueue();
      TeacherApi.token(result.token || '');
      if (result.deviceLimit) this.toast(this.t('deviceLimit'), 'error');
      await this.refresh();
      // Connecté ≠ abonné. Si l'appli est encore verrouillée, on va payer.
      if (typeof License !== 'undefined' && License.isLocked() &&
          typeof App !== 'undefined' && App.navigate) App.navigate('payment');
      return result;
    });
  },

  register() {
    // Inscription simplifiée : nom + prénom + téléphone + mot de passe.
    const firstName = this.value('acc-reg-first');
    const lastName = this.value('acc-reg-last');
    const phone = this.value('acc-reg-phone');
    const password = this.value('acc-reg-password');
    // Compatibilité : ancien champ « nom complet » s'il est encore présent.
    const legacyName = this.value('acc-reg-name');
    const fullName = (firstName || lastName)
      ? `${firstName} ${lastName}`.trim()
      : legacyName;
    if (!fullName || !phone || !password) {
      this.toast(this.t('fullName') + ' / ' + this.t('phone') + ' / ' + this.t('password'), 'error');
      return Promise.resolve(null);
    }
    return this.call(async () => {
      const profile = typeof ClientProfile !== 'undefined' ? ClientProfile.get() : {};
      const result = await TeacherApi.register({
        firstName, lastName, fullName, phone, password,
        // Question secrète pour récupération SANS SMS.
        secretQuestion: this.value('acc-reg-question') || profile.secretQuestion || '',
        secretAnswer: this.value('acc-reg-answer') || profile.secretAnswer || '',
        // Vérification téléphone facultative (SMS provider) ; sinon no-SMS + validation serveur.
        verificationToken: this.value('acc-reg-token') || profile.verificationToken || ''
      });
      // Mémorise le profil local pour le paiement/activation.
      if (typeof ClientProfile !== 'undefined') {
        ClientProfile.patch({ firstName, lastName, phone });
      }
      this.resetQueue();
      TeacherApi.token(result.token || '');
      // Les informations ont été envoyées au serveur ; refresh réclame la licence si l'abonnement est actif.
      await this.refresh();
      // Inscrit → page d'abonnement + paiement ; l'appli s'ouvre après validation + licence.
      if (typeof License !== 'undefined' && License.isLocked() &&
          typeof App !== 'undefined' && App.navigate) App.navigate('payment');
      return result;
    });
  },

  requestRecovery() {
    const phone = this.value('acc-recovery-phone');
    if (!phone) { this.toast(this.t('phone'), 'error'); return Promise.resolve(null); }
    return this.call(async () => {
      // SANS SMS : affiche la question secrète enregistrée.
      try {
        const q = await TeacherApi.recoveryQuestion(phone);
        const box = document.getElementById('acc-recovery-question');
        if (box) box.textContent = (q && q.question) ? q.question : '';
      } catch (e) { /* ignore */ }
      const result = await TeacherApi.requestRecovery(phone);
      this.toast(result && result.delivered ? this.t('codeSent') : this.t('noSms'), 'info');
      return result;
    });
  },

  confirmRecovery() {
    const phone = this.value('acc-recovery-phone');
    const secretAnswer = this.value('acc-recovery-answer');
    const code = this.value('acc-recovery-code');
    const newPassword = this.value('acc-recovery-password');
    if (!phone || !newPassword || (!secretAnswer && !code)) {
      this.toast(this.t('recoveryCode') + ' / ' + this.t('newPassword'), 'error');
      return Promise.resolve(null);
    }
    return this.call(async () => {
      // SANS SMS : question secrète. (Repli : code propriétaire si fourni.)
      const result = secretAnswer
        ? await TeacherApi.recoverySecret({ phone, secretAnswer, newPassword })
        : await TeacherApi.confirmRecovery({ phone, code, newPassword });
      this.resetQueue();
      TeacherApi.clearSession();
      await this.refresh();
      return result;
    });
  },

  uploadPhoto() {
    const input = document.getElementById('acc-profile-photo');
    const file = input && input.files && input.files[0];
    if (!file) { this.toast(this.t('photo'), 'error'); return Promise.resolve(null); }
    return new Promise(resolve => {
      const reader = new FileReader();
      reader.onload = () => {
        const raw = String(reader.result || '');
        const comma = raw.indexOf(',');
        const dataBase64 = comma >= 0 ? raw.slice(comma + 1) : raw;
        this.call(async () => TeacherApi.uploadPhoto(file.name || 'photo.png', dataBase64))
          .then(resolve).catch(() => resolve(null));
      };
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(file);
    });
  },

  changeName() {
    const name = this.value('acc-profile-name') || String((DB.getSettings() || {}).teacherName || '');
    if (!name) { this.toast(this.t('fullName'), 'error'); return Promise.resolve(null); }
    return this.call(() => TeacherApi.accountRequest({ kind: 'name_change', name }));
  },

  logout() {
    return this.call(async () => {
      try { await TeacherApi.logout(); } catch (e) { /* local logout still applies */ }
      TeacherApi.clearSession();
      this.resetQueue();
      [
        'teacherProfile', 'teacherSubscription', 'teacherDevices',
        'teacherNotifications', 'teacherPayments',
        'teacherSyncProfile', 'teacherSyncSubscription', 'teacherSyncDevices',
        'teacherSyncNotifications', 'teacherSyncReminders'
      ].forEach(k => { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } });
      this.render();
    });
  },

  removeDevice(id) {
    return this.call(async () => {
      await TeacherApi.removeDevice(id);
      await this.refresh();
    });
  },

  replaceDevice() {
    const oldId = this.value('acc-old-device');
    if (!oldId) { this.toast(this.t('devices'), 'error'); return Promise.resolve(null); }
    return this.call(async () => {
      await TeacherApi.replaceDevice(oldId, TeacherApi.deviceId());
      await this.refresh();
    });
  },

  markNotification(id) {
    return this.call(async () => {
      await TeacherApi.markNotification(id);
      await this.refresh();
    });
  },

  resubmitPayment(id) {
    const reference = this.value('acc-payment-reference');
    if (!reference) { this.toast(this.t('payments'), 'error'); return Promise.resolve(null); }
    return this.call(async () => {
      await TeacherApi.paymentResubmit(id, reference);
      await this.refresh();
    });
  },

  statusLabel(status) {
    const key = String(status || '');
    if (key === 'active') return this.t('active');
    if (key === 'expired') return this.t('expired');
    if (key === 'suspended' || key === 'revoked') return this.t('suspended');
    return this.t('pendingStatus');
  },

  render() {
    this.renderStatus();
    const profile = this.read('teacherProfile', {});
    const sub = this.read('teacherSubscription', {});
    const state = sub.subscription || {};
    const subEl = document.getElementById('acc-subscription');
    if (subEl) {
      const readOnly = state.status && state.status !== 'active';
      subEl.innerHTML = `<div class="integration-row"><strong>${this.esc(this.statusLabel(state.status))}</strong>` +
        (state.plan ? `<span>${this.esc(state.plan)}</span>` : '') +
        (state.expiresAt ? `<span>${this.t('expiresAt')}: ${this.esc(state.expiresAt)}</span>` : '') +
        (state.daysRemaining !== null && state.daysRemaining !== undefined
          ? `<span>${this.t('daysLeft')}: ${this.esc(state.daysRemaining)}</span>` : '') + '</div>' +
        (state.earlyRenewal ? `<div class="integration-muted">${this.t('earlyRenewal')}</div>` : '') +
        (readOnly ? `<div class="integration-warning">${this.t('readOnly')}</div>` : '');
    }

    const deviceData = this.read('teacherDevices', {});
    const devicesEl = document.getElementById('acc-devices');
    if (devicesEl) {
      const list = Array.isArray(deviceData.devices) ? deviceData.devices : [];
      devicesEl.innerHTML = `<div class="integration-muted">${this.esc(deviceData.activeCount || 0)} / ${this.esc(deviceData.limit || 2)} — ${this.t('deviceLimit')}</div>` +
        (list.length ? list.map(device => {
          const id = this.esc(device.id);
          return `<div class="integration-row"><span>${id} · ${this.esc(device.label || '')}</span>` +
            (device.revoked_at ? '<span class="integration-muted">' + this.t('remove') + '</span>' :
              `<button class="btn btn-outline btn-sm" data-remove-device="${id}">${this.t('remove')}</button>`) +
            '</div>';
        }).join('') : `<div class="integration-muted">${this.t('empty')}</div>`);
    }

    const notes = this.read('teacherNotifications', []);
    const notesEl = document.getElementById('acc-notifications');
    // The settings toggle now really drives this list: when the teacher turns
    // notifications off, the account notifications are hidden instead of
    // being displayed as if the setting did nothing.
    const notesEnabled = (typeof DB !== 'undefined' && DB.getSettings ? DB.getSettings() : {}).notificationsEnabled !== false;
    if (notesEl && !notesEnabled) {
      notesEl.innerHTML = `<div class="integration-muted">${this.esc(this.t('notificationsOff'))}</div>`;
    } else if (notesEl) {
      const list = Array.isArray(notes) ? notes : (notes && Array.isArray(notes.notifications) ? notes.notifications : []);
      notesEl.innerHTML = list.length ? list.map(note => {
        const id = this.esc(note.id);
        return `<div class="integration-row"><span>${this.esc(note.title || note.kind || '')}</span>` +
          (note.read_at ? '<span class="integration-muted">' + this.t('markRead') + '</span>' :
            `<button class="btn btn-outline btn-sm" data-read-notification="${id}">${this.t('markRead')}</button>`) +
          '</div>';
      }).join('') : `<div class="integration-muted">${this.t('empty')}</div>`;
    }

    const paymentsEl = document.getElementById('acc-payments');
    if (paymentsEl) {
      const requests = (this.read('teacherPayments', {}) || {}).requests || [];
      paymentsEl.innerHTML = requests.length ? requests.map(req => {
        const id = this.esc(req.id);
        return `<div class="integration-row"><span>${this.esc(req.plan)} · ${this.esc(req.status)}</span>` +
          (req.status === 'rejected' && req.rejection_reason
            ? `<span class="integration-error">${this.t('rejectionReason')}: ${this.esc(req.rejection_reason)}</span>` : '') +
          (req.status === 'rejected'
            ? `<button class="btn btn-outline btn-sm" data-resubmit-payment="${id}">${this.t('resubmit')}</button>` : '') +
          '</div>';
      }).join('') : `<div class="integration-muted">${this.t('empty')}</div>`;
    }

    const nameEl = document.getElementById('acc-profile-name');
    if (nameEl && profile.fullName && !nameEl.value) nameEl.value = profile.fullName;
  }
};
