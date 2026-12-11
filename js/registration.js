// ============================================================
//  تسجيل المشترك — الاسم، اللقب، الهاتف، الخطة
//
//  البيانات تُحفظ محلياً في localStorage تحت المفتاح clientProfile
//  (كائن واحد، وليس مصفوفة) وتُستعمل في:
//    • شاشة الدفع (تعبئة تلقائية)
//    • شاشة التفعيل (معرّف المشترك = رقم الهاتف)
//    • إصدار رمز التفعيل لدى المالك
// ============================================================
const ClientProfile = {
  KEY: 'clientProfile',

  get() {
    try {
      const data = JSON.parse(localStorage.getItem(this.KEY) || 'null');
      return data && typeof data === 'object' ? data : {};
    } catch (e) {
      return {};
    }
  },

  save(profile) {
    try {
      localStorage.setItem(this.KEY, JSON.stringify(profile || {}));
      return profile || {};
    } catch (e) {
      return profile || {};
    }
  },

  patch(updates) {
    return this.save({ ...this.get(), ...(updates || {}) });
  },

  fullName(profile) {
    const p = profile || this.get();
    return [p.firstName, p.lastName].filter(Boolean).join(' ').trim();
  },

  normalizePhone(value) {
    const digits = String(value || '')
      .replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x0660))
      .replace(/[\u06F0-\u06F9]/g, d => String(d.charCodeAt(0) - 0x06F0))
      .replace(/[^0-9]/g, '');
    return digits;
  },

  planKey() {
    const plan = this.get().plan;
    const plans = (typeof PaymentConfig !== 'undefined' && PaymentConfig.plans) || {};
    if (plan && plans[plan]) return plan;
    return (typeof PaymentConfig !== 'undefined' && PaymentConfig.defaultPlan) || 'year';
  },

  init() {
    this.bind();
    this.populatePlans();
    this.render();
    if (typeof Otp !== 'undefined') Otp.render();
  },

  bind() {
    if (this._bound) return;
    this._bound = true;

    document.getElementById('btn-register-continue')?.addEventListener('click', () => {
      this.continueToPayment();
    });

    ['reg-first', 'reg-last', 'reg-phone'].forEach(id => {
      document.getElementById(id)?.addEventListener('keydown', e => {
        if (e.key === 'Enter') {
          e.preventDefault();
          this.continueToPayment();
        }
      });
    });

    document.getElementById('reg-plan')?.addEventListener('change', (e) => {
      const plan = e.target.value;
      this.patch({ plan });
      if (typeof Payment !== 'undefined') Payment.selectedPlan = plan;
    });
  },

  populatePlans() {
    const select = document.getElementById('reg-plan');
    if (!select) return;
    // L'édition Play n'embarque ni Payment ni PaymentConfig : repli sans référence
    // non définie. Le sélecteur n'existe de toute façon pas dans cette édition.
    const cfg = typeof Payment !== 'undefined'
      ? Payment.effective()
      : (typeof PaymentConfig !== 'undefined' ? PaymentConfig : { plans: {} });
    const plans = cfg.plans || {};
    const order = Object.keys(plans);
    select.innerHTML = order.map(key => {
      const plan = plans[key];
      // The shipped 500/1500 values are placeholders: use the same gate as the
      // payment screen so the registration select never quotes them as prices.
      const amount = typeof Payment !== 'undefined' && Payment.displayPrice
        ? Payment.displayPrice(key, plan)
        : (plan.price !== null && plan.price !== undefined && plan.price !== '' && !isNaN(plan.price)
          ? plan.price : null);
      const label = amount ? `${plan.label || plan.short || key} — ${amount} DA` : (plan.label || plan.short || key);
      return `<option value="${this.esc(key)}">${this.esc(label)}</option>`;
    }).join('');
    select.value = this.planKey();
  },

  render() {
    const profile = this.get();
    this.populatePlans();
    const set = (id, value) => {
      const el = document.getElementById(id);
      if (el && el.value !== value) el.value = value || '';
    };
    set('reg-first', profile.firstName);
    set('reg-last', profile.lastName);
    set('reg-phone', profile.phone);
    const plan = document.getElementById('reg-plan');
    if (plan) plan.value = this.planKey();

    // The phone is the subscriber ID, so prefill the activation field too.
    const licenseId = document.getElementById('license-id');
    if (licenseId && !licenseId.value && profile.phone) licenseId.value = profile.phone;

    this.renderProfileHint();
    if (typeof Otp !== 'undefined') Otp.render();
  },

  renderProfileHint() {
    const box = document.getElementById('reg-profile-hint');
    if (!box) return;
    const profile = this.get();
    const name = this.fullName(profile);
    if (name && profile.phone) {
      box.textContent = `مسجّل حالياً: ${name} — ${profile.phone}`;
      box.hidden = false;
    } else {
      box.textContent = '';
      box.hidden = true;
    }
  },

  readForm() {
    const value = (id) => String(document.getElementById(id)?.value || '').trim();
    return {
      firstName: value('reg-first').slice(0, 40),
      lastName: value('reg-last').slice(0, 40),
      phone: this.normalizePhone(value('reg-phone')),
      plan: document.getElementById('reg-plan')?.value || this.planKey()
    };
  },

  // Returns the saved profile, or null after showing the first error.
  saveFromForm(quiet) {
    const data = this.readForm();
    const error = (message, id) => {
      if (!quiet && typeof App !== 'undefined') {
        App.showToast(message, 'error');
        document.getElementById(id)?.focus();
      }
      return null;
    };

    if (data.firstName.length < 2) return error('اكتب الاسم', 'reg-first');
    if (data.lastName.length < 2) return error('اكتب اللقب', 'reg-last');
    if (data.phone.length < 8 || data.phone.length > 15) {
      // Le champ visible est celui de l'activation ; reg-phone est replié.
      return error('اكتب رقم هاتفك في الخانة الأولى', 'license-id');
    }

    const previous = this.get();
    const phoneChanged = previous.phone && previous.phone !== data.phone;
    const next = {
      ...previous,
      ...data,
      updatedAt: new Date().toISOString()
    };
    if (phoneChanged) {
      next.otpVerified = false;
      next.otpPhone = '';
      next.otpVerifiedAt = '';
      next.verificationToken = '';
    }
    this.save(next);
    this.renderProfileHint();

    if (typeof Payment !== 'undefined') {
      Payment.selectedPlan = next.plan;
    }
    return next;
  },

  continueToPayment() {
    // Garde-fou : l'édition Play n'a aucun parcours de paiement, même si un
    // ancien appel restait câblé quelque part.
    if (typeof TEACHER_EDITION !== 'undefined' && TEACHER_EDITION === 'play') return;
    const profile = this.saveFromForm(false);
    if (!profile) return;

    if (typeof Otp !== 'undefined' && Otp.isConfigured()) {
      const verified = !!(profile.otpVerified && profile.otpPhone === profile.phone);
      if (!verified) {
        App.showToast('أكّد رقم هاتفك برمز الرسالة أولاً', 'error');
        document.getElementById('otp-code')?.focus();
        return;
      }
    }

    const licenseId = document.getElementById('license-id');
    if (licenseId) licenseId.value = profile.phone;

    App.navigate('screen-payment');
    if (typeof Payment !== 'undefined') {
      Payment.selectedPlan = profile.plan;
      Payment.render();
    }
    App.showToast('تم حفظ بياناتك — اختر خطة الاشتراك وأتمّ الدفع', 'success');
  },

  esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
};
