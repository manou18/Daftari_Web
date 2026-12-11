// ============================================================
//  Phase 28 — bilingual strings for the teacher integration UI.
//
//  Arabic RTL is the existing teacher app default. The new account/sync
//  surfaces also support English LTR. Legacy screens keep their shipped
//  Arabic copy; only integration strings are switched here, so changing the
//  language can never silently alter AI consent or privacy wording.
// ============================================================
const TeacherI18n = {
  KEY: 'teacherLanguage',

  STRINGS: {
    ar: {
      account: 'الحساب والمزامنة',
      online: 'متصل',
      offline: 'غير متصل',
      pending: 'بانتظار المزامنة',
      lastSync: 'آخر مزامنة',
      never: 'لم تتم بعد',
      syncNow: 'مزامنة الآن',
      notConfigured: 'لم يُضبط عنوان الخادم — البيانات تبقى محلية.',
      offlineNotice: 'غير متصل — التغييرات محفوظة محلياً وموضوعة في قائمة الانتظار، ولم تصل إلى الخادم بعد.',
      queuedNotice: 'عناصر في الانتظار',
      errors: 'أخطاء تحتاج مراجعة',
      signIn: 'تسجيل الدخول',
      createAccount: 'إنشاء حساب',
      phone: 'رقم الهاتف',
      password: 'كلمة المرور',
      fullName: 'الاسم الكامل',
      recovery: 'استعادة الحساب',
      requestRecovery: 'طلب مساعدة الاستعادة',
      recoveryCode: 'رمز الاستعادة',
      newPassword: 'كلمة المرور الجديدة',
      confirmRecovery: 'تأكيد الاستعادة',
      noSms: 'لم تُرسل أي رسالة SMS — يجب على المالك مراجعة الطلب.',
      codeSent: 'تم إرسال رمز عبر القناة المُعدّة.',
      subscription: 'الاشتراك',
      active: 'فعّال',
      expired: 'منتهٍ',
      suspended: 'موقوف',
      pendingStatus: 'قيد الانتظار',
      expiresAt: 'ينتهي في',
      daysLeft: 'الأيام المتبقية',
      earlyRenewal: 'تجديد مبكر متاح',
      readOnly: 'الاشتراك غير فعّال — القراءة فقط.',
      devices: 'الأجهزة',
      remove: 'إزالة',
      replace: 'استبدال',
      deviceLimit: 'جهازان كحد أقصى',
      notifications: 'الإشعارات',
      markRead: 'تعليم كمقروء',
      empty: 'لا توجد بيانات',
      notificationsOff: 'الإشعارات معطّلة من الإعدادات.',
      profile: 'الملف الشخصي',
      photo: 'صورة الملف الشخصي',
      uploadPhoto: 'رفع الصورة',
      changeName: 'طلب تغيير الاسم',
      logout: 'تسجيل الخروج',
      payments: 'طلبات الاشتراك',
      rejectionReason: 'سبب الرفض',
      resubmit: 'إعادة الإرسال',
      savedLocally: 'حُفظ محلياً — لم يُرسل إلى الخادم.',
      sent: 'أرسل الخادم تأكيداً.',
      securityNotice: 'لا تُخزّن كلمة المرور أو رموز التحقق هنا.',
      notSynced: 'غير متزامن',
      correctOrRemove: 'صحّح العنصر أو احذفه؛ النسخة المحلية محفوظة.'
    },
    en: {
      account: 'Account & sync',
      online: 'Online',
      offline: 'Offline',
      pending: 'Pending sync',
      lastSync: 'Last sync',
      never: 'Never',
      syncNow: 'Sync now',
      notConfigured: 'No server URL configured — data stays on this device.',
      offlineNotice: 'Offline — changes are saved locally and queued; they have not reached the server.',
      queuedNotice: 'queued item(s)',
      errors: 'issues need review',
      signIn: 'Sign in',
      createAccount: 'Create account',
      phone: 'Phone number',
      password: 'Password',
      fullName: 'Full name',
      recovery: 'Account recovery',
      requestRecovery: 'Request assisted recovery',
      recoveryCode: 'Recovery code',
      newPassword: 'New password',
      confirmRecovery: 'Confirm recovery',
      noSms: 'No SMS was sent — the Owner must review the request.',
      codeSent: 'A code was sent through the configured channel.',
      subscription: 'Subscription',
      active: 'Active',
      expired: 'Expired',
      suspended: 'Suspended',
      pendingStatus: 'Pending',
      expiresAt: 'Expires',
      daysLeft: 'Days left',
      earlyRenewal: 'Early renewal available',
      readOnly: 'Subscription inactive — read only.',
      devices: 'Devices',
      remove: 'Remove',
      replace: 'Replace',
      deviceLimit: 'Two devices maximum',
      notifications: 'Notifications',
      markRead: 'Mark as read',
      empty: 'No data',
      notificationsOff: 'Notifications are disabled in settings.',
      profile: 'Profile',
      photo: 'Profile photo',
      uploadPhoto: 'Upload photo',
      changeName: 'Request name change',
      logout: 'Sign out',
      payments: 'Payments',
      rejectionReason: 'Rejection reason',
      resubmit: 'Resubmit',
      savedLocally: 'Saved locally — not sent to the server.',
      sent: 'The server confirmed receipt.',
      securityNotice: 'Passwords and verification codes are never stored here.',
      notSynced: 'Not synced',
      correctOrRemove: 'Correct or remove the item; the local copy is preserved.'
    },
    fr: {
      account: 'Compte et synchronisation',
      online: 'En ligne',
      offline: 'Hors ligne',
      pending: 'En attente de synchronisation',
      lastSync: 'Dernière synchronisation',
      never: 'Jamais',
      syncNow: 'Synchroniser maintenant',
      notConfigured: 'Aucune URL de serveur configurée — les données restent sur cet appareil.',
      offlineNotice: 'Hors ligne — les modifications sont enregistrées localement et mises en attente ; elles n’ont pas atteint le serveur.',
      queuedNotice: 'élément(s) en attente',
      errors: 'problèmes à examiner',
      signIn: 'Se connecter',
      createAccount: 'Créer un compte',
      phone: 'Numéro de téléphone',
      password: 'Mot de passe',
      fullName: 'Nom complet',
      recovery: 'Récupération du compte',
      requestRecovery: 'Demander une aide à la récupération',
      recoveryCode: 'Code de récupération',
      newPassword: 'Nouveau mot de passe',
      confirmRecovery: 'Confirmer la récupération',
      noSms: 'Aucun SMS n’a été envoyé — le propriétaire doit examiner la demande.',
      codeSent: 'Un code a été envoyé via le canal configuré.',
      subscription: 'Abonnement',
      active: 'Actif',
      expired: 'Expiré',
      suspended: 'Suspendu',
      pendingStatus: 'En attente',
      expiresAt: 'Expire le',
      daysLeft: 'Jours restants',
      earlyRenewal: 'Renouvellement anticipé disponible',
      readOnly: 'Abonnement inactif — lecture seule.',
      devices: 'Appareils',
      remove: 'Retirer',
      replace: 'Remplacer',
      deviceLimit: 'Deux appareils maximum',
      notifications: 'Notifications',
      markRead: 'Marquer comme lu',
      empty: 'Aucune donnée',
      notificationsOff: 'Notifications désactivées dans les réglages.',
      profile: 'Profil',
      photo: 'Photo de profil',
      uploadPhoto: 'Téléverser la photo',
      changeName: 'Demander un changement de nom',
      logout: 'Se déconnecter',
      payments: 'Paiements',
      rejectionReason: 'Motif du refus',
      resubmit: 'Renvoyer',
      savedLocally: 'Enregistré localement — non envoyé au serveur.',
      sent: 'Le serveur a confirmé la réception.',
      securityNotice: 'Les mots de passe et codes de vérification ne sont jamais conservés ici.',
      notSynced: 'Non synchronisé',
      correctOrRemove: 'Corrigez ou supprimez l’élément ; la copie locale est conservée.'
    }
  },

  lang() {
    try {
      const value = localStorage.getItem(this.KEY);
      return value === 'en' || value === 'fr' ? value : 'ar';
    } catch (e) { return 'ar'; }
  },

  set(lang) {
    const value = lang === 'en' || lang === 'fr' ? lang : 'ar';
    try { localStorage.setItem(this.KEY, value); } catch (e) { /* storage disabled */ }
    try {
      document.documentElement.lang = value;
      document.documentElement.dir = value === 'ar' ? 'rtl' : 'ltr';
    } catch (e) { /* non-DOM harness */ }
    return value;
  },

  apply() {
    return this.set(this.lang());
  },

  t(key) {
    const lang = this.lang();
    return (this.STRINGS[lang] && this.STRINGS[lang][key]) || this.STRINGS.ar[key] || String(key);
  },

  // Every generated value goes through this before it reaches innerHTML.
  esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
};
