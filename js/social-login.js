// ============================================================
//  Social sign-in (Google + Telegram) — client side.
//
//  Server contract: see server/social_auth.py.
//  Buttons are shown only for providers the server reports as enabled.
//
//  Google:   Android app  -> window.AndroidBridge.googleSignIn(clientId) must call
//                            window.__androidGoogle.onToken(idToken) / .onError(code)
//            Web / PWA    -> Google Identity Services (One Tap)
//  Telegram: opens a t.me deep link, then polls the server until the user
//            presses Start in the bot.
//  New identity -> the user supplies a phone number (and the password when
//            that phone already has an account) so subscriptions stay linked.
// ============================================================
const SocialLogin = {
  providers: { google: false, telegram: false, googleClientId: '' },
  busy: false,
  pollTimer: null,
  sheet: null,

  TXT: {
    google: 'Google', telegram: 'Telegram',
    waitTitle: 'تأكيد عبر Telegram',
    waitBody: 'اضغط «Start» في المحادثة التي فُتحت، ثم ارجع إلى التطبيق. سيكتمل الدخول تلقائياً.',
    cancel: 'إلغاء',
    completeTitle: 'أكمل بياناتك',
    completeBody: 'نحتاج رقم هاتفك لربط اشتراكك. إن كان لرقمك حساب سابق فأدخل كلمة مروره لتأكيد الملكية.',
    phone: 'رقم الهاتف', first: 'الاسم', last: 'اللقب',
    password: 'كلمة المرور (إن كان لرقمك حساب)', submit: 'متابعة',
    expired: 'انتهت المهلة، أعد المحاولة.',
    googleFail: 'تعذّر تسجيل الدخول عبر Google.',
    needPhone: 'رقم الهاتف مطلوب.',
    noCredential: 'لا يوجد حساب Google على هذا الجهاز أو لم يُضبط التطبيق لـ Google.'
  },

  start() {
    if (this._started) return;
    this._started = true;
    document.addEventListener('click', event => {
      const btn = event.target && event.target.closest ? event.target.closest('[data-social]') : null;
      if (!btn) return;
      const kind = btn.getAttribute('data-social');
      if (kind === 'google') this.google();
      else if (kind === 'telegram') this.telegram();
    });
    window.addEventListener('online', () => this.loadProviders());
    this.loadProviders();
  },

  async loadProviders() {
    try {
      if (typeof TeacherApi === 'undefined' || !TeacherApi.enabled() || !TeacherApi.online()) return this.render();
      const r = await TeacherApi.providers();
      this.providers = {
        google: !!(r.google && r.googleClientId), telegram: !!r.telegram,
        googleClientId: String(r.googleClientId || '')
      };
    } catch (e) { this.providers = { google: false, telegram: false, googleClientId: '' }; }
    this.render();
  },

  render() {
    document.querySelectorAll('[data-social-box]').forEach(box => {
      const g = box.querySelector('[data-social="google"]');
      const t = box.querySelector('[data-social="telegram"]');
      if (g) g.hidden = !this.providers.google;
      if (t) t.hidden = !this.providers.telegram;
      box.hidden = !(this.providers.google || this.providers.telegram);
    });
  },

  toast(message, tone) {
    if (typeof TeacherIntegration !== 'undefined') TeacherIntegration.toast(message, tone || 'error');
  },

  fail(err) {
    const code = err && err.code;
    const msg = String(err && err.message || '');
    if (msg === 'cancelled') return;                                  // user closed the Google sheet
    if (msg === 'no_credential') return this.toast(this.TXT.noCredential);
    if (msg === 'google_failed' || msg === 'google_unavailable' || msg === 'unsupported') return this.toast(this.TXT.googleFail);
    if (code === 'expired') return this.toast(this.TXT.expired);
    if (typeof TeacherIntegration !== 'undefined') return this.toast(TeacherIntegration.friendly(err));
    this.toast(String(err && err.message || err));
  },

  // ---------------------------------------------------------- shared result
  async handle(result) {
    if (result && result.needPhone) return this.askPhone(result);
    if (result && result.token) {
      this.closeSheet();
      return TeacherIntegration.finishLogin(result);
    }
    this.toast(this.TXT.googleFail);
  },

  // ----------------------------------------------------------------- Google
  loadGsi() {
    if (window.google && window.google.accounts && window.google.accounts.id) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error('google_unreachable'));
      document.head.appendChild(s);
    });
  },

  googleToken() {
    return new Promise((resolve, reject) => {
      const bridge = window.AndroidBridge;
      if (bridge && typeof bridge.googleSignIn === 'function') {
        window.__androidGoogle = {
          onToken: token => resolve(String(token || '')),
          onError: code => reject(new Error(String(code || 'google_failed')))
        };
        bridge.googleSignIn(this.providers.googleClientId);
        return;
      }
      this.loadGsi().then(() => {
        window.google.accounts.id.initialize({
          client_id: this.providers.googleClientId,
          callback: r => (r && r.credential ? resolve(r.credential) : reject(new Error('google_failed')))
        });
        window.google.accounts.id.prompt(n => {
          if ((n.isNotDisplayed && n.isNotDisplayed()) || (n.isSkippedMoment && n.isSkippedMoment())) {
            reject(new Error('google_unavailable'));
          }
        });
      }).catch(reject);
    });
  },

  async google() {
    if (this.busy) return;
    this.busy = true;
    try {
      const idToken = await this.googleToken();
      if (!idToken) throw new Error('google_failed');
      await this.handle(await TeacherApi.googleLogin(idToken));
    } catch (err) { this.fail(err); } finally { this.busy = false; }
  },

  // --------------------------------------------------------------- Telegram
  openLink(url) {
    const a = document.createElement('a');
    a.href = url; a.target = '_blank'; a.rel = 'noopener';
    document.body.appendChild(a); a.click(); a.remove();
  },

  async telegram() {
    if (this.busy) return;
    this.busy = true;
    try {
      const st = await TeacherApi.telegramStart();
      this.showWaiting();
      this.openLink(st.url);
      const deadline = Date.now() + (Number(st.expiresIn) || 600) * 1000;
      const result = await this.poll(st.nonce, deadline);
      if (result) await this.handle(result);
    } catch (err) { this.closeSheet(); this.fail(err); } finally { this.busy = false; }
  },

  poll(nonce, deadline) {
    return new Promise((resolve, reject) => {
      const tick = async () => {
        if (!this.sheet) return resolve(null);                      // cancelled
        if (Date.now() > deadline) return reject(Object.assign(new Error(this.TXT.expired), { code: 'expired' }));
        try {
          const r = await TeacherApi.telegramPoll(nonce);
          if (r && r.pending) { this.pollTimer = setTimeout(tick, 2000); return; }
          resolve(r);
        } catch (err) { reject(err); }
      };
      tick();
    });
  },

  // ------------------------------------------------------------------ sheets
  el(tag, attrs, kids) {
    const n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(k => { if (k === 'text') n.textContent = attrs[k]; else n.setAttribute(k, attrs[k]); });
    (kids || []).forEach(c => n.appendChild(c));
    return n;
  },

  openSheet(panel) {
    this.closeSheet();
    const wrap = this.el('div', { class: 'social-sheet', role: 'dialog', 'aria-modal': 'true' }, [panel]);
    document.body.appendChild(wrap);
    this.sheet = wrap;
  },

  closeSheet() {
    clearTimeout(this.pollTimer);
    if (this.sheet) { this.sheet.remove(); this.sheet = null; }
  },

  showWaiting() {
    const cancel = this.el('button', { type: 'button', class: 'btn btn-block social-cancel', text: this.TXT.cancel });
    cancel.addEventListener('click', () => this.closeSheet());
    this.openSheet(this.el('div', { class: 'social-panel' }, [
      this.el('h2', { text: this.TXT.waitTitle }),
      this.el('p', { text: this.TXT.waitBody }),
      cancel
    ]));
  },

  askPhone(result) {
    const parts = String(result.suggestedName || '').trim().split(/\s+/);
    const field = (id, ph, val, extra) => this.el('input', Object.assign(
      { id, type: 'text', class: 'form-input', placeholder: ph, value: val || '', autocomplete: 'off' }, extra || {}));
    const phone = field('social-phone', this.TXT.phone, '', { type: 'tel', inputmode: 'tel', dir: 'ltr', autocomplete: 'tel' });
    const first = field('social-first', this.TXT.first, parts[0] || '');
    const last = field('social-last', this.TXT.last, parts.slice(1).join(' '));
    const pass = field('social-pass', this.TXT.password, '', { type: 'password', dir: 'ltr', autocomplete: 'current-password' });
    const msg = this.el('p', { class: 'social-msg', role: 'alert' });
    const submit = this.el('button', { type: 'button', class: 'btn btn-primary btn-block', text: this.TXT.submit });
    const cancel = this.el('button', { type: 'button', class: 'btn btn-block social-cancel', text: this.TXT.cancel });
    cancel.addEventListener('click', () => this.closeSheet());
    submit.addEventListener('click', async () => {
      msg.textContent = '';
      if (!phone.value.trim()) { msg.textContent = this.TXT.needPhone; return; }
      submit.disabled = true;
      try {
        const r = await TeacherApi.socialComplete({
          linkToken: result.linkToken, phone: phone.value.trim(),
          firstName: first.value.trim(), lastName: last.value.trim(), password: pass.value
        });
        await this.handle(r);
      } catch (err) { msg.textContent = String(err && err.message || err); } finally { submit.disabled = false; }
    });
    this.openSheet(this.el('div', { class: 'social-panel' }, [
      this.el('h2', { text: this.TXT.completeTitle }),
      this.el('p', { text: this.TXT.completeBody }),
      phone, first, last, pass, msg, submit, cancel
    ]));
  }
};

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => SocialLogin.start());
else SocialLogin.start();
