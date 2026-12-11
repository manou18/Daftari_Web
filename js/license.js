// ============================================================
//  قفل الاشتراك + حساب المالك — Subscription gate & owner account
//
//  SERVER MODE. Les codes ne sont plus fabriqués ici : le serveur
//  les émet et signe l'abonnement avec une clé privée qui ne quitte
//  jamais server/keys/. Cette app ne connaît que la clé PUBLIQUE,
//  donc elle peut vérifier une licence hors ligne mais pas en créer
//  une pour quelqu'un d'autre. Voir SERVER.md.
// ============================================================
const LicenseConfig = {
  // Adresse du serveur de licences. La valeur enregistrée dans les
  // réglages (licenseServerUrl) prend le dessus.
  serverUrl: "https://teacherhelp.pythonanywhere.com",
  // 'manual' = le propriétaire envoie le code lui-même.
  // 'otp'    = code envoyé par le serveur (voir TEACHER_OTP_WEBHOOK).
  activationMode: 'manual'
};

const License = {
  KEY: 'license',
  ISSUED_KEY: 'licenseIssued',
  lastIssuedCode: '',
  PLAN_ORDER: ['trimester', 'year'],
  _serverValid: false,
  _serverRequests: [],

  // ---------- helpers ----------

  normalizePlan(plan) {
    return this.PLAN_ORDER.includes(plan) ? plan : 'year';
  },

  planInfo(plan) {
    const key = this.normalizePlan(plan);
    try {
      if (typeof Payment !== 'undefined') {
        const info = Payment.planInfo(key);
        if (info) return { ...info, key };
      }
    } catch (e) { /* fallback below */ }
    return key === 'trimester'
      ? { key, label: 'اشترك ثلاثة أشهر', short: '3 أشهر', months: 3 }
      : { key: 'year', label: 'اشتراك سنة كاملة', short: 'سنة كاملة', months: 12 };
  },

  planMonths(plan) {
    const months = Number(this.planInfo(plan).months);
    return Number.isFinite(months) && months > 0 ? months : 12;
  },

  planLabel(plan) {
    return this.planInfo(plan).label || 'اشتراك';
  },

  normalizeId(id) {
    return String(id || '')
      .replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x0660))
      .replace(/[\u06F0-\u06F9]/g, d => String(d.charCodeAt(0) - 0x06F0))
      .replace(/[^0-9A-Za-z\u0600-\u06FF]/g, '')
      .toUpperCase();
  },

  formatCode(code) {
    const clean = String(code || '').replace(/[^0-9A-Za-z]/g, '').toUpperCase();
    return clean.replace(/(.{4})(?=.)/g, '$1-');
  },

  esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  },

  dateLabel(iso) {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    try {
      return d.toLocaleDateString('ar-DZ', { year: 'numeric', month: 'short', day: 'numeric' });
    } catch (e) {
      return d.toISOString().slice(0, 10);
    }
  },

  isConfigured() {
    return typeof LicenseClient !== 'undefined' && LicenseClient.enabled();
  },

  current() {
    try { return JSON.parse(localStorage.getItem(this.KEY) || 'null'); }
    catch (e) { return null; }
  },

  // Le mode propriétaire n'est valable qu'avec le jeton de session émis par
  // le serveur. Un simple drapeau `owner` écrit dans localStorage ne doit
  // jamais suffire à déverrouiller l'app ni à afficher la console propriétaire.
  // Le jeton reste valable localement jusqu'à une déconnexion explicite :
  // la politique hors ligne approuvée n'est pas modifiée.
  ownerSession() {
    if (typeof LicenseClient === 'undefined' || !LicenseClient.SESSION) return '';
    try { return String(localStorage.getItem(LicenseClient.SESSION) || ''); }
    catch (e) { return ''; }
  },

  save(data) {
    localStorage.setItem(this.KEY, JSON.stringify(data));
  },

  isActive() {
    const lic = this.current();
    if (!lic) return false;
    if (lic.owner === true && this.ownerSession() && this._serverValid === true) return true;
    if (!lic.id || !lic.expiresAt) return false;
    const now = (typeof LicenseClient !== 'undefined' && LicenseClient._trackClock) ? LicenseClient._trackClock() : Date.now();
    if (Date.parse(lic.expiresAt) <= now) return false;
    return this._serverValid === true;
  },

  expiryInfo() {
    const lic = this.current();
    if (!lic) return { expired: true, daysLeft: 0, expiresAt: null, plan: 'year' };
    if (lic.owner === true && this.ownerSession()) {
      return { owner: true, expired: false, daysLeft: null, expiresAt: null };
    }
    const end = Date.parse(lic.expiresAt);
    if (!Number.isFinite(end)) return { expired: false, daysLeft: null, plan: lic.plan || 'year' };
    const ms = end - Date.now();
    return { expired: ms <= 0, daysLeft: Math.max(0, Math.ceil(ms / 86400000)),
             expiresAt: lic.expiresAt, plan: lic.plan || 'year' };
  },

  expiryLabel(iso) {
    return iso ? this.dateLabel(iso) : '';
  },

  isLocked() {
    return !this.isConfigured() || !this.isActive();
  },

  // Display-only state. It may be restored offline on a device that already
  // signed in; it grants NO privileged action by itself.
  isOwner() {
    const lic = this.current();
    return !!(lic && lic.owner === true && this.ownerSession());
  },

  // Privileged actions additionally require a server-validated session in
  // this page load. localStorage values and browser flags can never set this.
  ownerCanAct() {
    if (!this.isOwner()) return false;
    return typeof LicenseClient.ownerAuthorized === 'function' &&
      LicenseClient.ownerAuthorized() === true;
  },

  // ---------- boot ----------

  init() {
    this.bindEvents();
    if (!this.isConfigured()) {
      this.showLock('لم يُضبط عنوان خادم التفعيل. افتح الإعدادات ← خادم التفعيل.');
      this.startExpiryWatch();
      return;
    }
    this.showLock();
    LicenseClient.bootstrap().then(result => {
      if (!result.valid) {
        this._serverValid = false;
        this.save({});
        this.showLock(result.revoked ? 'تم إلغاء اشتراكك — راسل الأستاذ.' : '');
        // Option A : le propriétaire peut valider pendant que l'app est fermée.
        if (!result.revoked) this.resumePendingSignup();
        return;
      }
      const existing = this.current();
      if (existing && existing.owner === true && !this.ownerSession()) {
        this._serverValid = false;
        this.save({});
        this.showLock('جلسة المالك غير صالحة — سجّل الدخول من جديد.');
        return;
      }
      this._serverValid = true;
      const lic = this.current();
      if (!lic || !lic.owner) {
        // Refresh the cached expiry from the freshly verified payload.
        if (result.payload && result.payload.exp) {
          const next = { ...(lic || {}), expiresAt: result.payload.exp, plan: result.payload.plan || (lic || {}).plan };
          this.save(next);
        }
      }
      this.unlockUi();
      App.navigate('home');
      if (typeof Payment !== 'undefined') Payment.init();
    }).catch(err => {
      this.showLock('تعذّر الاتصال بخادم التفعيل: ' + (err?.message || err));
    });
    this.startExpiryWatch();
  },

  // A subscription can end (or be revoked) while the app is open.
  startExpiryWatch() {
    if (this._watch) return;
    this._watch = setInterval(async () => {
      if (!this.isConfigured()) return;
      const owner = this.isOwner();
      if (!owner) {
        try {
          if (await LicenseClient.checkRevocation()) {
            this._serverValid = false;
            this.save({});
          }
        } catch (e) { /* offline: keep the verified license */ }
      }
      if (!this.isActive() && localStorage.getItem('pendingSignup')) {
        this.resumePendingSignup();
      }
      if (this.isActive()) return;
      if (document.body.classList.contains('locked')) return;
      document.body.classList.add('locked');
      try { App.closeVoiceOverlay?.(); } catch (e) { /* ignore */ }
      App.navigate('screen-lock');
      App.showToast('انتهى اشتراكك — جدّد للعودة إلى التطبيق', 'error');
    }, 60000);
  },

  showLock(message) {
    document.body.classList.add('locked');
    App.navigate('screen-lock');
    if (message) this.showError(message);
  },

  unlockUi() {
    document.body.classList.remove('locked');
    this.syncOwnerUi();
  },

  syncOwnerUi() {
    const row = document.getElementById('settings-owner-row');
    if (row) row.hidden = !this.isConfigured();
  },

  bindEvents() {
    document.getElementById('btn-activate')?.addEventListener('click', () => this.tryActivate());
    document.getElementById('btn-lock-save-server')?.addEventListener('click', () => {
      const raw = String(document.getElementById('lock-server-url')?.value || '').trim();
      if (typeof DB !== 'undefined' && DB.saveSetting) DB.saveSetting('licenseServerUrl', raw);
      if (typeof LicenseClient !== 'undefined' && LicenseClient.configIssue() === 'insecure') {
        this.showError('عنوان خادم التفعيل غير مشفّر: استخدم HTTPS (أو localhost للتطوير فقط).');
        return;
      }
      if (!this.isConfigured()) {
        this.showError('أدخل عنوان HTTPS صالح لخادم التفعيل.');
        return;
      }
      this.showError('');
      if (typeof App !== 'undefined' && App.showToast) App.showToast('تم حفظ عنوان خادم التفعيل', 'success');
      if (typeof TeacherIntegration !== 'undefined' && TeacherIntegration.renderNotice) TeacherIntegration.renderNotice();
      if (typeof Otp !== 'undefined' && Otp.render) Otp.render();
    });
    ['license-id', 'license-code'].forEach(id => {
      document.getElementById(id)?.addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); this.tryActivate(); }
      });
    });
    document.getElementById('btn-lock-pay')?.addEventListener('click', () => App.navigate('screen-payment'));
    document.getElementById('btn-lock-owner')?.addEventListener('click', () => App.navigate('screen-owner'));

    document.getElementById('btn-owner-login')?.addEventListener('click', () => this.tryOwnerLogin());
    ['owner-login-id', 'owner-login-pass'].forEach(id => {
      document.getElementById(id)?.addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); this.tryOwnerLogin(); }
      });
    });

    document.getElementById('btn-make-code')?.addEventListener('click', () => this.issueCode());
    document.getElementById('owner-client-id')?.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); this.issueCode(); }
    });
    document.getElementById('btn-copy-code')?.addEventListener('click', () => this.copyLastCode());
    document.getElementById('btn-lock-device')?.addEventListener('click', () => this.lockDevice());

    // Confirmation d'une demande de paiement : uniquement dans l'APK.
    document.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-issue-client], [data-issue-index]');
      if (!btn) return;
      const index = Number(btn.dataset.issueIndex || -1);
      const list = this._serverRequests;
      const request = Number.isFinite(index) && list[index] ? list[index] : null;
      if (!request) return;
      const cleanId = this.normalizeId(request.client_id || request.phone || btn.dataset.issueId || '');
      const cleanPlan = this.normalizePlan(request.plan || 'year');
      const name = String(request.name || '');
      if (!this.ownerCanAct()) {
        App.showToast('مطلوب تحقق الخادم قبل تنفيذ إجراء المالك', 'error');
        return;
      }
      const done = (code) => {
        this.showIssuedCode(cleanId, name, cleanPlan, code);
        this.renderClients();
      };
      if (LicenseConfig.activationMode === 'otp') {
        LicenseClient.requestOtp(cleanId)
          .then(() => App.showToast('تم إرسال رمز OTP', 'success'))
          .catch(err => App.showToast('تعذّر إرسال OTP: ' + err.message, 'error'));
        return;
      }
      LicenseClient.ownerCall('/api/payment-requests/confirm', { requestId: request.id, plan: cleanPlan })
        .then(res => done(res.code))
        .catch(err => App.showToast('تعذّر تأكيد الدفع: ' + err.message, 'error'));
    });

    document.getElementById('owner-issued')?.addEventListener('click', e => {
      const copy = e.target.closest('[data-copy-code]');
      if (copy) {
        this.copyText(copy.dataset.copyCode).then(ok => {
          App.showToast(ok ? 'تم نسخ الرمز' : 'تعذّر النسخ', ok ? 'success' : 'error');
        });
        return;
      }
      const del = e.target.closest('[data-delete-code]');
      if (del) {
        const list = DB.get(this.ISSUED_KEY).filter(x => x.code !== del.dataset.deleteCode);
        DB.set(this.ISSUED_KEY, list);
        this.renderIssued();
      }
    });
  },

  // ---------- client activation ----------

  // Option A : demande envoyée sans compte. Dès que le propriétaire approuve,
  // le serveur renvoie un code d'activation et l'app se déverrouille seule.
  async resumePendingSignup() {
    let pending = null;
    try { pending = JSON.parse(localStorage.getItem('pendingSignup') || 'null'); } catch (e) { return false; }
    if (!pending || !pending.requestId || !pending.token || !pending.phone) return false;
    if (typeof LicenseClient === 'undefined' || !LicenseClient.enabled()) return false;
    try {
      const status = await LicenseClient.signupStatus(pending.requestId, pending.token);
      if (!status || status.status !== 'approved' || !status.activationCode) return false;
      const result = await LicenseClient.activate(pending.phone, status.activationCode);
      const lic = result.license || {};
      this.save({
        id: pending.phone,
        code: status.activationCode,
        plan: this.normalizePlan(lic.plan),
        name: lic.name || '',
        phone: pending.phone,
        activatedAt: lic.issuedAt || new Date().toISOString(),
        expiresAt: lic.expiresAt,
        token: result.token
      });
      try { localStorage.removeItem('pendingSignup'); } catch (e) { /* ignore */ }
      try { localStorage.setItem('paymentIntroSeen', '1'); } catch (e) { /* ignore */ }
      this._serverValid = true;
      this.showError('');
      this.unlockUi();
      App.navigate('home');
      if (typeof Payment !== 'undefined') Payment.init({ showIntro: false });
      App.showToast(`تم تفعيل ${this.planLabel(lic.plan)} حتى ${this.dateLabel(lic.expiresAt)}`, 'success');
      return true;
    } catch (e) {
      return false;
    }
  },

  showError(message) {
    const box = document.getElementById('license-error');
    if (box) { box.textContent = message; box.hidden = !message; }
    if (message) App.showToast(message, 'error');
  },

  async tryActivate() {
    const id = this.normalizeId(document.getElementById('license-id')?.value);
    const code = this.formatCode(document.getElementById('license-code')?.value);

    if (id.length < 4) {
      this.showError('اكتب معرّف المشترك (رقم الهاتف)');
      document.getElementById('license-id')?.focus();
      return;
    }
    if (code.replace(/-/g, '').length !== 12) {
      this.showError('رمز التفعيل يتكون من 12 حرفاً — مثال: XXXX-XXXX-XXXX');
      document.getElementById('license-code')?.focus();
      return;
    }
    if (!this.isConfigured()) {
      this.showError('خادم التفعيل غير مضبوط — راجع الإعدادات');
      return;
    }

    try {
      const result = await LicenseClient.activate(id, code);
      const lic = result.license || {};
      const profile = typeof ClientProfile !== 'undefined' ? ClientProfile.get() : {};
      this.save({
        id,
        code,
        plan: this.normalizePlan(lic.plan),
        name: typeof ClientProfile !== 'undefined' ? ClientProfile.fullName(profile) : (lic.name || ''),
        phone: id,
        activatedAt: lic.issuedAt || new Date().toISOString(),
        expiresAt: lic.expiresAt,
        token: result.token
      });
      try { localStorage.setItem('paymentIntroSeen', '1'); } catch (e) { /* ignore */ }
      this._serverValid = true;
      this.showError('');
      const codeInput = document.getElementById('license-code');
      const idInput = document.getElementById('license-id');
      if (codeInput) codeInput.value = '';
      if (idInput) idInput.value = '';
      this.unlockUi();
      App.navigate('home');
      if (typeof Payment !== 'undefined') Payment.init({ showIntro: false });
      App.showToast(`تم تفعيل ${this.planLabel(lic.plan)} حتى ${this.dateLabel(lic.expiresAt)}`, 'success');
      // Phase 28: refresh teacher account/sync only after server verification.
      if (typeof TeacherIntegration !== 'undefined' && TeacherIntegration.activated) {
        TeacherIntegration.activated(result);
      }
    } catch (err) {
      this.showError('تعذّر التفعيل: ' + (err?.message || err));
    }
  },

  // ---------- owner ----------

  async tryOwnerLogin() {
    const error = (message) => {
      const box = document.getElementById('owner-login-error');
      if (box) { box.textContent = message; box.hidden = !message; }
      if (message) App.showToast(message, 'error');
    };
    if (!this.isConfigured()) { error('خادم التفعيل غير مضبوط'); return; }

    const id = String(document.getElementById('owner-login-id')?.value || '').trim();
    const pass = String(document.getElementById('owner-login-pass')?.value || '').trim();
    if (!id || !pass) { error('اكتب معرّف المالك وكلمة المرور'); return; }

    try {
      await LicenseClient.ownerLogin(id, pass);
      // A login response alone is not authority: confirm with the server in
      // this page load. Production has no cross-origin bearer token, so the
      // embedded screen becomes view-only and points to /console.
      const validated = typeof LicenseClient.validateOwnerSession === 'function' &&
        await LicenseClient.validateOwnerSession() === true;
      if (!validated) {
        LicenseClient.clearSession();
        this.save({});
        this._serverValid = false;
        error('وضع المالك متاح من وحدة التحكم على الخادم (/console) فقط في الإنتاج.');
        return;
      }
      error('');
      this._serverValid = true;
      this.save({ owner: true, activatedAt: new Date().toISOString() });
      try { localStorage.setItem('paymentIntroSeen', '1'); } catch (e) { /* ignore */ }
      const passInput = document.getElementById('owner-login-pass');
      if (passInput) passInput.value = '';
      this.unlockUi();
      App.navigate('home');
      if (typeof Payment !== 'undefined') Payment.init({ showIntro: false });
      App.showToast('مرحباً أستاذ — وضع المالك مُفعّل', 'success');
    } catch (err) {
      error('معرّف المالك أو كلمة المرور غير صحيحة');
    }
  },

  // ---------- owner panel ----------

  renderLock() {
    this.showError('');
    const box = document.getElementById('license-error');
    if (box) box.hidden = true;

    const profile = typeof ClientProfile !== 'undefined' ? ClientProfile.get() : {};
    const idInput = document.getElementById('license-id');
    if (idInput && !idInput.value && profile.phone) idInput.value = profile.phone;
    if (typeof ClientProfile !== 'undefined') ClientProfile.render();

    const state = document.getElementById('license-state');
    if (!state) return;

    if (!this.isConfigured()) {
      state.textContent = 'خادم التفعيل غير مضبوط — افتح الإعدادات وأدخل عنوان الخادم.';
      state.hidden = false;
      state.classList.add('expired');
      return;
    }

    const lic = this.current();
    const info = this.expiryInfo();
    if (lic && lic.id && !lic.owner && info.expired) {
      state.innerHTML = `انتهى اشتراكك (${this.esc(this.planLabel(lic.plan))}) في <b>${this.esc(this.expiryLabel(lic.expiresAt))}</b>. جدّد الاشتراك.`;
      state.hidden = false;
      state.classList.add('expired');
    } else if (lic && lic.id && !lic.owner && Number.isFinite(info.daysLeft)) {
      state.innerHTML = `اشتراكك ساري حتى <b>${this.esc(this.expiryLabel(lic.expiresAt))}</b> (${info.daysLeft} يوماً متبقياً).`;
      state.hidden = false;
      state.classList.remove('expired');
    } else {
      state.textContent = '';
      state.hidden = true;
      state.classList.remove('expired');
    }
  },

  renderClients() {
    const box = document.getElementById('owner-clients');
    if (!box) return;
    const count = document.getElementById('owner-clients-count');
    if (!this.isOwner()) {
      box.innerHTML = '<p class="owner-empty">ادخل بحساب المالك لعرض المشتركين.</p>';
      if (count) count.textContent = '0';
      return;
    }
    if (!this.ownerCanAct()) {
      box.innerHTML = '<p class="owner-empty">View-only: server verification is required to load subscriber data.</p>';
      if (count) count.textContent = '—';
      return;
    }
    LicenseClient.ownerCall('/api/payment-requests', {}, 'GET')
      .then(res => {
        this._serverRequests = (res.requests || []).map(r => ({ ...r, id: r.id, client_id: r.client_id }));
        this.renderClientRows(this._serverRequests);
      })
      .catch(err => {
        box.innerHTML = `<p class="owner-empty">تعذّر تحميل المشتركين: ${this.esc(err?.message || err)}</p>`;
      });
  },

  renderClientRows(list) {
    const box = document.getElementById('owner-clients');
    if (!box) return;
    const count = document.getElementById('owner-clients-count');
    if (count) count.textContent = list.length ? String(list.length) : '0';
    if (!list.length) {
      box.innerHTML = '<p class="owner-empty">لا يوجد مشتركون مسجّلون بعد.</p>';
      return;
    }
    box.innerHTML = list.map((r, index) => `
      <div class="owner-client-row">
        <div class="owner-client-main">
          <strong>${this.esc(r.name || 'بدون اسم')}</strong>
          <span class="owner-client-id">${this.esc(r.phone || r.client_id || '')} · ${this.esc(this.planLabel(r.plan || 'year'))}</span>
          ${r.amount ? `<span class="owner-client-amount">${this.esc(Number(r.amount).toLocaleString('en-US'))} دج</span>` : ''}
          ${r.reference ? `<span class="owner-client-ref">OP: ${this.esc(r.reference)}</span>` : ''}
          <span class="owner-client-status">${this.esc(r.status || 'pending')}</span>
        </div>
        <div class="owner-client-actions">
          <button type="button" class="btn btn-primary btn-sm" data-issue-index="${index}"><span class="ui-icon ui-icon--sm" data-icon="sparkles"></span> إنشاء رمز التفعيل</button>
        </div>
      </div>
    `).join('');
  },

  renderOwner() {
    const login = document.getElementById('owner-login');
    const panel = document.getElementById('owner-panel');
    const owner = this.isOwner();
    if (login) login.hidden = owner;
    if (panel) panel.hidden = !owner;
    if (!owner) {
      const box = document.getElementById('owner-login-error');
      if (box) { box.textContent = ''; box.hidden = true; }
      return;
    }
    this.renderDevice();
    this.renderIssued();
    this.renderClients();
    if (typeof Payment !== 'undefined') Payment.renderConfigForm();
  },

  issueCode() {
    const id = this.normalizeId(document.getElementById('owner-client-id')?.value);
    const name = String(document.getElementById('owner-client-name')?.value || '').trim().slice(0, 40);
    const plan = this.normalizePlan(document.getElementById('owner-client-plan')?.value);
    if (!this.ownerCanAct()) {
      App.showToast('مطلوب تحقق الخادم قبل تنفيذ إجراء المالك', 'error');
      return;
    }
    LicenseClient.ownerCall('/api/licenses/issue', { id, name, plan })
      .then(res => this.showIssuedCode(id, name, plan, res.code))
      .catch(err => App.showToast('تعذّر إصدار الرمز: ' + (err?.message || err), 'error'));
  },

  showIssuedCode(cleanId, name, cleanPlan, code) {
    if (cleanId.length < 4) { App.showToast('اكتب معرّف المشترك (رقم هاتفه)', 'error'); return; }
    this.lastIssuedCode = code;
    const list = DB.get(this.ISSUED_KEY).filter(x => x.id !== cleanId || x.plan !== cleanPlan);
    list.push({ id: cleanId, name, code, plan: cleanPlan, at: new Date().toISOString() });
    DB.set(this.ISSUED_KEY, list);

    const result = document.getElementById('owner-code-result');
    if (result) result.hidden = false;
    const codeEl = document.getElementById('owner-code');
    if (codeEl) codeEl.textContent = code;
    const forEl = document.getElementById('owner-code-for');
    if (forEl) forEl.textContent = `${name ? name + ' — ' : ''}${cleanId} · ${this.planLabel(cleanPlan)}`;
    const wa = document.getElementById('owner-code-wa');
    if (wa) wa.href = this.shareUrl(cleanId, code, cleanPlan);

    this.renderIssued();
    App.showToast(`تم إنشاء رمز ${this.planLabel(cleanPlan)}`, 'success');
  },

  copyLastCode() {
    if (!this.lastIssuedCode) return;
    this.copyText(this.lastIssuedCode).then(ok => {
      App.showToast(ok ? 'تم نسخ رمز التفعيل' : 'تعذّر النسخ — انسخه يدوياً', ok ? 'success' : 'error');
    });
  },

  shareUrl(id, code, plan) {
    let number = String(id || '').replace(/[^0-9]/g, '');
    if (number.startsWith('0') && number.length === 10) number = '213' + number.slice(1);
    const text = [
      'السلام عليكم،',
      'رمز تفعيل تطبيق «Daftari»:',
      `المعرّف: ${id}`,
      `الرمز: ${code}`,
      `الخطة: ${this.planLabel(plan)} (${this.planMonths(plan)} أشهر)`,
      '',
      'أدخله في شاشة التفعيل في التطبيق. شكراً لاشتراكك.'
    ].join('\n');
    return `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
  },

  renderIssued() {
    const box = document.getElementById('owner-issued');
    const count = document.getElementById('owner-issued-count');
    if (!box) return;
    const list = DB.get(this.ISSUED_KEY).slice().sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
    if (count) count.textContent = list.length ? String(list.length) : '0';
    if (!list.length) {
      box.innerHTML = '<p class="owner-empty">لم تُصدر أي رمز بعد.</p>';
      return;
    }
    box.innerHTML = list.map(entry => `
      <div class="owner-issued-row">
        <div class="owner-issued-main">
          <strong>${this.esc(entry.name || 'بدون اسم')}</strong>
          <span class="owner-issued-id">${this.esc(entry.id)} · ${this.esc(this.planLabel(entry.plan))}</span>
          <code class="owner-issued-code">${this.esc(entry.code)}</code>
          <time class="owner-issued-date">${this.esc(this.dateLabel(entry.at))}</time>
        </div>
        <div class="owner-issued-actions">
          <button class="btn btn-outline btn-sm" data-copy-code="${this.esc(entry.code)}">نسخ</button>
          <button class="btn btn-outline btn-sm" data-delete-code="${this.esc(entry.code)}">حذف</button>
        </div>
      </div>
    `).join('');
  },

  renderDevice() {
    const el = document.getElementById('owner-device');
    if (!el) return;
    const lic = this.current();
    if (!lic) el.textContent = 'هذا الجهاز غير مفعّل.';
    else if (lic.owner) el.textContent = 'مالك التطبيق — كل الميزات مفتوحة، ولا حاجة لرمز تفعيل على هذا الجهاز.';
    else {
      const info = this.expiryInfo();
      const until = lic.expiresAt
        ? ` — ينتهي في ${this.dateLabel(lic.expiresAt)} (${info.expired ? 'منتهٍ' : info.daysLeft + ' يوماً متبقياً'})`
        : '';
      el.textContent = `مفعّل بالمعرّف ${lic.id} · ${this.planLabel(lic.plan)}${until}.`;
    }
  },

  async copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) { /* fall through */ }
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    area.remove();
    return ok;
  },

  lockDevice() {
    if (!window.confirm('سيُقفل التطبيق على هذا الجهاز. هل أنت متأكد؟')) return;
    localStorage.removeItem(this.KEY);
    LicenseClient.clearSession();
    this._serverValid = false;
    document.body.classList.add('locked');
    try { App.closeVoiceOverlay?.(); } catch (e) { /* ignore */ }
    App.navigate('screen-lock');
    App.showToast('تم قفل التطبيق على هذا الجهاز', 'info');
  }
};
