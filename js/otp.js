// ============================================================
//  التحقق برسالة الهاتف (OTP) — واجهة مرتبطة بخادم التراخيص
//
//  العقد الموحّد (مطابق في العميل والخادم) :
//    إرسال  → POST /api/otp/request  { phone, purpose }
//    تحقق  → POST /api/otp/verify   { phone, purpose, code }
//
//  الردّ لا يحتوي أبداً على الرمز نفسه. يعتمد التسليم على ضبط
//  TEACHER_OTP_WEBHOOK على الخادم؛ إن لم يُضبط، يُبلّغ الخادم
//  بوضوح أنّه لم تُرسل أي رسالة، ولا يتظاهر بذلك.
//
//  لا تُرسل أي بيانات إلى الإنترنت ما دامت هذه الواجهة مخفيّة،
//  ولا يُستدعى أي شيء ما لم يكن عنوان الخادم مضبوطاً في الإعدادات.
// ============================================================
const OtpConfig = {
  // finalité liée au code : elle est envoyée et vérifiée des deux côtés.
  purpose: 'registration',
  // لعرض الواجهة، يجب ضبط عنوان الخادم في الإعدادات.
  enabled: true
};

// Visual icon helper with the original textContent behaviour as a fallback
// for isolated test harnesses that load otp.js without js/icons.js.
function otpSetUiText(el, value) {
  if (typeof setUiText === 'function') setUiText(el, value);
  else if (el) el.textContent = value == null ? '' : String(value);
}

const Otp = {
  _bound: false,
  _sending: false,
  _verifying: false,
  _statusMessage: '',

  serverReady() {
    return typeof LicenseClient !== 'undefined' && typeof LicenseClient.enabled === 'function'
      && LicenseClient.enabled();
  },

  isConfigured() {
    return !!(OtpConfig.enabled && this.serverReady());
  },

  bind() {
    if (this._bound) return;
    this._bound = true;
    document.getElementById('btn-otp-send')?.addEventListener('click', () => this.send());
    document.getElementById('btn-otp-verify')?.addEventListener('click', () => this.verify());
    document.getElementById('otp-code')?.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.verify();
      }
    });
  },

  render() {
    this.bind();
    const box = document.getElementById('otp-box');
    const hint = document.getElementById('otp-hint');
    const configured = this.isConfigured();
    if (box) box.hidden = !configured;
    if (hint) hint.hidden = configured;
    if (!configured) return;

    const profile = typeof ClientProfile !== 'undefined' ? ClientProfile.get() : {};
    const verified = !!(profile.phone && profile.otpVerified && profile.otpPhone === profile.phone);
    const status = document.getElementById('otp-status');
    // Un message de retour (succès/erreur) ne doit pas être écrasé par le
    // rendu déclenché juste après dans le bloc finally.
    if (status && !this._statusMessage) {
      otpSetUiText(status, verified ? '✓ رقم الهاتف مؤكد.' : 'أرسل الرمز إلى رقمك ثم أدخله هنا.');
      status.classList.toggle('ok', verified);
    }
    const send = document.getElementById('btn-otp-send');
    if (send) send.disabled = this._sending || verified;
  },

  setStatus(message, type) {
    this._statusMessage = message || '';
    const status = document.getElementById('otp-status');
    if (status) {
      otpSetUiText(status, message || '');
      status.classList.toggle('ok', type === 'success');
      status.classList.toggle('error', type === 'error');
    }
    if (message && type === 'error' && typeof App !== 'undefined') App.showToast(message, 'error');
  },

  async send() {
    if (!this.isConfigured()) return;
    if (typeof ClientProfile === 'undefined') return;
    const profile = ClientProfile.saveFromForm(false);
    if (!profile || !profile.phone) return;

    this._sending = true;
    this.setStatus('جارٍ إرسال الرمز…', '');
    try {
      const data = await LicenseClient.requestOtp(profile.phone, OtpConfig.purpose);
      // لم تُرسل أي رسالة فعلية : لا ندّعي العكس.
      if (data && data.delivered === false && data.channel === 'none') {
        throw new Error(data.error || 'لم تُرسل رسالة فعلية؛ لم يتم ضبط مزوّد SMS.');
      }
      ClientProfile.patch({
        otpSentAt: new Date().toISOString(),
        otpVerified: false,
        otpPhone: profile.phone
      });
      if (data && data.channel === 'dev') {
        this.setStatus('وضع التطوير: لا توجد رسالة SMS حقيقية.', 'success');
      } else {
        this.setStatus('أُرسل الرمز. تحقق من رسائلك ثم أدخله.', 'success');
      }
      document.getElementById('otp-code')?.focus();
    } catch (e) {
      this.setStatus(`تعذّر إرسال الرمز: ${e.message || e}`, 'error');
    } finally {
      this._sending = false;
      this.render();
    }
  },

  async verify() {
    if (!this.isConfigured()) return;
    if (typeof ClientProfile === 'undefined') return;
    const profile = ClientProfile.get();
    const code = String(document.getElementById('otp-code')?.value || '').replace(/[^0-9]/g, '');

    if (!profile.phone) {
      this.setStatus('اكتب رقم هاتفك أولاً.', 'error');
      return;
    }
    if (code.length < 4) {
      this.setStatus('أدخل رمز التحقق كاملاً.', 'error');
      document.getElementById('otp-code')?.focus();
      return;
    }

    this._verifying = true;
    this.setStatus('جارٍ التحقق…', '');
    try {
      const data = await LicenseClient.verifyOtp(profile.phone, code, OtpConfig.purpose);
      if (!data || (data.ok === false || data.verified === false)) {
        throw new Error((data && data.error) || 'الرمز غير صحيح');
      }
      ClientProfile.patch({
        otpVerified: true,
        otpPhone: profile.phone,
        otpVerifiedAt: new Date().toISOString(),
        // Server-issued, single-use credential for real account registration.
        // It is never a local authorization flag and is consumed server-side.
        verificationToken: data.verificationToken || ''
      });
      const input = document.getElementById('otp-code');
      if (input) input.value = '';
      this.setStatus('✓ رقم الهاتف مؤكد. يمكنك المتابعة إلى الدفع.', 'success');
      if (typeof App !== 'undefined') App.showToast('تم التحقق من رقم الهاتف', 'success');
    } catch (e) {
      this.setStatus(`تعذّر التحقق: ${e.message || e}`, 'error');
    } finally {
      this._verifying = false;
      this.render();
    }
  }
};
