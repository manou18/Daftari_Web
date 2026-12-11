// ============================================================
//  Client du serveur de licences — License server client
//
//  Chargé AVANT js/license.js. Quand une URL de serveur est
//  configurée dans les réglages, les codes ne sont plus calculés
//  dans le navigateur : le serveur les émet et signe l'abonnement
//  avec une clé privée qui ne quitte jamais le serveur.
//
//  L'app ne garde que la clé PUBLIQUE (en cache) : elle peut
//  vérifier une licence hors ligne, mais ne peut pas en fabriquer.
// ============================================================
const LicenseClient = {
  PUB_KEY: 'licensePublicKey',
  SESSION: 'licenseOwnerSession',
  // In-memory only. Never persisted: a page reload must not carry forward a
  // privileged state that the server has not validated again.
  _ownerAuthorized: false,

  configuredUrl() {
    let url = '';
    try { url = String((DB.getSettings() || {}).licenseServerUrl || '').trim(); } catch (e) { /* ignore */ }
    if (!url && typeof LicenseConfig !== 'undefined') {
      url = String(LicenseConfig.serverUrl || '').trim();
    }
    return url.replace(/\/+$/, '');
  },

  // R5.4 — aucun fallback silencieux vers un serveur en HTTP clair hors
  // boucle locale : les jetons et les codes OTP circuleraient en clair.
  // Seule la boucle locale peut rester en http (développement/tests).
  baseUrl() {
    const url = this.configuredUrl();
    if (!/^https?:\/\//i.test(url)) return '';
    try {
      const parsed = new URL(url);
      const host = String(parsed.hostname || '').toLowerCase();
      const loopback = host === 'localhost' || host === '::1' || host === '[::1]' ||
        /^127\./.test(host);
      if (parsed.protocol === 'http:' && !loopback) return '';
    } catch (e) {
      return '';
    }
    return url;
  },

  configIssue() {
    const url = this.configuredUrl();
    if (!url) return '';
    if (!/^https?:\/\//i.test(url)) return 'format';
    if (/^http:\/\//i.test(url) && !this.baseUrl()) return 'insecure';
    return '';
  },

  enabled() {
    return !!this.baseUrl();
  },

  // ---------- requêtes ----------

  async api(path, options = {}) {
    const url = this.baseUrl() + path;
    const headers = { 'Content-Type': 'application/json' };
    if (options.auth !== false) {
      let session = '';
      try { session = localStorage.getItem(this.SESSION) || ''; } catch (e) { /* ignore */ }
      if (session) headers.Authorization = 'Bearer ' + session;
    }
    const response = await fetch(url, {
      method: options.method || 'GET',
      credentials: 'include',
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
      cache: 'no-store'
    });
    let data = {};
    try { data = await response.json(); } catch (e) { /* ignore */ }
    if (!response.ok) throw new Error(data.error || ('HTTP ' + response.status));
    return data;
  },

  // ---------- clé publique + vérification ----------

  bytes(b64) {
    let text = String(b64 || '').replace(/-/g, '+').replace(/_/g, '/');
    while (text.length % 4) text += '=';
    let binary;
    try { binary = atob(text); } catch (e) { throw new Error('clé publique invalide'); }
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  },

  MAX_SEEN_KEY: 'licenseMaxSeenAt',

  _trackClock() {
    const now = Date.now();
    let maxSeen = now;
    try {
      const prev = Number(localStorage.getItem(this.MAX_SEEN_KEY) || 0);
      if (Number.isFinite(prev) && prev > maxSeen) maxSeen = prev;
      else localStorage.setItem(this.MAX_SEEN_KEY, String(now));
    } catch (e) { /* ignore */ }
    return maxSeen;
  },

  async publicKey() {
    if (typeof LicenseConfig !== 'undefined' && LicenseConfig.pinnedPublicKey) {
      return String(LicenseConfig.pinnedPublicKey).trim();
    }
    let cached = '';
    try { cached = localStorage.getItem(this.PUB_KEY) || ''; } catch (e) { /* ignore */ }
    try {
      const fresh = await this.api('/api/public-key', { auth: false });
      if (fresh.publicKey) {
        cached = fresh.publicKey;
        try { localStorage.setItem(this.PUB_KEY, cached); } catch (e) { /* ignore */ }
      }
    } catch (e) { /* hors ligne : on utilise la clé en cache */ }
    if (!cached) throw new Error('clé publique du serveur indisponible');
    return cached;
  },

  async verifyToken(token, expectedId) {
    if (!token || typeof crypto === 'undefined' || !crypto.subtle) return null;
    const parts = String(token).split('.');
    if (parts.length !== 2) return null;
    try {
      const key = await crypto.subtle.importKey(
        'spki', this.bytes(await this.publicKey()),
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
      const ok = await crypto.subtle.verify(
        'RSASSA-PKCS1-v1_5', key, this.bytes(parts[1]), new TextEncoder().encode(parts[0]));
      if (!ok) return null;
      const payload = JSON.parse(new TextDecoder().decode(this.bytes(parts[0])));
      const now = this._trackClock();
      if (!payload.exp || Date.parse(payload.exp) <= now) return null;
      if (payload.iat && Date.parse(payload.iat) > Date.now() + 300000) return null;
      if (payload.v === 2) {
        if (payload.iss && payload.iss !== 'daftari-production') return null;
        if (payload.aud && payload.aud !== 'daftari-android') return null;
      }
      if (expectedId && payload.id && String(payload.id) !== String(expectedId)) return null;
      return payload;
    } catch (e) {
      return null;
    }
  },

  // Vérifie la licence enregistrée (signature + expiration), puis demande
  // au serveur si elle a été révoquée. En cas de panne réseau, la signature
  // vérifiée localement reste valable : l'app marche toujours hors ligne.
  async bootstrap() {
    let lic = null;
    try { lic = JSON.parse(localStorage.getItem('license') || 'null'); } catch (e) { /* ignore */ }
    if (!lic) return { valid: false };
    if (lic.owner) {
      let session = '';
      try { session = localStorage.getItem(this.SESSION) || ''; } catch (e) { /* ignore */ }
      if (!session) return { valid: false };
      let state = null;
      try {
        state = await this.api('/api/owner/session-state', { method: 'GET' });
      } catch (e) {
        this._ownerAuthorized = false;
        // Network error only: do not unlock unverified forged local owner state
        // unless a cryptographically verified offline license token is also present.
        if (lic.token) {
          const payload = await this.verifyToken(lic.token);
          if (payload) return { valid: true, owner: true, offline: true, privileged: false, payload };
        }
        return { valid: false };
      }
      const ok = !!(state && state.authenticated &&
                    (state.role === 'owner' || state.role === 'pending_owner'));
      this._ownerAuthorized = ok;
      if (ok) return { valid: true, owner: true, privileged: true };
      this.clearSession();
      return { valid: false };
    }
    if (!lic.token) return { valid: false };
    const payload = await this.verifyToken(lic.token, lic.id || '');
    if (!payload) return { valid: false };
    try {
      const status = await this.api(
        '/api/licenses/status?id=' + encodeURIComponent(payload.id), { auth: false });
      if (status.revoked || status.active === false) return { valid: false, revoked: true };
    } catch (e) { /* hors ligne : on accepte le token signé */ }
    return { valid: true, payload };
  },

  async checkRevocation() {
    let lic = null;
    try { lic = JSON.parse(localStorage.getItem('license') || 'null'); } catch (e) { /* ignore */ }
    if (!lic || !lic.token) return false;
    const payload = await this.verifyToken(lic.token);
    if (!payload) return true;
    try {
      const status = await this.api(
        '/api/licenses/status?id=' + encodeURIComponent(payload.id), { auth: false });
      return !!(status.revoked || status.active === false);
    } catch (e) {
      return false;
    }
  },

  // ---------- actions client ----------

  async activate(id, code) {
    const result = await this.api('/api/licenses/activate', {
      method: 'POST', auth: false, body: { id, code }
    });
    const payload = await this.verifyToken(result.token);
    if (!payload) throw new Error('signature de licence invalide');
    return { token: result.token, license: result.license, payload };
  },

  async sendPaymentRequest(data) {
    return this.api('/api/clients/register', { method: 'POST', auth: false, body: data });
  },
  // Option A — APK hors Play : demande sans compte. Le jeton rend la demande
  // lisible par cette installation uniquement ; il n'accorde aucun privilège.
  async signupPayment(data) {
    return this.api('/api/public/signup', { method: 'POST', auth: false, body: data });
  },

  async signupReceipt(requestId, token, filename, dataBase64, clientId) {
    return this.api('/api/public/signup/' + encodeURIComponent(requestId) + '/receipt', {
      method: 'POST', auth: false,
      body: { token, filename, dataBase64, clientId }
    });
  },

  async signupStatus(requestId, token) {
    return this.api('/api/public/signup/' + encodeURIComponent(requestId) +
      '?token=' + encodeURIComponent(token), { method: 'GET', auth: false });
  },

  // OTP — contrat canonique partagé avec le serveur :
  //   request : { phone, purpose }        -> { ok, delivered, channel, ttl, purpose }
  //   verify  : { phone, purpose, code }  -> { ok, verified, phone (masqué), purpose }
  // Le code n'est jamais renvoyé par le serveur, ni affiché par le client.
  // Le premier argument accepte aussi un objet {phone, purpose} pour les
  // appelants historiques qui passaient uniquement un identifiant.
  _otpArgs(phone, purpose) {
    const object = phone && typeof phone === 'object' ? phone : null;
    return {
      phone: String((object && (object.phone || object.id)) || phone || ''),
      purpose: String((object && object.purpose) || purpose || 'registration')
    };
  },

  async requestOtp(phone, purpose) {
    const args = this._otpArgs(phone, purpose);
    return this.api('/api/otp/request', {
      method: 'POST', auth: false,
      body: { phone: args.phone, purpose: args.purpose }
    });
  },

  async verifyOtp(phone, code, purpose) {
    const args = this._otpArgs(phone, purpose);
    return this.api('/api/otp/verify', {
      method: 'POST', auth: false,
      body: { phone: args.phone, purpose: args.purpose, code: String(code || '') }
    });
  },

  // ---------- actions propriétaire ----------

  // A server round trip is the ONLY way to obtain privileged Owner state.
  // The result lives in memory for this page load and is never persisted.
  async validateOwnerSession() {
    let state = null;
    try {
      state = await this.api('/api/owner/session-state', { method: 'GET' });
    } catch (e) {
      this._ownerAuthorized = false;
      return false;
    }
    const ok = !!(state && state.authenticated &&
                  (state.role === 'owner' || state.role === 'pending_owner'));
    this._ownerAuthorized = ok;
    return ok;
  },

  ownerAuthorized() {
    return this._ownerAuthorized === true;
  },

  async ownerLogin(id, pass) {
    const result = await this.api('/api/owner/login', {
      method: 'POST', auth: false, body: { id, pass }
    });
    // Production returns no bearer token at all: the HttpOnly cookie is the
    // only credential and the cross-origin app cannot use it. Never write an
    // undefined/local-forged value into storage. Dev keeps the legacy token
    // (explicitly marked) so local test clients continue to work.
    if (typeof result.token === 'string' && result.token && result.legacyToken === true) {
      try { localStorage.setItem(this.SESSION, result.token); } catch (e) { /* ignore */ }
    } else {
      try { localStorage.removeItem(this.SESSION); } catch (e) { /* ignore */ }
      this._ownerAuthorized = false;
    }
    return result;
  },

  ownerCall(path, body = {}, method = 'POST') {
    if (!this.ownerAuthorized()) {
      return Promise.reject(new Error('Owner session is not server-validated in this page.'));
    }
    return this.api(path, { method, body });
  },

  clearSession() {
    try { localStorage.removeItem(this.SESSION); } catch (e) { /* ignore */ }
    this._ownerAuthorized = false;
  }
};
