// ============================================================
//  Phase 28 — teacher API client.
//
//  Uses exactly the same server URL policy as LicenseClient (HTTPS required
//  off loopback). It caches the teacher Bearer credential only as a transport
//  credential: it is NOT a role flag and never grants Owner functionality.
//  No cookies, no CSRF token, no owner:true shortcut, no fabricated success.
// ============================================================

class TeacherApiError extends Error {
  constructor(message, status = 0, code = '', retryable = false) {
    super(String(message || 'Request failed.'));
    this.name = 'TeacherApiError';
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }
}

const TeacherApi = {
  SESSION: 'teacherSession',        // Bearer credential cache, never authorization proof
  DEVICE: 'teacherDeviceId',        // stable local device identity
  PENDING: 'teacherApiPending',     // non-secret in-flight marker (diagnostics only)

  configuredUrl() {
    if (typeof LicenseClient !== 'undefined' && LicenseClient.configuredUrl) {
      return LicenseClient.configuredUrl();
    }
    try {
      const url = String((DB.getSettings() || {}).licenseServerUrl || '').trim();
      return url.replace(/\/+$/, '');
    } catch (e) { return ''; }
  },

  baseUrl() {
    if (typeof LicenseClient !== 'undefined' && LicenseClient.baseUrl) return LicenseClient.baseUrl();
    const url = this.configuredUrl();
    if (!/^https?:\/\//i.test(url)) return '';
    try {
      const parsed = new URL(url);
      const host = String(parsed.hostname || '').toLowerCase();
      const loopback = host === 'localhost' || host === '::1' || host === '[::1]' || /^127\./.test(host);
      return parsed.protocol === 'http:' && !loopback ? '' : url.replace(/\/+$/, '');
    } catch (e) { return ''; }
  },

  enabled() { return !!this.baseUrl(); },

  online() {
    try { return navigator.onLine !== false; } catch (e) { return true; }
  },

  token(value) {
    try {
      if (value === undefined) return String(localStorage.getItem(this.SESSION) || '');
      if (value) localStorage.setItem(this.SESSION, String(value));
      else localStorage.removeItem(this.SESSION);
    } catch (e) { /* storage disabled */ }
    return '';
  },

  clearSession() { this.token(''); },

  deviceId() {
    let id = '';
    try { id = String(localStorage.getItem(this.DEVICE) || ''); } catch (e) { /* ignore */ }
    if (!id) {
      try {
        id = (typeof crypto !== 'undefined' && crypto.randomUUID)
          ? crypto.randomUUID()
          : 'dev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
      } catch (e) {
        id = 'dev-' + Date.now().toString(36);
      }
      try { localStorage.setItem(this.DEVICE, id); } catch (e) { /* ignore */ }
    }
    return id;
  },

  async request(path, options = {}) {
    const base = this.baseUrl();
    if (!base) throw new TeacherApiError('not_configured', 0, 'not_configured', false);
    if (!this.online()) throw new TeacherApiError('offline', 0, 'offline', true);

    const headers = { 'Content-Type': 'application/json', 'Accept': 'application/json' };
    const token = this.token();
    if (options.auth !== false && token) headers.Authorization = 'Bearer ' + token;
    Object.assign(headers, options.headers || {});

    let response;
    try {
      response = await fetch(base + path, {
        method: options.method || 'GET',
        credentials: 'include', // pre-auth CSRF cookie is HttpOnly and SameSite=Strict
        headers,
        body: options.body ? JSON.stringify(options.body) : undefined,
        cache: 'no-store'
      });
    } catch (e) {
      throw new TeacherApiError('Network unavailable.', 0, 'network', true);
    }

    let data = {};
    try { data = await response.json(); } catch (e) { /* non-JSON error body */ }
    if (!response.ok) {
      throw new TeacherApiError(
        String(data.message || data.error || ('HTTP ' + response.status)),
        response.status,
        String(data.error || 'http_error'),
        response.status === 429 || response.status === 503 || response.status >= 500
      );
    }
    return data || {};
  },

  // One bounded retry for transient failures. No infinite loop, no silent drop.
  async requestWithRetry(path, options = {}) {
    try {
      return await this.request(path, options);
    } catch (err) {
      if (!(err instanceof TeacherApiError) || !err.retryable) throw err;
      await new Promise(resolve => setTimeout(resolve, 600));
      return this.request(path, options);
    }
  },

  query(params) {
    const pairs = Object.keys(params || {})
      .filter(key => params[key] !== undefined && params[key] !== null && params[key] !== '')
      .map(key => encodeURIComponent(key) + '=' + encodeURIComponent(params[key]));
    return pairs.length ? '?' + pairs.join('&') : '';
  },

  // ---- account ----
  register(body) {
    return this.requestWithRetry('/api/teachers/register', {
      method: 'POST', auth: false,
      body: { ...body, deviceId: body.deviceId || this.deviceId() }
    });
  },

  login(body) {
    return this.requestWithRetry('/api/teachers/login', {
      method: 'POST', auth: false,
      body: { ...body, deviceId: body.deviceId || this.deviceId() }
    });
  },

  // ---- social sign-in (Google / Telegram) ----
  providers() { return this.request('/api/auth/providers', { auth: false }); },
  googleLogin(idToken) {
    return this.request('/api/auth/google', { method: 'POST', auth: false, body: { idToken, deviceId: this.deviceId() } });
  },
  telegramStart() {
    return this.request('/api/auth/telegram/start', { method: 'POST', auth: false, body: { deviceId: this.deviceId() } });
  },
  telegramPoll(nonce) {
    return this.request('/api/auth/telegram/poll', { method: 'POST', auth: false, body: { nonce, deviceId: this.deviceId() } });
  },
  socialComplete(body) {
    return this.request('/api/auth/social/complete', { method: 'POST', auth: false, body: { ...body, deviceId: this.deviceId() } });
  },

  logout() { return this.request('/api/teachers/logout', { method: 'POST' }); },
  me() { return this.request('/api/teachers/me'); },
  profile() { return this.request('/api/teachers/profile'); },
  subscription() { return this.request('/api/teachers/subscription'); },
  stats() { return this.request('/api/teacher/stats'); },
  notifications() { return this.request('/api/teachers/notifications'); },
  markNotification(id) {
    return this.request('/api/teachers/notifications/' + encodeURIComponent(id) + '/read', { method: 'POST' });
  },
  devices() { return this.request('/api/teachers/devices'); },
  removeDevice(id) {
    return this.request('/api/teachers/devices/' + encodeURIComponent(id), { method: 'DELETE' });
  },
  registerDevice(id) {
    return this.request('/api/teachers/devices/register', {
      method: 'POST', body: { deviceId: String(id || this.deviceId()) }
    });
  },
  replaceDevice(oldId, newId) {
    return this.request('/api/teachers/devices/replace', {
      method: 'POST', body: { oldDeviceId: String(oldId), newDeviceId: String(newId || this.deviceId()) }
    });
  },
  // Anonymous account recovery needs a server-issued CSRF token. The cookie is
  // HttpOnly and never readable by JavaScript; the header token is fetched
  // fresh for the mutation and kept only in memory.
  async anonymousRequest(path, body) {
    const handshake = await this.request('/api/csrf-token', { method: 'GET', auth: false });
    const csrfToken = String(handshake.csrfToken || '');
    if (!csrfToken) throw new TeacherApiError('CSRF token unavailable.', 0, 'csrf_unavailable', false);
    return this.request(path, {
      method: 'POST', auth: false, body,
      headers: { 'X-Anon-Csrf': csrfToken }
    });
  },
  requestRecovery(phone) {
    return this.anonymousRequest('/api/teachers/recovery/request', { phone });
  },
  confirmRecovery(body) {
    return this.anonymousRequest('/api/teachers/recovery/confirm', body);
  },
  // Récupération par question secrète — SANS SMS.
  recoverySecret(body) {
    return this.anonymousRequest('/api/teachers/recovery/secret', body);
  },
  recoveryQuestion(phone) {
    const base = this.baseUrl();
    return fetch(base + '/api/teachers/recovery/secret-question' + this.query({ phone }), {
      method: 'GET', credentials: 'include', headers: { 'Accept': 'application/json' }, cache: 'no-store'
    }).then(r => r.ok ? r.json() : { ok: false, question: '', hasSecret: false }).catch(() => ({ ok: false, question: '', hasSecret: false }));
  },
  accountRequest(body) {
    return this.request('/api/teachers/account-requests', { method: 'POST', body });
  },
  uploadPhoto(filename, dataBase64) {
    return this.request('/api/teachers/profile/photo', {
      method: 'POST', body: { filename, dataBase64 }
    });
  },
  photo() { return this.request('/api/teachers/profile/photo'); },

  // ---- subscription / payments ----
  activate(id, code) {
    return this.request('/api/licenses/activate', { method: 'POST', auth: false, body: { id, code } });
  },
  claimLicenseToken() {
    return this.request('/api/licenses/claim', { method: 'POST', body: {} });
  },
  paymentMine() { return this.request('/api/payments/requests/mine'); },
  paymentRequest(body) {
    return this.request('/api/payments/requests', { method: 'POST', body });
  },
  paymentReceipt(id, filename, dataBase64, clientId) {
    return this.request('/api/payments/requests/' + encodeURIComponent(id) + '/receipt', {
      method: 'POST', body: { filename, dataBase64, clientId: clientId || '' }
    });
  },
  paymentResubmit(id, reference) {
    return this.request('/api/payments/requests/' + encodeURIComponent(id) + '/resubmit', {
      method: 'POST', body: { reference }
    });
  },

  // ---- sync ----
  syncPull(since) {
    return this.request('/api/teacher/sync/pull' + this.query({ since }));
  },
  syncPush(operations) {
    return this.request('/api/teacher/sync/push', { method: 'POST', body: { operations } });
  },

  // ---- notes ----
  notes() { return this.request('/api/teachers/notes'); },
  saveNote(body) { return this.request('/api/teachers/notes', { method: 'POST', body }); }
};
