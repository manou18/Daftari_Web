// ============================================================
//  إعدادات الاشتراك — القيم الافتراضية
//  Subscription settings — default values.
//
//  يمكن للمالك تغيير كل هذه القيم من داخل التطبيق:
//  الإعدادات ← لوحة المالك ← إعدادات الدفع.
//  ما يُحفظ هناك يتقدّم على القيم المكتوبة هنا، لذلك لا حاجة
//  لإعادة بناء التطبيق بعد إدخال RIP أو الأسعار.
//
//  اترك أي قيمة فارغة ('' أو null) لتبقى مخفية في الشاشة.
// ============================================================
const PaymentConfig = {
  holder: '',                 // اسم صاحب الحساب كما هو في CCP (non fourni — à renseigner)
  rip: '00799999001479935414', // رقم RIP (20 رقماً) — يُعرض ويُنسخ للعميل
  ccp: '0014799354 — clé 14', // رقم CCP + المفتاح (0014799354, clé 14)
  bank: 'بريد الجزائر — CCP / BaridiMob',
  whatsapp: '213655340545',   // 0655340545 → format international واتساب
  note: '',                   // ملاحظة تظهر أسفل الشاشة
  defaultPlan: 'year',        // الخطة المختارة افتراضياً
  plans: {
    trimester: { label: 'اشترك ثلاثة أشهر', short: '3 أشهر', months: 3, price: 500 },
    year: { label: 'اشتراك سنة كاملة', short: 'سنة كاملة', months: 12, price: 1500 }
  }
};

const Payment = {
  introKey: 'paymentIntroSeen',
  storeKey: 'paymentConfig',
  methodKey: 'teacherPaymentMethod',
  selectedPlan: 'year',
  selectedMethod: 'baridimob',

  init(options = {}) {
    // The lock screen can open the payment page before the client is inside,
    // so binding is idempotent and the intro can be skipped.
    if (!this._bound) {
      this.bindEvents();
      this._bound = true;
    }
    this.selectedPlan = this.planKey();
    this.selectedMethod = this.storedMethod();
    if (options.showIntro !== false) this.maybeShowIntro();
    if (!this._onlineBound && typeof window !== 'undefined' && window.addEventListener) {
      window.addEventListener('online', () => { this.flushOutbox(); this.flushReceipts(); });
      this._onlineBound = true;
    }
    this.flushOutbox();
    this.flushReceipts();
  },

  // ---- durable, idempotent submission outboxes -------------------------
  // localStorage is used deliberately: payment rows were already local-only,
  // and these queues must survive a reload or an interrupted network call.
  // The server de-duplicates by clientId, so a replay never creates a second
  // payment request or consumes a one-time verification token twice.

  paymentOutboxKey: 'teacherPaymentOutbox',
  receiptOutboxKey: 'teacherReceiptOutbox',

  newClientId(prefix) {
    const rand = (typeof TeacherSync !== 'undefined' && TeacherSync.newId)
      ? TeacherSync.newId()
      : (Date.now().toString(36) + '-' + Math.random().toString(36).slice(2));
    return prefix + '-' + String(rand).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80);
  },

  readOutbox(key) {
    try {
      const items = JSON.parse(localStorage.getItem(key) || '[]');
      return Array.isArray(items) ? items : [];
    } catch (e) {
      return [];
    }
  },

  writeOutbox(key, items) {
    try {
      localStorage.setItem(key, JSON.stringify(Array.isArray(items) ? items : []));
      return true;
    } catch (e) {
      return false;
    }
  },

  // Queued operations belong to the account that created them. Clearing them
  // on login/logout/account switch prevents a later session from replaying a
  // payment or receipt under a different teacher identity.
  clearOutboxes() {
    (this.readOutbox(this.paymentOutboxKey) || []).forEach(item => {
      this.markPayment(item.clientId, {
        syncState: 'local',
        syncError: 'Account changed. Sign in again and submit the payment.'
      });
    });
    this.writeOutbox(this.paymentOutboxKey, []);
    this.writeOutbox(this.receiptOutboxKey, []);
  },

  enqueuePayment(body) {
    const items = this.readOutbox(this.paymentOutboxKey);
    const existing = items.find(item => item && item.clientId === body.clientId);
    const entry = existing || { clientId: body.clientId, attempts: 0, createdAt: new Date().toISOString() };
    entry.body = body;
    if (!existing) items.push(entry);
    this.writeOutbox(this.paymentOutboxKey, items);
  },

  findPaymentRow(clientId) {
    const rows = DB.get('paymentRequests');
    return rows.find(item => item && (String(item.clientId || '') === String(clientId) ||
      String(item.idempotencyKey || '') === String(clientId))) || null;
  },

  markPayment(clientId, patch) {
    const rows = DB.get('paymentRequests');
    const row = this.findPaymentRow(clientId);
    if (!row) return;
    Object.assign(row, patch);
    DB.set('paymentRequests', rows);
  },

  async flushOutbox() {
    if (this._flushing) return 0;
    if (typeof TeacherApi === 'undefined' || !TeacherApi.enabled() ||
        typeof TeacherApi.token !== 'function' || !TeacherApi.token()) return 0;
    const items = this.readOutbox(this.paymentOutboxKey);
    if (!items.length) return 0;
    this._flushing = true;
    let sent = 0;
    const remaining = [];
    try {
      for (const item of items) {
        if (Number(item.attempts || 0) >= 20) {
          this.markPayment(item.clientId, { syncState: 'local', syncError: 'Retry limit reached.' });
          continue;
        }
        try {
          const server = await TeacherApi.paymentRequest(item.body);
          sent += 1;
          this.markPayment(item.clientId, {
            serverRequestId: server.requestId,
            serverStatus: server.status,
            serverReference: server.reference || item.body.reference,
            syncState: 'server',
            syncError: ''
          });
        } catch (err) {
          item.attempts = Number(item.attempts || 0) + 1;
          item.error = String(err && err.message || err);
          remaining.push(item);
          this.markPayment(item.clientId, { syncState: 'queued', syncError: item.error });
        }
      }
    } finally {
      this.writeOutbox(this.paymentOutboxKey, remaining);
      this._flushing = false;
    }
    return sent;
  },

  enqueueReceipt(entry) {
    const items = this.readOutbox(this.receiptOutboxKey);
    const existing = items.find(item => item && item.clientId === entry.clientId);
    if (existing) Object.assign(existing, entry);
    else items.push(entry);
    return this.writeOutbox(this.receiptOutboxKey, items);
  },

  async flushReceipts() {
    if (this._flushingReceipts) return 0;
    if (typeof TeacherApi === 'undefined' || !TeacherApi.enabled() ||
        typeof TeacherApi.token !== 'function' || !TeacherApi.token()) return 0;
    const items = this.readOutbox(this.receiptOutboxKey);
    if (!items.length) return 0;
    this._flushingReceipts = true;
    let sent = 0;
    const remaining = [];
    try {
      for (const item of items) {
        if (Number(item.attempts || 0) >= 10) continue;
        try {
          await TeacherApi.paymentReceipt(item.requestId, item.filename, item.dataBase64, item.clientId);
          sent += 1;
        } catch (err) {
          item.attempts = Number(item.attempts || 0) + 1;
          item.error = String(err && err.message || err);
          remaining.push(item);
        }
      }
    } finally {
      this.writeOutbox(this.receiptOutboxKey, remaining);
      this._flushingReceipts = false;
    }
    return sent;
  },

  // ---------- config (defaults + what the owner saved on this phone) ----------

  stored() {
    try {
      const raw = JSON.parse(localStorage.getItem(this.storeKey) || 'null');
      return raw && typeof raw === 'object' ? raw : {};
    } catch (e) {
      return {};
    }
  },

  storedMethod() {
    try {
      return localStorage.getItem(this.methodKey) === 'ccp' ? 'ccp' : 'baridimob';
    } catch (e) {
      return 'baridimob';
    }
  },

  effective() {
    const stored = this.stored();
    const plans = {};
    const defaults = PaymentConfig.plans || {};
    Object.keys(defaults).forEach(key => {
      plans[key] = { ...defaults[key], ...((stored.plans && stored.plans[key]) || {}) };
    });
    return { ...PaymentConfig, ...stored, plans };
  },

  planKey() {
    const cfg = this.effective();
    if (typeof ClientProfile !== 'undefined') {
      const saved = ClientProfile.planKey();
      if (saved && cfg.plans[saved]) return saved;
    }
    return cfg.plans[cfg.defaultPlan] ? cfg.defaultPlan : (Object.keys(cfg.plans)[0] || 'year');
  },

  planInfo(key) {
    const cfg = this.effective();
    return cfg.plans[key] || cfg.plans[cfg.defaultPlan] || { label: 'اشتراك', short: 'اشتراك', months: 12, price: null };
  },

  planLabel(key) {
    return this.planInfo(key).label || 'اشتراك';
  },

  selectPlan(key, options = {}) {
    const cfg = this.effective();
    if (!cfg.plans[key]) return;
    this.selectedPlan = key;
    if (typeof ClientProfile !== 'undefined') ClientProfile.patch({ plan: key });
    this.renderPlans();
    this.renderSummary();
    if (options.toast) App.showToast(`اخترت: ${this.planLabel(key)}`, 'success');
  },

  methodLabel(method) {
    return method === 'ccp' ? 'CCP' : 'BaridiMob';
  },

  selectMethod(method) {
    const next = method === 'ccp' ? 'ccp' : 'baridimob';
    this.selectedMethod = next;
    try { localStorage.setItem(this.methodKey, next); } catch (e) { /* storage disabled */ }
    this.renderMethod();
  },

  // The account row follows the chosen rail. No number is invented: when the
  // Owner has not configured one, the explicit warning stays visible.
  renderMethod() {
    if (!document.querySelectorAll) return;
    const isCcp = this.selectedMethod === 'ccp';
    document.querySelectorAll('#pay-methods [data-method]').forEach(btn => {
      const active = btn.dataset.method === this.selectedMethod;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });

    const ccpRow = document.getElementById('pay-ccp-row');
    if (ccpRow) ccpRow.hidden = !isCcp;
    const ripBox = document.querySelector('#screen-payment .pay-rip-box');
    if (ripBox) ripBox.hidden = isCcp;
    const copyBtn = document.getElementById('btn-copy-rip');
    if (copyBtn) {
      copyBtn.hidden = isCcp;
      copyBtn.disabled = isCcp || !this.effective().rip;
    }
    const hint = document.getElementById('pay-method-hint');
    if (hint) {
      hint.textContent = isCcp
        ? 'أنت تستعمل CCP — أرسل وصل الإيداع عبر واتساب بعد التأكد من رقم الحساب.'
        : 'أنت تستعمل BaridiMob — انسخ RIP وأرسل وصل التحويل عبر واتساب.';
    }
  },

  // أول فتح على جهاز جديد: يعرض شاشة الدفع مباشرة.
  // لا يعرضها إن لم يُضبط رقم الدفع بعد، حتى لا يرى العميل شاشة فارغة.
  maybeShowIntro() {
    const cfg = this.effective();
    if (!cfg.rip && !cfg.ccp) return;
    try {
      if (localStorage.getItem(this.introKey) === '1') return;
      localStorage.setItem(this.introKey, '1');
    } catch (e) {
      return;
    }
    App.navigate('payment');
  },

  bindEvents() {
    document.getElementById('btn-copy-rip')?.addEventListener('click', () => this.copyRip());
    document.getElementById('btn-paid')?.addEventListener('click', () => this.openForm());
    document.getElementById('btn-pay-cancel')?.addEventListener('click', () => this.closeForm());
    document.getElementById('btn-pay-submit')?.addEventListener('click', () => this.submit());
    document.getElementById('btn-pay-receipt')?.addEventListener('click', () => this.uploadReceipt());
    document.getElementById('btn-pay-again')?.addEventListener('click', () => {
      this.showDone(null);
      this.openForm();
    });

    // Plan cards are generated, so one delegated listener covers them all.
    document.getElementById('pay-plans')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-plan]');
      if (btn) this.selectPlan(btn.dataset.plan, { toast: true });
    });

    // BaridiMob / CCP choice is also delegated because the two cards are
    // static markup inside the APK-only edition block.
    document.getElementById('pay-methods')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-method]');
      if (btn) this.selectMethod(btn.dataset.method);
    });

    // Owner-only payment settings (RIP, holder, prices, WhatsApp).
    document.getElementById('btn-owner-save-pay')?.addEventListener('click', () => this.saveConfigFromForm());
    document.getElementById('btn-owner-clear-pay')?.addEventListener('click', () => this.clearConfig());
  },

  render() {
    this.selectedPlan = this.planKey();
    this.renderPlans();
    this.renderSummary();

    const cfg = this.effective();
    const setText = (id, value) => {
      const el = document.getElementById(id);
      if (el) el.textContent = value;
    };

    setText('pay-holder', cfg.holder || '—');
    setText('pay-bank', cfg.bank || '—');
    setText('pay-ccp', cfg.ccp || '—');

    const ccpRow = document.getElementById('pay-ccp-row');
    if (ccpRow) ccpRow.hidden = !cfg.ccp;

    const ripEl = document.getElementById('pay-rip');
    if (ripEl) {
      ripEl.textContent = cfg.rip ? this.formatRip(cfg.rip) : 'لم يُضبط رقم الدفع بعد';
      ripEl.classList.toggle('empty', !cfg.rip);
    }

    const missing = document.getElementById('pay-missing');
    if (missing) missing.hidden = !!(cfg.rip || cfg.ccp);

    const copyBtn = document.getElementById('btn-copy-rip');
    if (copyBtn) copyBtn.disabled = !cfg.rip;

    const wa = document.getElementById('pay-whatsapp');
    if (wa) {
      const url = this.whatsappUrl(null);
      if (url) {
        wa.href = url;
        wa.hidden = false;
      } else {
        wa.hidden = true;
      }
    }

    const note = document.getElementById('pay-note');
    if (note) {
      note.textContent = cfg.note || '';
      note.hidden = !cfg.note;
    }

    this.renderMethod();
    this.showDone(this.lastRequest());
  },

  // Price, period and hero sentence all follow the selected plan. The shipped
  // 500/1500 values are placeholders, never real prices: hide them until the
  // Owner has configured a different, explicitly confirmed amount.
  displayPrice(key, plan) {
    const stored = this.stored();
    const override = (stored.plans && stored.plans[key]) || {};
    const overridden = Object.prototype.hasOwnProperty.call(override, 'price')
      && override.price !== null && override.price !== '' && !isNaN(override.price)
      && Number(override.price) !== 500 && Number(override.price) !== 1500;
    const value = overridden ? override.price : plan.price;
    const ok = value !== null && value !== undefined && value !== '' && !isNaN(value)
      && Number(value) !== 500 && Number(value) !== 1500;
    return ok ? Number(value) : null;
  },

  renderSummary() {
    const plan = this.planInfo(this.selectedPlan);
    const amount = this.displayPrice(this.selectedPlan, plan);

    const amountRow = document.getElementById('pay-amount-row');
    if (amountRow) amountRow.hidden = amount === null;
    const amountEl = document.getElementById('pay-amount');
    if (amountEl) amountEl.textContent = amount === null ? '—' : `${this.formatAmount(amount)} DA`;

    // Static sentence: fully translatable, and it no longer promises a bank
    // name or a price that has not been confirmed.
    const hero = document.getElementById('pay-hero-sub');
    if (hero) hero.textContent = 'اختر طريقة الدفع، حوّل المبلغ، ثم أرسل الوصل عبر واتساب.';

    const periodRow = document.getElementById('pay-period-row');
    if (periodRow) periodRow.hidden = false;
    const periodEl = document.getElementById('pay-period');
    if (periodEl) periodEl.textContent = plan.label;
  },

  renderPlans() {
    const host = document.getElementById('pay-plans');
    if (!host) return;
    const cfg = this.effective();
    const order = Object.keys(cfg.plans);
    if (!order.includes(this.selectedPlan)) this.selectedPlan = order[0];

    host.innerHTML = order.map(key => {
      const plan = cfg.plans[key];
      const amount = this.displayPrice(key, plan);
      const price = amount === null ? 'السعر عند التواصل' : `${this.formatAmount(amount)} DA`;
      const active = key === this.selectedPlan;
      return `
        <button type="button" class="pay-plan ${active ? 'active' : ''}" data-plan="${this.esc(key)}" aria-pressed="${active ? 'true' : 'false'}">
          <span class="pay-plan-name">${this.esc(plan.short || plan.label || key)}</span>
          <span class="pay-plan-price">${this.esc(price)}</span>
          <span class="pay-plan-check">${active ? '<span class="ui-icon ui-icon--sm" data-icon="check"></span>' : ''}</span>
        </button>`;
    }).join('');
  },

  // ------ عرض رقم الحساب / نسخه ------

  // 20 رقماً متصلة يصعب قراءتها؛ نعرضها مجموعات من 4.
  // النسخ يستعمل الرقم الخام بلا فراغات.
  formatRip(rip) {
    return String(rip || '').replace(/\s+/g, '').replace(/(.{4})/g, '$1 ').trim();
  },

  formatAmount(amount) {
    if (amount === null || amount === undefined || amount === '' || isNaN(amount)) return '';
    return Number(amount).toLocaleString('en-US');
  },

  esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  },

  async copyRip() {
    const cfg = this.effective();
    const rip = String(cfg.rip || '').replace(/\s+/g, '');
    if (!rip) {
      App.showToast('لم يُضبط رقم الدفع بعد', 'error');
      return;
    }
    const ok = await this.copyText(rip);
    App.showToast(ok ? 'تم نسخ رقم RIP' : 'تعذّر النسخ — انسخ الرقم يدوياً', ok ? 'success' : 'error');
  },

  async copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) { /* fall through to the legacy path */ }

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

  // ------ تأكيد الدفع ------

  openForm() {
    const done = document.getElementById('pay-done');
    if (done) done.hidden = true;
    const paid = document.getElementById('btn-paid');
    if (paid) paid.hidden = true;

    this.fillFormFromProfile();

    const form = document.getElementById('pay-confirm');
    if (form) {
      form.hidden = false;
      form.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    document.getElementById('pay-first')?.focus();
  },

  fillFormFromProfile() {
    if (typeof ClientProfile === 'undefined') return;
    const profile = ClientProfile.get();
    const last = this.lastRequest();
    const first = document.getElementById('pay-first');
    const family = document.getElementById('pay-last');
    const phone = document.getElementById('pay-phone');
    if (first && !first.value) first.value = profile.firstName || '';
    if (family && !family.value) family.value = profile.lastName || '';
    if (phone && !phone.value) phone.value = profile.phone || (last && last.phone) || '';
  },

  closeForm() {
    const form = document.getElementById('pay-confirm');
    if (form) form.hidden = true;
    this.showDone(this.lastRequest());
  },

  value(id) {
    const el = document.getElementById(id);
    return el ? String(el.value || '').trim() : '';
  },

  async submit() {
    const firstName = this.value('pay-first');
    const lastName = this.value('pay-last');
    const phone = this.value('pay-phone');
    const reference = this.value('pay-ref');
    const amountText = this.value('pay-amount-sent');

    if (firstName.length < 2 || lastName.length < 2) {
      App.showToast('اكتب الاسم واللقب', 'error');
      document.getElementById(firstName.length < 2 ? 'pay-first' : 'pay-last')?.focus();
      return;
    }

    const phoneDigits = phone.replace(/[^0-9]/g, '');
    if (phoneDigits.length < 8 || phoneDigits.length > 15) {
      App.showToast('اكتب رقم هاتف صحيح', 'error');
      document.getElementById('pay-phone')?.focus();
      return;
    }

    const planKey = this.selectedPlan;
    const plan = this.planInfo(planKey);
    const planPrice = this.displayPrice(planKey, plan);

    const amount = amountText
      ? Number(amountText.replace(',', '.').replace(/[^0-9.]/g, ''))
      : planPrice;

    const name = `${firstName} ${lastName}`.trim();

    // Keep the registration in sync with what was typed at payment time.
    if (typeof ClientProfile !== 'undefined') {
      ClientProfile.patch({ firstName, lastName, phone, plan: planKey });
    }

    const clientId = this.newClientId('pay');
    const request = DB.add('paymentRequests', {
      firstName,
      lastName,
      name,
      phone,
      reference,
      amount: Number.isFinite(amount) && amount > 0 ? amount : null,
      plan: planKey,
      period: plan.label || '',
      method: this.selectedMethod,
      status: 'pending',
      clientId,
      idempotencyKey: clientId,
      syncState: 'queued'
    });

    // SERVER_SYNC_START
    // Persist first, then send. The same clientId is replayed until the server
    // confirms it; an interrupted operation can never create a second row.
    const statusEl = document.getElementById('pay-server-status');
    const serverNote = (text, error) => {
      if (!statusEl) return;
      statusEl.textContent = text;
      statusEl.classList.toggle('integration-error', !!error);
    };
    // The server derives identity from the authenticated teacher session. A
    // phone typed into this form and a registration verification token are
    // never credentials and must not be sent as proof of payment.
    const canSubmit = typeof TeacherApi !== 'undefined' && TeacherApi.enabled() &&
      typeof TeacherApi.token === 'function' && !!TeacherApi.token();
    if (reference && request.amount && canSubmit) {
      this.enqueuePayment({
        plan: planKey, phone, fullName: name, amount: request.amount, reference,
        clientId, idempotencyKey: clientId
      });
      serverNote('الطلب في قائمة الإرسال الموثوق — جارٍ الإرسال…', false);
      await this.flushOutbox();
    } else if (typeof LicenseClient !== 'undefined' && LicenseClient.enabled() && reference && request.amount) {
      // Option A — APK hors Play. La cliente n'a pas de compte : le serveur
      // émet un jeton opaque, le propriétaire vérifie le reçu à la main.
      serverNote('جارٍ إرسال الطلب إلى الخادم…', false);
      try {
        const signup = await LicenseClient.signupPayment({
          name, phone, plan: planKey, amount: request.amount, reference,
          clientId, idempotencyKey: clientId
        });
        this.markPayment(clientId, {
          syncState: 'server', serverRequestId: signup.requestId,
          serverToken: signup.token, syncError: ''
        });
        try {
          localStorage.setItem('pendingSignup', JSON.stringify({
            requestId: signup.requestId, token: signup.token, phone,
            plan: planKey, createdAt: new Date().toISOString()
          }));
        } catch (e) { /* ignore */ }
        serverNote('تم إرسال الطلب — أضف صورة الوصل الآن.', false);
      } catch (err) {
        this.markPayment(clientId, { syncState: 'local', syncError: String((err && err.message) || err) });
        serverNote('تعذّر إرسال الطلب — تحقّق من الاتصال ثم أعد المحاولة.', true);
      }
    } else {
      this.markPayment(clientId, { syncState: 'local' });
      serverNote('حُفظ الطلب محلياً — أضف رقم العملية والمبلغ لإرساله إلى الخادم.', true);
    }
    // SERVER_SYNC_END

    const form = document.getElementById('pay-confirm');
    if (form) form.hidden = true;
    ['pay-ref', 'pay-amount-sent'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });

    this.showDone(request);
    // Never present a queued or failed submission as accepted payment, and
    // never claim activation before the Owner has actually seen the receipt.
    const current = this.findPaymentRow(clientId) || request;
    if (current.syncState === 'server') {
      App.showToast('تم تسجيل الطلب — بانتظار الوصل', 'success');
    } else {
      App.showToast('حُفظ الطلب محلياً — أرسل الوصل عبر واتساب', 'error');
    }
    // The WhatsApp link is explicit in the confirmation card. No automatic
    // pop-up: the teacher chooses when to open the pre-filled message.
  },

  // Receipt upload is server-verified. The payment itself is NOT approved by
  // an upload: only the Owner can approve it in the Phase 27 console.
  uploadReceipt() {
    const statusEl = document.getElementById('pay-server-status');
    const note = (text, error) => {
      if (!statusEl) return;
      statusEl.textContent = text;
      statusEl.classList.toggle('integration-error', !!error);
    };
    const request = this.lastRequest();
    if (!request || !request.serverRequestId) {
      note('أرسل الطلب إلى الخادم أولاً قبل رفع الوصل.', true);
      return;
    }
    const input = document.getElementById('pay-receipt-file');
    const file = input && input.files && input.files[0];
    if (!file) { note('اختر صورة الوصل أولاً.', true); return; }
    const usingSignup = (typeof TeacherApi === 'undefined' || !TeacherApi.enabled()) &&
      typeof LicenseClient !== 'undefined' && LicenseClient.enabled() &&
      !!request.serverToken;
    if ((typeof TeacherApi === 'undefined' || !TeacherApi.enabled()) && !usingSignup) {
      note('الخادم غير مضبوط — الوصل مفقود في هذا الجهاز.', true);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result || '');
      const comma = raw.indexOf(',');
      const dataBase64 = comma >= 0 ? raw.slice(comma + 1) : raw;
      const clientId = this.newClientId('receipt');
      const filename = file.name || 'receipt.png';
      if (usingSignup) {
        note('جارٍ رفع الوصل…', false);
        LicenseClient.signupReceipt(request.serverRequestId, request.serverToken,
          filename, dataBase64, clientId).then(() => {
          note('تم رفع الوصل للمراجعة — لم يُعتمد الدفع بعد.', false);
          if (input) input.value = '';
        }).catch(err => {
          note('تعذّر رفع الوصل: ' + ((err && err.message) || err), true);
        });
        return;
      }
      // Try direct upload first (avoids 5 MiB localStorage QuotaExceededError on phone photos);
      // fall back to durable outbox only if offline or transient error occurs.
      if (typeof TeacherApi !== 'undefined' && TeacherApi.online && TeacherApi.online() && typeof TeacherApi.paymentReceipt === 'function') {
        note('جارٍ رفع الوصل…', false);
        TeacherApi.paymentReceipt(request.serverRequestId, filename, dataBase64, clientId).then(() => {
          note('تم رفع الوصل للمراجعة — لم يُعتمد الدفع بعد.', false);
          if (input) input.value = '';
        }).catch(() => {
          const queued = this.enqueueReceipt({
            clientId, requestId: request.serverRequestId,
            filename, dataBase64, attempts: 0, createdAt: new Date().toISOString()
          });
          note(queued
            ? 'الوصل في قائمة الإرسال الموثوق — سيُعاد تلقائياً.'
            : 'الوصل كبير جداً للحفظ المؤقت — أعد رفعه عند عودة الاتصال.', true);
        });
        return;
      }
      const queued = this.enqueueReceipt({
        clientId, requestId: request.serverRequestId,
        filename, dataBase64, attempts: 0,
        createdAt: new Date().toISOString()
      });
      this.flushReceipts().then(sent => {
        if (sent > 0) {
          note('تم رفع الوصل للمراجعة — لم يُعتمد الدفع بعد.', false);
        } else if (queued) {
          note('الوصل في قائمة الإرسال الموثوق — سيُعاد تلقائياً.', true);
        } else {
          note('الوصل كبير جداً للحفظ المؤقت — أعد رفعه عند عودة الاتصال.', true);
        }
      });
    };
    reader.onerror = () => note('تعذّر قراءة الملف.', true);
    reader.readAsDataURL(file);
  },

  lastRequest() {
    const requests = DB.get('paymentRequests');
    return requests.length ? requests[requests.length - 1] : null;
  },

  showDone(request) {
    const done = document.getElementById('pay-done');
    const paid = document.getElementById('btn-paid');
    const receiptBox = document.getElementById('pay-receipt-box');
    if (!done) return;

    done.hidden = !request;
    if (paid) paid.hidden = !!request;
    if (receiptBox) receiptBox.hidden = !request;
    if (!request) return;

    const text = document.getElementById('pay-done-text');
    if (text) {
      const plan = this.planLabel(request.plan || this.selectedPlan);
      const parts = [`سجّلنا طلبك باسم ${request.name}.`];
      parts.push(`الخطة: ${plan}.`);
      parts.push(`طريقة الدفع: ${this.methodLabel(request.method)}.`);
      if (request.amount) parts.push(`المبلغ: ${this.formatAmount(request.amount)} DA.`);
      if (request.reference) parts.push(`رقم العملية: ${request.reference}.`);
      parts.push('الحالة: قيد الانتظار — لم يُفعّل الاشتراك بعد.');
      parts.push('أرسل الوصل عبر واتساب؛ سيُفعّل الاشتراك بعد استلام المالك للوصل والتحقق منه.');
      text.textContent = parts.join(' ');
    }

    const wa = document.getElementById('pay-done-wa');
    const url = this.whatsappUrl(request);
    if (wa) {
      if (url) {
        wa.href = url;
        wa.hidden = false;
      } else {
        wa.hidden = true;
      }
    }

    if (!url) {
      const hint = document.getElementById('pay-done-text');
      if (hint) hint.textContent += ' احتفظ بالوصل وأرسله إلى الأستاذ عبر واتساب.';
    }
  },

  whatsappUrl(request) {
    const cfg = this.effective();
    const number = String(cfg.whatsapp || '').replace(/[^0-9]/g, '');
    if (!number) return '';

    const planKey = (request && request.plan) || this.selectedPlan;
    const plan = this.planInfo(planKey);
    const lines = [
      'السلام عليكم، أرسلت مبلغ اشتراك تطبيق «Daftari».',
      request && request.name ? `الاسم: ${request.name}` : '',
      request && request.phone ? `الهاتف: ${request.phone}` : '',
      `الخطة: ${plan.label}`,
      `طريقة الدفع: ${this.methodLabel((request && request.method) || this.selectedMethod)}`,
      request && request.amount ? `المبلغ: ${this.formatAmount(request.amount)} DA` : '',
      request && request.reference ? `رقم العملية: ${request.reference}` : '',
      'أرفقت وصل الدفع. سأنتظر التفعيل بعد الاستلام والتحقق.'
    ].filter(Boolean);

    return `https://wa.me/${number}?text=${encodeURIComponent(lines.join('\n'))}`;
  },

  // ------ إعدادات المالك (تُحفظ على هذا الجهاز) ------

  renderConfigForm() {
    const cfg = this.effective();
    const set = (id, value) => {
      const el = document.getElementById(id);
      if (el) el.value = value == null ? '' : value;
    };
    set('owner-pay-holder', cfg.holder);
    set('owner-pay-rip', cfg.rip);
    set('owner-pay-ccp', cfg.ccp);
    set('owner-pay-bank', cfg.bank);
    set('owner-pay-whatsapp', cfg.whatsapp);
    set('owner-pay-note', cfg.note);
    // The shipped 500/1500 values are placeholders, so the owner form starts
    // empty rather than presenting them as confirmed prices.
    set('owner-pay-price-tri', cfg.plans.trimester ? this.displayPrice('trimester', cfg.plans.trimester) : '');
    set('owner-pay-price-year', cfg.plans.year ? this.displayPrice('year', cfg.plans.year) : '');

    const status = document.getElementById('owner-pay-status');
    if (status) {
      const rail = !!(cfg.rip || cfg.ccp);
      const ready = rail && !!cfg.whatsapp;
      status.textContent = ready
        ? 'الدفع وواتساب مضبوطان'
        : (!rail
          ? 'لم يُضبط رقم الدفع بعد. أدخل RIP أو CCP ثم احفظ.'
          : 'أضف رقم واتساب حتى يتمكن العميل من إرسال الوصل.');
      status.classList.toggle('ok', ready);
    }
  },

  saveConfigFromForm() {
    const value = (id) => String(document.getElementById(id)?.value || '').trim();
    const price = (id) => {
      const raw = value(id).replace(',', '.').replace(/[^0-9.]/g, '');
      if (!raw) return null;
      const n = Number(raw);
      return Number.isFinite(n) && n >= 0 ? n : null;
    };

    const next = {
      holder: value('owner-pay-holder'),
      rip: value('owner-pay-rip').replace(/\s+/g, ''),
      ccp: value('owner-pay-ccp').replace(/\s+/g, ''),
      bank: value('owner-pay-bank'),
      whatsapp: value('owner-pay-whatsapp').replace(/[^0-9+]/g, ''),
      note: value('owner-pay-note'),
      plans: {
        trimester: { price: price('owner-pay-price-tri') },
        year: { price: price('owner-pay-price-year') }
      }
    };

    if (!next.rip && !next.ccp) {
      App.showToast('أدخل رقم RIP أو CCP أولاً', 'error');
      document.getElementById('owner-pay-rip')?.focus();
      return;
    }
    if (next.rip && next.rip.replace(/[^0-9]/g, '').length < 10) {
      App.showToast('رقم RIP يبدو غير مكتمل', 'error');
      document.getElementById('owner-pay-rip')?.focus();
      return;
    }

    try {
      localStorage.setItem(this.storeKey, JSON.stringify(next));
    } catch (e) {
      App.showToast('تعذّر حفظ إعدادات الدفع', 'error');
      return;
    }

    // Let the native demo/release wrapper offer the owner's WhatsApp number.
    try {
      if (window.AndroidBridge && window.AndroidBridge.setContact && next.whatsapp) {
        window.AndroidBridge.setContact(String(next.whatsapp));
      }
    } catch (e) { /* not in the APK */ }

    this.renderConfigForm();
    this.render();
    App.showToast('تم حفظ إعدادات الدفع', 'success');
  },

  clearConfig() {
    if (!window.confirm('سيُمسح RIP والأسعار المحفوظة على هذا الجهاز وتعود القيم الافتراضية. متابعة؟')) return;
    try { localStorage.removeItem(this.storeKey); } catch (e) { /* ignore */ }
    this.renderConfigForm();
    this.render();
    App.showToast('أُعيدت إعدادات الدفع الافتراضية', 'info');
  }
};
