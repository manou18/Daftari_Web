function navigateTo(screenId) {
  App.navigate(screenId);
}

// إظهار / إخفاء كلمة المرور — أيقونة عين داخل الحقل بدل زر نصي كامل.
const PASSWORD_EYE_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7z"/><circle cx="12" cy="12" r="3"/></svg>';
const PASSWORD_EYE_OFF_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.94 10.94 0 0 1 12 19c-7 0-11-7-11-7a21.3 21.3 0 0 1 5.06-6.06M9.9 4.24A10.4 10.4 0 0 1 12 4c7 0 11 7 11 7a21.3 21.3 0 0 1-2.61 3.63M14.12 14.12a3 3 0 1 1-4.24-4.24"/><path d="M1 1l22 22"/></svg>';
function togglePassword(inputId, btn) {
  const el = document.getElementById(inputId);
  if (!el) return;
  const show = el.type === 'password';
  el.type = show ? 'text' : 'password';
  if (btn) {
    btn.setAttribute('aria-pressed', show ? 'true' : 'false');
    btn.setAttribute('aria-label', show ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور');
    btn.innerHTML = show ? PASSWORD_EYE_OFF_ICON : PASSWORD_EYE_ICON;
  }
}

// Visual icon helper with the original textContent behaviour as a fallback
// for isolated test harnesses that load app.js without js/icons.js.
function appSetUiText(el, value) {
  if (typeof setUiText === 'function') setUiText(el, value);
  else if (el) el.textContent = value == null ? '' : String(value);
}

const App = {
  currentScreen: 'home',
  currentClassId: null,
  tempGrades: [],
  voiceEdits: {},
  voiceUnmatched: [],
  voiceNoteEdits: {},
  // A name heard without its marks yet: kept until the next phrase brings the
  // numbers, then the student is matched (or created) and the marks land there.
  voicePendingName: '',
  voiceNewStudentIds: [],
  // Where the next spoken number lands. row = index in the class roster,
  // col = index in voiceSequence (المراقبة المستمرة … الملاحظة).
  voiceCursor: { row: 0, col: 0 },
  // Row mode fills المراقبة ← الفرض ← اختبار for one student.
  // Column mode fills only the chosen column, student after student.
  voiceMode: (() => {
    try { return localStorage.getItem('voiceEntryMode') === 'column' ? 'column' : 'row'; }
    catch (e) { return 'row'; }
  })(),
  voiceColumn: 0,
  lastMatchedStudentId: null,
  attendanceData: {},
  timerInterval: null,
  scanText: '',
  scanImageData: null,
  scanOcrData: null,
  scanEdits: {},
  scanUnmatched: [],
  scanNoteEdits: {},
  scanUncertain: {},
  scanNameEdits: {},
  scanRowReviews: {},
  scanDeferredClasses: [],
  scanReview: null,
  scanPages: [],
  scanActivePageIndex: -1,
  scanTargetClassId: '',
  scanOcrImageW: 0,
  scanOcrImageH: 0,
  lastScanFlashId: null,
  cameraStream: null,

  async init() {
    // Wait for the durable IndexedDB mirror + additive migration before any
    // screen renders, so restored attendance cannot be overwritten by seeds.
    if (DB.ready) await DB.ready;
    DB.initSampleData();
    this.applyTheme();
    this.setDate();
    this.setGreeting();
    if (typeof ClientProfile !== 'undefined') ClientProfile.init();
    this.setupEventListeners();
    this.setupVoice();
    if (typeof License !== 'undefined') {
      // The license gate decides between the lock screen and the app, and
      // starts Payment only after the client is inside.
      License.init();
    } else {
      this.navigate('home');
      if (typeof Payment !== 'undefined') Payment.init();
    }
    // Phase 28 integration is additive: it binds real account/sync controls
    // but never changes the license gate or the offline-first local data path.
    if (typeof TeacherIntegration !== 'undefined') TeacherIntegration.start();
    this.registerSW();
  },

  registerSW() {
    if (!('serviceWorker' in navigator)) return;
    if (location.protocol === 'file:' || window.AndroidBridge) return;   // the Android app ships its files

    navigator.serviceWorker.register('sw.js?v=9').then(reg => {
      reg.update();
    }).catch(() => {});

    // When an updated service worker takes control, reload once so the new
    // files are used immediately (no more stale screens).
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloading) return;
      reloading = true;
      location.reload();
    });
  },

  setDate() {
    const el = document.getElementById('current-date');
    if (el) el.textContent = this.getArabicDate();
  },

  setGreeting() {
    const el = document.querySelector('.greeting-text');
    const settings = DB.getSettings();
    const name = settings.teacherName || 'استاذ';
    if (el) appSetUiText(el, this.getGreetingText(name));
  },

  getArabicDate() {
    const now = new Date();
    const days = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
    const months = ['جانفي', 'فيفري', 'مارس', 'أفريل', 'ماي', 'جوان', 'جويلية', 'أوت', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
    return `${days[now.getDay()]} ${now.getDate()} ${months[now.getMonth()]} ${now.getFullYear()}`;
  },

  getGreetingText(name) {
    const h = new Date().getHours();
    if (h >= 5 && h < 12) return `صباح الخير، ${name}! ☀️`;
    if (h >= 12 && h < 17) return `مساء النور، ${name}! 🌤️`;
    if (h >= 17 && h < 21) return `مساء الخير، ${name}! 🌅`;
    return `مساء الخير، ${name}! 🌙`;
  },

  navigate(screenId, opts) {
    const cleanId = screenId.replace('screen-', '');

    // L'édition Play n'embarque aucun écran de paiement : toute tentative d'y
    // accéder est redirigée vers le verrouillage, même si l'app est déverrouillée.
    if (cleanId === 'payment' && typeof TEACHER_EDITION !== 'undefined' && TEACHER_EDITION === 'play') {
      return this.navigate('screen-lock', opts);
    }

    // A locked device can only reach the lock screen, the registration screen,
    // the payment page (APK edition only), the settings (to set the server
    // address) and the owner login. Everything else bounces back to the lock.
    if (typeof License !== 'undefined' && License.isLocked() &&
        cleanId !== 'lock' && cleanId !== 'register' && cleanId !== 'recover' && cleanId !== 'payment' &&
        cleanId !== 'owner' && cleanId !== 'settings') {
      return this.navigate('screen-lock', opts);
    }

    if (this.currentScreen === 'scan' && cleanId !== 'scan') { this.cancelScanRun(); this.closeCamera(); }
    document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
    document.querySelectorAll('.nav-item').forEach(b => b.classList.remove('active'));

    const target = document.getElementById(`screen-${cleanId}`);
    if (target) target.classList.add('active');

    const navBtn = document.querySelector(`.nav-item[data-screen="screen-${cleanId}"]`);
    if (navBtn) navBtn.classList.add('active');

    const bottomNav = document.getElementById('bottom-nav');
    if (bottomNav) bottomNav.style.display = cleanId === 'home' ? '' : 'none';
    document.body.classList.toggle('hide-bottom-nav', cleanId !== 'home');

    const prevScreen = this.currentScreen;
    this.currentScreen = cleanId;
    if ((!opts || !opts.fromPop) && prevScreen && prevScreen !== cleanId &&
        typeof history !== 'undefined' && history.pushState) {
      try { history.pushState({ screen: cleanId }, '', '#' + cleanId); } catch (e) {}
    }
    if (!this._popstateBound && typeof window !== 'undefined' && window.addEventListener) {
      this._popstateBound = true;
      window.addEventListener('popstate', (ev) => {
        const dest = ev.state && ev.state.screen ? ev.state.screen : 'home';
        if (this.currentScreen !== dest) this.navigate('screen-' + dest, { fromPop: true });
      });
    }

    const renderers = {
      home: () => this.renderHome(),
      grades: () => this.renderGrades(),
      scan: () => this.renderScan(),
      timetable: () => this.renderTimetable(),
      meetings: () => this.renderMeetings(),
      notes: () => this.renderNotes(),
      attendance: () => this.renderAttendance(),
      statistics: () => this.renderStatistics(),
      tools: () => this.renderTools(),
      payment: () => { if (typeof Payment !== 'undefined') Payment.render(); },
      lock: () => License.renderLock(),
      owner: () => License.renderOwner(),
      settings: () => this.renderSettings()
    };

    if (renderers[cleanId]) renderers[cleanId]();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  },

  setupEventListeners() {
    // One phone field on the lock screen: the activation field also fills the
    // collapsed registration form, so the same number is never asked twice.
    document.getElementById('license-id')?.addEventListener('input', (e) => {
      const reg = document.getElementById('reg-phone');
      if (reg) reg.value = e.target.value;
    });

    document.getElementById('btn-add-class-inline')?.addEventListener('click', () => this.showAddClassModal());
    document.getElementById('btn-class-students')?.addEventListener('click', () => this.showClassStudents());
    document.getElementById('btn-add-meeting')?.addEventListener('click', () => this.showAddMeetingModal());
    document.getElementById('btn-add-note')?.addEventListener('click', () => this.showAddNoteModal());
    document.getElementById('btn-add-student-grade')?.addEventListener('click', () => {
      if (this.currentClassId) this.showAddStudentModal(this.currentClassId);
      else this.showToast('اختر القسم أولاً', 'error');
    });
    document.getElementById('btn-save-settings')?.addEventListener('click', () => this.saveSettings());
    document.getElementById('btn-edit-timetable')?.addEventListener('click', () => this.showAddTimetableModal());
    document.getElementById('btn-clear-timetable')?.addEventListener('click', () => this.clearTimetable());
    document.getElementById('btn-timetable-camera')?.addEventListener('click', () => this.pickTimetablePhoto('timetable-camera-input'));
    document.getElementById('btn-timetable-gallery')?.addEventListener('click', () => this.pickTimetablePhoto('timetable-gallery-input'));
    document.getElementById('timetable-camera-input')?.addEventListener('change', (e) => this.handleTimetablePhotoInput(e));
    document.getElementById('timetable-gallery-input')?.addEventListener('change', (e) => this.handleTimetablePhotoInput(e));
    document.getElementById('btn-save-attendance')?.addEventListener('click', () => this.saveAttendance());
    document.getElementById('btn-attendance-history')?.addEventListener('click', () => this.showAttendanceHistory());
    document.getElementById('btn-voice-note')?.addEventListener('click', () => this.showQuickNote());
    document.getElementById('btn-export-backup')?.addEventListener('click', () => this.exportBackup());
    document.getElementById('btn-import-backup')?.addEventListener('click', () => document.getElementById('backup-file-input')?.click());
    document.getElementById('backup-file-input')?.addEventListener('change', (e) => {
      this.importBackup(e.target.files && e.target.files[0]);
      e.target.value = '';
    });
    document.getElementById('setting-dark-mode')?.addEventListener('change', (e) => this.toggleTheme(e.target.checked));

    document.getElementById('btn-fill-official-template')?.addEventListener('click', () => this.openOfficialTemplatePicker('grades'));
    document.getElementById('official-template-input')?.addEventListener('change', (e) => this.handleOfficialTemplateFile(e));

    // Camera-first scan flow
    document.getElementById('btn-scan-start-camera')?.addEventListener('click', () => this.startScanCamera());
    document.getElementById('btn-scan-pick-gallery')?.addEventListener('click', () => this.pickScanImage());
    document.getElementById('btn-scan-add-page')?.addEventListener('click', () => this.startScanCamera({ appendPage: true }));
    document.getElementById('btn-scan-retake-page')?.addEventListener('click', () => this.retakeScanPage());
    document.getElementById('btn-scan-add-row')?.addEventListener('click', () => this.addScanManualRow());
    document.getElementById('btn-shutter')?.addEventListener('click', () => this.capturePhoto());
    document.getElementById('btn-camera-flip')?.addEventListener('click', () => this.switchCamera());
    document.getElementById('scan-file-input')?.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (file) this.handleScanFile(file, { appendPage: this._scanNextPickAppends });
      e.target.value = '';
      this._scanNextPickAppends = false;
    });
    document.getElementById('scan-result-class-name')?.addEventListener('input', (e) => {
      this._scanResultClassNameTouched = true;
      this.scanTargetClassName = String(e.target.value || '');
    });
    document.getElementById('scan-sheet-table')?.addEventListener('input', (e) => this.onSheetInput(e, 'scan'));
    document.getElementById('scan-sheet-table')?.addEventListener('change', (e) => this.onSheetChange(e, 'scan'));
    document.getElementById('scan-sheet-table')?.addEventListener('click', (e) => this.onScanSheetClick(e));
    document.getElementById('btn-save-scan-grades')?.addEventListener('click', () => this.saveScanToClassbook());
    document.getElementById('btn-scan-fill-workbook')?.addEventListener('click', () => this.openScanWorkbookFill());

    document.getElementById('grades-class-select')?.addEventListener('change', (e) => {
      this.currentClassId = e.target.value;
      this.renderGradesTable();
      this.updateGradesClassActions();
    });
    document.getElementById('btn-class-fill-excel')?.addEventListener('click', () => this.startClassWorkbookFill());
    document.getElementById('btn-class-rescan')?.addEventListener('click', () => {
      const id = this.currentClassId || document.getElementById('grades-class-select')?.value || '';
      if (!id) { this.showToast('اختر القسم أولاً', 'error'); return; }
      this.openScanScreen({ classId: id });
    });

    document.getElementById('attendance-class-select')?.addEventListener('change', () => {
      this.populateAttendanceSubjects();
      this.renderAttendanceList();
    });
    document.getElementById('attendance-subject-select')?.addEventListener('change', () => this.renderAttendanceList());
    document.getElementById('attendance-date')?.addEventListener('change', () => this.renderAttendanceList());

    ['stat-year-select', 'stat-class-select', 'stat-subject-select', 'stat-period-select'].forEach(id => {
      document.getElementById(id)?.addEventListener('change', () => this.renderStatistics());
    });
    document.querySelectorAll('.stats-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('.stats-tab').forEach(t => t.classList.remove('active'));
        tab.classList.add('active');
        this.statTab = tab.dataset.statTab || 'overview';
        this.renderStatistics();
      });
    });

    document.getElementById('modal-overlay')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) this.hideModal();
    });

    document.querySelectorAll('.tool-card').forEach(card => {
      card.addEventListener('click', () => this.handleToolClick(card.dataset.tool));
    });
  },

  setupVoice() {
    document.getElementById('mic-btn')?.addEventListener('click', () => this.toggleVoice());
    document.getElementById('btn-save-grades')?.addEventListener('click', () => this.saveVoiceGrades());
    document.getElementById('btn-re-record')?.addEventListener('click', () => this.rerecordVoice());
    document.getElementById('btn-voice-skip')?.addEventListener('click', () => this.skipVoiceCell());
    document.getElementById('voice-mode-toggle')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-mode]');
      if (btn) this.setVoiceMode(btn.dataset.mode, { toast: true });
    });
    document.getElementById('voice-column')?.addEventListener('change', (e) => {
      const col = Number(e.target.value);
      if (!Number.isInteger(col) || col < 0 || col >= this.sheetTypes.length) return;
      this.voiceColumn = col;
      if (this.voiceMode === 'column') {
        this.voiceCursor = { ...this.voiceCursor, col };
      }
      this.refreshVoiceCursor(true);
    });

    document.getElementById('voice-class')?.addEventListener('change', () => {
      this.voiceEdits = {};
      this.voiceUnmatched = [];
      this.voiceNoteEdits = {};
      this.voicePendingName = '';
      this.voiceNewStudentIds = [];
      this.resetVoiceCursor();
      this.renderVoiceTable();
      this.refreshVoiceCursor(false);
    });

    // Tapping a column header puts the cursor back on that column (to redo a
    // mark in the current student's row).
    document.querySelector('#voice-sheet-table thead')?.addEventListener('click', (e) => {
      const th = e.target.closest('th[data-type]');
      if (!th) return;
      const col = this.sheetTypes.indexOf(th.dataset.type);
      if (col < 0) return;
      const roster = this.voiceRoster();
      const row = Math.min(this.voiceCursor.row, Math.max(roster.length - 1, 0));
      // A name heard but not yet given marks must not hijack a manual tap.
      this.voicePendingName = '';
      if (this.voiceMode === 'column') {
        this.voiceColumn = col;
        const select = document.getElementById('voice-column');
        if (select) select.value = String(col);
      }
      this.voiceCursor = { row, col };
      this.refreshVoiceCursor(false);
    });

    // Tapping a box says "continue from here". (click as well as focusin:
    // phone taps must move the cursor even when the browser defers focus.)
    document.getElementById('voice-sheet-table')?.addEventListener('click', (e) => {
      this.setVoiceCursorFromInput(e.target);
    });
    document.getElementById('voice-sheet-table')?.addEventListener('focusin', (e) => {
      this.setVoiceCursorFromInput(e.target);
    });

    // Manual edits inside the mini sheet keep the in-memory state in sync.
    document.getElementById('voice-sheet-table')?.addEventListener('input', (e) => this.onSheetInput(e, 'voice'));

    if (typeof VoiceGrading !== 'undefined') {
      VoiceGrading.onInterim = (text) => {
        const el = document.getElementById('voice-transcript');
        if (el) el.textContent = text || '';
      };
      VoiceGrading.onResult = (transcript) => {
        const el = document.getElementById('voice-transcript');
        if (el) el.textContent = transcript;
      };
      // Every finished phrase is consumed once, in order: one spoken number
      // fills one box and moves to the next box by itself.
      VoiceGrading.onChunk = (chunk) => this.processVoiceChunk(chunk);
      VoiceGrading.onStart = () => {
        document.getElementById('mic-btn')?.classList.add('recording');
        this.refreshVoiceCursor(true);
        const transcript = document.getElementById('voice-transcript');
        if (transcript) transcript.textContent = '';
      };
      VoiceGrading.onEnd = () => {
        document.getElementById('mic-btn')?.classList.remove('recording');
        this.updateVoiceStatus();
      };
      VoiceGrading.onError = (err) => {
        console.warn('[voice] error:', err);
        this.showVoiceError(err);
      };
    }

    this.populateVoiceSelectors();
    this.populateVoiceColumns();
    this.applyVoiceModeUi();
  },

  populateVoiceColumns() {
    const select = document.getElementById('voice-column');
    if (!select) return;
    select.innerHTML = this.sheetTypes.map((type, index) => {
      return `<option value="${index}">${this.typeLabel(type)}</option>`;
    }).join('');
    select.value = String(Math.min(this.voiceColumn, Math.max(this.sheetTypes.length - 1, 0)));
  },

  applyVoiceModeUi() {
    const column = this.voiceMode === 'column';
    document.querySelectorAll('.voice-mode-btn[data-mode]').forEach(btn => {
      const active = btn.dataset.mode === this.voiceMode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    const select = document.getElementById('voice-column');
    if (select) {
      select.hidden = !column;
      select.value = String(this.voiceColumn);
    }
  },

  setVoiceMode(mode, options = {}) {
    const next = mode === 'column' ? 'column' : 'row';
    this.voiceMode = next;
    try { localStorage.setItem('voiceEntryMode', next); } catch (e) { /* ignore */ }
    if (next === 'column') {
      this.voiceCursor = { ...this.voiceCursor, col: this.voiceColumn };
    }
    this.applyVoiceModeUi();
    this.refreshVoiceCursor(true);
    if (options.toast) {
      App.showToast(next === 'column'
        ? `وضع العمود: ${this.typeLabel(this.sheetTypes[this.voiceColumn])}`
        : 'وضع الصف الكامل', 'success');
    }
  },

  populateVoiceSelectors() {
    const classSelect = document.getElementById('voice-class');
    const classes = DB.get('classes') || [];

    if (classSelect) {
      classSelect.innerHTML = '<option value="">اختر القسم</option>' +
        classes.map(c => `<option value="${this.escapeHtml(c.id)}">${this.escapeHtml(c.name)}</option>`).join('');

      const preferred = this.currentClassId || (classes[0] ? String(classes[0].id) : '');
      if (preferred) classSelect.value = preferred;
    }
  },

  // عمود المراقبة … الملاحظة، بالترتيب الذي يمشي عليه المايك.
  get voiceSequence() {
    return [...this.sheetTypes, 'الملاحظة'];
  },

  voiceRoster() {
    const classId = document.getElementById('voice-class')?.value || this.currentClassId;
    return classId ? DB.getStudentsByClass(classId) : [];
  },

  resetVoiceCursor() {
    this.voiceCursor = {
      row: 0,
      col: this.voiceMode === 'column' ? this.voiceColumn : 0
    };
  },

  // Short sentence used by the status line and the chip under the board.
  voiceHint() {
    const roster = this.voiceRoster();
    const pending = this.voicePendingName
      ? ` · بانتظار نقاط: ${this.voicePendingName}`
      : '';
    if (roster.length === 0) return 'لا يوجد تلاميذ في هذا القسم';
    const { row, col } = this.voiceCursor;
    if (row >= roster.length) return 'سُجّل كل التلاميذ — احفظ النقاط';
    const where = this.typeLabel(this.voiceSequence[col] || 'الملاحظة');
    const mode = this.voiceMode === 'column' ? ' · عمود واحد' : '';
    return `التلميذ ${row + 1} · ${this.studentName(roster[row])} ← ${where}${mode}${pending}`;
  },

  // Header ring + sheet title always show where the next number lands.
  markVoiceTarget() {
    const type = this.voiceMode === 'column'
      ? this.sheetTypes[this.voiceColumn]
      : this.sheetTypes[this.voiceCursor.col];
    document.querySelectorAll('#voice-sheet-table th[data-type]').forEach(th => {
      th.classList.toggle('active', !!type && th.dataset.type === type);
    });
    const title = document.getElementById('voice-sheet-title');
    if (title) {
      const roster = this.voiceRoster();
      const student = roster[this.voiceCursor.row];
      const target = this.voiceMode === 'column'
        ? `عمود ${this.typeLabel(this.sheetTypes[this.voiceColumn]) || '—'}`
        : this.typeLabel(this.voiceSequence[this.voiceCursor.col] || 'الملاحظة');
      title.textContent = student
        ? `كشف النقاط · التلميذ ${this.voiceCursor.row + 1} — ${target}`
        : 'كشف النقاط';
    }
  },

  updateVoiceStatus() {
    const status = document.getElementById('voice-status');
    if (!status) return;
    const listening = typeof VoiceGrading !== 'undefined' && VoiceGrading.isRecording;
    appSetUiText(status, listening
      ? `🎤 جاري الاستماع… ${this.voiceHint()}`
      : `اضغط على المايك وقل الاسم ثم النقاط · ${this.voiceHint()}`);
  },

  updateVoiceResults() {
    const container = document.getElementById('voice-results');
    if (!container) return;
    const count = Object.values(this.voiceEdits).reduce((total, row) => {
      return total + Object.values(row || {}).filter(v => v !== '' && v != null).length;
    }, 0);
    const newCount = this.voiceNewStudentIds.length;
    const added = newCount === 1
      ? ' · أُضيف تلميذ'
      : newCount === 2
        ? ' · أُضيف تلميذان'
        : newCount > 2 ? ` · أُضيف ${newCount} تلاميذ` : '';

    if (count > 0) {
      container.innerHTML = `<span class="vm-chip">سُجّلت ${count} نقطة${this.escapeHtml(added)} · ${this.escapeHtml(this.voiceHint())}</span>`;
    } else if (this.voicePendingName) {
      container.innerHTML = `<span class="vm-chip vm-chip-muted">سمعت الاسم «${this.escapeHtml(this.voicePendingName)}» — قل نقاطه</span>`;
    } else {
      const example = this.voiceMode === 'column'
        ? `قل الأرقام بالتتابع لعمود «${this.typeLabel(this.sheetTypes[this.voiceColumn])}» — أو قل اسم التلميذ ثم رقمه`
        : 'قل اسم التلميذ ثم نقاطه — مثال: أحمد بن علي 15 16 14 12';
      container.innerHTML = `<span class="vm-chip vm-chip-muted">${this.escapeHtml(example)}</span>`;
    }
  },

  // Ring the box the mic is aimed at and bring it into view.
  refreshVoiceCursor(scroll) {
    document.querySelectorAll('#voice-sheet-table .vs-cursor').forEach(el => el.classList.remove('vs-cursor'));
    const { row, col } = this.voiceCursor;
    const student = this.voiceRoster()[row];
    let target = null;

    if (student) {
      const tr = document.querySelector(`#voice-sheet-table tbody tr[data-student="${student.id}"]`);
      if (tr) {
        target = col < this.sheetTypes.length
          ? tr.querySelector(`.vs-input[data-type="${this.sheetTypes[col]}"]`)
          : tr.querySelector('.vs-note-input');
        if (target) target.classList.add('vs-cursor');
      }
    }

    this.markVoiceTarget();
    this.updateVoiceStatus();
    this.updateVoiceResults();
    if (scroll && target) target.scrollIntoView({ block: 'nearest', inline: 'center' });
  },

  // Clicking a box says "the next spoken number goes here".
  setVoiceCursorFromInput(target) {
    const input = target?.closest?.('.vs-input, .vs-note-input');
    if (!input) return;
    const studentId = input.closest('tr')?.dataset.student;
    if (!studentId) return;

    const row = this.voiceRoster().findIndex(s => String(s.id) === String(studentId));
    if (row === -1) return;

    const col = input.classList.contains('vs-note-input')
      ? this.sheetTypes.length
      : this.sheetTypes.indexOf(input.dataset.type);
    if (col < 0) return;

    // Tapping a box means "the next numbers go here" — drop any name still
    // waiting for its marks so it cannot move the cursor behind the tap.
    this.voicePendingName = '';
    if (this.voiceMode === 'column' && col < this.sheetTypes.length) {
      this.voiceColumn = col;
      const select = document.getElementById('voice-column');
      if (select) select.value = String(col);
    }
    this.voiceCursor = { row, col };
    this.refreshVoiceCursor(false);
  },

  // One spoken number → one box, then the cursor moves on by itself.
  // Row mode: same student, next column; from الملاحظة → next student.
  // Column mode: stay on the chosen column and move down to the next student.
  writeVoiceNumber(value) {
    const roster = this.voiceRoster();
    if (roster.length === 0) return;

    let { row, col } = this.voiceCursor;

    if (this.voiceMode === 'column') {
      col = Math.min(this.voiceColumn, this.sheetTypes.length - 1);
      if (row >= roster.length) {
        this.voiceCursor = { row: roster.length, col };
        return;
      }
    } else {
      while (col >= this.sheetTypes.length) {
        row++;
        col = 0;
      }
      if (row >= roster.length) {
        this.voiceCursor = { row: roster.length, col: 0 };
        return;
      }
    }

    const student = roster[row];
    const type = this.sheetTypes[col];
    const grade = Math.max(0, Math.min(20, Number(value)));
    if (isNaN(grade)) return;

    if (!this.voiceEdits[student.id]) this.voiceEdits[student.id] = {};
    this.voiceEdits[student.id][type] = grade;
    this.lastMatchedStudentId = student.id;

    if (this.voiceMode === 'column') {
      this.voiceCursor = { row: row + 1, col };
    } else {
      this.voiceCursor = { row, col: col + 1 };
    }
  },

  // One finished phrase can carry a name, a name + its marks, or just marks.
  // "أحمد بن علي 15 16 14 12" → that student gets the four marks in order.
  // A name alone is kept until the numbers arrive, so a pause does not lose it.
  processVoiceChunk(chunk) {
    if (typeof VoiceGrading === 'undefined') return;
    const parsed = VoiceGrading.parseUtterance(chunk);
    if (!parsed.groups.length && !parsed.pendingName) return;

    parsed.groups.forEach(group => {
      const spoken = group.name
        ? this.mergeVoiceName(this.voicePendingName, group.name)
        : this.voicePendingName;
      if (group.name || this.voicePendingName) this.voicePendingName = '';

      if (spoken) {
        const student = this.resolveVoiceStudent(spoken);
        if (student) {
          const row = this.voiceRoster().findIndex(s => String(s.id) === String(student.id));
          const col = this.voiceMode === 'column' ? this.voiceColumn : 0;
          this.voiceCursor = { row: row >= 0 ? row : 0, col };
          this.lastMatchedStudentId = student.id;
        }
      }

      group.numbers.forEach(n => this.writeVoiceNumber(n));
    });

    if (parsed.pendingName) {
      this.voicePendingName = this.mergeVoiceName(this.voicePendingName, parsed.pendingName);
    }

    this.renderVoiceTable();
    this.refreshVoiceCursor(true);
  },

  // "أحمد" then "بن علي" is one name split by the recognizer; "أحمد" then
  // "سارة" is two students. Connectors and name prefixes are the giveaway.
  mergeVoiceName(pending, name) {
    const next = String(name || '').trim();
    if (!next) return pending || '';
    if (!pending) return next;

    const joints = ['بن', 'بنت', 'ابن', 'ابنه', 'ولد', 'عبد', 'ابو', 'بو', 'ام'];
    const first = VoiceGrading.normalizeWord(next.split(/\s+/)[0]);
    const last = VoiceGrading.normalizeWord(pending.split(/\s+/).pop());

    if (joints.includes(first) || joints.includes(last)) {
      return `${pending} ${next}`.replace(/\s+/g, ' ').trim();
    }
    return next;
  },

  cleanSpokenName(name) {
    const words = String(name || '')
      .replace(/[.,؟!؛:،…«»"'()\[\]{}–—_]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .split(' ')
      .filter(Boolean);

    const fillers = ['التلميذ', 'التلميذه', 'الطالب', 'الطالبه', 'الاستاذ', 'الاسم', 'اسم', 'و'];
    while (words.length && fillers.includes(VoiceGrading.normalizeWord(words[0]))) words.shift();

    const clean = words.join(' ').trim();
    if (clean.replace(/[^\u0600-\u06FFA-Za-zÀ-ÿ]/g, '').length < 2) return '';
    return clean.slice(0, 60);
  },

  // Name tokens without the connectors («بن», «بنت», «ابن»), so «أحمد علي»
  // still matches «أحمد بن علي».
  voiceNameTokens(text) {
    const connectors = ['بن', 'بنت', 'ابن', 'ابنه', 'ولد'];
    return this.normalizeArabic(text)
      .split(' ')
      .filter(t => t && !connectors.includes(t));
  },

  // Stricter than matchStudent on purpose: a new «أحمد بن عمر» must not be
  // swallowed by an existing «أحمد بن علي». Reuse only on a real name match.
  findVoiceStudent(students, spokenName) {
    const spoken = this.voiceNameTokens(spokenName);
    if (!spoken.length) return null;

    let best = null;
    let bestScore = 0;

    for (const s of students) {
      const full = this.voiceNameTokens(this.studentName(s));
      if (!full.length) continue;

      let score = 0;
      if (spoken.join(' ') === full.join(' ')) {
        score = 1;
      } else if (spoken.length === 1 && full[0] === spoken[0]) {
        score = 0.9;
      } else if (Math.min(spoken.length, full.length) >= 2 &&
                 (spoken.every(t => full.includes(t)) || full.every(t => spoken.includes(t)))) {
        score = 0.8;
      }

      if (score > bestScore) {
        best = s;
        bestScore = score;
      }
    }

    return bestScore >= 0.8 ? best : null;
  },

  // Returns the existing student with that name, or adds a new one to the
  // selected class on the spot (and says so).
  resolveVoiceStudent(spokenName) {
    const classId = document.getElementById('voice-class')?.value || this.currentClassId;
    if (!classId) return null;

    const name = this.cleanSpokenName(spokenName);
    if (!name) return null;

    const students = DB.getStudentsByClass(classId);
    const match = this.findVoiceStudent(students, name);
    if (match) return match;

    const student = DB.add('students', { name, classId });
    this.voiceNewStudentIds.push(student.id);
    this.showToast(`أُضيف التلميذ: ${name}`, 'success');
    return student;
  },

  // تخطي: leave the current box empty and move on.
  // Row mode: same row, next column (from الملاحظة → next student).
  // Column mode: same column, next student.
  skipVoiceCell() {
    const { row, col } = this.voiceCursor;
    if (this.voiceMode === 'column') {
      this.voiceCursor = { row: row + 1, col: Math.min(this.voiceColumn, this.sheetTypes.length - 1) };
    } else {
      this.voiceCursor = col + 1 >= this.voiceSequence.length
        ? { row: row + 1, col: 0 }
        : { row, col: col + 1 };
    }
    this.refreshVoiceCursor(true);
  },

  // One place for every voice failure, so the phone always shows something
  // the teacher can act on instead of a raw DOMException name.
  voiceErrorMessage(err) {
    const host = location.hostname || '192.168.x.x';
    const messages = {
      'insecure': `المايك يحتاج اتصالاً آمناً — افتح https://${host}:8443 بدل http`,
      'not-supported': 'التسجيل الصوتي غير مدعوم في هذا المتصفح — استعمل Chrome على أندرويد',
      'not-allowed': 'اسمح بالمايك: اضغط القفل بجانب العنوان ← الأذونات ← الميكروفون ← السماح',
      'service-not-allowed': 'خدمة التعرف على الكلام محجوبة — اسمح بالمايك من إعدادات الموقع',
      'audio-capture': 'لم يتم العثور على مايك يعمل',
      'network': 'تعذّر الاتصال بخدمة التعرف على الكلام — تحقق من الإنترنت',
      'start-failed': 'تعذّر بدء التسجيل — اضغط 🎤 مرة أخرى واسمح بالمايك إن ظهر الطلب'
    };
    return messages[err] || `تعذّر تشغيل المايك (${err}) — أعد المحاولة أو أعد فتح الصفحة`;
  },

  showVoiceError(err) {
    const text = this.voiceErrorMessage(err);
    this.showToast(text, 'error');
    const status = document.getElementById('voice-status');
    if (status) appSetUiText(status, text);
    document.getElementById('mic-btn')?.classList.remove('recording');
  },

  toggleVoice() {
    // SpeechRecognition and getUserMedia only exist in a secure context. On
    // http://192.168.x.x Chrome throws instead of prompting, which is the
    // most common phone failure — say exactly what to open.
    if (!window.isSecureContext) {
      this.showVoiceError('insecure');
      return;
    }
    if (typeof VoiceGrading === 'undefined' || !VoiceGrading.isSupported()) {
      this.showVoiceError('not-supported');
      return;
    }
    if (VoiceGrading.isRecording) {
      VoiceGrading.stop();
      return;
    }
    // Auto-pick the class so the mic always works on the first tap.
    const classSelect = document.getElementById('voice-class');
    if (classSelect && !classSelect.value) {
      const first = (DB.get('classes') || [])[0];
      const fallback = this.currentClassId || (first ? String(first.id) : '');
      if (fallback) classSelect.value = fallback;
    }
    const classId = classSelect?.value;
    if (!classId) {
      this.showToast('أضف قسماً أولاً', 'error');
      return;
    }
    this.selectedVoiceClass = classId;
    this.selectedVoiceSubject = (DB.find('classes', classId) || {}).subject || '';
    const transcript = document.getElementById('voice-transcript');
    if (transcript) transcript.textContent = '';
    this.renderVoiceTable();
    this.refreshVoiceCursor(true);
    VoiceGrading.start();
  },

  normalizeArabic(text) {
    return String(text || '')
      .replace(/[\u064B-\u0652\u0670\u0640]/g, '')  // diacritics + tatweel
      .replace(/[أإآٱ]/g, 'ا')
      .replace(/ى/g, 'ي')
      .replace(/ؤ/g, 'و')
      .replace(/ئ/g, 'ي')
      .replace(/ة/g, 'ه')
      .replace(/[^\u0600-\u06FF0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  },

  matchStudent(students, spokenName) {
    const target = this.normalizeArabic(spokenName);
    if (!target) return null;

    const targetTokens = target.split(' ').filter(Boolean);
    let best = null;
    let bestScore = 0;

    for (const s of students) {
      const full = this.normalizeArabic(this.studentName(s));
      if (!full) continue;
      const fullTokens = full.split(' ').filter(Boolean);

      let score = 0;

      if (full === target) {
        score = 1;
      } else if (targetTokens.length === 1 && fullTokens[0] === targetTokens[0]) {
        // Only a first name was spoken: "أحمد" → "أحمد بن محمد"
        score = 0.95;
      } else if (targetTokens.length >= 2 &&
                 fullTokens[0] === targetTokens[0] &&
                 fullTokens[1] === targetTokens[1]) {
        // First name + family name
        score = 0.9;
      } else {
        const overlap = targetTokens.filter(t => fullTokens.includes(t)).length;
        const ratio = overlap / Math.max(targetTokens.length, 1);
        score = ratio * 0.75;
        // Speaking far more words than the name holds is usually a misfire.
        if (targetTokens.length > fullTokens.length + 1) score *= 0.6;
      }

      if (score > bestScore) {
        best = s;
        bestScore = score;
      }
    }

    return bestScore >= 0.6 ? best : null;
  },

  // Column order for every board (screen, graded sheets and the Excel export):
  // المراقبة المستمرة · الفرض · الاختبار · المعدل · الملاحظة.
  sheetTypes: ['المراقبة المستمرة', 'الفرض', 'اختبار'],
  // The word on screen must match the official « وثيقة حجز النقاط »: the
  // first column is « التقييم المنتظم للأنشطة » there, so it is displayed
  // with that exact wording. The stored type key is untouched: existing
  // grades, the scan parser and the Excel writer keep their own values.
  typeLabels: { 'المراقبة المستمرة': 'التقييم المنتظم للأنشطة' },

  typeLabel(type) {
    return this.typeLabels[type] || type;
  },

  // Safe for use inside a double-quoted attribute.
  escapeAttr(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  },

  // One renderer for the voice sheet and the scan sheet, so the two boards can
  // never drift apart. `edits` are unsaved boxes, `notes` are unsaved
  // الملاحظة texts, `unmatched` are rows whose name was not found in the class.
  renderSheet(options) {
    const tbody = document.querySelector(`#${options.tableId} tbody`);
    if (!tbody) return;

    const TYPES = this.sheetTypes;
    const students = options.classId ? DB.getStudentsByClass(options.classId) : [];
    const grades = options.classId ? DB.getGradesByClass(options.classId) : [];
    const edits = options.edits || {};
    const noteEdits = options.notes || {};
    const unmatched = options.unmatched || [];
    const withStatus = !!options.showReviewStatus;
    const allowDelete = !!options.allowDelete;
    const nameEdits = options.nameEdits || {};
    const rowReviews = options.rowReviews || {};

    if (withStatus && document.createElement && tbody.closest) {
      const head = tbody.closest('table')?.querySelector('thead tr');
      if (head && !head.querySelector('.vs-status')) {
        const th = document.createElement('th');
        th.className = 'vs-status';
        th.textContent = 'الحالة';
        const nameTh = head.querySelector('.vs-name');
        if (nameTh && nameTh.nextSibling) head.insertBefore(th, nameTh.nextSibling);
        else head.appendChild(th);
      }
    }

    // Show what is already stored, then overlay anything just captured.
    const valueOf = (studentId, type) => {
      const row = edits[studentId];
      if (row && row[type] !== undefined) return row[type];
      const found = grades.find(g =>
        String(g.studentId) === String(studentId) && this.gradeType(g) === type
      );
      return found ? found.grade : '';
    };

    const isFilled = v => v !== '' && v !== null && v !== undefined && !isNaN(Number(v));
    const averageOf = (studentId) => {
      const nums = TYPES.map(t => valueOf(studentId, t)).filter(isFilled).map(Number);
      return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null;
    };

    const statusCell = (state, label, extra = '') =>
      `<td class="vs-status-cell"><span class="vs-status-badge ${state}">${this.escapeAttr(label)}</span>${extra}</td>`;
    const confidenceLabel = (value) => {
      const n = Number(value || 0);
      return n >= 70 ? 'عالية' : n >= 40 ? 'متوسطة' : 'منخفضة';
    };

    // الملاحظة: a typed remark wins; otherwise the remark for this average.
    // `data-auto` lets onSheetInput keep it in sync while marks are entered.
    const noteOf = (studentId, avg) => {
      if (noteEdits[studentId] !== undefined) return noteEdits[studentId];
      const student = students.find(s => String(s.id) === String(studentId));
      return this.effectiveNote(student, avg);
    };
    const noteIsAuto = (studentId) => {
      if (noteEdits[studentId] !== undefined) return false;
      const student = students.find(s => String(s.id) === String(studentId));
      return !this.isManualNote(student);
    };

    const rows = students.map((s, i) => {
      const cells = TYPES.map(type => {
        const v = valueOf(s.id, type);
        const uncertain = options.uncertain?.[s.id]?.[type];
        return `<td class="vs-cell"><input class="vs-input${uncertain ? ' needs-review' : ''}" type="number" inputmode="decimal" min="0" max="20"
          data-student="${s.id}" data-type="${type}" value="${v === '' ? '' : v}" ${uncertain ? 'title="تحتاج تحققًا يدويًا"' : ''}></td>`;
      }).join('');

      const avg = averageOf(s.id);
      const filled = TYPES.some(t => isFilled(valueOf(s.id, t)));
      const review = rowReviews[s.id] || {};
      const needsReview = review.status === 'review' || !!options.uncertain?.[s.id];
      const extractedName = nameEdits[s.id] !== undefined
        ? nameEdits[s.id]
        : (review.extractedName || this.studentName(s));
      const nameCell = withStatus
        ? `<td class="vs-name-cell"><input class="vs-name-input vs-extracted-name${review.nameStatus === 'review' ? ' needs-review' : ''}" type="text" data-student-name="${s.id}"
             value="${this.escapeAttr(extractedName)}" placeholder="اسم التلميذ" style="width:100%;min-width:120px;background:transparent;border:none;color:inherit;"></td>`
        : `<td class="vs-name-cell">${this.escapeAttr(this.studentName(s))}</td>`;
      const status = withStatus ? statusCell(
        needsReview ? 'review' : 'ready',
        review.status === 'missing' ? 'اسم مفقود' : needsReview ? 'مراجعة' : 'جاهز',
        `<span class="vs-confidence">${this.escapeAttr(confidenceLabel(review.confidence))}</span>${allowDelete ? `<button type="button" class="vs-row-del" data-del-student="${s.id}" aria-label="حذف الصف">×</button>` : ''}`
      ) : '';

      return `<tr data-student="${s.id}" class="${filled ? 'vs-filled' : ''}">
        <td class="vs-num-cell">${i + 1}</td>
        ${nameCell}
        ${status}
        ${cells}
        <td class="vs-avg-cell">${avg === null ? '-' : this.formatGrade(avg, 20)}</td>
        <td class="vs-note-cell"><input class="vs-note-input" type="text" maxlength="60"
          data-student="${s.id}" data-note="1" data-auto="${noteIsAuto(s.id) ? '1' : '0'}"
          placeholder="—" value="${this.escapeAttr(noteOf(s.id, avg))}"></td>
      </tr>`;
    });

    unmatched.forEach((u, i) => {
      const cells = TYPES.map(type => {
        const v = (u.grades && u.grades[type] !== undefined) ? u.grades[type] : '';
        const uncertain = u.uncertain?.[type];
        return `<td class="vs-cell"><input class="vs-input${uncertain ? ' needs-review' : ''}" type="number" inputmode="decimal" min="0" max="20"
          data-unmatched="${i}" data-type="${type}" value="${v === '' ? '' : v}" ${uncertain ? 'title="تحتاج تحققًا يدويًا"' : ''}></td>`;
      }).join('');

      const uNums = TYPES.map(t => (u.grades && u.grades[t] !== undefined) ? u.grades[t] : '')
        .filter(isFilled)
        .map(Number);
      const uAvg = uNums.length ? uNums.reduce((a, b) => a + b, 0) / uNums.length : null;
      const uNote = String(u.note || '').trim() || this.noteForAverage(uAvg);
      const mapOptions = students.map(s =>
        `<option value="${this.escapeAttr(s.id)}"${String(u.studentId || '') === String(s.id) ? ' selected' : ''}>${this.escapeAttr(this.studentName(s))}</option>`
      ).join('');
      const mapSelect = withStatus && students.length
        ? `<select class="vs-map-select" data-unmatched-map="${i}" aria-label="ربط الصف بتلميذ موجود"><option value="">تلميذ جديد</option>${mapOptions}</select>`
        : '';
      const reviewKind = u.review || '';
      const statusLabel = reviewKind === 'missing-name' ? 'اسم مفقود'
        : reviewKind === 'ambiguous-name' ? 'اسم مكرر'
          : reviewKind === 'other-class' ? `قسم آخر: ${u.classHint || ''}`
            : (reviewKind || Object.keys(u.uncertain || {}).length) ? 'مراجعة' : 'جاهز';
      const status = withStatus ? statusCell(reviewKind || Object.keys(u.uncertain || {}).length ? 'review' : 'ready',
        statusLabel, `<span class="vs-confidence">${this.escapeAttr(confidenceLabel(u.nameConfidence))}</span>${mapSelect}${allowDelete ? `<button type="button" class="vs-row-del" data-del-unmatched="${i}" aria-label="حذف الصف">×</button>` : ''}`) : '';

      rows.push(`<tr class="vs-new" data-unmatched="${i}">
        <td class="vs-num-cell">${students.length + i + 1}</td>
        <td class="vs-name-cell"><input class="vs-name-input${reviewKind === 'missing-name' ? ' needs-review' : ''}" type="text" data-unmatched-name="${i}" value="${this.escapeAttr(u.name || '')}" placeholder="اسم التلميذ" style="width:100%;min-width:120px;background:transparent;border:none;color:inherit;"></td>
        ${status}
        ${cells}
        <td class="vs-avg-cell">${uAvg === null ? '-' : this.formatGrade(uAvg, 20)}</td>
        <td class="vs-note-cell"><input class="vs-note-input" type="text" maxlength="60"
          data-unmatched="${i}" data-note="1" data-auto="${u.note ? '0' : '1'}"
          placeholder="—" value="${this.escapeAttr(uNote)}"></td>
      </tr>`);
    });

    if (rows.length === 0) {
      const msg = options.classId
        ? 'لا يوجد تلاميذ في هذا القسم'
        : 'امسح الورقة لملء النقاط، أو اختر قسمًا لعرض التلاميذ';
      tbody.innerHTML = `<tr><td colspan="${withStatus ? 8 : 7}" style="padding:22px;opacity:.6;">${msg}</td></tr>`;
      return;
    }

    tbody.innerHTML = rows.join('');

    if (options.flashId != null) {
      const row = tbody.querySelector(`tr[data-student="${options.flashId}"]`);
      if (row) row.classList.add('vs-flash');
    }
  },

  renderVoiceTable() {
    const classId = document.getElementById('voice-class')?.value || this.currentClassId;
    const flashId = this.lastMatchedStudentId;
    this.lastMatchedStudentId = null;
    this.renderSheet({
      tableId: 'voice-sheet-table',
      classId,
      edits: this.voiceEdits,
      notes: this.voiceNoteEdits,
      unmatched: this.voiceUnmatched,
      flashId
    });
  },

  renderScanTable() {
    const classId = this.scanTargetClassId || this.findClassByName(this.getScanTargetClassName())?.id || this.currentClassId;
    const flashId = this.lastScanFlashId;
    this.lastScanFlashId = null;
    this.renderSheet({
      tableId: 'scan-sheet-table',
      classId,
      edits: this.scanEdits,
      notes: this.scanNoteEdits,
      unmatched: this.scanUnmatched,
      uncertain: this.scanUncertain,
      showReviewStatus: true,
      allowDelete: true,
      nameEdits: this.scanNameEdits,
      rowReviews: this.scanRowReviews,
      flashId
    });
    this.updateScanReviewNote();
  },

  // Keeps a board's boxes, its المعدل column and its الملاحظة texts in sync.
  onSheetInput(e, mode) {
    const nameInput = e.target.closest('.vs-name-input');
    if (nameInput) {
      if (nameInput.dataset.studentName !== undefined) {
        // A corrected OCR name stays in review; it never renames an existing
        // roster student behind the teacher's back.
        (this.scanNameEdits ||= {})[nameInput.dataset.studentName] = nameInput.value;
        const sid = nameInput.dataset.studentName;
        if (this.scanRowReviews?.[sid]) {
          this.scanRowReviews[sid].extractedName = nameInput.value;
          this.scanRowReviews[sid].nameStatus = 'review';
          this.scanRowReviews[sid].status = 'review';
        }
        return;
      }
      const unmatchedRows = mode === 'scan' ? this.scanUnmatched : this.voiceUnmatched;
      const i = Number(nameInput.dataset.unmatchedName);
      if (unmatchedRows[i]) {
        unmatchedRows[i].name = nameInput.value;
        if (unmatchedRows[i].review === 'missing-name' && String(nameInput.value || '').trim()) {
          unmatchedRows[i].review = '';
        }
      }
      return;
    }

    const noteInput = e.target.closest('.vs-note-input');
    if (noteInput) {
      const noteEdits = mode === 'scan' ? this.scanNoteEdits : this.voiceNoteEdits;
      const unmatchedRows = mode === 'scan' ? this.scanUnmatched : this.voiceUnmatched;

      // A typed remark is the teacher's choice; stop auto-updating this box.
      noteInput.dataset.auto = '0';
      if (noteInput.dataset.student !== undefined) {
        noteEdits[noteInput.dataset.student] = noteInput.value;
      } else if (noteInput.dataset.unmatched !== undefined) {
        const i = Number(noteInput.dataset.unmatched);
        if (unmatchedRows[i]) unmatchedRows[i].note = noteInput.value;
      }
      return;
    }

    const input = e.target.closest('.vs-input');
    if (!input) return;

    const raw = input.value.trim();
    const num = Number(raw);
    const clean = raw === '' || isNaN(num) ? '' : Math.max(0, Math.min(20, num));

    const edits = mode === 'scan' ? this.scanEdits : this.voiceEdits;
    const unmatched = mode === 'scan' ? this.scanUnmatched : this.voiceUnmatched;
    const uncertain = mode === 'scan' ? this.scanUncertain : null;

    input.classList.remove('needs-review');
    if (input.dataset.student !== undefined) {
      const sid = input.dataset.student;
      if (!edits[sid]) edits[sid] = {};
      edits[sid][input.dataset.type] = clean;
      if (uncertain?.[sid]) { delete uncertain[sid][input.dataset.type]; if (!Object.keys(uncertain[sid]).length) delete uncertain[sid]; }
    } else if (input.dataset.unmatched !== undefined) {
      const i = Number(input.dataset.unmatched);
      if (unmatched[i]) {
        if (!unmatched[i].grades) unmatched[i].grades = {};
        unmatched[i].grades[input.dataset.type] = clean;
        if (unmatched[i].uncertain) delete unmatched[i].uncertain[input.dataset.type];
      }
    }

    const row = input.closest('tr');
    if (!row) return;

    const values = [...row.querySelectorAll('.vs-input')]
      .map(x => x.value.trim())
      .filter(v => v !== '' && !isNaN(Number(v)))
      .map(Number);

    row.classList.toggle('vs-filled', values.length > 0);
    const avg = values.length
      ? values.reduce((a, b) => a + b, 0) / values.length
      : null;
    const cell = row.querySelector('.vs-avg-cell');
    if (cell) {
      cell.textContent = avg === null ? '-' : this.formatGrade(avg, 20);
    }

    // Keep the automatic remark in step with the marks the teacher is typing.
    const noteBox = row.querySelector('.vs-note-input');
    if (noteBox && noteBox.dataset.auto !== '0') {
      noteBox.value = this.noteForAverage(avg);
      noteBox.dataset.auto = '1';
    }
  },

  onSheetChange(e, mode) {
    const map = e.target.closest?.('.vs-map-select');
    if (!map) return;
    const i = Number(map.dataset.unmatchedMap);
    const unmatched = mode === 'scan' ? this.scanUnmatched : this.voiceUnmatched;
    const row = unmatched?.[i];
    if (!row) return;
    const value = String(map.value || '');
    // One roster student must never receive two scanned rows silently.
    const takenBy = (this.scanEdits && value && Object.prototype.hasOwnProperty.call(this.scanEdits, value))
      || unmatched.some((u, j) => j !== i && String(u.studentId || '') === value);
    if (takenBy) {
      map.value = '';
      this.showToast('هذا التلميذ مربوط بصف آخر؛ لا يمكن ربط صفين به', 'error');
      return;
    }
    row.studentId = value;
    if (value) row.review = '';
  },

  // Arabic-Indic and Persian digits are common on scanned sheets.
  toAsciiDigits(text) {
    return String(text || '')
      .replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x0660))
      .replace(/[\u06F0-\u06F9]/g, d => String(d.charCodeAt(0) - 0x06F0));
  },

  scanHeaderAliases() {
    return {
      number: /(رقم|عدد|number|no\b|n°|#)/i,
      name: /(التلميذ|الاسم|اللقب|تلميذ|اسم|لقب|nom|prenom|élève|eleve|student)/i,
      // م.م must be a whole abbreviation: the old /م\.?م/ matched the "مم" at
      // the start of observations such as «ممتاز» and swallowed them.
      'المراقبة المستمرة': /(المراقبة|مراقبة|(^|[\s(\[.،,-])م\.?م($|[\s)\].,،-])|تقويم|مستمرة|منتظم|تقييم|cc\b|continu)/i,
      'الفرض': /(الفرض|فرض|devoir|test\b)/i,
      'اختبار': /(اختبار|الاختبار|exam|examen|composition)/i,
      average: /(المعدل|معدل|moy|average)/i,
      note: /(ملاحظة|ملاحظات|obs|note|remark)/i
    };
  },

  detectScanHeaderField(text) {
    const t = this.normalizeArabic(String(text || '').toLowerCase());
    const raw = String(text || '').toLowerCase();
    const aliases = this.scanHeaderAliases();
    for (const [field, re] of Object.entries(aliases)) {
      if (re.test(raw) || re.test(t)) return field;
    }
    return null;
  },

  clusterScanLines(words) {
    const avgH = words.reduce((a, w) => a + w.h, 0) / Math.max(words.length, 1);
    const tol = Math.max(8, avgH * 0.75);
    const sorted = words.slice().sort((a, b) => a.cy - b.cy || a.x0 - b.x0);
    const lines = [];
    sorted.forEach(w => {
      let best = null, bestDist = Infinity;
      for (const l of lines) {
        const overlap = Math.max(0, Math.min(l.y1, w.y1) - Math.max(l.y0, w.y0));
        const minH = Math.max(1, Math.min(l.y1 - l.y0, w.h));
        const cyDist = Math.abs(l.cy - w.cy);
        if (cyDist <= tol || overlap / minH >= 0.45) {
          if (cyDist < bestDist) { bestDist = cyDist; best = l; }
        }
      }
      if (!best) { best = { cy: w.cy, y0: w.y0, y1: w.y1, words: [] }; lines.push(best); }
      best.words.push(w);
      best.y0 = Math.min(best.y0, w.y0);
      best.y1 = Math.max(best.y1, w.y1);
      best.cy = best.words.reduce((a, x) => a + x.cy, 0) / best.words.length;
    });
    lines.sort((a, b) => a.cy - b.cy);
    const merged = [];
    for (const line of lines) {
      const prev = merged[merged.length - 1];
      if (prev) {
        const gap = line.y0 - prev.y1;
        const prevH = Math.max(1, prev.y1 - prev.y0);
        const lineH = Math.max(1, line.y1 - line.y0);
        const overlap = Math.max(0, Math.min(prev.y1, line.y1) - Math.max(prev.y0, line.y0));
        if (overlap / Math.min(prevH, lineH) >= 0.25 || gap < Math.max(4, Math.min(prevH, lineH) * 0.35)) {
          prev.words.push(...line.words);
          prev.y0 = Math.min(prev.y0, line.y0);
          prev.y1 = Math.max(prev.y1, line.y1);
          prev.cy = prev.words.reduce((a, w) => a + w.cy, 0) / prev.words.length;
          continue;
        }
      }
      merged.push(line);
    }
    merged.forEach(l => l.words.sort((a, b) => a.x0 - b.x0));
    return merged;
  },

  scanParseMarkToken(text) {
    const clean = this.toAsciiDigits(String(text || '')).replace(/[٬,]/g, '.').replace(/[^\d.]/g, '');
    if (!/^\d{1,2}(?:\.\d{1,2})?$/.test(clean)) return null;
    const v = parseFloat(clean);
    if (!isFinite(v) || v < 0 || v > 20) return null;
    return { value: v, raw: String(text || '').trim() };
  },

  scanLooksLikeIndexToken(tok, allNums, gradeTypes) {
    if (!tok || !Number.isInteger(tok.value) || tok.value < 1 || tok.value > 60) return false;
    if (allNums.length <= gradeTypes.length) return false;
    const byX = allNums.slice().sort((a, b) => a.cx - b.cx);
    const leftmost = byX[0], rightmost = byX[byX.length - 1];
    if (tok !== leftmost && tok !== rightmost) return false;
    const gap = tok === leftmost ? (byX[1].cx - tok.cx) : (tok.cx - byX[byX.length - 2].cx);
    const avgGap = byX.length > 2 ? (byX[byX.length - 1].cx - byX[0].cx) / (byX.length - 1) : 999;
    return gap > Math.max(24, avgGap * 1.15);
  },

  buildScanRowsFromOcr(ocrData) {
    const rawWords = (ocrData?.words || ocrData?.lines?.flatMap(l => l.words || []) || []);
    const words = rawWords.map(w => {
      // Only digits are normalised. Arabic letters, Latin letters and accents
      // are kept exactly as the recogniser read them.
      const text = this.toAsciiDigits(String(w.text || ''))
        // Tesseract emits invisible bidi marks in mixed RTL rows; they must
        // not become part of a displayed pupil name.
        .replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '')
        .replace(/[|[\](){}:]/g, ' ').replace(/\s+/g, ' ').trim();
      const b = w.bbox || w;
      const x0 = Number(b.x0 ?? b.left ?? 0), y0 = Number(b.y0 ?? b.top ?? 0);
      const x1 = Number(b.x1 ?? (x0 + (b.width || w.w || 0)));
      const y1 = Number(b.y1 ?? (y0 + (b.height || w.h || 0)));
      const conf = Number(w.confidence ?? w.conf ?? 0);
      return { text, x0, y0, x1, y1, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, h: Math.max(1, y1 - y0), w: Math.max(1, x1 - x0), conf };
    }).filter(w => w.text && !/^[\-\-.,]+$/.test(w.text));

    if (!words.length) return { rows: [], columns: null, warnings: ['لم يتم العثور على نص في الصورة.'] };

    const lines = this.clusterScanLines(words);
    let headerLine = null;
    for (const line of lines) {
      const fields = line.words.map(w => this.detectScanHeaderField(w.text)).filter(Boolean);
      if ([...new Set(fields)].length >= 2) { headerLine = line; break; }
    }

    const gradeTypes = this.sheetTypes.filter(t => t !== 'note');
    // Recognised header centres: grade columns place marks, the name column
    // decides which tokens are pupil names. Without a header we fall back to
    // all letter tokens in the row.
    const headerColumns = [];
    if (headerLine) {
      headerLine.words.forEach(w => {
        const field = this.detectScanHeaderField(w.text);
        if (field && !headerColumns.some(c => c.field === field)) {
          headerColumns.push({ field, cx: w.cx });
        }
      });
    }
    const columnXs = headerColumns.filter(c => gradeTypes.includes(c.field));
    const nameColumn = headerColumns.find(c => c.field === 'name') || null;
    // The observation column is read separately: its text must never be mixed
    // into the pupil name.
    const noteColumn = headerColumns.find(c => c.field === 'note') || null;

    const dataLines = (headerLine ? lines.filter(l => l.cy > headerLine.cy - 2 && l !== headerLine) : lines)
      .filter(l => l.words.length);
    const rows = [];
    const classHeadings = [];
    const warnings = [];
    let anon = 0;
    let currentClassHint = '';
    let unnamed = 0;

    for (const line of dataLines) {
      const lineText = line.words.map(w => w.text).join(' ').replace(/\s+/g, ' ').trim();
      const hint = lineText.length < 80 ? this.suggestScanClassName(lineText, null) : '';
      if (hint && !this.detectScanHeaderField(lineText)) {
        currentClassHint = hint;
        classHeadings.push(hint);
        continue;
      }

      const numeric = [];
      const nameParts = [];
    const noteParts = [];
      line.words.forEach(w => {
        const mark = this.scanParseMarkToken(w.text);
        if (mark) {
          const hasConf = w.conf !== undefined || w.confidence !== undefined;
          const conf = Number(w.conf ?? w.confidence ?? 0);
          // A failed pass returns mangled digits with a near-zero confidence
          // ("10" read as "1"). Keeping them shifted every following mark
          // into the wrong column, so low-confidence tokens are dropped and
          // the cell stays empty for the teacher to fill.
          if (hasConf && !(conf >= 30)) return;
          if (numeric.some(n => n.value === mark.value && Math.abs(n.cx - w.cx) < 18)) return;
          numeric.push({ ...w, value: mark.value, conf, raw: mark.raw });
          return;
        }
        // Arabic AND Latin/French names (with accents) are valid name tokens.
        if (!/[\p{L}]/u.test(w.text) || this.detectScanHeaderField(w.text)) return;
        let include = true;
        if (nameColumn && headerColumns.length) {
          const nearest = headerColumns.reduce((best, c) =>
            (!best || Math.abs(c.cx - w.cx) < Math.abs(best.cx - w.cx)) ? c : best, null);
          include = nearest === nameColumn;
        }
        if (include) nameParts.push(w);
        else if (nameColumn && headerColumns.length) {
          const nearest = headerColumns.reduce((best, c) =>
            (!best || Math.abs(c.cx - w.cx) < Math.abs(best.cx - w.cx)) ? c : best, null);
          if (nearest && nearest.field === 'note') noteParts.push(w);
        }
      });
      // If the recognised name header sits away from the actual name cells,
      // the nearest-column test would drop every token. Retry with all letter
      // tokens in this row rather than losing the names completely.
      if (!nameParts.length && headerColumns.length) {
        line.words.forEach(w => {
          if (/[\p{L}]/u.test(w.text) && !this.detectScanHeaderField(w.text)) nameParts.push(w);
        });
      }
      // The Latin pass often hallucinates short words ("andy", "yas") inside an
      // otherwise Arabic name. When the row is clearly Arabic, keep only the
      // Arabic tokens; a purely Latin name is left untouched. This must happen
      // before the RTL reversal, so the order check sees a clean Arabic name.
      const arabicParts = nameParts.filter(w => /[\u0600-\u06FF]/.test(w.text) && !/[A-Za-z]/.test(w.text));
      if (arabicParts.length >= 2 && arabicParts.length < nameParts.length) {
        nameParts.splice(0, nameParts.length, ...arabicParts);
      }
      // Tokens arrive sorted left-to-right. A fully Arabic name is written
      // right-to-left, so reverse its tokens; mixed/Latin names keep the
      // recogniser's left-to-right order.
      if (nameParts.length > 1 && nameParts.every(w =>
        /[\u0600-\u06FF]/.test(w.text) && !/[A-Za-z]/.test(w.text))) {
        nameParts.reverse();
      }
      // Full-page and row-band passes both read the same name with boxes a
      // few pixels apart: collapse the duplicates before joining the tokens.
      if (nameParts.length > 1) {
        const seenNames = new Set();
        const uniqueParts = [];
        nameParts.forEach(w => {
          const key = `${w.text}|${Math.round(w.cx / 14)}`;
          if (seenNames.has(key)) return;
          seenNames.add(key);
          uniqueParts.push(w);
        });
        nameParts.splice(0, nameParts.length, ...uniqueParts);
      }

      let marksNums = numeric.slice();
      const edgeCandidates = marksNums.slice().sort((a, b) => a.cx - b.cx);
      if (edgeCandidates.length > gradeTypes.length) {
        marksNums = marksNums.filter(tok => !this.scanLooksLikeIndexToken(tok, edgeCandidates, gradeTypes));
      }

      // RTL inside row: rightmost mark -> first grade column. With a recognised
      // header, place marks by horizontal position so blanks stay in their
      // own column and never pull the following mark into the wrong field.
      // Keep every recognised mark with its horizontal position: it is what
      // lets the export copy all the paper columns, not only the app's three.
      const numTokens = marksNums.map(n => ({ value: n.value, cx: n.cx, conf: n.conf || 0, raw: n.raw || n.text, y: n.cy }));
      marksNums.sort((a, b) => b.cx - a.cx);
      const marks = {};
      gradeTypes.forEach(t => { marks[t] = { value: '', conf: 0, raw: '' }; });
      marksNums.forEach(n => {
        let field = null;
        if (columnXs.length) {
          let best = null;
          columnXs.forEach(c => {
            if (!best || Math.abs(c.cx - n.cx) < Math.abs(best.cx - n.cx)) best = c;
          });
          field = best && best.field;
        }
        // Place marks by their header column only. The old "first empty
        // column" fallback moved every remaining mark one column to the left
        // as soon as one stray token occupied the first cell.
        let target = null;
        if (field) {
          if (marks[field] && marks[field].value === '') target = field;
        } else {
          target = gradeTypes.find(t => marks[t].value === '');
        }
        if (target) marks[target] = { value: n.value, conf: n.conf || 0, raw: n.raw || n.text, uncertain: Number(n.conf) > 0 && Number(n.conf) < 70 };
      });

      // Observation text is written right-to-left like an Arabic name.
      let noteText = noteParts.map(w => w.text).join(' ').replace(/\s+/g, ' ').trim();
      if (noteText && noteParts.length > 1 && noteParts.every(w =>
        /[\u0600-\u06FF]/.test(w.text) && !/[A-Za-z]/.test(w.text))) {
        noteText = noteParts.slice().reverse().map(w => w.text).join(' ').replace(/\s+/g, ' ').trim();
      }

      const name = nameParts.map(w => w.text).join(' ').replace(/\s+/g, ' ').trim();
      const hasMark = Object.values(marks).some(m => m.value !== '');
      if (!hasMark && name.length < 2) continue;
      const nameConfidence = nameParts.length
        ? nameParts.reduce((a, w) => a + (Number(w.conf) || 0), 0) / nameParts.length
        : 0;
      if (!name) unnamed++;
      rows.push({
        // Never invent a pupil. An unreadable name stays empty and is flagged
        // for the teacher to type or map to an existing student.
        name: name,
        originalName: name,
        nameConfidence,
        nameMissing: !name,
        review: !name ? 'missing-name' : (nameConfidence > 0 && nameConfidence < 70 ? 'review' : ''),
        classHint: currentClassHint,
        rowNumber: null,
        marks,
        y: line.cy,
        bbox: { x0: Math.min(...line.words.map(w => w.x0)), y0: line.y0, x1: Math.max(...line.words.map(w => w.x1)), y1: line.y1 },
        note: noteText,
        numTokens,
        markBoxes: marksNums.slice(0, gradeTypes.length).map(n => ({ x0: n.x0, y0: n.y0, x1: n.x1, y1: n.y1, value: n.value })),
        confidence: line.words.length ? line.words.reduce((a, w) => a + (Number(w.conf) || 0), 0) / line.words.length : 0
      });
    }

    // Dynamic column model: one entry per numeric column actually present on
    // the paper, right-to-left, with the header label when it was read.
    const columns = this.buildScanColumns(rows, headerLine, words);
    rows.forEach(row => {
      const values = {};
      (row.numTokens || []).forEach(t => {
        let best = null;
        columns.forEach(c => { if (!best || Math.abs(c.cx - t.cx) < Math.abs(best.cx - t.cx)) best = c; });
        if (!best) return;
        if (values[best.key] === undefined || values[best.key] === '') values[best.key] = t.value;
      });
      row.values = values;
      if (!row.note) row.note = '';
    });

    if (!headerLine) warnings.push('لم يتم التعرف على رأس الجدول بوضوح؛ تم اعتماد ترتيب الصفوف من الأعلى للأسفل والعلامات من اليمين إلى اليسار داخل كل صف.');
    if (unnamed) warnings.push(`${unnamed} صف بلا اسم مقروء؛ أدخل الاسم أو اربط الصف بتلميذ موجود قبل الحفظ.`);
    if (classHeadings.length > 1) warnings.push(`تم اكتشاف ${classHeadings.length} عناوين أقسام؛ لن تُخلط الصفوف بين الأقسام.`);
    const titleLines = (headerLine ? lines.filter(l => l.cy < headerLine.cy - 2) : lines.slice(0, 2))
      .slice(-4)
      .map(l => l.words.map(w => w.text).join(' ').replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    const imageW = Math.max(1, ...words.map(w => w.x1), 1);
    const imageH = Math.max(1, ...words.map(w => w.y1), 1);
    return {
      rows, columns, warnings, headerFound: !!headerLine, imageW, imageH,
      titleLines, classHeadings, headerText: headerLine ? headerLine.words.map(w => w.text).join(' ') : ''
    };
  },

  // Read the paper's rows: a name followed by marks, or marks-only rows.
  scanHeaderCells(words, tol) {
    const cells = [];
    words.slice().sort((a, b) => a.x0 - b.x0).forEach(w => {
      const last = cells[cells.length - 1];
      if (last && w.x0 - last.maxX <= tol) { last.words.push(w); last.maxX = Math.max(last.maxX, w.x1); }
      else cells.push({ words: [w], maxX: w.x1 });
    });
    return cells.map(cell => {
      const rtl = cell.words.slice().sort((a, b) => b.cx - a.cx);
      const allArabic = rtl.every(w => /[\u0600-\u06FF]/.test(w.text) && !/[A-Za-z]/.test(w.text));
      const ordered = allArabic ? rtl : cell.words.slice().sort((a, b) => a.cx - b.cx);
      return {
        text: ordered.map(w => w.text).join(' ').replace(/\s+/g, ' ').trim(),
        cx: cell.words.reduce((a, w) => a + w.cx, 0) / cell.words.length
      };
    }).filter(c => c.text);
  },

  // Groups recognised marks by horizontal position: one cluster = one column
  // of the paper. The rightmost cluster is the first column (RTL reading).
  buildScanColumns(rows, headerLine, words) {
    const tokens = [];
    rows.forEach(row => (row.numTokens || []).forEach(t => tokens.push(t)));
    if (!tokens.length) return [];
    const avgH = words.reduce((a, w) => a + w.h, 0) / Math.max(words.length, 1);
    const tol = Math.max(14, avgH * 1.2);
    const clusters = [];
    tokens.slice().sort((a, b) => a.cx - b.cx).forEach(t => {
      let best = null;
      clusters.forEach(c => { if (!best || Math.abs(c.cx - t.cx) < Math.abs(best.cx - t.cx)) best = c; });
      if (best && Math.abs(best.cx - t.cx) <= tol) {
        best.tokens.push(t);
        best.cx = best.tokens.reduce((a, x) => a + x.cx, 0) / best.tokens.length;
      } else {
        clusters.push({ cx: t.cx, tokens: [t] });
      }
    });
    // A row-number column (1,2,3...) is not a mark column.
    const looksSequential = (c) => {
      // A row-number column reads 1,2,3... top to bottom. Consecutive marks
      // that are not in that vertical order are a real grade column.
      const vals = c.tokens.slice().sort((a, b) => (a.y || 0) - (b.y || 0)).map(t => t.value);
      if (vals.length < 3 || !vals.every(v => Number.isInteger(v))) return false;
      return vals[0] >= 1 && vals[0] <= 3 && vals.every((v, i) => v === vals[0] + i);
    };
    // Even a single mark defines a column: a short sheet must not lose one
    // because it has only a few pupils.
    const kept = clusters.filter(c => !looksSequential(c));
    const headerCells = headerLine ? this.scanHeaderCells(headerLine.words, Math.max(8, tol * 0.4)) : [];
    const labelled = kept.map(c => {
      const nearest = headerCells.reduce((best, hc) =>
        (!best || Math.abs(hc.cx - c.cx) < Math.abs(best.cx - c.cx)) ? hc : best, null);
      const aligned = nearest && Math.abs(nearest.cx - c.cx) <= tol * 1.6;
      const label = aligned && this.detectScanHeaderField(nearest.text) !== 'number' ? nearest.text : '';
      return { cx: c.cx, label };
    });
    return labelled
      .sort((a, b) => b.cx - a.cx)
      .map((l, i) => ({ key: 'c' + (i + 1), label: l.label || `العمود ${i + 1}`, cx: l.cx }));
  },

  parseScannedRows(text) {
    const rows = [];
    const lines = this.toAsciiDigits(text)
      .split(/\n+/)
      .map(l => l.trim())
      .filter(Boolean);
    const header = /(التلميذ|الاسم|اللقب|الفرض|فرض|اختبار|مراقبة|معدل|الرقم|القسم|المادة|السنة|ثانوية|متوسطة|أستاذ|استاذ|ملاحظة|العلامة|النقطة|nom|prenom|student|name|class|test|exam|cc|average|moyenne)/i;
    const arabicName = /[\u0621-\u064A][\u0621-\u064A\s]{1,40}/;
    const latinName = /[\p{L}][\p{L}\s'’\-]{1,60}/u;

    for (const line of lines) {
      const nameMatch = line.match(arabicName) || line.match(latinName);
      const marks = [...line.matchAll(/\d+(?:[.,]\d+)?/g)]
        .map(m => ({ value: parseFloat(m[0].replace(',', '.')), index: m.index || 0 }))
        .filter(m => m.value >= 0 && m.value <= 20);

      if (nameMatch) {
        const name = nameMatch[0].replace(/\s+/g, ' ').trim();
        if (name.length < 3 || header.test(name)) continue;
        const afterMarks = marks.filter(m => m.index > nameMatch.index).map(m => m.value);
        const beforeMarks = marks.filter(m => m.index < nameMatch.index).map(m => m.value);
        let rowMarks = afterMarks.length ? afterMarks : beforeMarks;
        rowMarks = rowMarks.slice(0, this.sheetTypes.length);
        if (!rowMarks.length) continue;
        const numericTokens = [...line.matchAll(/\d+(?:[.,]\d+)?/g)];
        const lastNumeric = numericTokens[numericTokens.length - 1];
        const tail = line.slice(lastNumeric ? lastNumeric.index + lastNumeric[0].length : 0);
        const noteCandidate = tail.match(arabicName) || tail.match(latinName);
        const noteText = noteCandidate ? noteCandidate[0].replace(/\s+/g, ' ').trim() : '';
        const note = noteText && !header.test(noteText) && noteText !== name && !name.includes(noteText) ? noteText : '';
        rows.push({ name, originalName: name, nameConfidence: 0, marks: rowMarks, note });
        continue;
      }

      if (marks.length) {
        // Marks without a recognised name are kept for manual correction, but
        // no pupil name is ever invented.
        rows.push({
          name: '', originalName: '', nameConfidence: 0, nameMissing: true,
          marks: marks.map(m => m.value).slice(0, this.sheetTypes.length), note: ''
        });
      }
    }

    return rows;
  },

  fillScanSheetFromText(text, ocrData = null, precomputedOcr = null) {
    const targetName = this.getScanTargetClassName();
    const targetClass = this.scanTargetClassId ? DB.find('classes', this.scanTargetClassId) : this.findClassByName(targetName);
    const classId = targetClass ? String(targetClass.id) : '';
    // Keep the pending pages of the same target. A second page must add its
    // rows, never silently replace marks the teacher has already reviewed.
    const sameTarget = this.scanReview && ((this.scanReview.classId || '') === classId);
    const previous = sameTarget ? {
      signature: this.scanReview.signature || '',
      edits: this.scanEdits || {},
      unmatched: this.scanUnmatched || [],
      uncertain: this.scanUncertain || {},
      nameEdits: this.scanNameEdits || {},
      rowReviews: this.scanRowReviews || {}
    } : null;
    const students = classId ? DB.getStudentsByClass(classId) : [];
    const ocrResult = precomputedOcr || (ocrData ? this.buildScanRowsFromOcr(ocrData) : null);
    this.applyScanClassNameSuggestion(text, ocrResult);
    let parsedRows = ocrResult?.rows || [];
    if (!parsedRows.length) parsedRows = this.parseScannedRows(text).map(r => ({
      name: r.name,
      originalName: r.originalName || r.name,
      nameConfidence: Number(r.nameConfidence || 0),
      nameMissing: !!r.nameMissing,
      note: r.note || '',
      studentIndex: 0,
      rowNumber: null,
      confidence: Number(r.nameConfidence || 0),
      classHint: '',
      marks: Object.fromEntries(this.sheetTypes.map((t, i) => [t, { value: r.marks[i] ?? '', conf: 0, raw: String(r.marks[i] ?? '') }]))
    }));

    const normRows = parsedRows
      .map(row => ({
        name: String(row.name || '').replace(/\s+/g, ' ').trim(),
        originalName: String(row.originalName || row.name || '').replace(/\s+/g, ' ').trim(),
        nameConfidence: Number(row.nameConfidence || row.confidence || 0),
        nameMissing: !!row.nameMissing || !String(row.originalName || row.name || '').trim(),
        nameUncertain: !!(row.nameUncertain || row.review === 'review' || (Number(row.nameConfidence || row.confidence || 0) > 0 && Number(row.nameConfidence || row.confidence || 0) < 70)),
        studentIndex: Number(row.studentIndex || 0),
        rowNumber: row.rowNumber,
        note: String(row.note || '').trim(),
        values: (row.values && Object.keys(row.values).length)
          ? row.values
          : this.sheetTypes.reduce((acc, t, i) => {
              const v = row.marks?.[t];
              const val = v && typeof v === 'object' ? v.value : v;
              if (val !== undefined && val !== null && String(val).trim() !== '') acc['c' + (i + 1)] = val;
              return acc;
            }, {}),
        classHint: String(row.classHint || ''),
        review: String(row.review || ''),
        confidence: Number(row.confidence || 0),
        marks: this.sheetTypes.reduce((acc, t) => {
          const m = row.marks?.[t];
          if (m && typeof m === 'object') acc[t] = { value: m.value === '' || m.value == null ? '' : m.value, conf: Number(m.conf || 0), raw: m.raw || '', uncertain: !!m.uncertain };
          else acc[t] = { value: m === '' || m == null ? '' : m, conf: 0, raw: String(m ?? ''), uncertain: false };
          return acc;
        }, {})
      }))
      .filter(r => r.name || Object.values(r.marks).some(m => m.value !== ''));

    // Keep the real OCR rows (with their order and original names) for the
    // scan -> Excel fill path. Teacher edits are merged in by getScanFillRows().
    this.scanFilledRows = normRows;
    // Full-fidelity table read from the paper: every numeric column and the
    // observation, used to fill the teacher's own Excel file unchanged.
    const scanColumns = (ocrResult && Array.isArray(ocrResult.columns) && ocrResult.columns.length)
      ? ocrResult.columns.map(c => ({ key: c.key, label: c.label }))
      : this.sheetTypes.map((t, i) => ({ key: 'c' + (i + 1), label: t }));
    this.scanTable = {
      columns: scanColumns,
      rows: normRows.map(r => {
        const values = {};
        scanColumns.forEach(c => {
          const v = r.values ? r.values[c.key] : undefined;
          if (v !== undefined && v !== null && String(v).trim() !== '') values[c.key] = v;
        });
        return { name: r.name, values, note: r.note || '' };
      })
    };

    const signature = normRows.map(r => `${r.name}|${this.sheetTypes.map(t => r.marks?.[t]?.value ?? '').join(',')}`).join(';');
    const samePage = !!(previous && previous.signature === signature);

    this.scanEdits = {};
    this.scanUnmatched = [];
    this.scanUncertain = {};
    this.scanNameEdits = {};
    this.scanRowReviews = {};
    this.scanDeferredClasses = [];
    this.scanReview = {
      warnings: [...(ocrResult?.warnings || [])], uncertain: 0, matched: 0, created: 0,
      mode: classId ? 'class' : 'free', classId, signature
    };
    if (previous && !samePage) {
      this.scanReview.warnings.push('تمت إضافة صفحة جديدة إلى النقاط المعلقة؛ راجع كل الصفوف قبل الحفظ.');
    }

    const lowConf = (m) => m && (m.uncertain === true || (m.value !== '' && Number(m.conf) > 0 && Number(m.conf) < 70));
    const gradeValues = (row) => {
      const grades = {};
      const uncertain = {};
      this.sheetTypes.forEach(t => {
        const m = row.marks[t] || { value: '' };
        grades[t] = m.value === '' || m.value == null ? '' : m.value;
        if (lowConf(m)) { uncertain[t] = true; this.scanReview.uncertain++; }
      });
      return { grades, uncertain };
    };

    const selectedClass = classId ? DB.find('classes', classId) : null;
    const selectedKey = this.scanClassKey(selectedClass?.name || '');

    if (classId && students.length) {
      // Name-first association: one visual row keeps its own extracted name
      // and marks. A row is attached to a roster student only when that name
      // identifies the student uniquely; position is never a substitute.
      const assignments = new Map();
      const conflicts = [];
      normRows.forEach((row, idx) => {
        const hintKey = this.scanClassKey(row.classHint || '');
        if (hintKey && selectedKey && hintKey !== selectedKey) {
          this.scanDeferredClasses.push({
            className: row.classHint,
            rows: [{ name: row.originalName, grades: gradeValues(row).grades, note: row.note }]
          });
          this.scanReview.warnings.push(`صف للقسم "${row.classHint}" لم يُضف إلى "${selectedClass?.name || classId}"؛ غيّر القسم ثم أعد المسح لقراءته.`);
          return;
        }
        const match = this.matchScanStudentRow(row, students);
        const parsed = gradeValues(row);
        if (match.student) {
          const sid = match.student.id;
          row.studentId = sid;
          if (assignments.has(sid)) {
            conflicts.push(row.originalName || `صف ${idx + 1}`);
            return;
          }
          assignments.set(sid, { row, ...parsed });
        } else {
          const review = match.reason || row.review || '';
          if (review === 'ambiguous-name') {
            this.scanReview.warnings.push(`الاسم "${row.originalName}" مكرر أو مشابه؛ لم تُرتبط العلامة تلقائيًا.`);
          }
          this.scanUnmatched.push({
            name: row.originalName, grades: parsed.grades, note: row.note,
            uncertain: parsed.uncertain, review, nameConfidence: row.nameConfidence,
            nameUncertain: !!row.nameUncertain, classHint: row.classHint
          });
        }
      });

      if (conflicts.length) {
        this.scanReview.warnings.push(`${conflicts.length} صفًا يشير إلى تلميذ واحد؛ لم تُحفظ تلقائيًا.`);
      }

      assignments.forEach((entry, sid) => {
        const grades = { ...entry.grades };
        if (previous && !samePage && previous.edits[sid]) {
          this.sheetTypes.forEach(t => {
            const old = previous.edits[sid][t];
            if ((grades[t] === '' || grades[t] == null) && old !== '' && old != null) grades[t] = old;
          });
        }
        this.scanEdits[sid] = grades;
        const oldUncertain = (previous && !samePage) ? previous.uncertain[sid] : null;
        const mergedUncertain = oldUncertain ? { ...oldUncertain, ...entry.uncertain } : entry.uncertain;
        if (Object.keys(mergedUncertain).length) this.scanUncertain[sid] = mergedUncertain;
        const student = students.find(s => String(s.id) === String(sid));
        const needsNameReview = entry.row.nameMissing || entry.row.review === 'review' || entry.row.nameUncertain ||
          (entry.row.nameConfidence > 0 && entry.row.nameConfidence < 70);
        this.scanRowReviews[sid] = {
          extractedName: entry.row.originalName || this.studentName(student),
          confidence: entry.row.nameConfidence || 70,
          status: (Object.keys(mergedUncertain).length || needsNameReview) ? 'review' : 'ready',
          nameStatus: needsNameReview ? 'review' : 'ok'
        };
        if (previous && !samePage && previous.rowReviews?.[sid] && !entry.row.originalName) {
          this.scanRowReviews[sid] = { ...previous.rowReviews[sid], ...this.scanRowReviews[sid] };
        }
        if (previous && !samePage && previous.nameEdits?.[sid] !== undefined) {
          this.scanNameEdits[sid] = previous.nameEdits[sid];
        }
        if (this.lastScanFlashId == null) this.lastScanFlashId = sid;
        this.scanReview.matched++;
      });

      // A second page can contain different pupils from the first one. Keep
      // every earlier row that this page did not mention instead of dropping
      // its marks silently.
      if (previous && !samePage) {
        Object.entries(previous.edits || {}).forEach(([sid, values]) => {
          if (this.scanEdits[sid]) return;
          this.scanEdits[sid] = { ...values };
          if (previous.uncertain?.[sid]) this.scanUncertain[sid] = { ...previous.uncertain[sid] };
          if (previous.rowReviews?.[sid]) this.scanRowReviews[sid] = { ...previous.rowReviews[sid] };
          if (previous.nameEdits?.[sid] !== undefined) this.scanNameEdits[sid] = previous.nameEdits[sid];
        });
      }

      if (previous && !samePage && !ocrResult?.mergedAllPages && previous.unmatched.length) {
        this.scanUnmatched = [...previous.unmatched, ...this.scanUnmatched];
      }
      if (this.scanDeferredClasses.length) {
        this.scanReview.warnings.push(`${this.scanDeferredClasses.length} صفًا لقسم آخر مُنفصلة ولم تُخلط مع هذا القسم.`);
      }
      if (this.scanReview.warnings.some(w => /صفوف|مكرر|اسم|قسم|صف/.test(w))) {
        this.scanReview.warnings.push('راجع الأسماء والعلامات في الجدول قبل الحفظ.');
      }

      this.renderScanTable();
      const status = document.getElementById('scan-sheet-status');
      if (status) {
        const warn = this.scanReview.warnings.length ? ` • ${this.scanReview.warnings.length} تنبيه` : '';
        const unc = this.scanReview.uncertain ? ` • ${this.scanReview.uncertain} خانة تحتاج مراجعة` : '';
        status.textContent = normRows.length
          ? `تمت قراءة ${normRows.length} صف • تم ربط ${this.scanReview.matched} بالاسم • راجع الصفوف قبل الحفظ${unc}${warn}`
          : 'لم يتم التعرف على صفوف - تحقق من وضوح الصورة والإضاءة.';
      }
      this.updateScanReviewNote();
      return { total: normRows.length, matched: this.scanReview.matched };
    }

    normRows.forEach(row => {
      const parsed = gradeValues(row);
      this.scanUnmatched.push({
        name: row.originalName, grades: parsed.grades, note: row.note,
        uncertain: parsed.uncertain, review: row.review || (row.nameMissing ? 'missing-name' : (row.nameUncertain ? 'review' : '')),
        nameConfidence: row.nameConfidence, nameUncertain: !!row.nameUncertain, classHint: row.classHint
      });
      if (row.originalName) this.scanReview.created++;
    });
    if (previous && !samePage && !ocrResult?.mergedAllPages && previous.unmatched.length) {
      this.scanUnmatched = [...previous.unmatched, ...this.scanUnmatched];
    }
    this.renderScanTable();
    this.updateScanWorkspaceUi();
    const status = document.getElementById('scan-sheet-status');
    if (status) status.textContent = normRows.length
      ? `تم استخراج ${normRows.length} صف · راجع الأسماء/العلامات، تأكد من اسم القسم، ثم احفظ في دفتر النقاط`
      : 'لم يتم التعرف على نقاط — تأكد من وضوح الصورة والإضاءة.';
    this.updateScanReviewNote();
    return { total: normRows.length, matched: 0 };
  },

  updateScanReviewNote() {
    const el = document.getElementById('scan-review-note');
    const summary = document.getElementById('scan-board-summary');
    const r = this.scanReview;
    const students = this.countScanStudents();
    const marks = this.countScanMarks();
    const uncertain = this.countScanUncertain();
    if (summary) {
      summary.innerHTML = `
        <span class="scan-summary-pill">التلاميذ: ${students}</span>
        <span class="scan-summary-pill">العلامات: ${marks}</span>
        <span class="scan-summary-pill${uncertain ? ' is-warn' : ''}">للمراجعة: ${uncertain}</span>`;
    }
    if (!el) return;
    if (!r) { el.textContent = 'راجع الأسماء والعلامات قبل الحفظ في دفتر النقاط.'; el.style.display = 'block'; return; }
    const parts = ['راجع الأسماء والعلامات قبل الحفظ في دفتر النقاط. لا يتم تخمين القيم غير الواضحة.'];
    if (uncertain) parts.push(`${uncertain} خانة/اسم تحتاج تحققًا يدويًا.`);
    if (r.warnings?.length) parts.push(r.warnings[0]);
    el.textContent = parts.join(' ');
    el.style.display = 'block';
  },

  countScanStudents() {
    const rosterIds = new Set(Object.keys(this.scanEdits || {}).filter(id => Object.values(this.scanEdits[id] || {}).some(v => v !== '' && v != null)));
    (this.scanUnmatched || []).forEach(u => { if (String(u.name || '').trim()) rosterIds.add(`u:${u.name}`); });
    return rosterIds.size || (this.scanUnmatched || []).length;
  },

  countScanMarks() {
    let n = 0;
    Object.values(this.scanEdits || {}).forEach(g => Object.values(g || {}).forEach(v => { if (v !== '' && v != null) n++; }));
    (this.scanUnmatched || []).forEach(u => Object.values(u.grades || {}).forEach(v => { if (v !== '' && v != null) n++; }));
    return n;
  },

  countScanUncertain() {
    let n = 0;
    Object.values(this.scanUncertain || {}).forEach(u => n += Object.keys(u || {}).length);
    Object.values(this.scanRowReviews || {}).forEach(r => { if (r?.nameStatus === 'review') n++; });
    (this.scanUnmatched || []).forEach(u => {
      n += Object.keys(u.uncertain || {}).length;
      if (u.review && u.review !== 'other-class') n++;
    });
    return n;
  },

  // Writes the boxes into دفتر النقاط: updates a mark in place, adds it when
  // missing, and deletes it when the teacher cleared the box. Also stores the
  // الملاحظة texts on the student records and returns what was actually saved.
  commitGrades(classId, edits, unmatched, options) {
    const removeCleared = !options || options.removeCleared !== false;
    const createEmpty = !!(options && options.createEmpty);
    const dedupeUnmatched = !!(options && options.dedupeUnmatched);
    const noteEdits = (options && options.notes) || {};
    const cls = DB.find('classes', classId);
    const subject = (cls && cls.subject) || 'غير محدد';
    const students = DB.getStudentsByClass(classId);
    const existing = DB.get('grades') || [];
    let saved = 0;
    let notesSaved = 0;

    const saveNote = (studentId, text) => {
      const clean = String(text == null ? '' : text).trim();
      const student = DB.find('students', studentId);
      if (!student) return;
      const current = String(student.note || '');
      const avg = this.averageFromGrades(existing, studentId, classId);
      const auto = this.noteForAverage(avg);
      // An empty box or the automatic remark itself keeps the note automatic.
      const autoFlag = !clean || clean === auto;
      const note = autoFlag ? auto : clean;
      if (current === note && student.noteAuto === autoFlag) return;
      DB.update('students', studentId, { note, noteAuto: autoFlag });
      student.note = note; // keep the local copy in sync for later rows
      student.noteAuto = autoFlag;
      notesSaved++;
    };

    const indexOf = (studentId, type) => existing.findIndex(g =>
      String(g.studentId) === String(studentId) &&
      String(g.classId) === String(classId) &&
      this.gradeType(g) === type
    );

    const touchedGrades = [];
    const applyValue = (studentId, studentName, type, rawValue) => {
      const isEmpty = rawValue === '' || rawValue === null || rawValue === undefined;
      const idx = indexOf(studentId, type);

      if (isEmpty) {
        // Only the voice sheet treats a cleared box as a deletion; a scanned
        // paper may simply have missed a column, so never delete on its behalf.
        if (removeCleared && idx !== -1) {
          existing.splice(idx, 1);
          saved++;
        }
        return;
      }

      const grade = Number(rawValue);
      if (isNaN(grade)) return;

      if (idx !== -1) {
        existing[idx].grade = grade;
        if (!existing[idx].type) existing[idx].type = type;
        if (!existing[idx].title) existing[idx].title = type;
        touchedGrades.push(existing[idx]);
      } else {
        const rec = {
          id: DB._genId(),
          classId,
          studentId,
          studentName,
          grade,
          subject,
          type,
          title: type,
          date: this.getArabicDate(),
          createdAt: new Date().toISOString()
        };
        existing.push(rec);
        touchedGrades.push(rec);
      }
      saved++;
    };

    Object.keys(edits || {}).forEach(studentId => {
      const row = edits[studentId] || {};
      const student = students.find(s => String(s.id) === String(studentId));
      const name = student ? this.studentName(student) : '';
      Object.keys(row).forEach(type => {
        applyValue(student ? student.id : studentId, name, type, row[type]);
      });
    });

    (unmatched || []).forEach(u => {
      const grades = u.grades || {};
      const types = Object.keys(grades).filter(t =>
        grades[t] !== '' && grades[t] !== null && grades[t] !== undefined
      );
      const note = String(u.note || '').trim();
      if (!createEmpty && types.length === 0 && !note) return;
      let student = null;
      if (dedupeUnmatched) {
        const key = this.normalizeStudentName(u.name);
        const matches = key ? students.filter(s => this.normalizeStudentName(this.studentName(s)) === key) : [];
        // Re-import must update the same roster row, never create a twin.
        // Identical names inside one class are ambiguous: skip, do not guess.
        if (matches.length === 1) student = matches[0];
        else if (matches.length > 1) return;
      }
      if (!student) student = DB.add('students', { name: u.name, classId, note: '', noteAuto: true });
      types.forEach(type => applyValue(student.id, u.name, type, grades[type]));

      const avg = this.averageFromGrades(existing, student.id, classId);
      const auto = this.noteForAverage(avg);
      if (note) {
        DB.update('students', student.id, { note, noteAuto: note === auto });
        notesSaved++;
      } else if (auto) {
        DB.update('students', student.id, { note: auto, noteAuto: true });
        notesSaved++;
      }
    });

    Object.keys(noteEdits).forEach(studentId => saveNote(studentId, noteEdits[studentId]));

    if (saved > 0) {
      DB.set('grades', existing);
      touchedGrades.forEach(g => DB.track('grades', 'upsert', g));
    }

    // Every student whose note is automatic follows the marks just saved.
    DB.getStudentsByClass(classId).forEach(s => {
      if (this.isManualNote(s)) return;
      const avg = this.averageFromGrades(existing, s.id, classId);
      const note = this.noteForAverage(avg);
      if (String(s.note || '') !== note || s.noteAuto !== true) {
        DB.update('students', s.id, { note, noteAuto: true });
        notesSaved++;
      }
    });

    return { grades: saved, notes: notesSaved };
  },

  // "تم حفظ 3 نقطة و ملاحظتين" style feedback shared by both save paths.
  describeSaved(result) {
    const parts = [];
    if (result.grades > 0) parts.push(`${result.grades} نقطة`);
    if (result.notes > 0) parts.push(result.notes === 1 ? 'ملاحظة واحدة' : `${result.notes} ملاحظات`);
    return parts.join(' و ');
  },

  // Students created by voice during this session (they are already saved).
  describeNewStudents(count) {
    if (!count) return '';
    if (count === 1) return 'أُضيف تلميذ جديد';
    if (count === 2) return 'أُضيف تلميذان جديدان';
    return `أُضيف ${count} تلاميذ جدد`;
  },

  saveVoiceGrades() {
    const classId = document.getElementById('voice-class')?.value || this.currentClassId;
    if (!classId) {
      this.showToast('اختر القسم أولاً', 'error');
      return;
    }

    const newCount = this.voiceNewStudentIds.length;
    const result = this.commitGrades(classId, this.voiceEdits, this.voiceUnmatched, {
      notes: this.voiceNoteEdits
    });
    if (result.grades === 0 && result.notes === 0) {
      this.showToast('لا توجد نقاط للحفظ', 'error');
      return;
    }

    this.voiceEdits = {};
    this.voiceUnmatched = [];
    this.voiceNoteEdits = {};
    this.voicePendingName = '';
    this.voiceNewStudentIds = [];
    this.resetVoiceCursor();
    const added = this.describeNewStudents(newCount);
    this.showToast(`تم حفظ ${this.describeSaved(result)} بنجاح${added ? ` · ${added}` : ''}`, 'success');
    this.closeVoiceOverlay();
    if (this.currentScreen === 'grades') this.renderGradesTable();
  },

  // Scan → new class in one step. The class name comes from the sheet header,
  // stays editable, and an existing class with the same name is reused.
  normalizeScanClassName(value) {
    return String(value || '').toLowerCase()
      .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
      .replace(/[أإآٱ]/g, 'ا')
      .replace(/ى/g, 'ي')
      .replace(/ؤ/g, 'و')
      .replace(/ئ/g, 'ي')
      .replace(/ة/g, 'ه')
      .replace(/[^\u0621-\u064A\u0660-\u0669a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  },

  // Page markers are not part of the class identity. "2B — صفحة 2" and "2B"
  // must be recognised as the same class when rows are separated by heading.
  scanClassKey(value) {
    return this.normalizeScanClassName(String(value || '').replace(/(صفحة|page)\s*\d+/gi, ' '));
  },

  findClassByName(name) {
    const needle = this.normalizeScanClassName(name);
    if (!needle) return null;
    return (DB.get('classes') || []).find(c => this.normalizeScanClassName(c.name) === needle) || null;
  },

  suggestScanClassName(text, ocrResult = null) {
    const lines = [];
    if (ocrResult?.classHeadings?.length) lines.push(...ocrResult.classHeadings);
    if (ocrResult?.titleLines?.length) lines.push(...ocrResult.titleLines);
    const txt = String(text || this.scanText || this.scanOcrData?.text || '');
    if (txt) lines.push(...txt.split(/\n+/).map(l => l.trim()).filter(Boolean).slice(0, 8));
    const label = /(القسم|قسم|الفصل|فصل|الشعبة|شعبة|المستوى|مستوى|الصف|صف|class|section|grade|level)/i;
    const tableHeader = /(التلميذ|الاسم|اللقب|الفرض|اختبار|مراقبة|معدل|ملاحظة|العلامة|النقطة|رقم التسجيل)/i;
    for (const line of lines.slice(0, 12)) {
      if (tableHeader.test(line) || !label.test(line)) continue;
      const rawLine = line.replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '');
      // Class codes such as "2B", "3AS" are unambiguous and survive OCR
      // better than the Arabic heading word around them.
      const code = rawLine.match(/(?:^|\s)(\d{1,2})\s*([A-Za-z]{1,3})(?=\s|$)/);
      if (code) return (code[1] + code[2]).toUpperCase();
      const name = rawLine
        .replace(label, ' ').replace(/[:،,\-–—]/g, ' ').replace(/\s+/g, ' ').trim();
      // OCR often keeps a stray bracket or dot around the heading (" )قسم4").
      const cleanedName = name.replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
      if (!cleanedName || cleanedName.length > 80) continue;
      if (!/[A-Za-z\u0621-\u064A]/.test(cleanedName) && !/^\d{1,8}$/.test(cleanedName)) continue;
      if (this.detectScanHeaderField(cleanedName)) continue;
      return cleanedName;
    }
    for (const line of lines.slice(0, 4)) {
      const m = String(line).match(/^\d{3,8}$/);
      if (m) return m[0];
    }
    return '';
  },

  applyScanClassNameSuggestion(text, ocrResult = null) {
    const suggested = this.suggestScanClassName(text, ocrResult);
    const resultInput = document.getElementById('scan-result-class-name');
    if (resultInput && !this._scanResultClassNameTouched) {
      const value = suggested || this.scanTargetClassName || '';
      if (value) {
        resultInput.value = value;
        this.scanTargetClassName = value;
      }
    }
  },

  getScanTargetClassName() {
    const input = document.getElementById('scan-result-class-name');
    const raw = String(input?.value ?? this.scanTargetClassName ?? '').replace(/\s+/g, ' ').trim();
    return raw;
  },

  saveScanToClassbook() {
    const className = this.getScanTargetClassName();
    if (!className) {
      this.showToast('اكتب اسم القسم قبل الحفظ', 'error');
      document.getElementById('scan-result-class-name')?.focus?.();
      return;
    }

    const hasAny = this.countScanStudents() > 0 || this.countScanMarks() > 0;
    if (!hasAny) {
      this.showToast('لا توجد نتائج للمراجعة والحفظ', 'error');
      return;
    }

    const uncertain = this.countScanUncertain();
    const needsNameReview = (this.scanUnmatched || []).some(u => u.review && u.review !== 'other-class') ||
      Object.values(this.scanRowReviews || {}).some(r => r.status === 'review' || r.nameStatus === 'review');
    if (uncertain || needsNameReview) {
      const ok = window.confirm(`توجد ${uncertain} خانة/اسم تحتاج مراجعة. لن يتم تخمين القيم تلقائياً. هل راجعتها وتريد المتابعة بالحفظ؟`);
      if (!ok) { this.showToast('راجع النتائج المظللة ثم احفظ', 'error'); return; }
    }

    const existing = this.findClassByName(className);
    if (existing) {
      const ok = window.confirm(`القسم "${existing.name}" موجود بالفعل. هل تريد إضافة/تحديث النقاط فيه؟ لن يتم استبدال علامات موجودة بقيم مختلفة بدون تأكيد.`);
      if (!ok) return;
      this._saveScanToClass(existing, false);
      return;
    }

    const cls = DB.add('classes', { name: className, subject: '', subjects: [], year: '2025-2026' });
    this._saveScanToClass(cls, true);
  },

  _collectScanSaveRows(classId) {
    const roster = DB.getStudentsByClass(classId);
    const edits = {};
    const newStudents = [];
    const conflicts = [];
    const notes = { ...(this.scanNoteEdits || {}) };

    const ensureStudent = (name) => {
      const clean = String(name || '').replace(/\s+/g, ' ').trim();
      if (!clean) return null;
      const exact = roster.find(s => this.normalizeStudentName(this.studentName(s)) === this.normalizeStudentName(clean));
      if (exact) return exact;
      const student = { id: DB._genId(), classId: String(classId), name: clean, matricule: '', gender: '' };
      roster.push(student);
      newStudents.push(student);
      return student;
    };

    Object.entries(this.scanEdits || {}).forEach(([sid, grades]) => {
      const st = roster.find(s => String(s.id) === String(sid));
      if (!st) return;
      edits[String(sid)] = { ...(grades || {}) };
    });

    (this.scanUnmatched || []).forEach(u => {
      if (u.review === 'other-class') return;
      const sid = u.studentId ? String(u.studentId) : '';
      let st = sid ? roster.find(s => String(s.id) === sid) : null;
      if (!st) st = ensureStudent(u.name);
      if (!st) return;
      const target = String(st.id);
      if (!edits[target]) edits[target] = {};
      this.sheetTypes.forEach(t => {
        const value = u.grades?.[t];
        if (value !== '' && value != null && edits[target][t] === undefined) edits[target][t] = value;
      });
      if (u.note) notes[target] = u.note;
    });

    const existingGrades = DB.get('grades') || [];
    Object.entries(edits).forEach(([sid, grades]) => {
      this.sheetTypes.forEach(type => {
        const value = grades[type];
        if (value === '' || value == null) return;
        const existing = existingGrades.find(g => String(g.studentId) === String(sid) && String(g.classId) === String(classId) && g.type === type);
        if (existing && Number(existing.grade) !== Number(value)) {
          conflicts.push({ sid, type, oldValue: existing.grade, newValue: value, student: roster.find(s => String(s.id) === String(sid)) });
        }
      });
    });

    return { roster, edits, newStudents, conflicts, notes };
  },

  _saveScanToClass(cls, createdClass) {
    const classId = String(cls.id);
    const { edits, newStudents, conflicts, notes } = this._collectScanSaveRows(classId);

    if (conflicts.length) {
      const lines = conflicts.slice(0, 8).map(c => `- ${this.studentName(c.student)} / ${this.typeLabel(c.type)}: ${c.oldValue} ← ${c.newValue}`).join('\n');
      const ok = window.confirm(`توجد ${conflicts.length} علامة موجودة مسبقاً بقيم مختلفة:\n${lines}${conflicts.length > 8 ? '\n...' : ''}\n\nهل تريد استبدال هذه العلامات؟ اختر "إلغاء" للاحتفاظ بالقيم القديمة وعدم الكتابة فوقها.`);
      if (!ok) {
        conflicts.forEach(c => { if (edits[c.sid]) edits[c.sid][c.type] = c.oldValue; });
      }
    }

    // Persist new students
    newStudents.forEach(s => DB.add('students', s));

    const result = this.commitGrades(classId, edits, [], { removeCleared: false, notes });
    this.currentClassId = classId;
    this.scanTargetClassId = classId;
    this.scanTargetClassName = cls.name;
    const status = document.getElementById('scan-sheet-status');
    if (status) status.textContent = `تم حفظ ${this.describeSaved(result)} في دفتر النقاط: ${cls.name} ✓`;
    this.showToast(`${createdClass ? 'تم إنشاء القسم وحفظ' : 'تم حفظ'} ${this.describeSaved(result)} في دفتر النقاط`, 'success');
    this.renderGradesTable();
    this.renderScanTable();
    // open saved class
    this.currentClassId = classId;
    navigateTo('screen-grades');
    this.renderGrades();
  },

  saveScanGradesToNewClass() { return this.saveScanToClassbook(); },
  saveScanGrades() { return this.saveScanToClassbook(); },

  // ---------- Automatic class identification without pupil names ----------
  // A heading is authoritative only when it names a class exactly. Unreadable
  // or missing headings are held for manual correction, never guessed.
  // Explicit class codes such as 1AM1 / 6AM10 are valid headings in their own
  // right. Only a strict alphanumeric code is accepted; row marks (plain
  // numbers) are never promoted to class names.
  ocrClassTokens() {
    const ocr = this.scanOcrData || this._lastOcrResult || {};
    const lines = [
      ...((ocr.classHeadings || []).map(String)),
      ...((ocr.titleLines || []).map(String)),
      ...((ocr.words || []).map(w => String(w?.text || ''))),
      ...String(this.scanText || '').split(/\n+/).map(String)
    ];
    const found = [];
    lines.forEach(line => {
      const clean = String(line || '')
        .replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '')
        .replace(/[٬،,:;|[\](){}]/g, ' ')
        .replace(/\s+/g, ' ').trim();
      const re = /(?:^|\s)(\d{1,2}[A-Za-z\u0621-\u064A]{1,4}\d{1,3})(?=\s|$)/g;
      let m;
      while ((m = re.exec(clean))) found.push(m[1]);
      // Tesseract sometimes splits the leading digit from the rest of a Latin
      // class code. Only join immediate neighbours on one short line.
      if (clean.length <= 40) {
        const joined = clean.replace(/(\d{1,2})\s+([A-Za-z]{1,4}\d{1,3})(?=\s|$)/g, '$1$2');
        if (joined !== clean) {
          let j;
          const re2 = /(?:^|\s)(\d{1,2}[A-Za-z]{1,4}\d{1,3})(?=\s|$)/g;
          while ((j = re2.exec(joined))) found.push(j[1]);
        }
      }
    });
    return found;
  },

  autoScanClassHeading() {
    const sources = [
      ...((this.scanOcrData && this.scanOcrData.classHeadings) || []),
      this.suggestScanClassName(this.scanText, this.scanOcrData || this._lastOcrResult),
      ...this.ocrClassTokens(),
      ...((this.scanUnmatched || []).map(u => String(u.classHint || '').trim()).filter(Boolean)),
      ...((this.scanDeferredClasses || []).map(d => String(d.className || '').trim()).filter(Boolean))
    ];
    for (const raw of sources) {
      const name = String(raw || '')
        .replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '')
        .replace(/\s+/g, ' ').trim();
      if (name.length < 2 || name.length > 80) continue;
      if (!/[A-Za-z\u0621-\u064A]/.test(name) && !/^\d{3,8}$/.test(name)) continue;
      if (this.normalizeScanClassName(name)) return name;
    }
    return '';
  },

  findOrCreateClassExact(name) {
    // Page markers are not part of class identity. Everything else that makes
    // the code unique is preserved verbatim so similar names stay separate.
    const clean = String(name || '')
      .replace(/(صفحة|page)\s*\d+/gi, ' ')
      .replace(/\s+/g, ' ').trim()
      .replace(/^[\s\-–—:،,()[\]]+|[\s\-–—:،,()[\]]+$/g, '');
    const key = this.normalizeScanClassName(clean);
    if (!key) return { cls: null, created: false, reason: 'missing-heading' };
    const cls = (DB.get('classes') || []).find(c => this.normalizeScanClassName(c.name) === key) || null;
    if (cls) return { cls, created: false };
    const created = DB.add('classes', { name: clean, subject: '', subjects: [], year: '2025-2026' });
    return { cls: created, created: true };
  },

  unassignedBatchKey(classId, rows, source) {
    const payload = rows.map(r =>
      `${r.order}:${this.sheetTypes.map(t => r.marks?.[t] ?? '').join(',')}:${r.note || ''}`).join(';');
    let h = 5381;
    for (let i = 0; i < payload.length; i++) h = ((h << 5) + h + payload.charCodeAt(i)) >>> 0;
    return `${source}|${classId}|${h.toString(36)}|${rows.length}`;
  },

  saveUnassignedMarkRows({ className, classId, rows, source }) {
    const batchKey = this.unassignedBatchKey(classId, rows, source);
    if ((DB.get('unassignedMarks') || []).some(x => x.batchKey === batchKey)) {
      return { stored: false, duplicate: true, count: 0 };
    }
    DB.add('unassignedMarks', {
      className, classId, source, batchKey, status: 'unassigned',
      rows: rows.map((r, i) => ({ ...r, order: Number.isFinite(r.order) ? r.order : i + 1 }))
    });
    return { stored: true, duplicate: false, count: rows.length };
  },

  // Marks with no reliable identity are kept as ordered unassigned rows in
  // their own class. They never create or overwrite a roster student.
  autoImportScanMarks() {
    const groups = new Map();
    const addRow = (key, name, row) => {
      if (!groups.has(key)) groups.set(key, { name, rows: [] });
      groups.get(key).rows.push(row);
    };
    const globalName = this.autoScanClassHeading();
    (this.scanUnmatched || []).forEach((u, idx) => {
      if (String(u.name || '').trim() || u.review === 'other-class') return;
      const hint = String(u.classHint || '').trim();
      const key = hint ? this.scanClassKey(hint) : (globalName ? this.scanClassKey(globalName) : '');
      if (!key) return;
      addRow(key, hint || globalName, {
        order: idx + 1, marks: { ...(u.grades || {}) },
        note: u.note || '', uncertain: u.uncertain || {}
      });
    });
    (this.scanDeferredClasses || []).forEach(d => {
      const hint = String(d.className || '').trim();
      if (!hint) return;
      (d.rows || []).forEach((r, i) => {
        if (String(r.name || '').trim()) return;
        addRow(this.scanClassKey(hint), hint, {
          order: i + 1, marks: { ...(r.grades || {}) }, note: r.note || '', uncertain: {}
        });
      });
    });

    const result = { ok: false, imported: [], skipped: [], createdClasses: [], duplicate: false };
    if (!groups.size) {
      this.showToast('لا توجد علامات بلا أسماء؛ استخدم حفظ الأسماء إن وُجدت الأسماء', 'error');
      return result;
    }
    groups.forEach(group => {
      if (!group.rows.length) return;
      const { cls, created } = this.findOrCreateClassExact(group.name);
      if (!cls) {
        result.skipped.push({ name: group.name, reason: 'missing-heading', rows: group.rows.length });
        return;
      }
      const saved = this.saveUnassignedMarkRows({
        className: group.name, classId: String(cls.id), rows: group.rows, source: 'scan'
      });
      if (created) result.createdClasses.push(group.name);
      if (saved.duplicate) {
        result.duplicate = true;
        result.skipped.push({ name: group.name, reason: 'already-imported', rows: group.rows.length });
      } else {
        result.imported.push({ name: group.name, classId: String(cls.id), rows: saved.count });
      }
      if (this.scanTargetClassId === '' && group.name) {
        this.scanTargetClassName = this.scanTargetClassName || group.name;
      }
    });
    result.ok = result.imported.length > 0;
    const total = result.imported.reduce((a, b) => a + b.rows, 0);
    const status = document.getElementById('scan-sheet-status');
    if (status) appSetUiText(status, total
      ? `تم استيراد ${total} علامة بلا اسم في ${result.imported.length} قسم ✓`
      : 'لم يُستورد شيء؛ راجع عنوان القسم ثم أعد المسح.');
    if (total) this.showToast(`تم استيراد العلامات حسب عنوان القسم${result.createdClasses.length ? ' وإنشاء أقسام جديدة' : ''}`, 'success');
    else this.showToast('تعذر تحديد القسم بدقة؛ لم تُحفظ علامات', 'error');
    return result;
  },

  // Administration workbook: the worksheet name is the exact class name.
  // Identity columns are deliberately ignored — marks stay unassigned.
  autoImportWorkbookClasses(wb) {
    const result = { ok: false, imported: [], skipped: [], createdClasses: [], duplicate: false };
    (wb?.worksheets || []).forEach(ws => {
      const name = String(ws?.name || '').replace(/\s+/g, ' ').trim();
      const key = this.normalizeScanClassName(name);
      if (!key || /^(sheet\d*|ورقة\s*\d*|feuille\s*\d*)$/i.test(name)) {
        result.skipped.push({ sheet: name, reason: 'missing-heading' });
        return;
      }
      // Several worksheets/pages may belong to the same class. Page markers
      // are not part of the class identity; route them to the exact base name.
      const canonical = name.replace(/(صفحة|page)\s*\d+/gi, ' ')
        .replace(/[()[\]\-–—]/g, ' ').replace(/\s+/g, ' ').trim();
      const mapping = this.detectOfficialSheetMapping(ws);
      const cols = mapping.colMap || {};
      const types = [
        ['المراقبة المستمرة', cols.cc],
        ['الفرض', cols.devoir || cols.f1 || cols.f2],
        ['اختبار', cols.exam]
      ].filter(([, c]) => Number(c) > 0);
      if (!types.length) { result.skipped.push({ sheet: name, reason: 'no-grade-columns' }); return; }
      const rows = [];
      const start = Math.max(1, Number(mapping.dataStart) || 1);
      for (let r = start; r <= ws.rowCount; r++) {
        const marks = {};
        let hasMark = false;
        types.forEach(([t, c]) => {
          const raw = this.excelCellText(ws.getRow(r).getCell(c));
          const value = this.toAsciiDigits(String(raw ?? '').trim());
          if (value !== '' && Number.isFinite(Number(value))) {
            marks[t] = Number(value);
            hasMark = true;
          }
        });
        if (hasMark) rows.push({ order: rows.length + 1, sourceRow: r, marks, note: '' });
      }
      if (!rows.length) { result.skipped.push({ sheet: name, reason: 'no-marks' }); return; }
      const { cls, created } = this.findOrCreateClassExact(canonical);
      const saved = this.saveUnassignedMarkRows({
        className: cls.name, classId: String(cls.id), rows, source: 'workbook'
      });
      if (created) result.createdClasses.push(cls.name);
      if (saved.duplicate) {
        result.duplicate = true;
        result.skipped.push({ sheet: name, reason: 'already-imported', rows: rows.length });
      } else {
        result.imported.push({ name: cls.name, classId: String(cls.id), rows: saved.count, sheet: name });
      }
    });
    result.ok = result.imported.length > 0;
    if (result.ok) {
      const total = result.imported.reduce((a, b) => a + b.rows, 0);
      this.showToast(`تم استيراد ${total} صفًا من الملف الإداري حسب أسماء الأقسام`, 'success');
    }
    return result;
  },

  async handleAutoWorkbookFile(e) {
    const file = e.target?.files?.[0];
    if (!file) return;
    try {
      this.showToast('جارٍ قراءة الملف الإداري...', 'info');
      await this.ensureExcelJS();
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(await file.arrayBuffer());
      this.neutralizeExcelStrike(wb);
      const result = this.autoImportWorkbookClasses(wb);
      const status = document.getElementById('scan-sheet-status');
      const total = result.imported.reduce((a, b) => a + b.rows, 0);
      if (status) appSetUiText(status, total
        ? `تم استيراد ${total} صفًا في ${result.imported.length} قسم حسب اسم كل ورقة ✓`
        : 'لم يُستورد شيء؛ تحقق من أسماء الأوراق ثم أعد المحاولة.');
      if (!total) this.showToast('لم يُعرف اسم قسم من الملف؛ لم تُحفظ علامات', 'error');
    } catch (err) {
      console.error(err);
      this.showToast('تعذّر قراءة ملف Excel. تأكد أنه ملف .xlsx صالح', 'error');
    } finally {
      if (e.target) e.target.value = '';
    }
  },

  rerecordVoice() {
    const transcript = document.getElementById('voice-transcript');
    if (transcript) transcript.textContent = '';
    const results = document.getElementById('voice-results');
    if (results) results.innerHTML = '';
    this.voiceEdits = {};
    this.voiceUnmatched = [];
    this.voiceNoteEdits = {};
    this.voicePendingName = '';
    this.voiceNewStudentIds = [];
    this.resetVoiceCursor();
    this.renderVoiceTable();
    this.refreshVoiceCursor(true);
    if (typeof VoiceGrading !== 'undefined') VoiceGrading.stop();
    // Let the previous session finish shutting down before starting again.
    setTimeout(() => this.toggleVoice(), 300);
  },

  openVoiceOverlay() {
    const overlay = document.getElementById('voice-overlay');
    if (!overlay) return;
    overlay.classList.add('active');
    const bottomNav = document.getElementById('bottom-nav');
    if (bottomNav) bottomNav.style.display = 'none';
    document.body.classList.add('hide-bottom-nav');
    this.populateVoiceSelectors();
    this.populateVoiceColumns();
    this.applyVoiceModeUi();
    this.voiceEdits = {};
    this.voiceUnmatched = [];
    this.voiceNoteEdits = {};
    this.voicePendingName = '';
    this.voiceNewStudentIds = [];
    this.resetVoiceCursor();
    this.renderVoiceTable();
    this.refreshVoiceCursor(false);
    // Start listening immediately — one tap, no extra step.
    this.toggleVoice();
  },

  closeVoiceOverlay() {
    document.getElementById('voice-overlay')?.classList.remove('active');
    // A half-heard name must not survive into the next session.
    this.voicePendingName = '';
    this.voiceNewStudentIds = [];
    // Always: the recogniser may still be opening (permission dialog) even
    // though isRecording is not true yet.
    if (typeof VoiceGrading !== 'undefined') VoiceGrading.stop();
    document.getElementById('mic-btn')?.classList.remove('recording');
    const status = document.getElementById('voice-status');
    if (status) status.textContent = 'اضغط على المايك للبدء';
    const onHome = this.currentScreen === 'home';
    const bottomNav = document.getElementById('bottom-nav');
    if (bottomNav) bottomNav.style.display = onHome ? '' : 'none';
    document.body.classList.toggle('hide-bottom-nav', !onHome);
  },

  renderHome() {
    this.setDate();
    this.setGreeting();
  },

  renderGrades() {
    const classSelect = document.getElementById('grades-class-select');
    const classes = DB.get('classes') || [];

    if (classSelect) {
      classSelect.innerHTML = '<option value="">اختر القسم</option>' +
        classes.map(c => `<option value="${this.escapeHtml(c.id)}">${this.escapeHtml(c.name)}</option>`).join('');

      if (!this.currentClassId && classes.length > 0) {
        this.currentClassId = String(classes[0].id);
      }
      if (this.currentClassId) classSelect.value = this.currentClassId;
    }

    this.renderGradesTable();
    this.updateGradesClassActions();
  },

  updateGradesClassActions() {
    const wrap = document.getElementById('grades-class-actions');
    if (!wrap) return;
    const id = this.currentClassId || document.getElementById('grades-class-select')?.value || '';
    wrap.style.display = id ? 'flex' : 'none';
  },

  studentName(s) {
    if (!s) return '';
    if (s.name) return s.name;
    const first = String(s.firstName || '').trim();
    const last = String(s.lastName || '').trim();
    const full = `${first} ${last}`.trim();
    return full || first || last || '';
  },

  // Grades created by the sample data use `title`; everything written by the
  // app uses `type`. Accept both so no mark ever disappears. Old exports used
  // "فرض 1"/"فرض 2"; treat them as "الفرض" so existing data stays visible.
  gradeType(g) {
    const t = (g && (g.type || g.title)) || '';
    if (t === 'فرض 1' || t === 'فرض 2') return 'الفرض';
    return t;
  },

  // الملاحظة is written from the المعدل unless the teacher types their own.
  // The ranges the app uses (Algerian 20-point scale):
  //   18–20 ممتاز · 15–17.99 جيد جدا · 12–14.99 جيد
  //   10–11.99 مقبول · 0–9.99 ضعيف
  noteForAverage(avg) {
    if (avg === null || avg === undefined || avg === '' || isNaN(Number(avg))) return '';
    const n = Number(avg);
    if (n >= 18) return 'ممتاز';
    if (n >= 15) return 'جيد جدا';
    if (n >= 12) return 'جيد';
    if (n >= 10) return 'مقبول';
    return 'ضعيف';
  },

  // A note the teacher typed (or an older note saved before auto-notes
  // existed) must never be overwritten by the average.
  isManualNote(student) {
    if (!student) return false;
    if (student.noteAuto === false) return true;
    return student.noteAuto === undefined && String(student.note || '').trim() !== '';
  },

  // What the board shows: the manual text, or the remark for this average.
  effectiveNote(student, avg) {
    if (!student) return '';
    if (this.isManualNote(student)) return student.note || '';
    return this.noteForAverage(avg);
  },

  // Average of every mark stored for one student (the same number the
  // gradebook's المعدل column shows). null = no marks at all.
  averageFromGrades(grades, studentId, classId) {
    const nums = (grades || [])
      .filter(g => String(g.studentId) === String(studentId) &&
        (!classId || String(g.classId) === String(classId)))
      .map(g => Number(g.grade))
      .filter(n => !isNaN(n));
    return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null;
  },

  // Persist the automatic remark for one student after their marks changed.
  syncStudentNote(studentId, avg) {
    const student = DB.find('students', studentId);
    if (!student || this.isManualNote(student)) return;
    const note = this.noteForAverage(avg);
    const current = String(student.note || '');
    if (current !== note || student.noteAuto !== true) {
      DB.update('students', studentId, { note, noteAuto: true });
      student.note = note;
      student.noteAuto = true;
    }
  },

  renderGradesTable() {
    const table = document.getElementById('grades-table');
    if (!table) return;
    const tbody = table.querySelector('tbody');
    if (!tbody) return;

    const classId = this.currentClassId;
    if (!classId) {
      tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;padding:30px;color:var(--text-muted);">اختر القسم لعرض النقاط</td></tr>';
      return;
    }

    let students = DB.getStudentsByClass(classId);
    const grades = DB.getGradesByClass(classId);

    if (students.length === 0) {
      // Safety fallback: if class IDs were stored inconsistently, show students
      // whose grades belong to this class instead of hiding them.
      const gradeStudentIds = [...new Set((grades || []).map(g => String(g.studentId)))];
      if (gradeStudentIds.length) {
        const all = DB.get('students') || [];
        students = all.filter(s => gradeStudentIds.includes(String(s.id)));
      }
    }

    if (students.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;padding:30px;color:var(--text-muted);">لا يوجد تلاميذ في هذا القسم</td></tr>';
      return;
    }

    const rowCount = Math.max(students.length, 50);

    const rows = [];
    for (let i = 0; i < rowCount; i++) {
      const s = students[i];

      if (!s) {
        rows.push(`<tr class="grade-row-empty">
          <td><strong>${i + 1}</strong></td>
          <td></td>
          <td></td>
          <td></td>
          <td></td>
          <td></td>
          <td></td>
        </tr>`);
        continue;
      }

      const sg = grades.filter(g => String(g.studentId) === String(s.id));
      const cc = sg.find(g => this.gradeType(g) === 'المراقبة المستمرة');
      const devoir = sg.find(g => this.gradeType(g) === 'الفرض');
      const test = sg.find(g => this.gradeType(g) === 'اختبار');
      const avg = sg.length > 0 ? (sg.reduce((sum, g) => sum + g.grade, 0) / sg.length) : null;
      const avgCls = avg === null ? '' : avg >= 10 ? 'grade-good' : avg >= 8 ? 'grade-ok' : 'grade-bad';
      const note = this.effectiveNote(s, avg);

      rows.push(`<tr>
        <td><strong>${i + 1}</strong></td>
        <td>${this.escapeAttr(this.studentName(s))}</td>
        <td contenteditable="true" data-student="${s.id}" data-type="المراقبة المستمرة" class="grade-cell">${cc ? cc.grade : ''}</td>
        <td contenteditable="true" data-student="${s.id}" data-type="الفرض" class="grade-cell">${devoir ? devoir.grade : ''}</td>
        <td contenteditable="true" data-student="${s.id}" data-type="اختبار" class="grade-cell">${test ? test.grade : ''}</td>
        <td class="${avgCls}"><strong>${avg === null ? '-' : this.formatGrade(avg, 20)}</strong></td>
        <td class="note-cell"><input class="note-input" type="text" maxlength="60" placeholder="—"
          title="الملاحظة تُكتب تلقائياً من المعدل — يمكنك تعديلها"
          data-student="${s.id}" value="${this.escapeAttr(note)}"></td>
      </tr>`);
    }

    tbody.innerHTML = rows.join('');

    tbody.querySelectorAll('.grade-cell').forEach(cell => {
      cell.addEventListener('blur', () => this.handleGradeEdit(cell));
      cell.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); cell.blur(); }
      });
    });

    tbody.querySelectorAll('.note-input').forEach(input => {
      input.addEventListener('change', () => this.handleNoteEdit(input));
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); input.blur(); }
      });
    });
  },

  // الملاحظة typed straight into the gradebook row. A typed note is manual:
  // the average will not overwrite it. Clearing it hands the note back to
  // the automatic rule when the value matches the computed remark.
  handleNoteEdit(input) {
    const studentId = input.dataset.student;
    if (!studentId) return;
    const student = DB.find('students', studentId);
    if (!student) return;

    const note = input.value.trim();
    const current = student.note || '';
    input.value = note;

    const classId = this.currentClassId;
    const avg = this.averageFromGrades(DB.get('grades'), studentId, classId);
    const auto = this.noteForAverage(avg);

    // An emptied box (or the exact automatic remark) hands the note back to
    // the average. Anything else is the teacher's own text.
    if (!note || note === auto) {
      input.value = auto;
      if (current !== auto || student.noteAuto !== true) {
        DB.update('students', studentId, { note: auto, noteAuto: true });
        this.showToast(note ? 'الملاحظة تلقائية' : 'عادت الملاحظة التلقائية', 'success');
      }
      return;
    }

    if (note === current && student.noteAuto === false) return;
    DB.update('students', studentId, { note, noteAuto: false });
    this.showToast('تم حفظ الملاحظة', 'success');
  },

  handleGradeEdit(cell) {
    const studentId = cell.dataset.student;
    const type = cell.dataset.type;
    const value = parseFloat(cell.textContent.trim());
    const classId = this.currentClassId;

    if (!studentId || !type || !classId) return;

    const existing = DB.get('grades') || [];
    const idx = existing.findIndex(g =>
      String(g.studentId) === String(studentId) &&
      this.gradeType(g) === type &&
      String(g.classId) === String(classId)
    );

    if (isNaN(value) || value === '') {
      if (idx !== -1) {
        const removed = existing.splice(idx, 1)[0];
        DB.set('grades', existing);
        if (removed) DB.track('grades', 'delete', removed);
      }
      this.syncStudentNote(studentId, this.averageFromGrades(existing, studentId, classId));
      this.renderGradesTable();
      return;
    }

    const grade = Math.min(20, Math.max(0, value));
    if (idx !== -1) {
      existing[idx].grade = grade;
      DB.set('grades', existing);
      DB.track('grades', 'upsert', existing[idx]);
    } else {
      const student = DB.find('students', studentId);
      DB.add('grades', {
        classId,
        studentId,
        studentName: student ? this.studentName(student) : '',
        grade,
        type,
        title: type,
        subject: DB.get('classes').find(c => String(c.id) === String(classId))?.subject || '',
        date: this.getArabicDate()
      });
    }
    this.syncStudentNote(studentId, this.averageFromGrades(DB.get('grades'), studentId, classId));
    this.renderGradesTable();
  },

  showClassStudents() {
    const classId = this.currentClassId;
    if (!classId) { this.showToast('اختر القسم أولاً', 'error'); return; }
    const cls = DB.find('classes', classId);
    const students = DB.getStudentsByClass(classId);

    const content = students.length > 0
      ? `<div class="student-list">${students.map(s =>
          `<div class="student-list-item">
            <span>${this.escapeHtml(this.studentName(s))}</span>
            <div style="display:flex;gap:4px;align-items:center;">
              <span style="font-size:11px;color:var(--text-muted);">${this.escapeHtml(s.matricule || '')}</span>
              <button class="btn-icon" onclick="App.removeStudent(${this.inlineJsArg(s.id)})"><span class="ui-icon ui-icon--sm" data-icon="trash"></span></button>
            </div>
          </div>`).join('')}</div>`
      : '<div class="empty-state"><div class="emoji"><span class="ui-icon ui-icon--sm" data-icon="users"></span></div><h3>لا تلاميذ</h3><p>أضف تلميذاً للبدء</p></div>';

    this.showModal(`${cls?.name || ''} — التلاميذ (${students.length})`, content, [
      { label: 'إغلاق', class: 'btn btn-secondary', action: () => this.hideModal() },
      { label: 'مسح نقاط لهذا القسم', class: 'btn btn-outline', action: () => { this.hideModal(); this.openScanScreen({ classId }); } },
      { label: 'تعبئة ملف إداري', class: 'btn btn-outline', action: () => { this.hideModal(); this.currentClassId = classId; this.startClassWorkbookFill(cls?.name || ''); } },
      { label: '+ تلميذ', class: 'btn btn-primary', action: () => { this.hideModal(); this.showAddStudentModal(classId); } }
    ]);
  },

  removeStudent(studentId) {
    DB.remove('students', studentId);
    const sid = String(studentId);
    const grades = DB.get('grades') || [];
    const removedGrades = grades.filter(g => String(g.studentId) === sid);
    if (removedGrades.length) {
      DB.set('grades', grades.filter(g => String(g.studentId) !== sid));
      removedGrades.forEach(g => DB.track('grades', 'delete', g));
    }
    const att = DB.get('attendance') || [];
    const removedAtt = att.filter(a => String(a.studentId) === sid);
    if (removedAtt.length) {
      DB.set('attendance', att.filter(a => String(a.studentId) !== sid));
      removedAtt.forEach(a => DB.track('attendance', 'delete', a));
    }
    this.showToast('تم حذف التلميذ', 'success');
    this.renderGradesTable();
    this.renderScanTable();
    this.showClassStudents();
  },

  renderScan() {
    this.renderScanPages();
    this.renderScanTable();
    this.updateScanWorkspaceUi();
  },

  resetScanState() {
    this.scanText = '';
    this.scanImageData = null;
    this.scanOcrData = null;
    this.scanEdits = {};
    this.scanUnmatched = [];
    this.scanNoteEdits = {};
    this.scanUncertain = {};
    this.scanNameEdits = {};
    this.scanRowReviews = {};
    this.scanDeferredClasses = [];
    this.scanReview = null;
    this.scanPages = [];
    this.scanActivePageIndex = -1;
    this.scanTargetClassId = this.scanTargetClassId || '';
    this.scanTargetClassName = '';
    this.scanOcrImageW = 0;
    this.scanOcrImageH = 0;
    this.scanFilledRows = [];
    this.scanTable = { columns: [], rows: [] };
    this._lastOcrResult = null;
    this._scanResultClassNameTouched = false;
    this._scanNextPickAppends = false;
    this._scanRetakePageIndex = -1;
    this._scanQueued = false;
    this._scanAbort = false;
    const resultClassInput = document.getElementById('scan-result-class-name');
    if (resultClassInput) resultClassInput.value = '';
    this.setScanProgress('', false);
  },

  openScanScreen(options = {}) {
    const targetClassId = options.classId ? String(options.classId) : '';
    if (targetClassId) {
      this.scanTargetClassId = targetClassId;
      const cls = DB.find('classes', targetClassId);
      if (cls && !this._scanResultClassNameTouched) {
        this.scanTargetClassName = cls.name || '';
        const input = document.getElementById('scan-result-class-name');
        if (input) input.value = this.scanTargetClassName;
      }
    }
    navigateTo('screen-scan');
    this.updateScanWorkspaceUi();
    if (!this.scanPages.length) {
      this.startScanCamera();
    }
  },

  leaveScanScreen() {
    this.closeCamera();
    navigateTo('screen-home');
  },

  startScanCamera(options = {}) {
    this._scanNextPickAppends = !!options.appendPage;
    this._scanRetakePageIndex = -1;
    this.openCamera();
  },

  retakeScanPage() {
    if (!this.scanPages.length) { this.startScanCamera(); return; }
    const idx = this.scanActivePageIndex >= 0 ? this.scanActivePageIndex : this.scanPages.length - 1;
    this._scanRetakePageIndex = idx;
    this._scanNextPickAppends = false;
    this.openCamera();
  },

  updateScanWorkspaceUi() {
    const hasPages = (this.scanPages || []).length > 0;
    const entry = document.getElementById('scan-camera-entry');
    const workspace = document.getElementById('scan-workspace');
    if (entry) entry.style.display = hasPages ? 'none' : 'block';
    if (workspace) workspace.style.display = hasPages ? 'block' : 'none';
    const previewWrap = document.getElementById('scan-preview-wrap');
    if (previewWrap) previewWrap.style.display = hasPages ? 'block' : 'none';
    const resultsWrap = document.getElementById('scan-results-wrap');
    if (resultsWrap) resultsWrap.style.display = hasPages ? 'block' : 'none';
  },

  renderScanPages() {
    const list = document.getElementById('scan-pages-list');
    if (!list) return;
    const pages = this.scanPages || [];
    if (!pages.length) { list.innerHTML = ''; return; }
    list.innerHTML = pages.map((p, i) => `
      <button type="button" class="scan-page-thumb${i === this.scanActivePageIndex ? ' active' : ''}" data-scan-page="${i}" title="${this.escapeHtml(p.scanSource || ('صفحة ' + (i + 1)))}">
        <img src="${/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(String(p.dataUrl || '')) ? this.escapeHtml(p.dataUrl) : ''}" alt="صفحة ${i + 1}">
        <span>${i + 1}${p.scanSource ? ' · ' + this.escapeHtml(p.scanSource) : ''}</span>
      </button>`).join('');
    list.querySelectorAll('[data-scan-page]').forEach(btn => {
      btn.addEventListener('click', () => this.selectScanPage(Number(btn.dataset.scanPage)));
    });
  },

  selectScanPage(index) {
    const pages = this.scanPages || [];
    if (index < 0 || index >= pages.length) return;
    this.scanActivePageIndex = index;
    const page = pages[index];
    this.scanImageData = page.dataUrl;
    const img = document.getElementById('scan-preview');
    if (img) img.src = page.dataUrl;
    this.renderScanPages();
    this.updateScanWorkspaceUi();
  },

  async openCamera() {
    const overlay = document.getElementById('camera-overlay');
    const video = document.getElementById('camera-video');
    if (!overlay || !video) { this.pickScanImage(); return; }

    if (!navigator.mediaDevices?.getUserMedia) {
      this.pickScanImage();
      return;
    }

    // A double tap used to fire two getUserMedia calls; the first stream was
    // then overwritten and never stopped (camera kept busy).
    if (this._openingCamera) return;
    this._openingCamera = true;
    try {
      this.stopCameraStream();
      this.cameraStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false
      });
      video.srcObject = this.cameraStream;
      await video.play().catch(() => {});
      overlay.classList.add('active');
    } catch (err) {
      console.warn('Camera open failed', err);
      this.showToast('تعذّر فتح الكاميرا. يمكنك اختيار صورة من الجهاز.', 'error');
      this.pickScanImage();
    } finally {
      this._openingCamera = false;
    }
  },

  async switchCamera() {
    const video = document.getElementById('camera-video');
    if (!video || !this.cameraStream) return;
    const track = this.cameraStream.getVideoTracks()[0];
    const current = track?.getSettings?.().facingMode;
    this.stopCameraStream();
    try {
      this.cameraStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: current === 'environment' ? 'user' : 'environment' } },
        audio: false
      });
      video.srcObject = this.cameraStream;
      await video.play().catch(() => {});
    } catch (err) {
      this.showToast('تعذّر تبديل الكاميرا', 'error');
    }
  },

  cancelScanRun() {
    if (this._scanProcessing) this._scanAbort = true;
    this._scanQueued = false;
  },

  stopCameraStream() {
    if (this.cameraStream) {
      this.cameraStream.getTracks().forEach(t => t.stop());
      this.cameraStream = null;
    }
  },

  closeCamera() {
    this.stopCameraStream();
    const overlay = document.getElementById('camera-overlay');
    if (overlay) overlay.classList.remove('active');
    const video = document.getElementById('camera-video');
    if (video) video.srcObject = null;
  },

  capturePhoto() {
    const video = document.getElementById('camera-video');
    if (!video || !video.videoWidth) {
      this.showToast('انتظر حتى تظهر الصورة', 'error');
      return;
    }

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);

    this.closeCamera();
    this.processScanImage(canvas.toDataURL('image/jpeg', 0.92), {
      appendPage: this._scanNextPickAppends,
      retakeIndex: this._scanRetakePageIndex
    });
    this._scanNextPickAppends = false;
    this._scanRetakePageIndex = -1;
  },

  pickScanImage() {
    const input = document.getElementById('scan-file-input');
    if (input) input.click();
  },

  handleScanFile(file, options = {}) {
    if (!file || !file.type.startsWith('image/')) {
      this.showToast('الرجاء اختيار صورة', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = (e) => this.processScanImage(e.target.result, {
      appendPage: !!options.appendPage,
      retakeIndex: Number.isInteger(this._scanRetakePageIndex) ? this._scanRetakePageIndex : -1
    });
    reader.readAsDataURL(file);
    this._scanRetakePageIndex = -1;
  },

  addScanManualRow() {
    if (!this.scanUnmatched) this.scanUnmatched = [];
    this.scanUnmatched.push({ name: '', grades: {}, uncertain: {}, review: 'missing-name', note: '' });
    this.renderScanTable();
  },

  onScanSheetClick(e) {
    const delStudent = e.target.closest('[data-del-student]');
    if (delStudent) {
      const sid = String(delStudent.dataset.delStudent);
      if (this.scanEdits) delete this.scanEdits[sid];
      if (this.scanUncertain) delete this.scanUncertain[sid];
      if (this.scanNameEdits) delete this.scanNameEdits[sid];
      if (this.scanRowReviews) delete this.scanRowReviews[sid];
      this.renderScanTable();
      return;
    }
    const delUnmatched = e.target.closest('[data-del-unmatched]');
    if (delUnmatched) {
      const idx = Number(delUnmatched.dataset.delUnmatched);
      if (Array.isArray(this.scanUnmatched) && idx >= 0) this.scanUnmatched.splice(idx, 1);
      this.renderScanTable();
    }
  },

  processScanImage(dataUrl, options = {}) {
    const appendPage = !!options.appendPage;
    const retakeIndex = Number.isInteger(options.retakeIndex) ? options.retakeIndex : -1;
    const page = { dataUrl, text: '', ocrData: null, ocrResult: null };
    if (!Array.isArray(this.scanPages)) this.scanPages = [];
    if (retakeIndex >= 0 && retakeIndex < this.scanPages.length) {
      this.scanPages[retakeIndex] = page;
      this.scanActivePageIndex = retakeIndex;
      // Retake invalidates merged OCR; reprocess all pages.
      this.scanPages.forEach(p => { p.text = ''; p.ocrData = null; p.ocrResult = null; });
      this.scanEdits = {}; this.scanUnmatched = []; this.scanNoteEdits = {};
      this.scanUncertain = {}; this.scanNameEdits = {}; this.scanRowReviews = {};
      this.scanDeferredClasses = []; this.scanReview = null;
    } else if (appendPage && this.scanPages.length) {
      this.scanPages.push(page);
      this.scanActivePageIndex = this.scanPages.length - 1;
    } else {
      this.resetScanState();
      this.scanPages = [page];
      this.scanActivePageIndex = 0;
    }

    this.scanImageData = dataUrl;
    const img = document.getElementById('scan-preview');
    if (img) img.src = dataUrl;
    this.updateScanWorkspaceUi();
    this.renderScanPages();
    this.setScanProgress('جارٍ التحضير...', true);
    this._scanAbort = false;
    // A second capture taken while OCR is running used to be dropped with a
    // toast, leaving that page empty forever. Queue the work instead.
    if (this._scanProcessing) { this._scanQueued = true; return; }
    this.runOCR();
  },

  setScanProgress(text, loading) {
    const el = document.getElementById('scan-progress');
    if (!el) return;
    const rich = typeof Icons !== 'undefined' ? Icons.richText(text) : text;
    el.innerHTML = loading ? `${rich} <span class="scan-spinner"></span>` : rich;
  },

  async prepareScanImage(dataUrl) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const maxDim = 2000;
          let w = img.width || 1, h = img.height || 1;
          const scale = Math.min(1, maxDim / Math.max(w, h));
          w = Math.max(1, Math.round(w * scale));
          h = Math.max(1, Math.round(h * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w; canvas.height = h;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          const imgData = ctx.getImageData(0, 0, w, h);
          const d = imgData.data;
          let sum = 0;
          for (let i = 0; i < d.length; i += 4) {
            const g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
            d[i] = d[i + 1] = d[i + 2] = g; sum += g;
          }
          const mean = sum / (d.length / 4 || 1);
          for (let i = 0; i < d.length; i += 4) {
            let v = (d[i] - mean) * 1.7 + mean;
            v = v < mean * 0.9 ? v * 0.45 : Math.min(255, v * 1.05 + 8);
            v = Math.max(0, Math.min(255, v));
            d[i] = d[i + 1] = d[i + 2] = v;
          }
          ctx.putImageData(imgData, 0, 0);
          this.scanOcrImageW = w; this.scanOcrImageH = h;
          this._scanPreparedCanvas = canvas;
          resolve(canvas.toDataURL('image/jpeg', 0.95));
        } catch (e) {
          console.warn('scan preprocess failed', e);
          this.scanOcrImageW = img.width || 0; this.scanOcrImageH = img.height || 0;
          this._scanPreparedCanvas = null;
          resolve(dataUrl);
        }
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    });
  },

  async prepareScanImageForAi(dataUrl) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          // Handwriting needs pixels. 1800 px was too small for a full A4
          // sheet and was the main reason the AI skipped or misread rows.
          const maxDim = 3072;
          let w = img.width || 1, h = img.height || 1;
          const scale = Math.min(1, maxDim / Math.max(w, h));
          w = Math.max(1, Math.round(w * scale));
          h = Math.max(1, Math.round(h * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w; canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          resolve(canvas.toDataURL('image/jpeg', 0.96));
        } catch (e) { resolve(dataUrl); }
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    });
  },

  // The AI is far more reliable when it knows the names it is looking for.
  // Return the target/saved class roster in sheet (top-to-bottom) order.
  aiRoster() {
    const classId = this.scanTargetClassId || this.findClassByName(this.getScanTargetClassName())?.id || '';
    if (!classId) return [];
    const students = DB.getStudentsByClass(classId) || [];
    return students.map((student, index) => ({
      index: index + 1,
      id: student.id,
      name: String(student.name || '').replace(/\s+/g, ' ').trim() || `تلميذ ${index + 1}`
    }));
  },

  // Loose comparison for Arabic names: strip diacritics and unify the letters
  // that OCR / models commonly confuse.
  normalizeStudentName(value) {
    return this.toAsciiDigits(String(value || ''))
      .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
      .replace(/[أإآٱ]/g, 'ا')
      .replace(/ة/g, 'ه')
      .replace(/ى/g, 'ي')
      .replace(/ؤ/g, 'و')
      .replace(/ئ/g, 'ي')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9\u0600-\u06FF\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  },

  // Name-first association. A mark is only attached to a roster student when
  // the extracted name identifies that student uniquely. Similar or missing
  // names are returned as ambiguous so the teacher must resolve them.
  scanNameSimilarity(a, b) {
    const left = this.normalizeStudentName(a).split(' ').filter(Boolean);
    const right = this.normalizeStudentName(b).split(' ').filter(Boolean);
    if (!left.length || !right.length) return 0;
    if (left.join(' ') === right.join(' ')) return 1;
    const shared = left.filter(tok => right.includes(tok)).length;
    const shorter = Math.min(left.length, right.length);
    const longer = Math.max(left.length, right.length);
    if (shorter === longer && shared === shorter) {
      // Same words in a different order are NOT the same pupil: «محمد أحمد»
      // and «أحمد محمد» may be two different people. Never map them silently;
      // keep them below the auto-match threshold so the teacher resolves them.
      return 0.7;
    }
    if (shared === shorter && shorter / longer >= 0.6) return 0.9;
    return shared / longer;
  },

  matchScanStudentRow(row, students) {
    const list = Array.isArray(students) ? students : [];
    const name = String(row?.originalName || row?.name || '').trim();
    if (name.length < 3) return { student: null, ambiguous: false, score: 0, reason: 'missing-name' };

    const scored = list.map(student => ({
      student,
      score: this.scanNameSimilarity(name, this.studentName(student))
    })).sort((a, b) => b.score - a.score);
    const best = scored[0];
    if (!best || best.score < 0.75) return { student: null, ambiguous: false, score: best?.score || 0, reason: 'no-roster-match' };
    if (scored.length > 1 && scored[1].score >= best.score - 0.05) {
      return { student: null, ambiguous: true, score: best.score, reason: 'ambiguous-name' };
    }

    // An AI row index is only a fallback when no name was recognised at all.
    const si = Number(row?.studentIndex || 0);
    if (si >= 1 && si <= list.length && name.length < 3) return { student: list[si - 1], ambiguous: false, score: 0.4 };
    return { student: best.student, ambiguous: false, score: best.score };
  },

  // Accept the JSON shapes models actually return instead of only {"rows":…}.
  extractAiRows(text) {
    const cleaned = String(text || '')
      .replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```$/i, '').trim();
    let parsed;
    try { parsed = JSON.parse(cleaned); } catch (e) {
      const match = cleaned.match(/\{[\s\S]*\}/) || cleaned.match(/\[[\s\S]*\]/);
      if (!match) return [];
      try { parsed = JSON.parse(match[0]); } catch (e2) { return []; }
    }
    if (Array.isArray(parsed)) return parsed;
    for (const key of ['rows', 'results', 'students', 'data', 'items']) {
      if (Array.isArray(parsed?.[key])) return parsed[key];
    }
    return [];
  },

  // ---------------- Settings / AI configuration ----------------
  AI_PROVIDER_DEFAULTS: {
    gemini: {
      label: 'Google Gemini',
      defaultModel: 'gemini-3.5-flash-lite',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      hosts: ['generativelanguage.googleapis.com'],
      // Only model IDs that actually exist; invented IDs made the default
      // configuration fail with "model not found" even with a valid key.
      // Gemini 2.x IDs are no longer served on the Gemini API (2.0 shut down,
      // 2.5 unavailable to new keys), so only current 3.x IDs are listed.
      models: ['gemini-3.5-flash-lite', 'gemini-3.8-flash']
    },
    openai: {
      label: 'مزود متوافق مع OpenAI',
      defaultModel: '',
      baseUrl: '',
      hosts: ['api.openai.com', 'api.groq.com', 'openrouter.ai', 'api.openrouter.ai', 'api.mistral.ai', 'api.together.xyz', 'api.fireworks.ai', 'api.deepseek.com']
    }
  },

  getAiProviderDefaults(provider) { return this.AI_PROVIDER_DEFAULTS[provider] || this.AI_PROVIDER_DEFAULTS.gemini; },

  aiAllowedHosts(settings) {
    const s = settings || DB.getSettings() || {};
    const defaults = [...this.AI_PROVIDER_DEFAULTS.gemini.hosts, ...this.AI_PROVIDER_DEFAULTS.openai.hosts];
    const extra = String(s.scanAiAllowedHosts || s.aiAllowedHosts || '')
      .split(/[\s,;]+/)
      .map(h => h.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/:\d+$/, ''))
      .filter(Boolean);
    return Array.from(new Set([...defaults, ...extra]));
  },

  maskSecret(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    if (raw.length <= 8) return '••••••';
    return raw.slice(0, 4) + '••••' + raw.slice(-4);
  },

  hasNativeSecretBridge() { return !!(window.AndroidBridge && typeof window.AndroidBridge.setSecret === 'function' && typeof window.AndroidBridge.getSecret === 'function'); },
  nativeSecretGet(key) { if (!this.hasNativeSecretBridge()) return ''; try { return String(window.AndroidBridge.getSecret(key) || '').trim(); } catch (e) { return ''; } },
  nativeSecretSet(key, value) { if (!this.hasNativeSecretBridge()) return false; try { window.AndroidBridge.setSecret(key, String(value || '')); return true; } catch (e) { return false; } },
  nativeSecretRemove(key) { if (!this.hasNativeSecretBridge()) return false; try { if (typeof window.AndroidBridge.removeSecret === 'function') window.AndroidBridge.removeSecret(key); else window.AndroidBridge.setSecret(key, ''); return true; } catch (e) { return false; } },
  secretStorageMode() { return this.hasNativeSecretBridge() ? 'android-keystore' : 'device-local'; },

  getSecretSetting(key) {
    const settings = DB.getSettings() || {};
    const native = this.nativeSecretGet(key);
    if (native) return native;
    return String(settings[key] || '').trim();
  },

  setSecretSetting(key, value) {
    const clean = String(value || '').trim();
    if (clean && this.nativeSecretSet(key, clean)) {
      DB.saveSetting(key, '');
      DB.saveSetting(key + 'Ref', 'native');
      return { stored: 'native' };
    }
    DB.saveSetting(key, clean);
    DB.saveSetting(key + 'Ref', clean ? 'local' : '');
    return { stored: clean ? 'local' : 'empty' };
  },

  clearSecretSetting(key) {
    this.nativeSecretRemove(key);
    DB.saveSetting(key, '');
    DB.saveSetting(key + 'Ref', '');
  },

  getScanAiSettings() {
    const s = DB.getSettings() || {};
    const provider = String(s.scanAiProvider || 'gemini').trim() || 'gemini';
    const geminiModel = String(s.geminiModel || this.AI_PROVIDER_DEFAULTS.gemini.defaultModel).trim() || this.AI_PROVIDER_DEFAULTS.gemini.defaultModel;
    const openaiModel = String(s.openaiModel || '').trim();
    const model = provider === 'openai' ? (openaiModel || geminiModel) : geminiModel;
    const geminiKey = this.getSecretSetting('geminiApiKey');
    const openaiKey = this.getSecretSetting('openaiApiKey');
    const baseUrl = provider === 'openai' ? String(s.openaiBaseUrl || s.scanAiBaseUrl || '').trim() : this.AI_PROVIDER_DEFAULTS.gemini.baseUrl;
    const apiKey = provider === 'openai' ? openaiKey : geminiKey;
    const enabled = !!s.scanAiEnabled && (provider === 'openai' ? !!s.openaiEnabled : !!s.geminiEnabled);
    return { enabled, provider, apiKey, geminiApiKey: geminiKey, openaiApiKey: openaiKey, baseUrl, model, geminiModel, openaiModel, reverseColumns: !!s.scanAiReverseColumns, sendNames: !!s.scanAiSendNames, offlineOcrEnabled: s.offlineOcrEnabled !== false, ocrMode: String(s.ocrMode || 'offline-first'), allowedHosts: this.aiAllowedHosts(s) };
  },

  getAiProviderConfig(provider) {
    const s = DB.getSettings() || {};
    if (provider === 'openai') {
      return { provider: 'openai', label: this.AI_PROVIDER_DEFAULTS.openai.label, enabled: !!s.openaiEnabled, apiKey: this.getSecretSetting('openaiApiKey'), baseUrl: String(s.openaiBaseUrl || '').trim(), model: String(s.openaiModel || '').trim(), allowedHosts: this.aiAllowedHosts(s) };
    }
    return { provider: 'gemini', label: this.AI_PROVIDER_DEFAULTS.gemini.label, enabled: !!s.geminiEnabled, apiKey: this.getSecretSetting('geminiApiKey'), baseUrl: this.AI_PROVIDER_DEFAULTS.gemini.baseUrl, model: String(s.geminiModel || this.AI_PROVIDER_DEFAULTS.gemini.defaultModel).trim() || this.AI_PROVIDER_DEFAULTS.gemini.defaultModel, allowedHosts: this.aiAllowedHosts(s) };
  },

  validateAiProviderConfig(provider, config, { requireEnabled = false } = {}) {
    const cfg = config || this.getAiProviderConfig(provider);
    const issues = [];
    if (requireEnabled && !cfg.enabled) issues.push('المزود غير مفعّل.');
    if (!cfg.apiKey) issues.push('مفتاح API مفقود.');
    if (provider === 'gemini') {
      if (!cfg.model) issues.push('اسم النموذج مفقود.');
      return { ok: issues.length === 0, issues, normalizedBaseUrl: this.AI_PROVIDER_DEFAULTS.gemini.baseUrl };
    }
    if (!String(cfg.baseUrl || '').trim()) issues.push('عنوان endpoint مفقود.');
    if (!cfg.model) issues.push('اسم النموذج مفقود.');
    let normalizedBaseUrl = '';
    if (String(cfg.baseUrl || '').trim()) {
      try { normalizedBaseUrl = this.resolveAiBaseUrl(cfg.baseUrl, 'openai', this.aiAllowedHosts(DB.getSettings())); }
      catch (e) { issues.push(this.safeAiError(e.message || e)); }
    }
    return { ok: issues.length === 0, issues, normalizedBaseUrl };
  },

  aiStatusText(status) {
    return ({ 'not-configured': 'غير مهيأ', configured: 'مهيأ', connected: 'متصل', failed: 'فشل الاتصال', testing: 'جارٍ الاختبار...' })[status] || status || 'غير مهيأ';
  },

  setAiStatus(provider, status, detail) {
    const statusEl = document.getElementById(provider === 'openai' ? 'openai-status' : 'gemini-status');
    const detailEl = document.getElementById(provider === 'openai' ? 'openai-status-detail' : 'gemini-status-detail');
    if (statusEl) { statusEl.textContent = this.aiStatusText(status); statusEl.dataset.status = status; }
    if (detailEl && detail !== undefined) detailEl.textContent = detail;
    DB.saveSetting(provider === 'openai' ? 'openaiTestStatus' : 'geminiTestStatus', status);
    if (detail !== undefined) DB.saveSetting(provider === 'openai' ? 'openaiLastTest' : 'geminiLastTest', detail);
  },

  refreshAiSettingsUi() {
    const s = DB.getSettings() || {};
    const gemini = this.getAiProviderConfig('gemini');
    const openai = this.getAiProviderConfig('openai');
    this.setAiStatus('gemini', s.geminiTestStatus || (gemini.apiKey ? 'configured' : 'not-configured'), s.geminiLastTest || (gemini.apiKey ? 'تم حفظ الإعداد. اختبر الاتصال بمفتاح حقيقي.' : 'أدخل مفتاح API واحفظ الإعدادات ثم اختبر الاتصال بمفتاح حقيقي.'));
    this.setAiStatus('openai', s.openaiTestStatus || (openai.apiKey && openai.baseUrl ? 'configured' : 'not-configured'), s.openaiLastTest || (openai.baseUrl || openai.apiKey ? 'تم حفظ الإعداد. اختبر الاتصال بمفتاح حقيقي.' : 'أدخل endpoint وAPI key والنموذج ثم اختبر الاتصال.'));
    const namesStatus = document.getElementById('privacy-names-status');
    const consentStatus = document.getElementById('privacy-consent-status');
    if (namesStatus) { namesStatus.textContent = s.scanAiSendNames ? 'مفعّل (يتطلب موافقة)' : 'معطل افتراضياً'; namesStatus.className = 'settings-chip ' + (s.scanAiSendNames ? 'settings-chip-warn' : 'settings-chip-safe'); }
    if (consentStatus) { consentStatus.textContent = s.aiConsentGiven ? 'مسجلة على هذا الجهاز' : 'غير مسجلة'; consentStatus.className = 'settings-chip ' + (s.aiConsentGiven ? 'settings-chip-safe' : ''); }
    const meta = window.DaftariAppMeta || {};
    const ver = document.getElementById('settings-app-version');
    const build = document.getElementById('settings-app-build');
    const edition = document.getElementById('settings-app-edition');
    if (ver) ver.textContent = meta.version || (window.AndroidBridge && AndroidBridge.appVersion ? AndroidBridge.appVersion() : 'Web');
    if (build) build.textContent = meta.build || (window.AndroidBridge ? 'Android APK' : 'Web/PWA');
    if (edition) edition.textContent = meta.edition || 'standard';
    this.updateLocalOcrStatus();
  },

  async updateLocalOcrStatus() {
    const el = document.getElementById('ocr-local-status');
    if (!el) return;
    el.dataset.status = 'checking';
    el.textContent = 'جارٍ الفحص...';
    let scriptOk = typeof Tesseract !== 'undefined' && !!Tesseract.createWorker;
    if (!scriptOk) {
      try { const res = await fetch('vendor/tesseract/tesseract.min.js', { method: 'HEAD', cache: 'no-store' }); scriptOk = res.ok; } catch (e) { scriptOk = false; }
    }
    let workerOk = false;
    try { const res = await fetch('vendor/tesseract/worker.min.js', { method: 'HEAD', cache: 'no-store' }); workerOk = res.ok; } catch (e) { workerOk = false; }
    const ok = scriptOk && workerOk;
    el.dataset.status = ok ? 'connected' : 'failed';
    el.textContent = ok ? 'جاهز محلياً' : 'غير جاهز (تحقق من ملفات Tesseract المحلية)';
  },

  bindSettingsActions() {
    if (this._settingsActionsBound) return;
    this._settingsActionsBound = true;
    const byId = (id) => document.getElementById(id);
    const toggleSecret = (inputId, btnId) => {
      const input = byId(inputId); const btn = byId(btnId);
      if (!input || !btn || btn.dataset.bound) return;
      btn.dataset.bound = '1';
      btn.addEventListener('click', () => { const show = input.type === 'password'; input.type = show ? 'text' : 'password'; btn.textContent = show ? 'إخفاء' : 'إظهار'; });
    };
    toggleSecret('setting-gemini-api-key', 'btn-toggle-gemini-key');
    toggleSecret('setting-openai-api-key', 'btn-toggle-openai-key');
    byId('btn-clear-gemini-key')?.addEventListener('click', () => { this.clearSecretSetting('geminiApiKey'); const input = byId('setting-gemini-api-key'); if (input) input.value = ''; this.setAiStatus('gemini', 'not-configured', 'تم مسح المفتاح محلياً.'); this.showToast('تم مسح مفتاح Gemini من هذا الجهاز.', 'success'); });
    byId('btn-clear-openai')?.addEventListener('click', () => { this.clearSecretSetting('openaiApiKey'); ['setting-openai-api-key','setting-openai-baseurl','setting-openai-model'].forEach(id => { const el = byId(id); if (el) el.value = ''; }); this.setAiStatus('openai', 'not-configured', 'تم مسح إعداد المزود المخصص محلياً.'); this.showToast('تم مسح إعداد المزود المخصص من هذا الجهاز.', 'success'); });
    byId('btn-revoke-ai-consent')?.addEventListener('click', () => { ['aiConsentGiven','aiConsentAt','aiConsentSignature','aiConsentProvider','aiConsentHost','aiConsentSendNames'].forEach(k => DB.saveSetting(k, k === 'aiConsentGiven' || k === 'aiConsentSendNames' ? false : '')); this.refreshAiSettingsUi(); this.showToast('تم سحب موافقة الإرسال الخارجي. لن يُرسل أي محتوى خارجي قبل موافقة جديدة.', 'success'); });
    byId('btn-open-privacy-details')?.addEventListener('click', () => { this.showModal('تفاصيل الخصوصية', `<div style="line-height:1.9;font-size:14px"><p><strong>OCR المحلي:</strong> يعالج الصورة على جهازك عبر Tesseract ولا يرسلها إلى مزود خارجي.</p><p><strong>AI الخارجي:</strong> عند تفعيله واختباره ومنح الموافقة، قد تُرسل صورة الورقة وبيانات الاستخراج اللازمة فقط إلى المزود المختار.</p><p><strong>أسماء التلاميذ:</strong> معطلة افتراضياً للإرسال الخارجي. لا تُرسل إلا بعد تفعيلها صراحة ومنح موافقة.</p><p><strong>المفاتيح:</strong> تُحفظ محلياً على الجهاز. في Android تُخزن عبر جسر أصلي مشفّر مدعوم بـ Android Keystore عندما يكون متاحاً. لا يتم عرضها كاملة أو طباعتها في السجلات.</p></div>`, [{ label: 'إغلاق', class: 'btn btn-primary', action: () => this.hideModal() }]); });
    byId('btn-settings-help-guide')?.addEventListener('click', () => { this.showModal('المساعدة والدعم', `<div style="line-height:1.9;font-size:14px"><p>استخدم شاشة التعليمات داخل التطبيق للاطلاع على طريقة المسح والحفظ والتعبئة الإدارية.</p><p>للدعم الفني، تواصل مع مسؤول التوزيع أو المالك الذي زوّدك بهذه النسخة. لا يعرض التطبيق بيانات اتصال مختلقة.</p></div>`, [{ label: 'إغلاق', class: 'btn btn-primary', action: () => this.hideModal() }]); });
    byId('btn-test-gemini')?.addEventListener('click', () => this.testAiConnection('gemini'));
    byId('btn-test-openai')?.addEventListener('click', () => this.testAiConnection('openai'));
  },

  async testAiConnection(provider) {
    this.bindSettingsActions();
    const s = DB.getSettings() || {};
    const cfg = provider === 'openai' ? {
      provider: 'openai', enabled: !!document.getElementById('setting-openai-enabled')?.checked || !!s.openaiEnabled,
      apiKey: String(document.getElementById('setting-openai-api-key')?.value || '').trim() || this.getSecretSetting('openaiApiKey'),
      baseUrl: String(document.getElementById('setting-openai-baseurl')?.value || '').trim() || String(s.openaiBaseUrl || ''),
      model: String(document.getElementById('setting-openai-model')?.value || '').trim() || String(s.openaiModel || ''),
      allowedHosts: this.aiAllowedHosts({ ...s, scanAiAllowedHosts: document.getElementById('setting-ai-allowed-hosts')?.value || s.scanAiAllowedHosts })
    } : {
      provider: 'gemini', enabled: !!document.getElementById('setting-gemini-enabled')?.checked || !!s.geminiEnabled,
      apiKey: String(document.getElementById('setting-gemini-api-key')?.value || '').trim() || this.getSecretSetting('geminiApiKey'),
      baseUrl: this.AI_PROVIDER_DEFAULTS.gemini.baseUrl,
      model: String(document.getElementById('setting-gemini-model')?.value || '').trim() || String(s.geminiModel || this.AI_PROVIDER_DEFAULTS.gemini.defaultModel),
      allowedHosts: this.aiAllowedHosts(s)
    };

    const validation = this.validateAiProviderConfig(provider, cfg, { requireEnabled: false });
    if (!validation.ok) { this.setAiStatus(provider, 'failed', validation.issues.join(' ')); this.showToast(this.aiStatusText('failed') + ': ' + validation.issues[0], 'error'); return; }
    this.setAiStatus(provider, 'testing', 'جاري اختبار الاتصال الحقيقي...');
    try {
      if (provider === 'gemini') {
        const base = this.resolveAiBaseUrl(cfg.baseUrl, 'gemini', cfg.allowedHosts);
        const model = String(cfg.model || this.AI_PROVIDER_DEFAULTS.gemini.defaultModel).trim();
        const modelUrl = `${base}/models/${encodeURIComponent(model)}`;
        const res = await this.aiConnectionFetch(modelUrl, { method: 'GET', headers: { 'x-goog-api-key': cfg.apiKey } }, provider, cfg.apiKey);
        if (!res.ok) throw Object.assign(new Error(this.safeAiError(res.error || `HTTP ${res.status}`)), { status: res.status });
        let body = {}; try { body = JSON.parse(res.body || '{}'); } catch (e) { body = {}; }
        const methods = body.supportedGenerationMethods || body.supported_generation_methods || [];
        if (Array.isArray(methods) && methods.length && !methods.includes('generateContent')) {
          throw Object.assign(new Error(`النموذج ${model} لا يدعم generateContent`), { status: 400 });
        }
        this.setAiStatus('gemini', 'connected', `تم الاتصال بنجاح. النموذج ${model} متاح ويدعم generateContent.`);
        this.persistAiProviderAfterSuccessfulTest('gemini', cfg);
        this.showToast('تم اختبار اتصال Gemini بنجاح. تم تفعيل المسح بالذكاء الاصطناعي (Gemini أولاً).', 'success');
        return;
      }

      const base = validation.normalizedBaseUrl;
      const url = `${base}/models`;
      const res = await this.aiConnectionFetch(url, { method: 'GET', headers: { 'Authorization': `Bearer ${cfg.apiKey}` } }, provider, cfg.apiKey);
      if (!res.ok) throw Object.assign(new Error(this.safeAiError(res.error || `HTTP ${res.status}`)), { status: res.status });
      let body = {}; try { body = JSON.parse(res.body || '{}'); } catch (e) { body = {}; }
      const models = Array.isArray(body.data) ? body.data : Array.isArray(body.models) ? body.models : [];
      const ids = models.map(m => String(m.id || m.name || '').toLowerCase());
      const wanted = String(cfg.model || '').toLowerCase();
      const found = !wanted || !ids.length || ids.includes(wanted);
      const detail = found ? `تم الاتصال بـ ${new URL(base).hostname}. النموذج ${cfg.model} مقبول.` : `تم الاتصال بـ ${new URL(base).hostname}، لكن النموذج ${cfg.model} غير ظاهر في /models. تحقق من الاسم.`;
      this.setAiStatus('openai', found ? 'connected' : 'configured', detail);
      if (found) this.persistAiProviderAfterSuccessfulTest('openai', cfg);
      this.showToast(found ? 'تم اختبار اتصال المزود المتوافق بنجاح. تم تفعيل المسح بالذكاء الاصطناعي (خارجياً أولاً).' : 'تم الاتصال، لكن تحقق من اسم النموذج.', found ? 'success' : 'warning');
    } catch (e) {
      const info = this.classifyAiError(e, provider);
      this.setAiStatus(provider, 'failed', info.userMessage + (info.message ? ` (${info.message.slice(0, 120)})` : ''));
      this.showToast(info.userMessage, 'error');
    }
  },

  persistAiProviderAfterSuccessfulTest(provider, cfg) {
    try {
      const isGemini = provider === 'gemini';
      const keyField = isGemini ? 'geminiApiKey' : 'openaiApiKey';
      const enabledField = isGemini ? 'geminiEnabled' : 'openaiEnabled';
      if (cfg && cfg.apiKey) this.setSecretSetting(keyField, cfg.apiKey);
      DB.saveSetting(enabledField, true);
      DB.saveSetting('scanAiProvider', provider);
      DB.saveSetting('scanAiEnabled', true);
      DB.saveSetting('ocrMode', 'external-first');
      if (isGemini) {
        const model = String(cfg.model || this.AI_PROVIDER_DEFAULTS.gemini.defaultModel).trim() || this.AI_PROVIDER_DEFAULTS.gemini.defaultModel;
        DB.saveSetting('geminiModel', model);
        DB.saveSetting('scanAiModel', model);
      } else {
        const base = String(cfg.baseUrl || '').trim();
        const model = String(cfg.model || '').trim();
        if (base) DB.saveSetting('openaiBaseUrl', base);
        if (model) DB.saveSetting('openaiModel', model);
        DB.saveSetting('scanAiBaseUrl', base);
        if (model) DB.saveSetting('scanAiModel', model);
      }
      // reflect in UI if present
      const geminiToggle = document.getElementById('setting-gemini-enabled');
      const openaiToggle = document.getElementById('setting-openai-enabled');
      if (isGemini && geminiToggle) geminiToggle.checked = true;
      if (!isGemini && openaiToggle) openaiToggle.checked = true;
      const ocrMode = document.getElementById('setting-ocr-mode');
      if (ocrMode) ocrMode.value = 'external-first';
      const scanAiProvider = document.getElementById('setting-scan-ai-provider');
      if (scanAiProvider) scanAiProvider.value = provider;
      const scanAiEnabled = document.getElementById('setting-scan-ai-enabled');
      if (scanAiEnabled) scanAiEnabled.checked = true;
      if (isGemini) {
        const m = document.getElementById('setting-gemini-model');
        if (m && cfg.model) m.value = cfg.model;
      } else {
        const b = document.getElementById('setting-openai-baseurl');
        if (b && cfg.baseUrl) b.value = cfg.baseUrl;
        const m = document.getElementById('setting-openai-model');
        if (m && cfg.model) m.value = cfg.model;
      }
      this.refreshAiSettingsUi();
    } catch (e) {
      console.warn('persistAiProviderAfterSuccessfulTest failed', e);
    }
  },

  async aiConnectionFetch(url, options, provider, authKey = '') {
    const allowed = this.aiAllowedHosts(DB.getSettings());
    if (window.AndroidBridge && typeof window.AndroidBridge.aiFetch === 'function') {
      try {
        const raw = window.AndroidBridge.aiFetch(String(url), String(authKey || ''), '', JSON.stringify(options.headers || {}), JSON.stringify(allowed), String(options.method || 'GET'));
        const parsed = JSON.parse(raw || '{}');
        return { ok: !!parsed.ok, status: Number(parsed.status || 0), body: String(parsed.body || ''), error: String(parsed.error || '') };
      } catch (e) { return { ok: false, status: 0, body: '', error: this.safeAiError(e) }; }
    }
    try {
      const res = await fetch(url, options);
      const body = await res.text();
      return { ok: res.ok, status: res.status, body, error: res.ok ? '' : body.slice(0, 300) };
    } catch (e) { return { ok: false, status: 0, body: '', error: this.safeAiError(e) }; }
  },

  aiAllowedHostsForRequest() { return this.aiAllowedHosts(DB.getSettings()); },

  resolveAiBaseUrl(rawBase, provider, allowedHosts) {
    const value = String(rawBase || '').trim().replace(/[\s"'`]+/g, '');
    if (/(sk-|AIza)[A-Za-z0-9_-]{10,}/i.test(value)) throw new Error('حقل Base URL يحتوي على ما يشبه مفتاح API — ضعه في حقل API Key فقط.');
    if (provider === 'gemini') return this.AI_PROVIDER_DEFAULTS.gemini.baseUrl;
    let candidate = value;
    if (!candidate) throw new Error('عنوان endpoint مطلوب للمزود المخصص.');
    if (!/^https?:\/\//i.test(candidate)) candidate = 'https://' + candidate;
    let url; try { url = new URL(candidate); } catch (e) { throw new Error('Base URL غير صالح'); }
    if (url.username || url.password) throw new Error('لا تضع اسم مستخدم أو كلمة مرور داخل Base URL');
    if (url.search || url.hash) throw new Error('لا تضع معاملات أو hash داخل Base URL — المفتاح يرسل في الهيدر.');
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    const loopback = host === 'localhost' || host === '127.0.0.1' || host === '::1';
    if (url.protocol !== 'https:' && !loopback) throw new Error('يجب استخدام HTTPS (أو localhost للتطوير المحلي فقط).');
    if (url.pathname.split('/').some(part => part === '..')) throw new Error('Base URL غير صالح.');
    const allowed = Array.isArray(allowedHosts) && allowedHosts.length ? allowedHosts : this.aiAllowedHosts(DB.getSettings());
    if (!loopback && !allowed.includes(host)) throw new Error(`المضيف ${host} غير مسموح. أضفه إلى المضيفات المسموحة بعد التحقق منه.`);
    let base = url.toString().replace(/\/+$/, '');
    base = base.replace(/\/chat\/completions$/i, '').replace(/\/responses$/i, '').replace(/\/models$/i, '');
    if (/^https?:\/\/api\.openai\.com$/i.test(base)) base += '/v1';
    return base;
  },

  safeAiError(err) {
    let text = String(err?.message || err || '');
    const settings = DB.getSettings() || {};
    [settings.geminiApiKey, settings.openaiApiKey, this.getSecretSetting('geminiApiKey'), this.getSecretSetting('openaiApiKey')].forEach(secret => {
      const s = String(secret || '').trim();
      if (s.length >= 6) text = text.split(s).join('***');
    });
    return text.replace(/sk-[A-Za-z0-9_-]{4,}/gi, 'sk-***').replace(/AIza[A-Za-z0-9_-]{10,}/gi, 'AIza***').replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{4,}/gi, '$1***').replace(/(x-goog-api-key|authorization|api-key)\s*[:=]\s*[^\s,;"']+/gi, '$1: ***').replace(/([?&](?:key|api_key|apikey|access_token)=)[^&\s]+/gi, '$1***');
  },

  inlineJsArg(value) { return this.escapeHtml(JSON.stringify(String(value ?? ''))); },

  aiRosterText(roster, includeNames) {
    const list = Array.isArray(roster) ? roster : [];
    if (!includeNames) return '(student names withheld for privacy — number the visual rows from 1 at the top)';
    return list.length ? list.map(r => `${r.index}. ${r.name}`).join('\n') : '(no name list available — number the visual rows from 1 at the top)';
  },

  // Tesseract.js creates its worker from a blob: URL, so the paths below must
  // be absolute: with a relative path importScripts() fails ("The URL … is
  // invalid") and the whole local OCR pipeline dies before reading anything.
  localTesseractOptions() {
    const pageUrl = (typeof location !== 'undefined' && location.href) || 'http://localhost/';
    const dir = new URL('vendor/tesseract/', pageUrl).href.replace(/\/+$/, '');
    return { workerPath: dir + '/worker.min.js', corePath: dir, langPath: dir };
  },

  aiConsentSummary(url) {
    const ai = this.getScanAiSettings();
    let host = ''; try { host = new URL(String(url || '')).hostname; } catch (e) { host = ai.baseUrl || ''; }
    const names = !!ai.sendNames;
    const providerLabel = ai.provider === 'openai' ? this.AI_PROVIDER_DEFAULTS.openai.label : this.AI_PROVIDER_DEFAULTS.gemini.label;
    return { provider: ai.provider, providerLabel, host, names, lines: ['سيتم إرسال بيانات إلى مزود خارجي فقط بعد موافقتك الصريحة.', 'البيانات التي قد تُرسل: صورة الورقة/الصفحة، ترتيب الصفوف والأعمدة، ومخرجات OCR اللازمة للاستخراج.', names ? 'سيتم إرسال أسماء التلاميذ أيضاً (تم تفعيل هذا الخيار صراحة).' : 'لن يتم إرسال أسماء التلاميذ (الإعداد الافتراضي).', 'لن يتم إرسال المفاتيح السرية أو بيانات الدفع أو المزامنة أو أي ملف غير مطلوب.', `المزود: ${providerLabel}${host ? ' — ' + host : ''}.`, 'يمكنك الرفض، وسيعمل OCR المحلي دون إرسال خارجي. يمكنك سحب الموافقة لاحقاً من الإعدادات.'] };
  },

  aiConsentSignature(url) {
    const ai = this.getScanAiSettings();
    let host = ''; try { host = new URL(String(url || '')).hostname.toLowerCase(); } catch (e) { host = String(ai.baseUrl || '').toLowerCase(); }
    return [ai.provider, host, ai.sendNames ? 'names' : 'nonames'].join('|');
  },

  aiDebugSummary(debug) {
    if (!debug) return '';
    const rows = debug.rows != null ? `rows=${debug.rows}` : '';
    const named = debug.named != null ? `named=${debug.named}` : '';
    const source = this.safeAiError(debug.provider || debug.source || '');
    const model = this.safeAiError(debug.model || '');
    const base = debug.baseUrl ? this.safeAiError(debug.baseUrl) : '';
    const endpoint = debug.endpoint ? this.safeAiError(debug.endpoint) : '';
    const err = debug.error ? this.safeAiError(debug.error).slice(0, 200) : '';
    return `AI debug: ${[source, model, rows, named, base, endpoint, err].filter(Boolean).join(' | ')}`;
  },

  askAiConsent(url) {
    const summary = this.aiConsentSummary(url);
    const body = ['<div style="font-size:13px;line-height:1.8">', ...summary.lines.map(line => `<div>• ${this.escapeHtml(line)}</div>`), '<div style="margin-top:10px"><strong>هل تريد المتابعة؟</strong></div>', '</div>'].join('');
    return new Promise(resolve => {
      this._aiConsentResolve = resolve;
      const finish = (accepted) => {
        const done = this._aiConsentResolve; this._aiConsentResolve = null; this.hideModal();
        if (accepted) {
          DB.saveSetting('aiConsentGiven', true); DB.saveSetting('aiConsentAt', new Date().toISOString()); DB.saveSetting('aiConsentSignature', this.aiConsentSignature(url)); DB.saveSetting('aiConsentProvider', summary.provider); DB.saveSetting('aiConsentHost', summary.host); DB.saveSetting('aiConsentSendNames', summary.names);
          this.refreshAiSettingsUi(); this.showToast('تم تسجيل الموافقة على هذا الجهاز. سيتم الإرسال الآن.', 'success');
        } else { this.showToast('تم الإلغاء — لم تُرسل أي بيانات خارجية.', 'info'); }
        if (done) done(!!accepted);
      };
      this.showModal('موافقة قبل الإرسال إلى مزود AI خارجي', body, [{ label: 'إلغاء (بدون إرسال)', class: 'btn btn-secondary', action: () => finish(false) }, { label: 'أوافق وأرسل', class: 'btn btn-primary', action: () => finish(true) }]);
    });
  },

  async ensureAiConsent(url) {
    const s = DB.getSettings() || {};
    const signature = this.aiConsentSignature(url);
    if (s.aiConsentGiven === true && s.aiConsentSignature === signature) return true;
    return this.askAiConsent(url);
  },

  async aiRequest(url, headers, body, authKey = '', method = 'POST', timeoutMs = 45000) {
    const consented = await this.ensureAiConsent(url);
    if (!consented) throw new Error('تم رفض إرسال البيانات إلى خدمة الذكاء الاصطناعي.');
    const m = String(method || 'POST').toUpperCase();
    const hasNative = !!(window.AndroidBridge && typeof window.AndroidBridge.aiFetch === 'function');
    if (hasNative) {
      let raw = '';
      try { raw = window.AndroidBridge.aiFetch(url, authKey, body ? JSON.stringify(body) : '', JSON.stringify(headers || {}), JSON.stringify(this.aiAllowedHostsForRequest()), m); }
      catch (e) { throw new Error('Native AI fetch failed: ' + this.safeAiError(e)); }
      let resp; try { resp = JSON.parse(raw || '{}'); } catch (e) { throw new Error('استجابة AI native غير صالحة'); }
      const status = Number(resp.status || 0);
      if (!resp.ok) {
        let msg = this.safeAiError(resp.error || `AI HTTP ${status}`);
        try { const err = JSON.parse(resp.body || '{}'); msg = this.safeAiError(err?.error?.message || err?.message || msg); } catch (e) { /* keep */ }
        const e2 = new Error(msg); e2.status = status; throw e2;
      }
      let json; try { json = JSON.parse(resp.body || '{}'); } catch (e) { throw new Error('استجابة AI ليست JSON صالح'); }
      return { status: status || 200, json };
    }

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), Math.max(5000, timeoutMs)) : null;
    try {
      const res = await fetch(url, { method: m, headers, body: body ? JSON.stringify(body) : undefined, signal: controller?.signal });
      let json = {}; try { json = await res.json(); } catch (e) { /* handled */ }
      if (!res.ok) { const e = new Error(this.safeAiError(json?.error?.message || `AI HTTP ${res.status}`)); e.status = res.status; throw e; }
      return { status: res.status, json };
    } catch (e) {
      if (e?.name === 'AbortError') { const err = new Error('انتهت مهلة الاتصال بخدمة الذكاء الاصطناعي'); err.status = 408; throw err; }
      throw e;
    } finally {
      if (timer) clearTimeout(timer);
    }
  },

  getGeminiModelCandidates(settings = null) {
    const s = settings || this.getScanAiSettings();
    const configured = String(s.geminiModel || s.model || this.AI_PROVIDER_DEFAULTS.gemini.defaultModel).trim();
    const defaults = this.AI_PROVIDER_DEFAULTS.gemini.models || [this.AI_PROVIDER_DEFAULTS.gemini.defaultModel];
    const out = [];
    [configured, ...defaults].forEach(m => { const v = String(m || '').trim(); if (v && !out.includes(v)) out.push(v); });
    return out;
  },

  buildGeminiGenerateUrl(model, settings = null) {
    const s = settings || this.getScanAiSettings();
    const base = this.resolveAiBaseUrl(String(s.baseUrl || this.AI_PROVIDER_DEFAULTS.gemini.baseUrl).trim(), 'gemini', this.aiAllowedHosts(DB.getSettings()));
    return `${base}/models/${encodeURIComponent(model)}:generateContent`;
  },

  classifyAiError(err, provider = 'ai') {
    const status = Number(err?.status || 0);
    const msg = this.safeAiError(err?.message || err || '');
    const lower = msg.toLowerCase();
    const unavailableModel = status === 404 || /not found|not supported|is not available|no longer available|model .*not|unsupported for generatecontent/i.test(lower);
    const invalidKey = status === 401 || status === 403 || /api key|unauthorized|permission denied|invalid key|unregistered callers|forbidden/i.test(lower);
    const quota = status === 429 || /quota|rate limit|resource exhausted|too many requests/i.test(lower);
    const network = /failed to fetch|networkerror|network request failed|timeout|timed out|econn|enotfound|load failed|abort/i.test(lower);
    let userMessage = 'تعذّر الاتصال بخدمة الذكاء الاصطناعي. يرجى التحقق من الإعدادات أو المحاولة لاحقاً.';
    if (invalidKey) userMessage = 'مفتاح الذكاء الاصطناعي غير صالح أو غير مصرح به. تحقق من المفتاح في الإعدادات وحاول مجدداً.';
    else if (unavailableModel) userMessage = 'نموذج الذكاء الاصطناعي المختار غير متاح حالياً. اختر نموذجاً آخر في الإعدادات وحاول مجدداً.';
    else if (quota) userMessage = 'تم تجاوز حد الاستخدام المجاني لخدمة الذكاء الاصطناعي. حاول مجدداً بعد قليل أو راجع حصتك.';
    else if (network) userMessage = 'تعذّر الاتصال بخدمة الذكاء الاصطناعي. تحقق من الإنترنت ثم حاول مجدداً.';
    return { status, message: msg, unavailableModel, invalidKey, quota, network, userMessage, provider };
  },

  async verifyGeminiModel(model, apiKey, settings = null) {
    const base = this.resolveAiBaseUrl(String((settings || this.getScanAiSettings()).baseUrl || this.AI_PROVIDER_DEFAULTS.gemini.baseUrl).trim(), 'gemini', this.aiAllowedHosts(DB.getSettings()));
    const url = `${base}/models/${encodeURIComponent(model)}`;
    const resp = await this.aiRequest(url, { 'x-goog-api-key': apiKey }, null, apiKey, 'GET');
    const methods = resp?.json?.supportedGenerationMethods || resp?.json?.supported_generation_methods || [];
    const supportsGenerate = !Array.isArray(methods) || methods.length === 0 || methods.includes('generateContent');
    if (!supportsGenerate) {
      const err = new Error(`النموذج ${model} لا يدعم generateContent`);
      err.status = 400;
      throw err;
    }
    return resp.json;
  },

  async runGeminiScan(dataUrl) {
    const ai = this.getScanAiSettings();
    const apiKey = String(ai.geminiApiKey || ai.apiKey || '').trim();
    const model = String(ai.geminiModel || ai.model || this.AI_PROVIDER_DEFAULTS.gemini.defaultModel).trim();
    if (!apiKey) throw new Error('مفتاح Gemini غير موجود');
    const base64 = String(dataUrl || '').split(',')[1]; if (!base64) throw new Error('صورة غير صالحة');
    const mime = (String(dataUrl).match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,/) || [])[1] || 'image/jpeg';
    const gradeTypes = this.sheetTypes.filter(t => t !== 'note');
    const roster = this.aiRoster();
    const rosterText = this.aiRosterText(roster, ai.sendNames);
    const identityRule = ai.sendNames ? 'The numbered student list below is in the same TOP-TO-BOTTOM order as the sheet:\n' + rosterText : 'The class name list is NOT supplied (privacy setting). Number the visual rows from 1 at the TOP and return student_index. Still copy the name printed on the sheet into "name": it is part of the photo, not the withheld list.';
    const prompt = [
      'You read an Arabic (right-to-left) teacher grade sheet photo. Return ONLY one JSON object, no prose.',
      identityRule,
      '',
      `Return ONE entry per visual student row, in TOP-TO-BOTTOM order. Column order in the marks array (physical RTL order as seen on the sheet): ${JSON.stringify(gradeTypes)}.`,
      'Set student_index to the number from the list above when you can recognise the name; otherwise set student_index to the visual row position (1-based from top).',
      'Handwriting rules: marks may be handwritten Arabic-Indic or Latin digits, with decimal comma or dot. Read carefully but NEVER guess. If a mark/name is unreadable, ambiguous, cut off, or low confidence, return null for that mark and add its zero-based mark index to uncertain_marks; set name_uncertain true when name is unclear.',
      'Name rules: always fill "name" with the first name and family name printed on the sheet, even when no class list is supplied; preserve the visible Arabic text. Leave it empty only when unreadable and set name_uncertain true. Do not invent missing names or students.',
      'Rules: never skip a student row; marks 0-20; ignore header, row numbers, averages and totals.',
      '- Read "الملاحظة / remarks" when present as note (empty string when blank).',
      '- marks must have exactly ' + gradeTypes.length + ' entries in the given column order.',
      'Schema: {"rows":[{"student_index":1,"name":"printed name from the sheet","name_uncertain":false,"marks":[number|null,number|null,number|null],"uncertain_marks":[],"note":""}]}'
    ].join('\n');
    const body = { contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: mime, data: base64 } }] }], generationConfig: { temperature: 0, maxOutputTokens: 4096, responseMimeType: 'application/json' } };

    const candidates = this.getGeminiModelCandidates({ ...ai, geminiModel: model, model });
    let res = null; let lastError = null; let usedModel = model;
    for (const candidate of candidates) {
      try {
        await this.verifyGeminiModel(candidate, apiKey, { ...ai, geminiModel: candidate, model: candidate });
        const url = this.buildGeminiGenerateUrl(candidate, { ...ai, geminiModel: candidate, model: candidate });
        res = await this.aiRequest(url, { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey }, body, apiKey, 'POST');
        usedModel = candidate;
        if (candidate !== model) this.showToast(`تم استخدام نموذج Gemini بديل متاح: ${candidate}`, 'info');
        break;
      } catch (e) {
        lastError = e;
        const info = this.classifyAiError(e, 'gemini');
        if (info.invalidKey || info.quota || info.network) throw e;
        if (!info.unavailableModel) throw e;
      }
    }
    if (!res) throw lastError || new Error('لا يوجد نموذج Gemini متاح لهذا الطلب');
    const json = res.json;
    const text = (json?.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('\n').trim();
    if (!text) throw new Error('لم يرجع Gemini نتيجة');
    const rows = this.extractAiRows(text); if (!rows.length) throw new Error('لم يرجع Gemini بيانات صالحة');
    const out = this.normalizeAiScan(rows, gradeTypes, 'gemini', roster);
    out._debug = { ...(out._debug || {}), provider: 'gemini', model: usedModel, endpoint: this.safeAiError(this.buildGeminiGenerateUrl(usedModel, { ...ai, geminiModel: usedModel })) };
    return out;
  },

  async runOpenAiCompatibleScan(dataUrl) {
    const ai = this.getScanAiSettings();
    const apiKey = String(ai.openaiApiKey || '').trim();
    if (!apiKey) throw new Error('مفتاح API للمزود المخصص غير موجود');
    const base = this.resolveAiBaseUrl(String(ai.baseUrl || '').trim(), 'openai', this.aiAllowedHosts(DB.getSettings()));
    const model = String(ai.openaiModel || ai.model || '').trim(); if (!model) throw new Error('اسم النموذج مطلوب للمزود المخصص');
    const gradeTypes = this.sheetTypes.filter(t => t !== 'note');
    const roster = this.aiRoster();
    const rosterText = this.aiRosterText(roster, !!ai.sendNames);
    const identityRule = ai.sendNames ? 'The numbered student list below is in the same TOP-TO-BOTTOM order as the sheet:\n' + rosterText : 'The class name list is NOT supplied (privacy setting). Number the visual rows from 1 at the TOP and return student_index. Still copy the name printed on the sheet into "name": it is part of the photo, not the withheld list.';
    const prompt = [
      'You read an Arabic (right-to-left) teacher grade sheet photo. Return ONLY one JSON object, no prose.',
      identityRule,
      '',
      `Return ONE entry per visual student row, in TOP-TO-BOTTOM order. Column order in the marks array (physical RTL order as seen on the sheet): ${JSON.stringify(gradeTypes)}.`,
      'Set student_index to the number from the list above when you can recognise the name; otherwise set student_index to the visual row position (1-based from top).',
      'Handwriting rules: marks may be handwritten Arabic-Indic or Latin digits, with decimal comma or dot. Read carefully but NEVER guess. If a mark/name is unreadable, ambiguous, cut off, or low confidence, return null for that mark and add its zero-based mark index to uncertain_marks; set name_uncertain true when name is unclear.',
      'Name rules: always fill "name" with the first name and family name printed on the sheet, even when no class list is supplied; preserve the visible Arabic text. Leave it empty only when unreadable and set name_uncertain true. Do not invent missing names or students.',
      'Rules: never skip a student row; marks 0-20; ignore header, row numbers, averages and totals.',
      '- Read "الملاحظة / remarks" when present as note (empty string when blank).',
      '- marks must have exactly ' + gradeTypes.length + ' entries in the given column order.',
      'Schema: {"rows":[{"student_index":1,"name":"printed name from the sheet","name_uncertain":false,"marks":[number|null,number|null,number|null],"uncertain_marks":[],"note":""}]}'
    ].join('\n');
    const body = { model, temperature: 0, response_format: { type: 'json_object' }, messages: [{ role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: dataUrl } }] }] };
    const endpoint = `${base}/chat/completions`;
    let json;
    try { const resp = await this.aiRequest(endpoint, { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` }, body, apiKey); json = resp.json; }
    catch (e) { if (Number(e.status) === 404) e.message += ` (تحقق من Base URL/model. endpoint: ${this.safeAiError(endpoint)})`; throw e; }
    const text = json?.choices?.[0]?.message?.content?.trim?.() || ''; if (!text) throw new Error('لم يرجع المزود نتيجة');
    const rows = this.extractAiRows(text); if (!rows.length) throw new Error('لم يرجع المزود صفوفاً صالحة');
    const out = this.normalizeAiScan(rows, gradeTypes, 'ai', roster);
    out._debug = { provider: 'openai-compatible', model, baseUrl: this.safeAiError(base), endpoint: this.safeAiError(endpoint), rows: out.rows.length, rawLength: text.length };
    return out;
  },

  normalizeAiScan(parsed, gradeTypes, source = 'ai', roster = null) {
    const rowsIn = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.rows) ? parsed.rows : []);
    const list = Array.isArray(roster) ? roster : [];
    const rows = [];
    const reverse = !!(this.getScanAiSettings && this.getScanAiSettings().reverseColumns);
    const used = new Set();
    rowsIn.forEach((r, idx) => {
      let srcMarks = Array.isArray(r?.marks) ? r.marks : (Array.isArray(r) ? r : (Array.isArray(r?.values) ? r.values : []));
      if (!Array.isArray(srcMarks) && srcMarks && typeof srcMarks === 'object') srcMarks = gradeTypes.map(t => srcMarks[t] ?? srcMarks[String(t)] ?? null);
      if (reverse) srcMarks = srcMarks.slice().reverse();
      const uncertainMarksRaw = Array.isArray(r?.uncertain_marks) ? r.uncertain_marks : (Array.isArray(r?.uncertainMarks) ? r.uncertainMarks : []);
      const uncertainMarkSet = new Set(uncertainMarksRaw.map(v => Number(v)).filter(v => Number.isInteger(v) && v >= 0));
      const nameUncertain = !!(r?.name_uncertain || r?.nameUncertain);
      let studentIndex = Number(r?.student_index || r?.studentIndex || r?.index || 0);
      if (!Number.isInteger(studentIndex) || studentIndex < 1 || studentIndex > list.length) studentIndex = 0;
      const rawName = String(r?.name || r?.student_name || '').replace(/\s+/g, ' ').trim();
      if (!studentIndex && rawName && list.length) { const needle = this.normalizeStudentName(rawName); const found = list.find(entry => this.normalizeStudentName(entry.name) === needle); if (found) studentIndex = found.index; }
      if (!studentIndex) studentIndex = Number(r?.row_index) || (idx + 1);
      if (used.has(studentIndex) && list.length) studentIndex = 0;
      if (studentIndex) used.add(studentIndex);
      const label = rawName || (studentIndex && list[studentIndex - 1] ? list[studentIndex - 1].name : '');
      const marks = {}; let hasAny = false; let uncertainCount = 0;
      gradeTypes.forEach((t, i) => {
        const raw = srcMarks[i];
        const explicitUncertain = uncertainMarkSet.has(i);
        if (raw === null || raw === undefined || raw === '') {
          marks[t] = { value: '', conf: explicitUncertain ? 0 : 0, raw: String(raw ?? ''), uncertain: explicitUncertain };
          if (explicitUncertain) uncertainCount++;
          return;
        }
        const n = Number(this.toAsciiDigits(String(raw)).replace(/[,\u066B\u066C]/g, '.').replace(/[^0-9.]/g, ''));
        if (Number.isFinite(n) && n >= 0 && n <= 20) {
          const conf = explicitUncertain ? 45 : 95;
          marks[t] = { value: Math.round(n * 100) / 100, conf, raw: String(raw), uncertain: explicitUncertain };
          hasAny = true;
          if (explicitUncertain) uncertainCount++;
        }
        else { marks[t] = { value: '', conf: 0, raw: String(raw), uncertain: true }; uncertainCount++; }
      });
      const nameConfidence = rawName ? (nameUncertain ? 55 : 95) : 0;
      const rowReview = !label ? 'missing-name' : (nameUncertain ? 'review' : '');
      rows.push({ name: label, originalName: rawName || label, extractedName: rawName, nameConfidence, nameMissing: !label, nameUncertain, studentIndex, note: String(r?.note ?? r?.remark ?? r?.observation ?? '').replace(/\s+/g, ' ').trim(), rowNumber: Number(r?.row_index) || null, marks, y: idx + 1, bbox: null, markBoxes: [], confidence: hasAny ? (uncertainCount ? 60 : 95) : 0, source, review: rowReview });
    });
    const warn = [`تم استخراج ${rows.length} صف. راجع الأسماء والعلامات غير الواضحة قبل الحفظ.`];
    const named = rows.filter(r => r.studentIndex && list[r.studentIndex - 1]).length;
    const uncertain = rows.reduce((n, r) => n + Object.values(r.marks || {}).filter(m => m && (m.uncertain || (m.value !== '' && Number(m.conf) > 0 && Number(m.conf) < 70))).length + (r.nameUncertain || r.nameMissing ? 1 : 0), 0);
    if (named) warn.push(`تمت مطابقة ${named} صف مع أسماء القسم، لكن يلزم تأكيد المراجعة قبل الحفظ.`);
    if (uncertain) warn.push(`${uncertain} خانة/اسم تحتاج مراجعة يدوية ولا يجب حفظها كقيم مؤكدة دون تحقق.`);
    if (reverse) warn.push('تم عكس ترتيب أعمدة AI حسب الإعداد.');
    return { rows, columns: null, warnings: warn, headerFound: false, imageW: this.scanOcrImageW || 1, imageH: this.scanOcrImageH || 1, _debug: { source, reverse, rows: rows.length, named, uncertain } };
  },

  normalizeGeminiScan(parsed, gradeTypes) { return this.normalizeAiScan(parsed, gradeTypes, 'gemini'); },

  async runOCR() {
    if (this._scanProcessing) { this.showToast('جاري معالجة المسح حالياً. انتظر انتهاء العملية.', 'info'); return; }
    const pages = (this.scanPages || []).filter(p => p && p.dataUrl);
    if (!pages.length) { this.showToast('لم يتم اختيار صورة للمسح', 'error'); return; }

    this._scanProcessing = true;
    this._scanAbort = false;
    try {
      this.setScanProgress('تحضير الصورة...', true);
      for (let i = 0; i < pages.length; i++) {
        // Leaving the scan screen stops the run instead of writing results
        // into a screen the teacher has already closed.
        if (this._scanAbort) return;
        const page = pages[i];
        if (page.ocrResult) continue;
        this.setScanProgress(`تحضير الصفحة ${i + 1}/${pages.length}...`, true);
        let localOcrImage = page.dataUrl;
        try { localOcrImage = await this.prepareScanImage(page.dataUrl); } catch (e) { console.warn('prepareScanImage failed', e); }
        let ocrImage = localOcrImage;
        try { ocrImage = await this.prepareScanImageForAi(page.dataUrl); } catch (e) { ocrImage = page.dataUrl; }

        const ai = this.getScanAiSettings();
        const ocrMode = String(ai.ocrMode || 'offline-first');
        let usedAi = false;
        let aiError = null;
        const aiUsable = ocrMode !== 'offline-only' && ai.enabled && ((ai.provider === 'openai' && ai.openaiApiKey) || (ai.provider !== 'openai' && (ai.geminiApiKey || ai.apiKey)));
        const runAiForPage = async () => {
          this.setScanProgress(`محاولة المسح بالذكاء الاصطناعي للصفحة ${i + 1}/${pages.length}...`, true);
          try {
            const ocrResult = ai.provider === 'openai'
              ? await this.runOpenAiCompatibleScan(ocrImage)
              : await this.runGeminiScan(ocrImage);
            page.ocrData = { words: [], text: '', ai: true, source: ai.provider === 'openai' ? 'openai' : 'gemini', debug: ocrResult._debug || null };
            page.ocrResult = ocrResult;
            page.text = '';
            page.scanSource = ai.provider === 'openai' ? 'OpenAI-compatible' : 'Gemini';
            usedAi = true;
            return true;
          } catch (err) {
            aiError = err;
            const info = this.classifyAiError(err, ai.provider);
            console.warn('AI scan failed, falling back', err);
            this.scanAiLastDebug = { error: info.message, userMessage: info.userMessage, model: this.safeAiError(ai.model || ai.geminiModel || ai.openaiModel), provider: ai.provider, status: info.status, at: new Date().toISOString() };
            this.renderScanAiDebug(this.scanAiLastDebug);
            this.showToast(info.userMessage, info.invalidKey || info.unavailableModel || info.quota ? 'error' : 'warning');
            return false;
          }
        };

        const runLocalForPage = async () => {
          const localAllowed = DB.getSettings()?.offlineOcrEnabled !== false;
          if (!localAllowed) return false;
          if (window.AndroidScanBridge?.recognize) {
            this.setScanProgress(`المسح المحلي Android OCR للصفحة ${i + 1}/${pages.length}...`, true);
            try {
              const data = await this.runNativeScan(localOcrImage);
              page.ocrData = { ...data, ai: false, source: 'android-ocr' };
              page.text = data.text || '';
              page.ocrResult = this.buildScanRowsFromOcr(data);
              page.scanSource = 'OCR محلي (Android)';
              return true;
            } catch (err) { console.warn('Native scan failed, falling back', err); }
          }
          if (!window.Tesseract) {
            this.setScanProgress('تحميل محرك OCR المحلي...', true);
            let engineReady = false;
            try { await this.loadScript('vendor/tesseract/tesseract.min.js'); engineReady = !!window.Tesseract; } catch (e) {}
            if (!engineReady && !window.AndroidBridge) {
              try { await this.loadScript('https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js'); engineReady = !!window.Tesseract; } catch (e) {}
            }
            if (!engineReady) {
              const msg = navigator.onLine === false
                ? 'لا يوجد اتصال بالإنترنت ولم يتم العثور على محرك OCR المحلي. حمّل التطبيق بالكامل أو أعد الاتصال.'
                : 'تعذر تحميل محرك OCR المحلي. تحقق من ملفات التطبيق أو الاتصال ثم أعد المحاولة.';
              this.setScanProgress(msg, false);
              this.showToast(msg, 'error');
              return false;
            }
          }
          this.setScanProgress(`المسح المحلي OCR للصفحة ${i + 1}/${pages.length}... 0%`, true);
          try {
            const data = await this.runTesseractSmart(localOcrImage, i, pages.length);
            page.ocrData = { ...data, ai: false, source: 'tesseract' };
            page.text = data.text || '';
            page.ocrResult = this.buildScanRowsFromOcr(data);
            page.scanSource = 'OCR محلي (Tesseract)';
            return true;
          } catch (err) {
            console.error('OCR failed', err);
            this.setScanProgress(`فشل المسح المحلي للصفحة ${i + 1}`, false);
            this.showToast(`فشل المسح المحلي للصفحة ${i + 1}. ${this.safeAiError(err).slice(0, 80)}`, 'error');
            return false;
          }
        };

        if (ocrMode === 'offline-first') {
          const localOk = await runLocalForPage();
          const hasRows = localOk && page.ocrResult && Array.isArray(page.ocrResult.rows) && page.ocrResult.rows.length > 0;
          if (!hasRows && aiUsable) {
            await runAiForPage();
          } else if (!localOk && !aiUsable) {
            const localAllowed = DB.getSettings()?.offlineOcrEnabled !== false;
            const msg = localAllowed
              ? 'تعذّر تشغيل محرك OCR المحلي. أعد تحميل التطبيق أو تحقق من ملفات vendor/tesseract.'
              : 'المسح المحلي غير مفعّل والذكاء الاصطناعي غير مهيأ. فعّل أحدهما من الإعدادات ثم أعد المحاولة.';
            this.setScanProgress(msg, false);
            this.showToast(msg, 'error');
            return;
          }
        } else {
          if (aiUsable) {
            await runAiForPage();
          } else if (ai.enabled && ocrMode !== 'offline-only') {
            this.showToast('تم تفعيل الذكاء الاصطناعي لكن الإعدادات غير مكتملة. سيتم استخدام المسح المحلي إذا كان متاحاً.', 'warning');
          }
          if (!usedAi) {
            const localAllowed = DB.getSettings()?.offlineOcrEnabled !== false;
            if (!localAllowed) {
              this.setScanProgress('المسح المحلي غير مفعّل.', false);
              this.showToast(aiError ? this.classifyAiError(aiError, ai.provider).userMessage : 'المسح المحلي غير مفعّل. فعّله من الإعدادات أو أصلح إعدادات الذكاء الاصطناعي.', 'error');
              return;
            }
            const localDone = await runLocalForPage();
            if (!localDone) return;
            if (localDone && aiError) {
              this.showToast('تم استخدام المسح المحلي بعد تعذر خدمة الذكاء الاصطناعي. دقة خط اليد في OCR المحلي محدودة، راجع كل خانة.', 'info');
            }
          }
        }
      }

      // Stop before filling the review sheet when the teacher already left.
      if (this._scanAbort) return;

      const merged = this.mergeScanPageResults(pages);
      this.scanOcrData = merged.ocrData;
      this.scanText = merged.text;
      this._lastOcrResult = merged.ocrResult;
      const sourceLabel = pages.map(p => p.scanSource).filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join('، ');
      const hasLocal = pages.some(p => String(p.scanSource || '').includes('OCR محلي'));
      this.setScanProgress(`تمت معالجة ${merged.ocrResult.rows.length} صف من ${pages.length} صفحة${sourceLabel ? ` — المصدر: ${sourceLabel}` : ''}${hasLocal ? ' — راجع خط اليد بعناية' : ''}`, false);
      this.fillScanSheetFromText(merged.text, merged.ocrData, merged.ocrResult);
      if (!this.getScanTargetClassName() && merged.ocrResult.rows.length) {
        this.showToast('لم يتم التعرف على اسم القسم — اكتبه قبل الحفظ.', 'info');
        document.getElementById('scan-result-class-name')?.focus?.();
      }
      this.renderScanOverlay(merged.ocrResult);
      this.renderScanAiDebug(merged.ocrResult?._debug || this.scanAiLastDebug || null);
      this.updateScanWorkspaceUi();
      this.renderScanPages();
      if (!merged.ocrResult.rows.length) this.showToast('لم يتم التعرف على صفوف واضحة. يمكنك إدخالها يدوياً أو إعادة التصوير.', 'error');
      else if (this.countScanUncertain() > 0) this.showToast('تم استخراج النتائج مع خانات تحتاج مراجعة. صحّح الخانات المظللة قبل الحفظ.', 'warning');
    } finally {
      this._scanProcessing = false;
      if (this._scanQueued && !this._scanAbort) {
        this._scanQueued = false;
        Promise.resolve(this.runOCR()).catch(() => {});
      } else {
        this._scanQueued = false;
      }
    }
  },

  mergeScanPageResults(pages) {
    const rows = [];
    let text = '';
    let debug = null;
    pages.forEach((page, pi) => {
      const r = page.ocrResult || { rows: [], warnings: [] };
      (r.rows || []).forEach(row => {
        rows.push({ ...row, pageIndex: pi + 1 });
      });
      if (page.text) text += (text ? '\n' : '') + page.text;
      if (r._debug) debug = r._debug;
    });
    return {
      text,
      ocrData: { words: [], text, ai: pages.some(p => p.ocrData?.ai), debug },
      ocrResult: {
        rows,
        columns: (pages.map(p => p.ocrResult && p.ocrResult.columns).find(c => Array.isArray(c) && c.length) || null),
        mergedAllPages: true,
        warnings: [`تم دمج ${pages.length} صفحة.`],
        headerFound: pages.some(p => p.ocrResult?.headerFound),
        imageW: this.scanOcrImageW || 1,
        imageH: this.scanOcrImageH || 1,
        _debug: debug
      }
    };
  },

  async runTesseractSmart(ocrImage, pageIndex = 0, pageCount = 1) {
    const workers = {};
    const getWorker = async (lang) => {
      if (workers[lang]) return workers[lang];
      if (typeof Tesseract.createWorker === 'function') {
        const w = await Tesseract.createWorker(lang, 1, {
          ...this.localTesseractOptions(),
          logger: (m) => {
            if (m.status === 'recognizing text') {
              const pct = Math.round((m.progress || 0) * 100);
              const prefix = pageCount > 1 ? `الصفحة ${pageIndex + 1}/${pageCount}` : 'المسح المحلي';
              this.setScanProgress(`${prefix}: قراءة النص... ${pct}%`, true);
            }
          }
        });
        workers[lang] = w;
        return w;
      }
      return null;
    };
    const recognize = async (img, lang, psm, extra = {}, label = '') => {
      const w = await getWorker(lang);
      if (w) {
        await w.setParameters({
          tessedit_pageseg_mode: String(psm),
          preserve_interword_spaces: '1',
          tessedit_char_whitelist: extra.tessedit_char_whitelist || ''
        });
        const res = await w.recognize(img);
        return res?.data || { words: [], text: '' };
      }
      const res = await Tesseract.recognize(img, lang, {
        ...this.localTesseractOptions(),
        tessedit_pageseg_mode: String(psm),
        preserve_interword_spaces: '1',
        ...extra,
        logger: (m) => {
          if (m.status === 'recognizing text') {
            const pct = Math.round((m.progress || 0) * 100);
            const prefix = pageCount > 1 ? `الصفحة ${pageIndex + 1}/${pageCount}` : 'المسح المحلي';
            this.setScanProgress(`${prefix}: ${label || 'قراءة النص'}... ${pct}%`, true);
          }
        }
      });
      return res?.data || { words: [], text: '' };
    };
    try {
    const score = (data) => {
      const words = (data.words || []).filter(w => String(w.text || '').trim());
      const nums = words.filter(w => /\d/.test(this.toAsciiDigits(w.text))).length;
      const marks = words.filter(w => this.scanParseMarkToken(w.text)).length;
      // Name tokens must count: a digits-only pass must not win just because
      // it has slightly more marks while losing every pupil name.
      const letters = words.filter(w => /[\p{L}]/u.test(w.text)).length;
      return marks * 20 + nums * 5 + letters * 4 + Math.min(words.length, 200);
    };
    const mergeWords = (datas) => {
      const seen = new Set();
      const words = [];
      datas.forEach(d => (d.words || []).forEach(w => {
        const t = String(w.text || '').trim(); if (!t) return;
        const b = w.bbox || {};
        // The same glyph is read by several passes with boxes a few pixels
        // apart. Bucket the centre so near-duplicates collapse instead of
        // producing phantom marks ("10" + "1") and doubled pupil names.
        const cx = ((b.x0 || 0) + (b.x1 || 0)) / 2;
        const cy = ((b.y0 || 0) + (b.y1 || 0)) / 2;
        const k = `${t}|${Math.round((cx || 0) / 8)}|${Math.round((cy || 0) / 8)}`;
        if (seen.has(k)) return; seen.add(k); words.push(w);
      }));
      return { words, text: datas.map(d => d.text || '').filter(Boolean).join('\n') };
    };

    // Pass 1: full image.
    let best = await recognize(ocrImage, 'ara+eng', 6);
    let bestS = score(best);
    for (const psm of [4, 11, 12]) {
      const d = await recognize(ocrImage, 'ara+eng', psm);
      const s = score(d); if (s > bestS) { best = d; bestS = s; }
    }

    // Pass 2: ALWAYS try row-band OCR when we have a prepared canvas.
    // This is the key for tables: read row 1 then row 2, not the whole page as soup.
    if (this._scanPreparedCanvas) {
      this.setScanProgress('جارٍ قراءة الصفوف...', true);
      const bands = this.sliceScanRows(this._scanPreparedCanvas);
      if (bands.length) {
        const bandDatas = [];
        for (let i = 0; i < bands.length; i++) {
          this.setScanProgress(`قراءة الصف ${i + 1}/${bands.length}...`, true);
          // Pass A: digits/marks only in a single line.
          let d = await recognize(bands[i].dataUrl, 'eng', 7, { tessedit_char_whitelist: '0123456789., ' });
          // Pass B: ALWAYS read the same band as Arabic+Latin text. The old
          // code only ran this when no mark was found, so a row with clear
          // marks lost its pupil name. mergeWords() de-duplicates by text and
          // box, keeping the mark boxes from pass A and the names from pass B.
          const d2 = await recognize(bands[i].dataUrl, 'ara+eng', 6);
          (d.words || []).forEach(w => { if (w.bbox) { w.bbox.y0 += bands[i].y; w.bbox.y1 += bands[i].y; } });
          (d2.words || []).forEach(w => { if (w.bbox) { w.bbox.y0 += bands[i].y; w.bbox.y1 += bands[i].y; } });
          bandDatas.push(d, d2);
        }
        const merged = mergeWords([best, ...bandDatas]);
        if (score(merged) >= bestS) best = merged;
      }
    }
    return best;
    } finally {
      await Promise.all(Object.values(workers).map(w => w.terminate().catch(() => {})));
    }
  },

  sliceScanRows(canvas) {
    try {
      const w = canvas.width, h = canvas.height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const img = ctx.getImageData(0, 0, w, h).data;
      const rowDark = new Array(h).fill(0);
      for (let y = 0; y < h; y++) {
        let count = 0;
        for (let x = Math.floor(w * 0.01); x < Math.floor(w * 0.99); x++) {
          const i = (y * w + x) * 4;
          if (img[i] < 185) count++;
        }
        rowDark[y] = count;
      }
      // Smooth projection
      const smooth = rowDark.map((v, y) => {
        let s=0,c=0; for(let dy=-2;dy<=2;dy++){ const yy=y+dy; if(yy>=0&&yy<h){s+=rowDark[yy];c++;}} return s/c;
      });
      const threshold = Math.max(6, Math.floor(w * 0.004));
      const bands=[]; let inBand=false,start=0;
      for(let y=0;y<h;y++){
        const dark=smooth[y]>threshold;
        if(dark&&!inBand){inBand=true;start=y;}
        if(!dark&&inBand){inBand=false;bands.push([start,y]);}
      }
      if(inBand) bands.push([start,h-1]);
      // merge close and remove tiny
      const merged=[];
      for(const [a,b] of bands){
        if(b-a<10) continue;
        const prev=merged[merged.length-1];
        if(prev && a-prev[1] < Math.max(6, (b-a)*0.35)) prev[1]=b;
        else merged.push([a,b]);
      }
      // split tall bands (merged rows)
      const heights=merged.map(([a,b])=>b-a).sort((a,b)=>a-b);
      const medH=heights[Math.floor(heights.length/2)]||24;
      const final=[];
      for(const [a,b] of merged){
        const bh=b-a;
        if(bh > medH*1.8){
          const parts=Math.max(2, Math.round(bh/medH));
          const step=bh/parts;
          for(let i=0;i<parts;i++) final.push([Math.floor(a+i*step), Math.floor(a+(i+1)*step)]);
        } else final.push([a,b]);
      }
      return final.filter(([a,b])=>b-a>=16).slice(0,60).map(([a,b])=>{
        const pad=3;
        const y0=Math.max(0,a-pad), y1=Math.min(h,b+pad);
        const c=document.createElement('canvas');
        c.width=w; c.height=y1-y0;
        c.getContext('2d').drawImage(canvas,0,y0,w,y1-y0,0,0,w,y1-y0);
        return { y:y0, dataUrl:c.toDataURL('image/jpeg',0.95) };
      });
    } catch (e) { console.warn('sliceScanRows failed', e); return []; }
  },

  runNativeScan(dataUrl) {
    return new Promise((resolve, reject) => {
      let done = false;
      const timer = setTimeout(() => {
        if (done) return; done = true;
        reject(new Error('انتهت مهلة المسح المحلي'));
      }, 45000);
      window.__androidScan = {
        onResult: (json) => {
          if (done) return; done = true; clearTimeout(timer);
          try {
            const payload = typeof json === 'string' ? JSON.parse(json) : json;
            if (!payload?.ok) return reject(new Error(payload?.error || 'فشل المسح المحلي'));
            this.scanOcrImageW = Number(payload.width || this.scanOcrImageW || 0);
            this.scanOcrImageH = Number(payload.height || this.scanOcrImageH || 0);
            resolve({
              text: payload.text || '',
              words: (payload.words || []).map(w => ({
                text: String(w.text || ''),
                confidence: Number(w.confidence || 0),
                bbox: { x0: Number(w.x0||0), y0: Number(w.y0||0), x1: Number(w.x1||0), y1: Number(w.y1||0) }
              }))
            });
          } catch (e) { reject(e); }
        }
      };
      try {
        window.AndroidScanBridge.recognize(dataUrl);
      } catch (e) {
        clearTimeout(timer); done = true; reject(e);
      }
    });
  },

  loadScript(src) {
    return new Promise((resolve, reject) => {
      if (document.querySelector(`script[src="${src}"]`)) return resolve();
      const s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = reject;
      document.head.appendChild(s);
    });
  },

  renderScanAiDebug(debug) {
    let el = document.getElementById('scan-ai-debug');
    if (!el) {
      const host = document.getElementById('scan-results-wrap') || document.getElementById('scan-progress');
      if (!host) return;
      el = document.createElement('pre');
      el.id = 'scan-ai-debug';
      el.style.cssText = 'display:none;white-space:pre-wrap;font-size:11px;direction:ltr;text-align:left;background:#111;color:#cfc;padding:8px;border-radius:8px;margin:8px 0;max-height:180px;overflow:auto;';
      host.prepend(el);
    }
    if (!debug) { el.style.display = 'none'; el.textContent = ''; return; }
    el.style.display = 'block';
    // Metadata only: model output and raw errors may contain student names or keys.
    el.textContent = this.aiDebugSummary(debug);
  },

  renderScanOverlay(ocrResult) {
    const canvas = document.getElementById('scan-overlay');
    const img = document.getElementById('scan-preview');
    const legend = document.getElementById('scan-overlay-legend');
    if (!canvas || !img) return;
    const rows = ocrResult?.rows || [];
    const iw = ocrResult?.imageW || this.scanOcrImageW || img.naturalWidth || 1;
    const ih = ocrResult?.imageH || this.scanOcrImageH || img.naturalHeight || 1;
    const draw = () => {
      const dw = img.clientWidth || img.naturalWidth || 1;
      const dh = img.clientHeight || img.naturalHeight || 1;
      canvas.width = dw; canvas.height = dh;
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, dw, dh);
      const sx = dw / iw, sy = dh / ih;
      const colors = ['#22c55e','#3b82f6','#f59e0b','#ef4444','#8b5cf6','#14b8a6'];
      rows.forEach((row, i) => {
        const b = row.bbox; if (!b) return;
        const color = colors[i % colors.length];
        const x=b.x0*sx, y=b.y0*sy, w=(b.x1-b.x0)*sx, h=(b.y1-b.y0)*sy;
        ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.strokeRect(x,y,w,h);
        ctx.fillStyle = color + '22'; ctx.fillRect(x,y,w,h);
        ctx.fillStyle = color; ctx.font = 'bold 14px sans-serif';
        ctx.fillText(`صف ${i+1}`, Math.max(4,x+4), Math.max(16,y+16));
        (row.markBoxes||[]).forEach(mb => {
          ctx.strokeStyle = '#fde047'; ctx.lineWidth = 1.5;
          ctx.strokeRect(mb.x0*sx, mb.y0*sy, (mb.x1-mb.x0)*sx, (mb.y1-mb.y0)*sy);
        });
      });
      if (legend) {
        legend.style.display = rows.length ? 'flex' : 'none';
        legend.innerHTML = rows.length
          ? `<span><i class="scan-overlay-dot" style="background:#22c55e"></i>صفوف مكتشفة: ${rows.length}</span><span><i class="scan-overlay-dot" style="background:#fde047"></i>خلايا العلامات</span>`
          : '';
      }
    };
    if (img.complete) draw(); else img.onload = draw;
    if (this._scanOverlayResize) window.removeEventListener('resize', this._scanOverlayResize);
    this._scanOverlayResize = () => draw();
    window.addEventListener('resize', this._scanOverlayResize);
  },

  renderScanText(text) {
    this.scanText = text.replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();
    this.updateScanWorkspaceUi();
    const ocrResult = this.scanOcrData ? this.buildScanRowsFromOcr(this.scanOcrData) : null;
    this._lastOcrResult = ocrResult;
    this.fillScanSheetFromText(this.scanText, this.scanOcrData, ocrResult);
    this.renderScanOverlay(ocrResult);
  },

  // The board exactly as it is on screen: stored marks + unsaved boxes.
  getScanBoardRows() {
    const classId = this.scanTargetClassId || this.findClassByName(this.getScanTargetClassName())?.id || '';
    const TYPES = this.sheetTypes;
    const students = classId ? DB.getStudentsByClass(classId) : [];
    const grades = classId ? DB.getGradesByClass(classId) : [];

    const valueOf = (studentId, type) => {
      const edits = this.scanEdits[studentId];
      if (edits && edits[type] !== undefined) return edits[type];
      const found = grades.find(g =>
        String(g.studentId) === String(studentId) && this.gradeType(g) === type
      );
      return found ? found.grade : '';
    };

    const averageOf = (studentId) => {
      const nums = TYPES.map(t => valueOf(studentId, t))
        .filter(v => v !== '' && v !== null && v !== undefined && !isNaN(Number(v)))
        .map(Number);
      return nums.length ? Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 100) / 100 : null;
    };

    const noteOf = (studentId) => {
      if (this.scanNoteEdits[studentId] !== undefined) return this.scanNoteEdits[studentId];
      const student = students.find(s => String(s.id) === String(studentId));
      return this.effectiveNote(student, averageOf(studentId));
    };

    const rows = students.map((s, i) => {
      const row = { 'الرقم': i + 1, 'التلميذ': this.studentName(s) };
      TYPES.forEach(t => { row[t] = valueOf(s.id, t); });
      row['المعدل'] = averageOf(s.id) === null ? '' : averageOf(s.id);
      row['الملاحظة'] = noteOf(s.id);
      return row;
    });

    this.scanUnmatched.forEach((u, i) => {
      const row = { 'الرقم': students.length + i + 1, 'التلميذ': u.name };
      TYPES.forEach(t => { row[t] = (u.grades && u.grades[t] !== undefined) ? u.grades[t] : ''; });
      const nums = TYPES.map(t => (u.grades && u.grades[t] !== undefined) ? u.grades[t] : '')
        .filter(v => v !== '' && v !== null && v !== undefined && !isNaN(Number(v)))
        .map(Number);
      const avg = nums.length ? Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 100) / 100 : null;
      row['المعدل'] = avg === null ? '' : avg;
      row['الملاحظة'] = String(u.note || '').trim() || this.noteForAverage(avg);
      rows.push(row);
    });

    return { rows, TYPES };
  },

  // ==================== SCAN -> EXCEL WORKBOOK FILL ====================
  // One workflow: scan paper -> review board -> native file picker ->
  // exact worksheet -> reviewed copy. No separate import buttons.

  scanClassForExcel() {
    return this.getScanTargetClassName();
  },

  getScanFillRows() {
    const rows = this.scanFilledRows || [];
    const fromFilled = rows.map((r, idx) => {
      const sid = r.studentId;
      const edits = sid ? (this.scanEdits[sid] || {}) : {};
      const nameEdit = sid ? this.scanNameEdits[sid] : undefined;
      const marks = {}, uncertain = {};
      this.sheetTypes.forEach(t => {
        const m = r.marks?.[t];
        const edited = edits[t] !== undefined;
        const v = edited ? edits[t] : (m?.value ?? '');
        marks[t] = v === null || v === undefined ? '' : v;
        uncertain[t] = !edited && !!(m && Number(m.conf) > 0 && Number(m.conf) < 70);
      });
      return {
        originalName: String(nameEdit !== undefined ? nameEdit : (r.originalName || r.name || '')).replace(/\s+/g, ' ').trim(),
        marks, uncertain, sourceIndex: idx,
        rowNumber: r.rowNumber || idx + 1,
        note: String(r.note || '').trim(),
        studentId: sid || null
      };
    }).filter(r => r.originalName || Object.values(r.marks).some(v => v !== ''));
    if (fromFilled.length) return fromFilled;
    // Fallback: build from current editable scan board state.
    const classId = this.scanTargetClassId || this.findClassByName(this.getScanTargetClassName())?.id || '';
    const roster = classId ? DB.getStudentsByClass(classId) : [];
    const out = [];
    roster.forEach((s, idx) => {
      const sid = String(s.id);
      const grades = this.scanEdits?.[sid] || {};
      const marks = {}, uncertain = {};
      this.sheetTypes.forEach(t => { marks[t] = grades[t] ?? ''; uncertain[t] = !!this.scanUncertain?.[sid]?.[t]; });
      if (Object.values(marks).some(v => v !== '' && v != null) || this.scanNameEdits?.[sid] !== undefined) {
        out.push({ originalName: String(this.scanNameEdits?.[sid] ?? this.studentName(s)).trim(), marks, uncertain, sourceIndex: idx, rowNumber: idx + 1, studentId: sid, note: this.scanNoteEdits?.[sid] !== undefined ? this.scanNoteEdits[sid] : this.effectiveNote(s, this.marksAverage(marks)) });
      }
    });
    (this.scanUnmatched || []).forEach((u, idx) => {
      const marks = {}; const uncertain = {};
      this.sheetTypes.forEach(t => { marks[t] = u.grades?.[t] ?? ''; uncertain[t] = !!u.uncertain?.[t]; });
      out.push({ originalName: String(u.name || '').trim(), marks, uncertain, sourceIndex: roster.length + idx, rowNumber: roster.length + idx + 1, studentId: u.studentId || null, note: String(u.note || '').trim() });
    });
    return out.filter(r => r.originalName || Object.values(r.marks).some(v => v !== '' && v != null));
  },

  async ensureScanExcelLibraries() {
    if (window.ExcelJS) return;
    await this.loadScript('vendor/exceljs.min.js');
    if (!window.ExcelFill) await this.loadScript('js/excel-fill.js');
    if (!window.WorkbookBridge) await this.loadScript('js/workbook-bridge.js');
  },

  askScanClassName(onDone) {
    this.showModal('اسم القسم مطلوب قبل تعبئة Excel',
      '<p>لم يتم التعرف على اسم القسم من الورقة. اكتبه الآن ليُستخدم لتحديد ورقة العمل بالضبط.</p>' +
      '<input type="text" id="scan-class-ask" class="input-field" placeholder="مثال: 1AM2" autocomplete="off">',
      [
        { label: 'إلغاء', class: 'btn btn-outline', action: () => this.hideModal() },
        { label: 'متابعة', class: 'btn btn-primary', action: () => {
          const value = String(document.getElementById('scan-class-ask')?.value || '').replace(/\s+/g, ' ').trim();
          const top = document.getElementById('scan-result-class-name');
          if (top) top.value = value;
          this._scanResultClassNameTouched = true;
          this.hideModal();
          if (value) onDone(value);
          else this.showToast('يجب إدخال اسم القسم', 'error');
        } }
      ]);
  },

  async startScanWorkbookFill() {
    return this.startClassWorkbookFill(this.getScanTargetClassName() || this.scanClassForExcel() || '');
  },

  // Average of the marks of one board row, for the automatic remark.
  marksAverage(marks) {
    const nums = Object.values(marks || {}).map(Number).filter(v => !isNaN(v));
    return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null;
  },

  getClassFillRows(classId) {
    const cls = DB.find('classes', classId);
    if (!cls) return [];
    const students = DB.getStudentsByClass(classId) || [];
    const grades = DB.getGradesByClass(classId) || [];
    return students.map((s, idx) => {
      const sg = grades.filter(g => String(g.studentId) === String(s.id));
      const marks = {};
      this.sheetTypes.forEach(t => {
        const g = sg.find(x => this.gradeType(x) === t);
        if (g && g.grade !== '' && g.grade != null && !isNaN(Number(g.grade))) marks[t] = Number(g.grade);
      });
      return {
        key: `cls-${s.id}`,
        name: this.studentName(s),
        originalName: this.studentName(s),
        uncertain: {},
        classHint: cls.name,
        studentIndex: idx + 1,
        marks,
        note: this.effectiveNote(s, this.marksAverage(marks))
      };
    }).filter(r => r.name);
  },

  async startClassWorkbookFill(classNameArg = '') {
    const classId = this.currentClassId || document.getElementById('grades-class-select')?.value || this.scanTargetClassId || '';
    const cls = DB.find('classes', classId);
    const className = String(classNameArg || cls?.name || this.getScanTargetClassName() || '').replace(/\s+/g, ' ').trim();
    if (!cls || !className) { this.showToast('اختر قسمًا محفوظًا أولاً', 'error'); return; }
    const fillRows = this.getClassFillRows(classId);
    if (!fillRows.length) { this.showToast('لا يوجد تلاميذ/نقاط محفوظة في هذا القسم', 'error'); return; }

    try {
      await this.ensureScanExcelLibraries();
      this.showToast('جارٍ فتح اختيار ملف Excel من تخزين الهاتف…', 'info');
      const picked = await WorkbookBridge.pickWorkbook();
      if (!ExcelFill.supportedExtension(picked.name)) {
        this.showToast('صيغة الملف غير مدعومة: استخدم .xlsx أو .xlsm فقط', 'error');
        return;
      }
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(picked.buffer);
      this.neutralizeExcelStrike(wb);

      let plan = ExcelFill.planFill({ workbook: wb, className, rows: fillRows, fileName: picked.name });
      if (!plan.ok) {
        const detail = plan.detail || plan.reason || 'تعذّر تحديد ورقة العمل';
        this.showModal('تعذّر مطابقة ورقة العمل', `<p>${this.escapeHtml(detail)}</p><p>لم تُعدّل أي ورقة أخرى.</p>`,
          [{ label: 'إغلاق', class: 'btn btn-outline', action: () => this.hideModal() }]);
        return;
      }

      const needRowOrder = plan.unmatched.some(u => u.reason === 'marks-only-needs-row-order-confirmation');
      if (needRowOrder) {
        const ok = await this.askConfirm('تأكيد ترتيب الصفوف', 'تحتوي الورقة على علامات دون أسماء. هل ترتيب الصفوف في الورقة يطابق ترتيب التلاميذ في ورقة العمل؟ إن لم يكن كذلك ستبقى هذه العلامات غير مسندة.');
        if (ok) {
          plan = ExcelFill.planFill({ workbook: wb, className, rows: fillRows, fileName: picked.name,
            marksOnlyRowOrderConfirmed: true });
        }
      }

      this.showScanWorkbookReview({ picked, wb, plan, classId });
    } catch (err) {
      if (err && err.cancelled) return;
      console.error(err);
      this.showToast('تعذّر تجهيز الملف: ' + (err.message || err), 'error');
    }
  },

  showScanWorkbookReview(ctx) {
    const s = ExcelFill.summary(ctx.plan);
    const esc = v => this.escapeHtml(String(v === null || v === undefined ? '' : v));
    const list = arr => arr.length ? '<ul>' + arr.map(v => '<li>' + esc(v) + '</li>').join('') + '</ul>' : '—';
    const body =
      `<div class="scan-fill-review" style="font-size:14px;line-height:1.8">` +
      `<p><strong>الملف:</strong> ${esc(s.file)}</p>` +
      `<p><strong>القسم:</strong> ${esc(s.className)}</p>` +
      `<p><strong>ورقة العمل المطابقة:</strong> ${esc(s.worksheet)}</p>` +
      `<p><strong>تلاميذ متعرف عليهم:</strong> ${s.scanned} &nbsp; · &nbsp; <strong>مطابقون:</strong> ${s.matched} &nbsp; · &nbsp; <strong>علامات جاهزة:</strong> ${s.marks} &nbsp; · &nbsp; <strong>ملاحظات:</strong> ${s.notes || 0}</p>` +
      `<p><strong>أسماء غير مطابقة:</strong> ${list(s.unmatched)}</p>` +
      `<p><strong>تطابقات مبهمة:</strong> ${list(s.ambiguous)}</p>` +
      `<p><strong>علامات غير مؤكدة لم تُكتب (راجعها في الجدول):</strong> ${list(s.uncertain || [])}</p>` +
      (s.locked && s.locked.length ? `<p><strong>ملاحظات لم تُكتب: الخانة تحتوي معادلة في ملفك:</strong> ${list(s.locked)}</p>` : '') +
      `<p><strong>علامات ستحل محل قيم موجودة:</strong> ${s.overwrite}</p>` +
      `<p class="oc-muted">سيُحفظ ملف جديد وتبقى نسخة الملف الأصلية دون تعديل.</p></div>`;
    this.showModal('مراجعة تعبئة ملف اداري', body, [
      { label: 'إلغاء', class: 'btn btn-outline', action: () => this.hideModal() },
      { label: 'تأكيد التعبئة', class: 'btn btn-primary', action: () => {
        this.hideModal();
        this.finishScanWorkbookFill(ctx);
      } }
    ]);
  },

  async finishScanWorkbookFill(ctx) {
    try {
      const out = await ExcelFill.applyFill(ctx.wb, ctx.plan);
      const base = String(ctx.picked.name).replace(/\.(xlsx|xlsm)$/i, '');
      const name = base + '_معبأ.xlsx';
      const saved = await WorkbookBridge.saveWorkbook(name, out.buffer,
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      this.scanWorkbookResult = { saved, name, plan: ctx.plan, applied: out.applied };
      this.showScanWorkbookResult();
    } catch (err) {
      console.error(err);
      this.showToast('تعذّر حفظ الملف المعبأ: ' + (err.message || err), 'error');
    }
  },

  showScanWorkbookResult() {
    const r = this.scanWorkbookResult;
    const uri = r.saved?.uri || '';
    const esc = v => this.escapeHtml(String(v === null || v === undefined ? '' : v));
    const actions = [{ label: 'إغلاق', class: 'btn btn-outline', action: () => this.hideModal() }];
    if (uri) {
      actions.push({ label: 'فتح الملف', class: 'btn btn-primary', action: () => WorkbookBridge.openSaved(uri) });
      actions.push({ label: 'مشاركة الملف', class: 'btn btn-outline', action: () => WorkbookBridge.shareSaved(uri) });
    }
    const skipped = r.plan.unmatched.length + r.plan.ambiguous.length;
    this.showModal('تم حفظ الملف المعبأ',
      `<p><strong>${esc(r.name)}</strong> — ${r.applied.length} علامة كُتبت في ${esc(r.plan.sheetName)}.</p>` +
      `<p>الملف الأصلي لم يُعدّل. ${skipped} صفًا لم تُحلّ.</p>` +
      (uri ? '<p>يمكنك فتح الملف أو مشاركته من التخزين.</p>' : ''), actions);
    this.showToast(`تمت تعبئة ${r.applied.length} علامة في ${r.plan.sheetName}`, 'success');
  },

  // ==================== OFFICIAL EXCEL TEMPLATE FILL ====================
  officialTemplate: { mode: 'grades', wb: null, fileName: '', sheets: [], selected: null, rows: [], summary: null, classChoices: {} },

  openOfficialTemplatePicker(mode = 'grades') {
    this.officialTemplate.mode = mode;
    const input = document.getElementById('official-template-input');
    if (input) { input.value = ''; input.click(); }
  },

  async handleOfficialTemplateFile(e) {
    const file = e.target?.files?.[0];
    if (!file) return;
    try {
      this.showToast('جارٍ قراءة ملف Excel...', 'info');
      await this.ensureExcelJS();
      const buf = await file.arrayBuffer();
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buf);
      this.neutralizeExcelStrike(wb);
      const analysis = this.analyzeOfficialWorkbook(wb);
      this.officialTemplate = { mode: this.officialTemplate.mode || 'grades', wb, fileName: file.name, ...analysis };
      if (this.officialTemplate.mode === 'scanTable') this.showScanWorkbookPreview();
      else this.showOfficialTemplatePreview();
    } catch (err) {
      console.error(err);
      this.showToast('تعذّر قراءة ملف Excel. تأكد أنه ملف .xlsx صالح', 'error');
    } finally {
      if (e.target) e.target.value = '';
    }
  },

  async ensureExcelJS() {
    if (window.ExcelJS) return;
    await this.loadScript('vendor/exceljs.min.js');
    if (!window.ExcelJS) throw new Error('ExcelJS not loaded');
  },

  normalizeExcelText(v) {
    return String(v ?? '')
      .replace(/[\u064B-\u065F\u0670]/g, '')
      .replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
      .replace(/Ù€/g, '')
      .replace(/[^\u0621-\u064Aa-z0-9\s]/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim().toLowerCase();
  },

  excelCellText(cell) {
    if (!cell) return '';
    const v = cell.value;
    if (v === null || v === undefined) return '';
    if (typeof v === 'object') {
      if (v.richText) return v.richText.map(t => t.text || '').join('');
      if (v.text) return String(v.text);
      if (v.result !== undefined && v.result !== null) return String(v.result);
      if (v.hyperlink && v.text) return String(v.text);
    }
    return String(v);
  },

  detectOfficialSheetMapping(ws) {
    const maxScanRows = Math.min(ws.rowCount || 0, 40);
    const maxCols = Math.min(ws.columnCount || 0, 40);
    let headerRow = -1, bestScore = -1;
    const scoreHeader = (texts) => {
      const joined = texts.join(' | ');
      let score = 0;
      if (/لقب|nom|family/.test(joined)) score += 2;
      if (/اسم|prenom|given/.test(joined)) score += 2;
      if (/رقم|تسجيل|matric|ident/.test(joined)) score += 2;
      if (/مراقب|contin|منتظم|تقويم/.test(joined)) score += 1;
      if (/فرض|devoir/.test(joined)) score += 1;
      if (/اختبار|exam|composition/.test(joined)) score += 1;
      if (/ملاحظ|note|obs/.test(joined)) score += 1;
      return score;
    };
    for (let r = 1; r <= maxScanRows; r++) {
      const row = ws.getRow(r);
      const texts = [];
      for (let c = 1; c <= maxCols; c++) texts.push(this.normalizeExcelText(this.excelCellText(row.getCell(c))));
      const sc = scoreHeader(texts);
      if (sc > bestScore) { bestScore = sc; headerRow = r; }
    }
    if (bestScore < 2) headerRow = -1;
    const scanRows = headerRow > 0 ? [headerRow, headerRow - 1, headerRow + 1].filter(r => r > 0 && r <= maxScanRows) : Array.from({length: maxScanRows}, (_,i)=>i+1);
    const findCol = (pred) => {
      for (const r of scanRows) {
        const row = ws.getRow(r);
        for (let c = 1; c <= maxCols; c++) {
          const t = this.normalizeExcelText(this.excelCellText(row.getCell(c)));
          if (t && pred(t)) return c;
        }
      }
      return null;
    };
    const colMap = {};
    colMap.matricule = findCol(t => /رقم التسجيل|التعريف|matric|ident|رقم التلميذ/.test(t));
    colMap.lastName = findCol(t => /لقب|nom/.test(t) && !/اسم/.test(t));
    colMap.firstName = findCol(t => /اسم/.test(t) && !/لقب|الاب|الام|المستخدم/.test(t));
    colMap.fullName = findCol(t => /(اللقب و الاسم|الاسم و اللقب|اللقب والاسم|الاسم واللقب|nom et prenom|prenom et nom)/.test(t));
    colMap.birthDate = findCol(t => /ميلاد|naiss|birth/.test(t));
    colMap.cc = findCol(t => /مراقب|مستم|contin|منتظم|تقويم/.test(t));
    colMap.f1 = findCol(t => /فرض.*1|فرض 1|devoir 1|devoir n 1/.test(t) || (/(^|\s)01(\s|$)/.test(t) && /فرض|devoir/.test(t)));
    colMap.f2 = findCol(t => /فرض.*2|فرض 2|devoir 2|devoir n 2/.test(t) || (/(^|\s)02(\s|$)/.test(t) && /فرض|devoir/.test(t)));
    colMap.devoir = findCol(t => /فرض|devoir/.test(t) && !/فرض.*1|فرض 1|فرض.*2|فرض 2|devoir 1|devoir n 1|devoir 2|devoir n 2/.test(t) && !/(^|\s)0?1(\s|$)/.test(t) && !/(^|\s)0?2(\s|$)/.test(t));
    if (!colMap.devoir) colMap.devoir = colMap.f1 || colMap.f2;
    colMap.exam = findCol(t => /اختبار|exam|composition|معدل الفصل|نقطة الاختبار/.test(t));
    colMap.note = findCol(t => /ملاحظ|obs|تقدير|remark/.test(t));
    if (!colMap.matricule && !colMap.lastName && !colMap.firstName) {
      const r8 = ws.getRow(8);
      const tA=this.normalizeExcelText(this.excelCellText(r8.getCell(1)));
      if (/رقم|matric/.test(tA) || bestScore>=0) { colMap.matricule=1; colMap.lastName=2; colMap.firstName=3; colMap.birthDate=colMap.birthDate||4; colMap.cc=colMap.cc||5; colMap.devoir=colMap.devoir||6; colMap.exam=colMap.exam||7; colMap.note=colMap.note||8; }
    }
    const hasIdentity = !!(colMap.matricule || colMap.fullName || (colMap.lastName && colMap.firstName) || colMap.lastName);
    const hasGrade = !!(colMap.cc || colMap.devoir || colMap.f1 || colMap.f2 || colMap.exam || colMap.note);
    let dataStart = headerRow > 0 ? headerRow + 1 : 9;
    for (let r = dataStart; r <= Math.min(ws.rowCount, dataStart + 5); r++) {
      const row = ws.getRow(r);
      let idish=0;
      for (let c=1;c<=maxCols;c++){ const t=this.normalizeExcelText(this.excelCellText(row.getCell(c))); if (t) idish++; }
      if (idish>0) { dataStart=r; break; }
    }
    return { headerRow, dataStart, colMap, hasIdentity, hasGrade, score: bestScore, maxCols };
  },

  analyzeOfficialWorkbook(wb) {
    const sheets = wb.worksheets.map(ws => {
      const mapping = this.detectOfficialSheetMapping(ws);
      return { name: ws.name, id: ws.id, mapping, rowCount: ws.rowCount, columnCount: ws.columnCount };
    });
    let selectedIdx = sheets.findIndex(s => s.mapping.hasIdentity && s.mapping.hasGrade);
    if (selectedIdx < 0) selectedIdx = sheets.findIndex(s => s.mapping.hasIdentity);
    if (selectedIdx < 0) selectedIdx = 0;
    return { sheets, selectedIdx };
  },

  // Source rows for one software class. Used by the single-class scan flow and
  // by the all-sheets administrative fill.
  officialClassSourceRows(cls) {
    const classId = cls && cls.id;
    const students = classId ? DB.getStudentsByClass(classId) : [];
    const grades = classId ? DB.getGradesByClass(classId) : [];
    return students.map(s => {
      const sg = grades.filter(g => String(g.studentId) === String(s.id));
      const get = (type) => { const g = sg.find(x => this.gradeType(x) === type); return g ? g.grade : ''; };
      const nums = sg.map(g => g.grade)
        .filter(v => v !== '' && v !== null && v !== undefined && !isNaN(Number(v)))
        .map(Number);
      const avg = nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null;
      const names = this.splitStudentName(s);
      return {
        classId,
        matricule: s.matricule || s.registrationNumber || '',
        lastName: s.lastName || s.familyName || names.lastName,
        firstName: s.firstName || s.givenName || names.firstName,
        birthDate: s.birthDate || s.dateNaissance || s.dob || '',
        cc: get('المراقبة المستمرة'),
        devoir: get('الفرض'),
        exam: get('اختبار'),
        note: this.effectiveNote(s, avg),
        _name: this.studentName(s)
      };
    });
  },

  getOfficialSourceRows() {
    if (this.officialTemplate.mode === 'scan') {
      const board = this.getScanBoardRows();
      const classId = this.scanTargetClassId || this.currentClassId;
      const cls = DB.find('classes', classId);
      const students = DB.getStudentsByClass(classId);
      const rows = board.rows.map(r => {
        const full = String(r['التلميذ'] || '').trim();
        const st = students.find(s => this.studentName(s) === full) || {};
        const parts = full.split(/\s+/);
        return {
          matricule: st.matricule || '',
          lastName: st.lastName || st.familyName || (parts.length > 1 ? parts[0] : ''),
          firstName: st.firstName || st.givenName || (parts.length > 1 ? parts.slice(1).join(' ') : full),
          birthDate: st.birthDate || st.dateNaissance || st.dob || '',
          cc: r['المراقبة المستمرة'],
          devoir: r['الفرض'] !== undefined ? r['الفرض'] : (r['فرض 1'] !== undefined ? r['فرض 1'] : r['فرض 2']),
          exam: r['اختبار'],
          note: r['الملاحظة'] || '',
          _name: full || this.studentName(st)
        };
      }).filter(r => r._name || r.matricule);
      return { rows, cls };
    }
    const classId = this.currentClassId;
    const cls = DB.find('classes', classId);
    return { rows: this.officialClassSourceRows(cls), cls };
  },

  officialMatKey(v) {
    return this.normalizeExcelText(v).replace(/\s+/g, '');
  },

  officialExcelIdentity(row, mapping) {
    const get = (c) => c ? this.excelCellText(row.getCell(c)).trim() : '';
    const matricule = get(mapping.colMap.matricule);
    const lastName = get(mapping.colMap.lastName);
    const firstName = get(mapping.colMap.firstName);
    const fullName = get(mapping.colMap.fullName) || [lastName, firstName].filter(Boolean).join(' ');
    return {
      matricule,
      fullName,
      normMat: this.officialMatKey(matricule),
      normName: this.normalizeExcelText(fullName)
    };
  },

  buildOfficialSourceIndex(sourceRows) {
    const byMat = new Map();
    const byName = new Map();
    sourceRows.forEach(s => {
      const m = this.officialMatKey(s.matricule);
      if (m) { if (!byMat.has(m)) byMat.set(m, []); byMat.get(m).push(s); }
      const n = this.normalizeExcelText([s.lastName, s.firstName, s._name].filter(Boolean).join(' '));
      const n2 = this.normalizeExcelText([s.firstName, s.lastName, s._name].filter(Boolean).join(' '));
      [n, n2].forEach(k => { if (k) { if (!byName.has(k)) byName.set(k, []); byName.get(k).push(s); } });
    });
    return { rows: sourceRows, byMat, byName };
  },

  // Match rows of ONE worksheet against ONE software class. Matricule wins;
  // names are normalized. Ambiguous matches are never guessed.
  matchOfficialSheetRows(ws, mapping, sourceRows) {
    const index = this.buildOfficialSourceIndex(sourceRows);
    const used = new Set();
    const matches = [], unmatchedExcel = [], ambiguous = [];
    for (let r = mapping.dataStart; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const id = this.officialExcelIdentity(row, mapping);
      if (!id.normMat && !id.normName) continue;
      let candidates = [];
      if (id.normMat && index.byMat.has(id.normMat)) candidates = index.byMat.get(id.normMat).slice();
      else if (id.normName && index.byName.has(id.normName)) candidates = index.byName.get(id.normName).slice();
      else {
        const loose = sourceRows.filter(s => {
          const n = this.normalizeExcelText([s.lastName, s.firstName].filter(Boolean).join(' '));
          return n && id.normName && (n === id.normName || id.normName.includes(n) || n.includes(id.normName));
        });
        if (loose.length === 1) candidates = loose.slice();
        else if (loose.length > 1) {
          ambiguous.push({ row: r, excelName: id.fullName, matricule: id.matricule,
            candidates: loose.map(s => s._name) });
          continue;
        }
      }
      candidates = candidates.filter(c => !used.has(c));
      if (candidates.length === 1) {
        used.add(candidates[0]);
        matches.push({ row: r, excelName: id.fullName, matricule: id.matricule,
          student: candidates[0], reason: id.normMat ? 'matricule' : 'name' });
      } else if (candidates.length > 1) {
        ambiguous.push({ row: r, excelName: id.fullName, matricule: id.matricule,
          candidates: candidates.map(s => s._name) });
      } else {
        unmatchedExcel.push({ row: r, excelName: id.fullName, matricule: id.matricule });
      }
    }
    return {
      matches,
      unmatchedExcel,
      ambiguous,
      unmatchedApp: sourceRows.filter(s => !used.has(s)),
      mapping,
      wsName: ws.name
    };
  },

  // Pick the software class whose pupils appear most often on a worksheet.
  detectOfficialSheetClass(ws, mapping, allClassRows) {
    let best = null;
    let bestScore = 0;
    allClassRows.forEach(entry => {
      const index = this.buildOfficialSourceIndex(entry.rows);
      let score = 0;
      for (let r = mapping.dataStart; r <= ws.rowCount; r++) {
        const id = this.officialExcelIdentity(ws.getRow(r), mapping);
        if ((id.normMat && index.byMat.has(id.normMat)) ||
            (id.normName && index.byName.has(id.normName))) score++;
      }
      if (score > bestScore) { bestScore = score; best = entry; }
    });
    return bestScore > 0 ? best : null;
  },

  allOfficialClassRows() {
    return (DB.get('classes') || [])
      .filter(c => c && c.id)
      .map(cls => ({ cls, rows: this.officialClassSourceRows(cls) }));
  },

  buildOfficialTemplateMatches() {
    const { wb, selectedIdx } = this.officialTemplate;
    const ws = wb.worksheets[selectedIdx];
    const mapping = this.officialTemplate.sheets[selectedIdx].mapping;
    const { rows: sourceRows, cls } = this.getOfficialSourceRows();
    return { ...this.matchOfficialSheetRows(ws, mapping, sourceRows), cls };
  },

  buildOfficialTemplateMatchesAll() {
    const { wb } = this.officialTemplate;
    const choices = this.officialTemplate.classChoices || {};
    const allClassRows = this.allOfficialClassRows();
    const sheets = wb.worksheets.map((ws, i) => {
      const mapping = this.officialTemplate.sheets[i] && this.officialTemplate.sheets[i].mapping;
      if (!mapping) {
        return { wsIndex: i, wsName: ws.name, ws, mapping: null, cls: null,
          matches: [], unmatchedExcel: [], ambiguous: [], unmatchedApp: [] };
      }
      const choice = choices[String(i)];
      let entry = choice
        ? allClassRows.find(e => String(e.cls.id) === String(choice))
        : this.detectOfficialSheetClass(ws, mapping, allClassRows);
      if (!entry) {
        return { wsIndex: i, wsName: ws.name, ws, mapping, cls: null,
          matches: [], unmatchedExcel: [], ambiguous: [], unmatchedApp: [] };
      }
      return {
        wsIndex: i,
        wsName: ws.name,
        ws,
        cls: entry.cls,
        ...this.matchOfficialSheetRows(ws, mapping, entry.rows)
      };
    });
    return { sheets, allClasses: allClassRows.map(e => e.cls) };
  },

  // ==================== SCAN -> THE TEACHER'S OWN FILE ====================
  // The paper is the reference: every numeric column and the observation is
  // copied into the matching row of the teacher's workbook. Nothing else in
  // the file is touched: same table, same layout, same school header.

  openScanWorkbookFill() {
    if (!this.scanTable || !this.scanTable.rows.length) {
      this.showToast('امسح ورقة النقاط أولاً ثم أعد المحاولة', 'error');
      return;
    }
    const input = document.getElementById('official-template-input');
    this.officialTemplate = { mode: 'scanTable' };
    if (input) { input.value = ''; input.click(); }
  },

  // Header columns of the teacher's workbook that receive marks, in the same
  // right-to-left order as the paper.
  scanWorkbookTargets(ws, mapping) {
    const rowsToScan = [mapping.headerRow, mapping.headerRow - 1, mapping.headerRow + 1]
      .filter(r => r > 0 && r <= ws.rowCount);
    const headerRows = rowsToScan.length ? rowsToScan : [1, 2, 3];
    const labels = {};
    for (let c = 1; c <= mapping.maxCols; c++) {
      for (const r of headerRows) {
        const t = String(this.excelCellText(ws.getRow(r).getCell(c)) || '').trim();
        if (t) { labels[c] = t; break; }
      }
    }
    let noteCol = mapping.colMap.note || null;
    const gradeCols = [];
    for (let c = 1; c <= mapping.maxCols; c++) {
      const label = labels[c];
      if (!label) continue;
      const n = this.normalizeExcelText(label).replace(/\s+/g, ' ');
      if (/لقب|nom|اسم|prenom|رقم|matric|ميلاد|naiss|birth|تلميذ|eleve/.test(n)) continue;
      if (/ملاحظ|obs|remark|تقدير/.test(n)) { if (!noteCol) noteCol = c; continue; }
      if (/فرض|devoir|اختبار|exam|composition|مراقب|مستمر|منتظم|تقويم|معدل|moy|نقط|علام|note/.test(n)) {
        gradeCols.push({ col: c, label });
      }
    }
    gradeCols.sort((a, b) => b.col - a.col);
    if (!gradeCols.length) {
      ['cc', 'devoir', 'exam'].forEach(k => {
        if (mapping.colMap[k]) gradeCols.push({ col: mapping.colMap[k], label: k });
      });
      gradeCols.sort((a, b) => b.col - a.col);
    }
    return { gradeCols, noteCol, labels };
  },

  // Pair the paper's columns with the file's columns: label first, then the
  // same right-to-left position. A column that exists only on the paper is
  // reported, never dropped silently.
  pairScanTableColumns(gradeCols) {
    const cols = (this.scanTable && this.scanTable.columns) || [];
    const norm = s => this.normalizeExcelText(s).replace(/\s+/g, '');
    const pairs = [];
    const used = new Set();
    cols.forEach((sc, i) => {
      const n = norm(sc.label);
      let target = gradeCols.find(g => used.has(g.col) ? false :
        !!(n && norm(g.label) && (norm(g.label) === n || norm(g.label).includes(n) || n.includes(norm(g.label)))));
      if (!target && gradeCols[i] && !used.has(gradeCols[i].col)) target = gradeCols[i];
      if (target) {
        used.add(target.col);
        pairs.push({ scanKey: sc.key, scanLabel: sc.label, col: target.col, label: target.label });
      }
    });
    return pairs;
  },

  scanNameEquivalent(a, b) {
    const na = this.normalizeExcelText(a).split(' ').filter(Boolean);
    const nb = this.normalizeExcelText(b).split(' ').filter(Boolean);
    if (!na.length || !nb.length) return false;
    if (na.join(' ') === nb.join(' ')) return true;
    const common = na.filter(t => nb.includes(t)).length;
    return common >= Math.max(1, Math.ceil(Math.min(na.length, nb.length) * 0.6));
  },

  // Rows of the file are matched by name; a blank row receives the next
  // unplaced line of the paper (the file is the same table).
  matchScanTableToSheet(ws, mapping) {
    const scanRows = ((this.scanTable && this.scanTable.rows) || []).filter(r =>
      String(r.name || '').trim() || Object.values(r.values || {}).some(v => String(v ?? '').trim() !== ''));
    const usedScan = new Set();
    const matches = [], unmatchedExcel = [], unmatchedScan = [], ambiguous = [];
    let next = 0;
    const takeNext = () => {
      while (next < scanRows.length && usedScan.has(next)) next++;
      if (next >= scanRows.length) return null;
      const idx = next++;
      usedScan.add(idx);
      return { idx, row: scanRows[idx] };
    };
    for (let r = mapping.dataStart; r <= ws.rowCount; r++) {
      const id = this.officialExcelIdentity(ws.getRow(r), mapping);
        // A printed number with no printed name still receives the next line of
      // the paper: the file is the same table, the name column is empty.
      if (!id.normName) {
        const empty = takeNext();
        if (!empty) break;
        matches.push({ row: r, scanIndex: empty.idx, scanRow: empty.row, excelName: '', reason: 'ordered', nameEmpty: true });
        continue;
      }
      const candidates = [];
      scanRows.forEach((s, i) => {
        if (!usedScan.has(i) && this.scanNameEquivalent(id.fullName, s.name)) candidates.push(i);
      });
      if (candidates.length === 1) {
        usedScan.add(candidates[0]);
        matches.push({ row: r, scanIndex: candidates[0], scanRow: scanRows[candidates[0]],
          excelName: id.fullName, reason: 'name', nameEmpty: false });
      } else if (candidates.length > 1) {
        ambiguous.push({ row: r, excelName: id.fullName });
      } else {
        unmatchedExcel.push({ row: r, excelName: id.fullName });
      }
    }
    scanRows.forEach((s, i) => { if (!usedScan.has(i)) unmatchedScan.push({ name: s.name, note: s.note }); });
    return { matches, unmatchedExcel, unmatchedScan, ambiguous };
  },

  // Remark for one scanned line: the paper's own text when it has one,
  // otherwise the remark matching its average (same ranges as the gradebook).
  // A paper with no observation column still gets remarks.
  scanRowAutoNote(scan, pairs) {
    const nums = (pairs || [])
      .map(p => String((scan.values || {})[p.scanKey] ?? '').trim().replace(',', '.'))
      .filter(v => v !== '')
      .map(Number)
      .filter(n => !isNaN(n));
    if (!nums.length) return '';
    return this.noteForAverage(nums.reduce((a, b) => a + b, 0) / nums.length);
  },

  // The teacher's file may have no observation column at all: add one at the
  // end of the table so the remarks are never dropped silently.
  ensureScanNoteColumn(ws, mapping, target) {
    if (target.noteCol) return target.noteCol;
    const col = Math.max(mapping.maxCols || 0, ws.columnCount || 0) + 1;
    const cell = ws.getRow(mapping.headerRow || 1).getCell(col);
    if (!this.officialCellEmpty(cell)) return 0;
    cell.value = 'الملاحظة';
    target.noteCol = col;
    target.noteColAdded = true;
    return col;
  },

  fillScanTableIntoSheet(ws, mapping, target, pairs) {
    const result = this.matchScanTableToSheet(ws, mapping);
    const noteCol = result.matches.length
      ? this.ensureScanNoteColumn(ws, mapping, target)
      : (target.noteCol || 0);
    let filled = 0, nameCells = 0;
    const skipped = [];
    const writeText = (cell, value, label) => {
      if (this.officialCellLocked(cell)) { skipped.push(`${label} (formule)`); return; }
      if (!this.officialCellEmpty(cell)) { skipped.push(label); return; }
      const s = String(value ?? '').trim();
      if (!s) return;
      cell.value = s;
      filled++;
    };
    const writeNum = (cell, value, label) => {
      if (value === null || value === undefined || String(value).trim() === '') return;
      if (this.officialCellLocked(cell)) { skipped.push(`${label} (formule)`); return; }
      if (!this.officialCellEmpty(cell)) { skipped.push(label); return; }
      const n = Number(String(value).trim().replace(',', '.'));
      if (isNaN(n)) { skipped.push(label); return; }
      cell.value = n;
      filled++;
    };
    result.matches.forEach(m => {
      const row = ws.getRow(m.row);
      const scan = m.scanRow || {};
      if (!m.excelName) {
        const full = String(scan.name || '').trim();
        if (full) {
          const parts = full.split(/\s+/);
          const first = parts[0];
          const last = parts.slice(1).join(' ');
          if (mapping.colMap.lastName) { writeText(row.getCell(mapping.colMap.lastName), last || first, `${m.row}:nom`); nameCells++; }
          if (mapping.colMap.firstName) { writeText(row.getCell(mapping.colMap.firstName), first, `${m.row}:prenom`); nameCells++; }
          if (!mapping.colMap.lastName && !mapping.colMap.firstName && mapping.colMap.fullName) {
            writeText(row.getCell(mapping.colMap.fullName), full, `${m.row}:nom`);
            nameCells++;
          }
        }
      }
      pairs.forEach(p => {
        const value = (scan.values || {})[p.scanKey];
        writeNum(row.getCell(p.col), value, `${m.row}:${p.label}`);
      });
      const note = String(scan.note || '').trim() || this.scanRowAutoNote(scan, pairs);
      if (noteCol && note) writeText(row.getCell(noteCol), note, `${m.row}:الملاحظة`);
    });
    if (ws.commit) ws.commit();
    return { ...result, filled, nameCells, skipped };
  },

  showScanWorkbookPreview() {
    const tpl = this.officialTemplate;
    if (!tpl || !tpl.wb) { this.showToast('تعذّر قراءة الملف', 'error'); return; }
    if (!this.scanTable || !this.scanTable.columns.length) {
      this.showToast('لا يوجد جدول ممسوح لملئه', 'error');
      return;
    }
    const ws = tpl.wb.worksheets[tpl.selectedIdx];
    const mapping = tpl.sheets[tpl.selectedIdx] && tpl.sheets[tpl.selectedIdx].mapping;
    if (!ws || !mapping) { this.showToast('لم يتم التعرف على جدول في هذا الملف', 'error'); return; }
    const target = this.scanWorkbookTargets(ws, mapping);
    const pairs = this.pairScanTableColumns(target.gradeCols);
    const result = this.matchScanTableToSheet(ws, mapping);
    tpl.target = target;
    tpl.pairs = pairs;
    tpl.result = result;

    const cols = this.scanTable.columns;
    const sheetOptions = tpl.sheets.map((s, i) =>
      `<option value="${i}" ${i === tpl.selectedIdx ? 'selected' : ''}>${this.escapeAttr(s.name)}</option>`).join('');
    const input = (attrs) => `<input class="form-input form-input-sm" ${attrs} style="min-width:72px;padding:6px 8px;font-size:12px">`;
    const headerCells = `<th>#</th><th style="min-width:150px">الاسم واللقب</th>` +
      cols.map(c => `<th style="min-width:80px">${this.escapeAttr(c.label)}</th>`).join('') +
      `<th style="min-width:120px">الملاحظة</th>`;
    const bodyRows = this.scanTable.rows.slice(0, 200).map((r, i) =>
      `<tr><td class="oc-num">${i + 1}</td>` +
      `<td>${input(`data-scanr="${i}" data-scanfield="name" value="${this.escapeAttr(r.name || '')}"`)}</td>` +
      cols.map(c => `<td>${input(`data-scanr="${i}" data-scanc="${this.escapeAttr(c.key)}" inputmode="decimal" value="${this.escapeAttr(r.values[c.key] ?? '')}"`)}</td>`).join('') +
      `<td>${input(`data-scanr="${i}" data-scanfield="note" placeholder="${this.escapeAttr(this.scanRowAutoNote(r, pairs))}" value="${this.escapeAttr(r.note || '')}"`)}</td></tr>`).join('');
    const missingTargets = cols.length - pairs.length;
    const noteTarget = target.noteCol ? 'عمود الملاحظة ✓' : 'سيُضاف عمود «الملاحظة» تلقائياً';
    const content = `
      <div class="scan-fill-preview">
        <div class="input-group"><label>الملف</label><div class="form-input" style="background:#f8fafc">${this.escapeAttr(tpl.fileName || '')}</div></div>
        <div class="input-group"><label>ورقة العمل</label><select id="scan-fill-sheet" class="form-select">${sheetOptions}</select></div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin:8px 0;">
          <span class="badge">أعمدة الورقة: ${cols.length}</span>
          <span class="badge">أعمدة الملف المطابقة: ${pairs.length}</span>
          <span class="badge">صفوف مطابقة: ${result.matches.length}</span>
          <span class="badge">${noteTarget}</span>
        </div>
        ${missingTargets > 0 ? `<p style="font-size:12px;color:#b45309;margin:6px 0;">تنبيه: ${missingTargets} عمود من الورقة لا يقابله عمود في الملف؛ تُملأ الأعمدة المشتركة فقط.</p>` : ''}
        <p style="font-size:12px;color:var(--muted);margin:6px 0;">راجع القيم ثم نزّل الملف. تُكتب القيم في الخانات الفارغة فقط، دون تغيير بقية الجدول أو معادلاته.</p>
        <div style="max-height:280px;overflow:auto;border:1px solid #e5e7eb;border-radius:8px;">
          <table class="data-table" id="scan-fill-table" style="font-size:12px;">
            <thead><tr>${headerCells}</tr></thead>
            <tbody>${bodyRows || `<tr><td colspan="${cols.length + 3}">لا توجد صفوف</td></tr>`}</tbody>
          </table>
        </div>
        <details style="margin-top:8px;"><summary style="font-size:12px;">صفوف لم تُطابق (${result.unmatchedExcel.length + result.unmatchedScan.length + result.ambiguous.length})</summary>
          <ul style="font-size:12px;max-height:120px;overflow:auto;">
            ${result.unmatchedExcel.slice(0, 40).map(u => `<li>صف ${u.row} في الملف: ${this.escapeAttr(u.excelName || '—')}</li>`).join('')}
            ${result.ambiguous.slice(0, 40).map(u => `<li>صف ${u.row}: تطابق مبهم — ${this.escapeAttr(u.excelName || '—')}</li>`).join('')}
            ${result.unmatchedScan.slice(0, 40).map(u => `<li>في الورقة فقط: ${this.escapeAttr(u.name || '—')}</li>`).join('')}
          </ul>
        </details>
      </div>`;
    this.showModal('تعبئة ملفي Excel من المسح', content, [
      { label: 'إلغاء', class: 'btn btn-secondary', action: () => this.hideModal() },
      { label: 'تنزيل الملف المعبأ', class: 'btn btn-primary', action: () => this.applyScanTableFill() }
    ]);
    document.getElementById('scan-fill-table')?.addEventListener('input', (e) => {
      const field = e.target.closest('[data-scanr]');
      if (!field) return;
      const i = Number(field.dataset.scanr);
      const row = this.scanTable.rows[i];
      if (!row) return;
      if (field.dataset.scanfield === 'name') row.name = field.value;
      else if (field.dataset.scanfield === 'note') row.note = field.value;
      else row.values[field.dataset.scanc] = field.value;
    });
    document.getElementById('scan-fill-sheet')?.addEventListener('change', (e) => {
      this.officialTemplate.selectedIdx = Number(e.target.value);
      this.showScanWorkbookPreview();
    });
  },

  async applyScanTableFill() {
    try {
      const tpl = this.officialTemplate;
      if (!tpl || !tpl.wb || !tpl.result) { this.showToast('لا توجد معاينة جاهزة', 'error'); return; }
      const ws = tpl.wb.worksheets[tpl.selectedIdx];
      const mapping = tpl.sheets[tpl.selectedIdx].mapping;
      const target = this.scanWorkbookTargets(ws, mapping);
      const pairs = this.pairScanTableColumns(target.gradeCols);
      if (!pairs.length && !target.noteCol) {
        this.showToast('لم يتم العثور على أعمدة نقاط في الملف', 'error');
        return;
      }
      const out = this.fillScanTableIntoSheet(ws, mapping, target, pairs);
      try {
        tpl.wb.calcProperties = tpl.wb.calcProperties || {};
        tpl.wb.calcProperties.fullCalcOnLoad = true;
      } catch (e) { /* older ExcelJS */ }
      this.neutralizeExcelStrike(tpl.wb);
      const buffer = await tpl.wb.xlsx.writeBuffer();
      const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const base = String(tpl.fileName || 'fichier.xlsx').replace(/\.xlsx$/i, '');
      this.downloadBlob(blob, `${base}_معبأ.xlsx`);
      this.hideModal();
      this.showToast(`تم تعبئة ${out.matches.length} صف (${out.filled} خانة) وتنزيل الملف`, 'success');
      if (out.unmatchedExcel.length || out.unmatchedScan.length || out.ambiguous.length) {
        this.showToast(`تنبيه: ${out.unmatchedExcel.length} صف في الملف بلا مطابقة، ${out.unmatchedScan.length} صف في الورقة فقط، ${out.ambiguous.length} مبهم`, 'info');
      }
      if (out.skipped.length) {
        this.showToast(`تنبيه: ${out.skipped.length} خانة غير فارغة أو تحتوي معادلة لم تُعدّل`, 'info');
      }
    } catch (err) {
      console.error(err);
      this.showToast('تعذّر تعبئة الملف: ' + (err.message || err), 'error');
    }
  },

  showOfficialTemplatePreview() {
    if (this.officialTemplate.mode === 'scan') return this.showOfficialTemplatePreviewSingle();
    return this.showOfficialTemplatePreviewAll();
  },

  showOfficialTemplatePreviewSingle() {
    const { wb, sheets, selectedIdx, fileName } = this.officialTemplate;
    const result = this.buildOfficialTemplateMatches();
    this.officialTemplate.result = result;
    const sheetOptions = sheets.map((s,i)=>`<option value="${i}" ${i===selectedIdx?'selected':''}>${this.escapeAttr(s.name)}</option>`).join('');
    const gradeCols = ['cc','devoir','exam','note'].filter(k=>result.mapping.colMap[k]).map(k=>({cc:'المراقبة',devoir:'الفرض',exam:'اختبار',note:'ملاحظة'}[k])).join('، ') || 'لم يتم اكتشاف أعمدة نقاط';
    const rowsHtml = result.matches.slice(0,200).map(m => {
      const g = m.student;
      const vals = ['cc','devoir','exam','note'].filter(k => g[k]!=='' && g[k]!=null).map(k=>`${{cc:'م',devoir:'ف',exam:'اخ',note:'مل'}[k]}:${this.escapeAttr(g[k])}`).join(' ');
      return `<tr><td>${m.row}</td><td>${this.escapeAttr(m.excelName||'')}</td><td>${this.escapeAttr(m.matricule||'')}</td><td>${this.escapeAttr(g._name||'')}</td><td style="font-size:11px">${vals||'—'}</td><td>${m.reason==='matricule'?'رقم التسجيل':'الاسم'}</td></tr>`;
    }).join('');
    const list = (arr, fmt) => arr.slice(0,80).map(fmt).join('') || '<li>لا يوجد</li>';
    const unmatchedExcel = list(result.unmatchedExcel, u=>`<li>صف ${u.row}: ${this.escapeAttr(u.excelName||u.matricule||'—')}</li>`);
    const unmatchedApp = list(result.unmatchedApp, u=>`<li>${this.escapeAttr(u._name||'—')}</li>`);
    const ambiguous = list(result.ambiguous, u=>`<li>صف ${u.row}: ${this.escapeAttr(u.excelName||u.matricule||'—')} ← ${this.escapeAttr(u.candidates.join(' | '))}</li>`);
    const content = `
      <div class="official-fill-preview">
        <div class="input-group"><label>الملف</label><div class="form-input" style="background:#f8fafc">${this.escapeAttr(fileName)}</div></div>
        <div class="input-group"><label>ورقة العمل</label><select id="official-fill-sheet" class="form-select">${sheetOptions}</select></div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin:8px 0;">
          <span class="badge">مطابق: ${result.matches.length}</span>
          <span class="badge">غير مطابق في Excel: ${result.unmatchedExcel.length}</span>
          <span class="badge">غير موجود في الملف: ${result.unmatchedApp.length}</span>
          <span class="badge">مبهم: ${result.ambiguous.length}</span>
        </div>
        <p style="font-size:12px;color:var(--muted);margin:8px 0;">الأعمدة المكتشفة للنقاط: ${this.escapeAttr(gradeCols)}. لن يتم تخمين أي تطابق مبهم، ولن تُمسح خلايا غير متطابقة.</p>
        <div style="max-height:220px;overflow:auto;border:1px solid #e5e7eb;border-radius:8px;margin-bottom:10px;">
          <table class="data-table" style="font-size:12px;"><thead><tr><th>صف</th><th>الاسم في Excel</th><th>رقم التسجيل</th><th>التلميذ في التطبيق</th><th>النقاط</th><th>مطابقة</th></tr></thead><tbody>${rowsHtml || '<tr><td colspan="6">لا توجد مطابقات</td></tr>'}</tbody></table>
        </div>
        <details><summary>تلاميذ غير مطابقين في Excel (${result.unmatchedExcel.length})</summary><ul style="max-height:120px;overflow:auto;font-size:12px;">${unmatchedExcel}</ul></details>
        <details><summary>تلاميذ من التطبيق غير موجودين في الملف (${result.unmatchedApp.length})</summary><ul style="max-height:120px;overflow:auto;font-size:12px;">${unmatchedApp}</ul></details>
        <details><summary>تطابقات مبهمة — لن تُغيّر (${result.ambiguous.length})</summary><ul style="max-height:120px;overflow:auto;font-size:12px;">${ambiguous}</ul></details>
      </div>`;
    this.showModal('تعبئة ملف الإدارة الرسمي', content, [
      { label: 'إلغاء', class: 'btn btn-secondary', action: () => this.hideModal() },
      { label: 'تنزيل الملف المعبأ', class: 'btn btn-primary', action: () => this.applyOfficialTemplateFill() }
    ]);
    document.getElementById('official-fill-sheet')?.addEventListener('change', (e) => {
      this.officialTemplate.selectedIdx = Number(e.target.value);
      this.showOfficialTemplatePreviewSingle();
    });
  },

  showOfficialTemplatePreviewAll() {
    const result = this.buildOfficialTemplateMatchesAll();
    this.officialTemplate.result = result;
    const { fileName } = this.officialTemplate;
    const classOptions = (cls) => [
      '<option value="">—</option>',
      ...result.allClasses.map(c =>
        `<option value="${this.escapeAttr(c.id)}" ${cls && String(c.id) === String(cls.id) ? 'selected' : ''}>${this.escapeAttr(c.name || c.code || c.id)}</option>`)
    ].join('');
    const rowsHtml = result.sheets.map((s, i) => {
      const skipped = s.matches.filter(m => !s.mapping || !(
        s.mapping.colMap.cc || s.mapping.colMap.devoir || s.mapping.colMap.f1 ||
        s.mapping.colMap.f2 || s.mapping.colMap.exam || s.mapping.colMap.note));
      return `<tr>
        <td>${this.escapeAttr(s.wsName)}</td>
        <td><select class="form-select" data-official-class="${i}">${classOptions(s.cls)}</select></td>
        <td class="oc-num">${s.matches.length}</td>
        <td class="oc-num">${s.unmatchedExcel.length}</td>
        <td class="oc-num">${s.ambiguous.length + skipped.length}</td>
        <td>${s.cls ? this.escapeAttr(s.cls.name || s.cls.id) : '—'}</td>
      </tr>`;
    }).join('');
    const details = result.sheets.map(s => {
      const list = (arr, fmt) => arr.slice(0,30).map(fmt).join('') || '<li>لا يوجد</li>';
      return `<details><summary>${this.escapeAttr(s.wsName)}</summary>
        <ul style="font-size:12px;max-height:100px;overflow:auto;">
          <li>غير مطابق في Excel: ${s.unmatchedExcel.length}</li>
          <li>غير موجود في التطبيق: ${s.unmatchedApp.length}</li>
          <li>مبهم: ${s.ambiguous.length}</li>
        </ul>
        <ul style="font-size:12px;max-height:100px;overflow:auto;">
          ${list(s.unmatchedExcel, u => `<li>صف ${u.row}: ${this.escapeAttr(u.excelName || u.matricule || '—')}</li>`)}
          ${list(s.ambiguous, u => `<li>صف ${u.row}: ${this.escapeAttr(u.excelName || u.matricule || '—')}</li>`)}
        </ul></details>`;
    }).join('');
    const total = result.sheets.reduce((a, s) => a + s.matches.length, 0);
    const content = `
      <div class="official-fill-preview">
        <div class="input-group"><label>الملف</label><div class="form-input" style="background:#f8fafc">${this.escapeAttr(fileName)}</div></div>
        <p style="font-size:12px;color:var(--muted);margin:8px 0;">سيتم ملء الخانات الفارغة فقط: النقاط والتقديرات. لهذا الملف اسم مدرسته كما هو، ولن تُغيّر بيانات التلاميذ الموجودة.</p>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin:8px 0;">
          <span class="badge">أوراق العمل: ${result.sheets.length}</span>
          <span class="badge">مطابق: ${total}</span>
        </div>
        <div style="max-height:220px;overflow:auto;border:1px solid #e5e7eb;border-radius:8px;margin-bottom:10px;">
          <table class="data-table" style="font-size:12px;">
            <thead><tr><th>ورقة العمل</th><th>القسم</th><th>مطابق</th><th>غير مطابق</th><th>مبهم</th><th>القسم المكتشف</th></tr></thead>
            <tbody>${rowsHtml || '<tr><td colspan="6">لا توجد أوراق عمل</td></tr>'}</tbody>
          </table>
        </div>
        ${details}
      </div>`;
    this.showModal('تعبئة ملف الإدارة — كل الأقسام', content, [
      { label: 'إلغاء', class: 'btn btn-secondary', action: () => this.hideModal() },
      { label: 'تنزيل الملف المعبأ', class: 'btn btn-primary', action: () => this.applyOfficialTemplateFill() }
    ]);
    result.sheets.forEach((s, i) => {
      document.querySelector(`[data-official-class="${i}"]`)?.addEventListener('change', (e) => {
        this.officialTemplate.classChoices = this.officialTemplate.classChoices || {};
        const value = e.target.value;
        if (value) this.officialTemplate.classChoices[String(i)] = value;
        else delete this.officialTemplate.classChoices[String(i)];
        this.showOfficialTemplatePreviewAll();
      });
    });
  },

  officialCellEmpty(cell) {
    const v = cell.value;
    return v === null || v === undefined || v === '';
  },

  officialCellLocked(cell) {
    const v = cell.value;
    return !!v && typeof v === 'object' && !!(v.formula || v.sharedFormula);
  },

  fillOfficialSheetCells(ws, matches, map) {
    let filled = 0;
    const skipped = [];
    const writeNum = (cell, value, label) => {
      if (value === null || value === undefined || String(value).trim() === '') return;
      if (this.officialCellLocked(cell)) { skipped.push(`${label} (formule)`); return; }
      if (!this.officialCellEmpty(cell)) { skipped.push(label); return; }
      const n = Number(String(value).trim().replace(',', '.'));
      if (isNaN(n)) { skipped.push(label); return; }
      cell.value = n;
      filled++;
    };
    const writeText = (cell, value, label) => {
      if (this.officialCellLocked(cell)) { skipped.push(`${label} (formule)`); return; }
      if (!this.officialCellEmpty(cell)) { skipped.push(label); return; }
      const s = String(value ?? '').trim();
      if (!s) return;
      cell.value = s;
      filled++;
    };
    matches.forEach(m => {
      const row = ws.getRow(m.row);
      if (map.cc) writeNum(row.getCell(map.cc), m.student.cc, `${m.row}:cc`);
      const devoirCol = map.devoir || map.f1 || map.f2;
      if (devoirCol) writeNum(row.getCell(devoirCol), m.student.devoir, `${m.row}:devoir`);
      if (map.exam) writeNum(row.getCell(map.exam), m.student.exam, `${m.row}:exam`);
      if (map.note) writeText(row.getCell(map.note), m.student.note, `${m.row}:note`);
    });
    if (ws.commit) ws.commit();
    return { filled, skipped };
  },

  async applyOfficialTemplateFill() {
    try {
      const result = this.officialTemplate.result;
      if (!result) { this.showToast('لا توجد معاينة جاهزة', 'error'); return; }
      const allSheets = Array.isArray(result.sheets);
      const targets = allSheets
        ? result.sheets.filter(s => s.ws && s.cls && s.mapping && s.matches.length)
        : [{ ws: this.officialTemplate.wb.worksheets[this.officialTemplate.selectedIdx],
             matches: result.matches, mapping: result.mapping, cls: result.cls }];
      const ambiguous = allSheets
        ? result.sheets.reduce((a, s) => a + s.ambiguous.length, 0)
        : result.ambiguous.length;
      if (ambiguous > 0 && !confirm(`هناك ${ambiguous} تطابقات مبهمة لن تُعدّل. هل تريد المتابعة؟`)) return;

      let filled = 0;
      let matched = 0;
      const skipped = [];
      targets.forEach(t => {
        const out = this.fillOfficialSheetCells(t.ws, t.matches, t.mapping.colMap);
        filled += out.filled;
        matched += t.matches.length;
        skipped.push(...out.skipped.map(label => `${t.ws.name}:${label}`));
      });

      try {
        this.officialTemplate.wb.calcProperties = this.officialTemplate.wb.calcProperties || {};
        this.officialTemplate.wb.calcProperties.fullCalcOnLoad = true;
      } catch (e) { /* older ExcelJS: keep the file as it is */ }
      this.neutralizeExcelStrike(this.officialTemplate.wb);
      const out = await this.officialTemplate.wb.xlsx.writeBuffer();
      const blob = new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const base = (this.officialTemplate.fileName || 'official.xlsx').replace(/\.xlsx$/i, '');
      const name = `${base}_معبأ.xlsx`;
      this.downloadBlob(blob, name);
      this.hideModal();
      this.showToast(`تم تعبئة ${matched} تلميذ (${filled} خانة) وتنزيل الملف`, 'success');
      if (skipped.length) {
        this.showToast(`تنبيه: ${skipped.length} خانة لم تُعدّل لأنها غير فارغة أو تحتوي معادلة`, 'info');
      }
      const unmatchedExcel = allSheets
        ? result.sheets.reduce((a, s) => a + s.unmatchedExcel.length, 0)
        : result.unmatchedExcel.length;
      const unmatchedApp = allSheets
        ? result.sheets.reduce((a, s) => a + s.unmatchedApp.length, 0)
        : result.unmatchedApp.length;
      if (unmatchedExcel || unmatchedApp || ambiguous) {
        this.showToast(`تنبيه: ${unmatchedExcel} غير مطابق في Excel، ${unmatchedApp} غير موجودين في الملف، ${ambiguous} مبهم`, 'info');
      }
    } catch (err) {
      console.error(err);
      this.showToast('تعذّر تعبئة الملف: ' + (err.message || err), 'error');
    }
  },

  downloadBlob(blob, name) {
    if (window.AndroidBridge && window.AndroidBridge.saveFile) {
      const reader = new FileReader();
      reader.onload = () => { window.AndroidBridge.saveFile(name, reader.result.split(',')[1], blob.type); };
      reader.readAsDataURL(blob);
    } else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    }
  },

  async exportScannedExcel() {
    const board = this.getScanBoardRows();
    const hasBoard = board.rows.some(r => board.TYPES.some(t => String(r[t]).trim() !== ''));
    if (!hasBoard && (!this.scanText || !this.scanText.trim())) {
      this.showToast('لا توجد نقاط لتصديرها — امسح ورقة أولاً', 'error');
      return;
    }
    this.setScanProgress('جارٍ إنشاء ملف Excel...', true);
    const classId = this.scanTargetClassId || this.findClassByName(this.getScanTargetClassName())?.id || this.currentClassId;
    const cls = DB.find('classes', classId);
    const students = DB.getStudentsByClass(classId);
    const rows = board.rows.map(r => {
      const full = String(r['التلميذ'] || '').trim();
      const st = students.find(s => this.studentName(s) === full) || {};
      const parts = full.split(/\s+/);
      const firstName = st.firstName || st.givenName || (parts.length > 1 ? parts.slice(1).join(' ') : full);
      const lastName = st.lastName || st.familyName || (parts.length > 1 ? parts[0] : '');
      const num = (v) => (v === '' || v === null || v === undefined || isNaN(Number(v))) ? '' : Number(v);
      return {
        matricule: st.matricule || '',
        lastName,
        firstName,
        birthDate: st.birthDate || st.dateNaissance || st.dob || '',
        cc: num(r['المراقبة المستمرة']),
        devoir: num(r['الفرض'] !== undefined ? r['الفرض'] : (r['فرض 1'] !== undefined ? r['فرض 1'] : r['فرض 2'])),
        exam: num(r['اختبار']),
        note: String(r['الملاحظة'] || '').trim()
      };
    });
    try {
      await this.exportOfficialXlsx(rows, cls);
      this.setScanProgress('تم إنشاء الملف ✓', false);
      this.showToast('تم إنشاء نسخة Excel من الكشف', 'success');
    } catch (err) {
      console.error(err);
      this.setScanProgress('تعذّر إنشاء ملف Excel', false);
      this.showToast('تعذّر إنشاء ملف Excel بالهيئة المطلوبة', 'error');
    }
  },

  // The app stores either two name fields or one Arabic full name. The official
  // template has separate اللقب / الاسم columns, so keep both representations.
  splitStudentName(s) {
    const full = String((s && (s.fullName || s.name)) || '').trim();
    if (!full) return { lastName: '', firstName: '' };
    const parts = full.split(/\s+/);
    if (parts.length === 1) return { lastName: parts[0], firstName: '' };
    return { lastName: parts.slice(1).join(' '), firstName: parts[0] };
  },

  officialRowsForClass(cls) {
    const classId = cls && cls.id;
    const students = classId ? DB.getStudentsByClass(classId) : [];
    const grades = classId ? DB.getGradesByClass(classId) : [];
    return students.map((s) => {
      const sg = grades.filter(g => String(g.studentId) === String(s.id));
      const get = (type) => { const g = sg.find(x => this.gradeType(x) === type); return g ? g.grade : ''; };
      const nums = sg.map(g => g.grade)
        .filter(v => v !== '' && v !== null && v !== undefined && !isNaN(Number(v)))
        .map(Number);
      const avg = nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null;
      const names = this.splitStudentName(s);
      return {
        matricule: s.matricule || s.registrationNumber || '',
        lastName: s.lastName || s.familyName || names.lastName,
        firstName: s.firstName || s.givenName || names.firstName,
        birthDate: s.birthDate || s.dateNaissance || s.dob || '',
        cc: get('المراقبة المستمرة'),
        devoir: get('الفرض'),
        exam: get('اختبار'),
        note: this.effectiveNote(s, avg)
      };
    });
  },

  // One workbook per teacher: one identically laid-out sheet per registered
  // class. Only cell A4 (the school name) is changed from the embedded model.
  async exportExcel() {
    const classes = (DB.get('classes') || []).filter(c => c && c.id);
    if (!classes.length) { this.showToast('أضف قسماً أولاً', 'error'); return; }
    const sheets = classes.map(cls => ({
      name: cls.name || cls.code || 'النقاط',
      cls,
      rows: this.officialRowsForClass(cls)
    }));
    try {
      await this.exportOfficialXlsx(sheets);
      this.showToast('تم تصدير ملف Excel لكل الأقسام', 'success');
    } catch (err) {
      console.error(err);
      this.showToast('تعذّر إنشاء ملف Excel بالهيئة المطلوبة', 'error');
    }
  },

  async exportOfficialXlsx(sheetsOrRows, maybeCls) {
    if (!window.GRADE_TEMPLATE_XLSX_BASE64) {
      await this.loadScript('js/grade-template.js');
    }
    const b64 = window.GRADE_TEMPLATE_XLSX_BASE64;
    if (!b64) throw new Error('template missing');
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);

    const files = this.unzipStored(bytes);
    const dec = new TextDecoder('utf-8');
    const enc = new TextEncoder();
    const settings = DB.get('settings') || {};
    const school = settings.schoolName || 'مديرية التربية';
    const date = this.getArabicDate();
    const isSheetList = Array.isArray(sheetsOrRows) && sheetsOrRows.length > 0 &&
      sheetsOrRows[0] && Object.prototype.hasOwnProperty.call(sheetsOrRows[0], 'rows');
    const sheets = isSheetList
      ? sheetsOrRows
      : [{ name: (maybeCls && maybeCls.name) || 'النقاط', cls: maybeCls, rows: sheetsOrRows || [] }];
    if (!sheets.length) throw new Error('no sheets');
    if (sheets.length > 100) throw new Error('too many sheets');

    const templateXml = dec.decode(files['xl/worksheets/sheet1.xml']);
    const sharedXml = dec.decode(files['xl/sharedStrings.xml'] || '');
    // The model rules every student row with a double border. The export keeps
    // the layout but no ruling: bordered cell styles are reused with their
    // border turned off, so fonts, heights, protection and unlocked cells stay
    // exactly as in the model.
    if (files['xl/styles.xml']) {
      const noBorder = dec.decode(files['xl/styles.xml']).replace(/<xf\b[^>]*>/g, xf =>
        /borderId="[1-9]/.test(xf)
          ? xf.replace(/borderId="\d+"/, 'borderId="0"').replace(/applyBorder="1"/, 'applyBorder="0"')
          : xf).replace(/<strike\b[^>]*\/?>/g, '');
      files['xl/styles.xml'] = enc.encode(noBorder);
    }
    const sheetNames = sheets.map((s, i) =>
      this.safeSheetName(s.name || (s.cls && s.cls.name) || 'النقاط', i, sheets.length));

    sheets.forEach((sh, i) => {
      // Every generated sheet is a copy of template sheet 1, so the complete
      // table layout (including hidden technical rows and RTL view) is intact.
      files[`xl/worksheets/sheet${i + 1}.xml`] =
        enc.encode(this.buildOfficialSheetXml(templateXml, sh.rows || [], { school, sharedXml }));
    });

    // Drop template sheets that are no longer used. Extra classes reuse a copy
    // of sheet 1 created above, so any class count remains a valid workbook.
    Object.keys(files).forEach(k => {
      const s = k.match(/^xl\/worksheets\/sheet(\d+)\.xml$/);
      if (s && Number(s[1]) > sheets.length) delete files[k];
      const r = k.match(/^xl\/worksheets\/_rels\/sheet(\d+)\.xml\.rels$/);
      if (r && Number(r[1]) > sheets.length) delete files[k];
    });

    let wbXml = dec.decode(files['xl/workbook.xml']);
    const sheetTags = sheetNames.map((n, i) =>
      `<sheet name="${this.xmlEsc(n)}" sheetId="${i + 1}" r:id="rId${4 + i}"/>`).join('');
    wbXml = wbXml.replace(/<sheets>[\s\S]*?<\/sheets>/, `<sheets>${sheetTags}</sheets>`)
      .replace(/activeTab="\d+"/, 'activeTab="0"')
      .replace(/firstSheet="\d+"/, 'firstSheet="0"');
    files['xl/workbook.xml'] = enc.encode(wbXml);

    // All remaining visible strings are inlined below, so the template's
    // sharedStrings table (which still contains its own sample pupils) can be
    // removed entirely. No template pupil data remains in the exported ZIP.
    delete files['xl/sharedStrings.xml'];
    delete files['xl/_rels/sharedStrings.xml.rels'];

    let wbRels = dec.decode(files['xl/_rels/workbook.xml.rels']);
    wbRels = wbRels.replace(/<Relationship[^>]*Target="worksheets\/sheet\d+\.xml"[^>]*\/>/g, '');
    wbRels = wbRels.replace(/<Relationship[^>]*Target="sharedStrings\.xml"[^>]*\/>/g, '');
    const relTags = sheetNames.map((_, i) =>
      `<Relationship Id="rId${4 + i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('');
    wbRels = wbRels.replace('</Relationships>', relTags + '</Relationships>');
    files['xl/_rels/workbook.xml.rels'] = enc.encode(wbRels);

    let ct = dec.decode(files['[Content_Types].xml']);
    ct = ct.replace(/<Override[^>]*PartName="\/xl\/worksheets\/sheet\d+\.xml"[^>]*\/>/g, '');
    ct = ct.replace(/<Override[^>]*PartName="\/xl\/sharedStrings\.xml"[^>]*\/>/g, '');
    const ctTags = sheetNames.map((_, i) =>
      `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('');
    ct = ct.replace('</Types>', ctTags + '</Types>');
    files['[Content_Types].xml'] = enc.encode(ct);

    if (files['docProps/app.xml']) {
      let app = dec.decode(files['docProps/app.xml']);
      app = app.replace(/<vt:i4>\d+<\/vt:i4>/, `<vt:i4>${sheets.length}</vt:i4>`);
      const titles = sheetNames.map(n => `<vt:lpstr>${this.xmlEsc(n)}</vt:lpstr>`).join('');
      app = app.replace(/<TitlesOfParts>[\s\S]*?<\/TitlesOfParts>/,
        `<TitlesOfParts><vt:vector size="${sheets.length}" baseType="lpstr">${titles}</vt:vector></TitlesOfParts>`);
      files['docProps/app.xml'] = enc.encode(app);
    }

    const out = this.zipStored(files);
    const blob = new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const rawName = sheets.length === 1
      ? (sheets[0].name || (sheets[0].cls && sheets[0].cls.name) || 'النقاط')
      : 'نقاط_كل_الأقسام';
    const safeNamePart = value => String(value).replace(/[\\/:*?"<>|]/g, '_');
    const name = `${safeNamePart(rawName)}_${safeNamePart(date)}.xlsx`;
    this.downloadBlob(blob, name);
  },

  safeSheetName(name, index, total) {
    const limit = total > 1 ? 26 : 31;
    const cleaned = String(name || 'النقاط')
      .replace(/[:\\\/?*\[\]]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, limit) || 'النقاط';
    return total > 1 ? `${cleaned} ${index + 1}`.slice(0, 31) : cleaned.slice(0, 31);
  },

  xmlEsc(s) { return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); },

  neutralizeExcelStrike(wb) {
    if (!wb || !Array.isArray(wb.worksheets)) return;
    wb.worksheets.forEach(ws => {
      if (!ws || typeof ws.eachRow !== 'function') return;
      try { ws.eachRow({ includeEmpty: true }, row => {
        if (!row || typeof row.eachCell !== 'function') return;
        row.eachCell({ includeEmpty: true }, cell => {
          if (cell && cell.font) {
            const f = Object.assign({}, cell.font);
            delete f.strike;
            cell.font = f;
          }
        });
      }); } catch (e) { /* ignore */ }
    });
  },

  buildOfficialSheetXml(templateXml, rows, meta) {
    const esc = this.xmlEsc.bind(this);
    const sharedItems = (String(meta.sharedXml || '').match(/<si>[\s\S]*?<\/si>/g) || [])
      .map(si => (si.match(/<t[^>]*>[\s\S]*?<\/t>/g) || []).join(''));
    const inlineSharedStrings = (rowXml) => rowXml.replace(/<c ([^>]+)>([\s\S]*?)<\/c>/g, (full, attrs, inner) => {
      if (!/\bt="s"/.test(attrs)) return full;
      const idxMatch = inner.match(/<v>(\d+)<\/v>/);
      const refMatch = attrs.match(/\br="([A-H]\d+)"/);
      if (!idxMatch || !refMatch) return full;
      const styleMatch = attrs.match(/\bs="(\d+)"/);
      const style = styleMatch ? ` s="${styleMatch[1]}"` : '';
      const text = sharedItems[Number(idxMatch[1])] || '';
      return `<c r="${refMatch[1]}"${style} t="inlineStr"><is>${text}</is></c>`;
    });
    const cell = (ref, v, s, t) => {
      const style = s ? ` s="${s}"` : '';
      if (v === '' || v === null || v === undefined) return `<c r="${ref}"${style}/>`;
      if (t === 's') return `<c r="${ref}"${style} t="inlineStr"><is><t>${esc(v)}</t></is></c>`;
      return `<c r="${ref}"${style}><v>${esc(v)}</v></c>`;
    };
    const head = templateXml.match(/[\s\S]*?<sheetData>/)[0];
    const tail = templateXml.match(/<\/sheetData>[\s\S]*$/)[0];
    const templateRows = (templateXml.match(/<row r="(\d+)"/g) || [])
      .map(tag => Number(tag.match(/r="(\d+)"/)[1]));
    const templateMaxRow = templateRows.length ? Math.max(...templateRows) : 46;
    const dimension = `A1:H${Math.max(templateMaxRow, 8 + rows.length)}`;
    let out = head.replace(/<dimension ref="[^"]+"\s*\/>/, `<dimension ref="${dimension}"/>`)
      .replace(/showGridLines="true"/g, 'showGridLines="false"');

    // Keep rows 1-8 byte-identical to the model. A4 is the only edited cell:
    // it receives the school name saved in the application settings.
    for (let r = 1; r <= 8; r++) {
      const m = templateXml.match(new RegExp(`<row r="${r}"[\\s\\S]*?<\\/row>`));
      if (!m) continue;
      let rowXml = inlineSharedStrings(m[0]);
      if (r === 4) rowXml = rowXml.replace(/(<c r="A4"[^>]*>)[\s\S]*?(<\/c>)/,
        (_, open) => `<c r="A4" s="1" t="inlineStr"><is><t>${esc(meta.school)}</t></is></c>`);
      out += rowXml;
    }

    // Reuse the exact row/cell styling of the model's first student row.
    const row9 = templateXml.match(/<row r="9"[^>]*>[\s\S]*?<\/row>/);
    const rowAttrs = row9 && row9[0].match(/<row r="9"([^>]*)>/)
      ? row9[0].match(/<row r="9"([^>]*)>/)[1]
      : ' spans="1:8" customHeight="1" ht="25"';
    const styleFor = (col) => {
      const m = row9 && row9[0].match(new RegExp(`<c r="${col}9"([^>]*)>`));
      const s = m && m[1].match(/s="(\d+)"/);
      return s ? s[1] : '';
    };
    const styles = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].map(styleFor);
    const total = Math.max(templateMaxRow - 8, rows.length);
    for (let i = 0; i < total; i++) {
      const r = 9 + i;
      const d = rows[i] || {};
      const cells = [
        cell(`A${r}`, d.matricule || '', styles[0], 's'),
        cell(`B${r}`, d.lastName || '', styles[1], 's'),
        cell(`C${r}`, d.firstName || '', styles[2], 's'),
        cell(`D${r}`, d.birthDate || '', styles[3], 's'),
        cell(`E${r}`, d.cc === '' || d.cc == null ? '' : d.cc, styles[4], 'n'),
        cell(`F${r}`, d.devoir === '' || d.devoir == null ? '' : d.devoir, styles[5], 'n'),
        cell(`G${r}`, d.exam === '' || d.exam == null ? '' : d.exam, styles[6], 'n'),
        cell(`H${r}`, d.note || '', styles[7], 's'),
      ];
      out += `<row r="${r}"${rowAttrs}>${cells.join('')}</row>`;
    }
    return out + tail;
  },

  unzipStored(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const files = {};
    let eocd = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
      if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('bad zip');
    const cdSize = view.getUint32(eocd + 12, true);
    const cdOff = view.getUint32(eocd + 16, true);
    let p = cdOff;
    while (p < cdOff + cdSize) {
      if (view.getUint32(p, true) !== 0x02014b50) break;
      const nameLen = view.getUint16(p + 28, true);
      const extraLen = view.getUint16(p + 30, true);
      const commentLen = view.getUint16(p + 32, true);
      const localOff = view.getUint32(p + 42, true);
      const name = new TextDecoder().decode(bytes.slice(p + 46, p + 46 + nameLen));
      const lhName = view.getUint16(localOff + 26, true);
      const lhExtra = view.getUint16(localOff + 28, true);
      const compSize = view.getUint32(localOff + 18, true);
      const dataStart = localOff + 30 + lhName + lhExtra;
      files[name] = bytes.slice(dataStart, dataStart + compSize);
      p += 46 + nameLen + extraLen + commentLen;
    }
    return files;
  },

  crc32(bytes) {
    if (!this._crcTable) {
      const t = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        t[n] = c >>> 0;
      }
      this._crcTable = t;
    }
    let crc = 0xFFFFFFFF;
    const table = this._crcTable;
    for (let i = 0; i < bytes.length; i++) crc = table[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  },

  zipStored(files) {
    const names = Object.keys(files);
    const chunks = [];
    const central = [];
    let offset = 0;
    const enc = new TextEncoder();
    for (const name of names) {
      const data = files[name];
      const crc = this.crc32(data);
      const nameB = enc.encode(name);
      const local = new Uint8Array(30 + nameB.length);
      const lv = new DataView(local.buffer);
      lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0, true); lv.setUint16(8, 0, true);
      lv.setUint16(10,0,true); lv.setUint16(12,0,true); lv.setUint32(14,crc,true); lv.setUint32(18,data.length,true); lv.setUint32(22,data.length,true);
      lv.setUint16(26,nameB.length,true); lv.setUint16(28,0,true);
      local.set(nameB, 30);
      chunks.push(local, data);
      const cen = new Uint8Array(46 + nameB.length);
      const cv = new DataView(cen.buffer);
      cv.setUint32(0,0x02014b50,true); cv.setUint16(4,20,true); cv.setUint16(6,20,true); cv.setUint16(8,0,true); cv.setUint16(10,0,true);
      cv.setUint16(12,0,true); cv.setUint16(14,0,true); cv.setUint32(16,crc,true); cv.setUint32(20,data.length,true); cv.setUint32(24,data.length,true);
      cv.setUint16(28,nameB.length,true); cv.setUint16(30,0,true); cv.setUint16(32,0,true); cv.setUint16(34,0,true); cv.setUint16(36,0,true);
      cv.setUint32(38,0,true); cv.setUint32(42,offset,true);
      cen.set(nameB,46);
      central.push(cen);
      offset += local.length + data.length;
    }
    const cdOffset = offset;
    let cdSize = 0; for (const c of central) { chunks.push(c); cdSize += c.length; offset += c.length; }
    const eocd = new Uint8Array(22); const ev = new DataView(eocd.buffer);
    ev.setUint32(0,0x06054b50,true); ev.setUint16(4,0,true); ev.setUint16(6,0,true); ev.setUint16(8,names.length,true); ev.setUint16(10,names.length,true);
    ev.setUint32(12,cdSize,true); ev.setUint32(16,cdOffset,true); ev.setUint16(20,0,true);
    chunks.push(eocd);
    const out = new Uint8Array(offset + 22);
    let pos=0; for (const c of chunks) { out.set(c,pos); pos+=c.length; }
    return out;
  },

  renderTimetable() {
    const container = document.getElementById('timetable-grid');
    if (!container) return;

    const stored = DB.get('timetable');
    const timetable = Array.isArray(stored) ? stored : [];
    const classes = DB.get('classes') || [];

    // A saved photo of the printed timetable sits above the manual lessons.
    // Both stay available: the photo is a shortcut, not a replacement.
    const photoEl = document.getElementById('timetable-photo');
    if (photoEl) {
      const photo = DB.get('timetablePhoto');
      const src = photo && !Array.isArray(photo) && typeof photo.dataUrl === 'string' &&
        /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(photo.dataUrl) ? photo.dataUrl : '';
      photoEl.innerHTML = src
        ? `<div class="timetable-photo-card">
             <img src="${this.escapeHtml(src)}" alt="صورة جدول التوقيت">
             <div class="timetable-photo-bar">
               <span class="timetable-photo-label">صورة الجدول</span>
               <button type="button" class="timetable-photo-remove" onclick="App.deleteTimetablePhoto()" aria-label="حذف صورة الجدول"><span class="ui-icon" data-icon="trash"></span></button>
             </div>
           </div>`
        : '';
    }

    if (timetable.length === 0) {
      container.innerHTML = '<div class="empty-state"><div class="emoji"><span class="ui-icon ui-icon--sm" data-icon="calendar"></span></div><h3>لا جدول بعد</h3><p>أضف يومًا وحصصك من زر «إضافة يوم أو حصة»</p></div>';
      return;
    }

    // Only the days the user actually added appear. Nothing is predefined.
    const preferredDays = ['السبت', 'الأحد', 'الاثنين', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة'];
    const dayDots = ['day-dot-1', 'day-dot-2', 'day-dot-3', 'day-dot-4', 'day-dot-5', 'day-dot-6'];
    const days = [];
    timetable.forEach(t => {
      const day = String(t?.day || '').trim();
      if (day && !days.includes(day)) days.push(day);
    });
    days.sort((a, b) => {
      const ai = preferredDays.indexOf(a), bi = preferredDays.indexOf(b);
      if (ai !== -1 && bi !== -1) return ai - bi;
      if (ai !== -1) return -1;
      if (bi !== -1) return 1;
      return a.localeCompare(b, 'ar');
    });

    container.innerHTML = days.map((day, di) => {
      const entries = timetable
        .filter(t => String(t?.day || '').trim() === day)
        .sort((a, b) => String(a.time || '').localeCompare(String(b.time || '')));
      return `<div class="timetable-day">
        <div class="timetable-day-header">
          <span class="${dayDots[di % dayDots.length]}"></span>
          <span class="timetable-day-name">${this.escapeHtml(day)}</span>
          <button type="button" class="timetable-day-delete" onclick="App.deleteTimetableDay(${this.inlineJsArg(day)})" aria-label="حذف جدول ${this.escapeAttr(day)}" title="حذف جدول اليوم"><span class="ui-icon ui-icon--sm" data-icon="trash"></span></button>
        </div>
        ${entries.map(e => {
          const cls = classes.find(c => String(c.id) === String(e.classId));
          return `<div class="timetable-lesson">
            <span class="lesson-time">${this.escapeHtml(e.time || '')}</span>
            <div class="lesson-info">
              <div class="lesson-subject">${this.escapeHtml(e.subject || '')}</div>
              <div class="lesson-class">${this.escapeHtml(cls?.name || e.className || '')}</div>
            </div>
            <span class="lesson-room">${this.escapeHtml(e.room || '-')}</span>
            <button type="button" class="timetable-lesson-delete" onclick="App.deleteTimetableEntry(${this.inlineJsArg(e.id)})" aria-label="حذف الحصة" title="حذف الحصة"><span class="ui-icon ui-icon--sm" data-icon="trash"></span></button>
          </div>`;
        }).join('')}
      </div>`;
    }).join('');
  },

  showAddTimetableModal() {
    const classes = DB.get('classes') || [];
    const content = `
      <div class="input-group"><label>اليوم</label><input type="text" id="new-tt-day" class="input-field" list="tt-day-suggestions" placeholder="اكتب اسم اليوم" autocomplete="off">
        <datalist id="tt-day-suggestions">
          <option value="السبت"></option><option value="الأحد"></option><option value="الاثنين"></option>
          <option value="الإثنين"></option><option value="الثلاثاء"></option><option value="الأربعاء"></option>
          <option value="الخميس"></option><option value="الجمعة"></option>
        </datalist>
        <small class="field-hint">اختر من القائمة أو اكتب يومًا خاصًا بك</small>
      </div>
      <div class="input-group"><label>الوقت</label><input type="time" id="new-tt-time" class="input-field" value="08:00"></div>
      <div class="input-group"><label>القسم</label><select id="new-tt-class" class="input-field">
        <option value="">اختر القسم</option>${classes.map(c => `<option value="${this.escapeAttr(c.id)}">${this.escapeHtml(c.name || '')}</option>`).join('')}
      </select></div>
      <div class="input-group"><label>المادة</label><input type="text" id="new-tt-subject" class="input-field" placeholder="المادة"></div>
      <div class="input-group"><label>القاعة</label><input type="text" id="new-tt-room" class="input-field" placeholder="رقم القاعة"></div>`;
    this.showModal('إضافة يوم أو حصة جديدة', content, [
      { label: 'إلغاء', class: 'btn btn-secondary', action: () => this.hideModal() },
      { label: 'حفظ', class: 'btn btn-primary', action: () => this.addTimetableEntry() }
    ]);
  },

  addTimetableEntry() {
    const day = document.getElementById('new-tt-day')?.value.trim();
    const classId = document.getElementById('new-tt-class')?.value;
    const subject = document.getElementById('new-tt-subject')?.value.trim();
    if (!day || !classId || !subject) { this.showToast('اكتب اليوم واختر القسم وأدخل المادة', 'error'); return; }
    DB.add('timetable', {
      day,
      time: document.getElementById('new-tt-time')?.value,
      classId,
      subject,
      room: document.getElementById('new-tt-room')?.value.trim()
    });
    this.hideModal();
    this.showToast('تمت إضافة الحصة بنجاح', 'success');
    this.renderTimetable();
  },

  deleteTimetableDay(day) {
    const name = String(day ?? '').trim();
    if (!name) return;
    if (!confirm(`حذف جدول يوم ${name} وكل حصصه؟`)) return;
    const stored = DB.get('timetable');
    const keep = (Array.isArray(stored) ? stored : [])
      .filter(t => String(t?.day || '').trim() !== name);
    DB.set('timetable', keep);
    this.showToast('تم حذف جدول اليوم', 'info');
    this.renderTimetable();
  },

  deleteTimetableEntry(id) {
    const stored = DB.get('timetable');
    const keep = (Array.isArray(stored) ? stored : [])
      .filter(t => String(t?.id) !== String(id));
    DB.set('timetable', keep);
    this.showToast('تم حذف الحصة', 'info');
    this.renderTimetable();
  },

  clearTimetable() {
    if (!confirm('مسح كل الأيام والحصص من جدول التوقيت؟')) return;
    DB.set('timetable', []);
    this.showToast('تم مسح الجدول', 'info');
    this.renderTimetable();
  },

  // ---------- saved timetable photo (manual entry stays available) ----------
  pickTimetablePhoto(inputId) {
    document.getElementById(inputId)?.click();
  },

  handleTimetablePhotoInput(ev) {
    const input = ev?.target;
    if (input?.files?.[0]) this.saveTimetablePhotoFile(input.files[0]);
    if (input) input.value = '';
  },

  saveTimetablePhotoFile(file) {
    if (!file || !String(file.type || '').startsWith('image/')) {
      this.showToast('الرجاء اختيار صورة', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => this.showToast('تعذّرت قراءة الصورة', 'error');
    reader.onload = (e) => {
      this.prepareTimetablePhoto(e.target.result)
        .then(dataUrl => this.commitTimetablePhoto(dataUrl))
        .catch(() => this.showToast('تعذّرت معالجة الصورة', 'error'));
    };
    reader.readAsDataURL(file);
  },

  // Downscale before saving so a phone photo fits in localStorage.
  prepareTimetablePhoto(dataUrl) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        try {
          const w0 = img.naturalWidth || 1;
          const h0 = img.naturalHeight || 1;
          const scale = Math.min(1, 1280 / Math.max(w0, h0));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(w0 * scale));
          canvas.height = Math.max(1, Math.round(h0 * scale));
          const ctx = canvas.getContext('2d');
          if (!ctx) { reject(new Error('canvas unavailable')); return; }
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', 0.82));
        } catch (err) { reject(err); }
      };
      img.onerror = () => reject(new Error('image decode failed'));
      img.src = dataUrl;
    });
  },

  commitTimetablePhoto(dataUrl) {
    try {
      DB.set('timetablePhoto', { dataUrl, savedAt: new Date().toISOString() });
    } catch (err) {
      this.showToast('المساحة ممتلئة — جرّب صورة أصغر', 'error');
      return;
    }
    this.renderTimetable();
    this.showToast('تم حفظ صورة الجدول', 'success');
  },

  deleteTimetablePhoto() {
    DB.clear('timetablePhoto');
    this.renderTimetable();
    this.showToast('تم حذف صورة الجدول', 'info');
  },

  renderMeetings() {
    const container = document.getElementById('meetings-list');
    if (!container) return;

    const meetings = DB.get('meetings') || [];

    if (meetings.length === 0) {
      container.innerHTML = '<div class="empty-state"><div class="emoji"><span class="ui-icon ui-icon--sm" data-icon="users"></span></div><h3>لا اجتماعات مسجلة</h3></div>';
      return;
    }

    container.innerHTML = meetings.sort((a, b) => (b.date || '').localeCompare(a.date || '')).map(m => `
      <div class="note-card">
        <div class="note-header">
          <span class="note-title"><span class="ui-icon ui-icon--sm" data-icon="users"></span> ${this.escapeHtml(m.title)}</span>
          <span class="note-date">${this.escapeHtml(m.date || '')} ${this.escapeHtml(m.time || '')}</span>
        </div>
        <div class="note-body">
          ${m.location ? `<p><span class="ui-icon ui-icon--sm" data-icon="location"></span> ${this.escapeHtml(m.location)}</p>` : ''}
          ${m.participants ? `<p style="margin-top:4px;"><span class="ui-icon ui-icon--sm" data-icon="users"></span> ${this.escapeHtml(m.participants)}</p>` : ''}
          ${m.notes ? `<p style="margin-top:4px;"><span class="ui-icon ui-icon--sm" data-icon="file"></span> ${this.escapeHtml(m.notes)}</p>` : ''}
        </div>
        <div class="note-actions">
          <button class="note-action-btn" onclick="App.deleteMeeting(${this.inlineJsArg(m.id)})"><span class="ui-icon ui-icon--sm" data-icon="trash"></span></button>
        </div>
      </div>`).join('');
  },

  showAddMeetingModal() {
    const content = `
      <div class="input-group"><label>عنوان الاجتماع</label><input type="text" id="new-meeting-title" class="input-field" placeholder="العنوان"></div>
      <div class="input-group"><label>التاريخ</label><input type="date" id="new-meeting-date" class="input-field" value="${new Date().toISOString().split('T')[0]}"></div>
      <div class="input-group"><label>الوقت</label><input type="time" id="new-meeting-time" class="input-field" value="14:00"></div>
      <div class="input-group"><label>المكان</label><input type="text" id="new-meeting-location" class="input-field" placeholder="المكان"></div>
      <div class="input-group"><label>المشاركون</label><textarea id="new-meeting-participants" class="input-field" rows="2" placeholder="أسماء المشاركين..."></textarea></div>
      <div class="input-group"><label>ملاحظات</label><textarea id="new-meeting-notes" class="input-field" rows="3" placeholder="ملاحظات..."></textarea></div>`;
    this.showModal('إضافة اجتماع', content, [
      { label: 'إلغاء', class: 'btn btn-secondary', action: () => this.hideModal() },
      { label: 'حفظ', class: 'btn btn-primary', action: () => this.addMeeting() }
    ]);
  },

  addMeeting() {
    const title = document.getElementById('new-meeting-title')?.value.trim();
    if (!title) { this.showToast('أدخل عنوان الاجتماع', 'error'); return; }
    DB.add('meetings', {
      title,
      date: document.getElementById('new-meeting-date')?.value,
      time: document.getElementById('new-meeting-time')?.value,
      location: document.getElementById('new-meeting-location')?.value.trim(),
      participants: document.getElementById('new-meeting-participants')?.value.trim(),
      notes: document.getElementById('new-meeting-notes')?.value.trim()
    });
    this.hideModal();
    this.showToast('تمت إضافة الاجتماع بنجاح', 'success');
    this.renderMeetings();
  },

  deleteMeeting(id) {
    DB.remove('meetings', id);
    this.showToast('تم حذف الاجتماع', 'success');
    this.renderMeetings();
  },

  renderNotes() {
    const container = document.getElementById('notes-list');
    if (!container) return;

    const notes = DB.get('notes') || [];

    if (notes.length === 0) {
      container.innerHTML = '<div class="empty-state"><div class="emoji"><span class="ui-icon ui-icon--sm" data-icon="book"></span></div><h3>لا ملاحظات بعد</h3><p>أضف ملاحظة جديدة</p></div>';
      return;
    }

    const sorted = [...notes].sort((a, b) => {
      if (a.pinned && !b.pinned) return -1;
      if (!a.pinned && b.pinned) return 1;
      return (b.createdAt || '').localeCompare(a.createdAt || '');
    });

    container.innerHTML = sorted.map(n => `
      <div class="note-card ${n.pinned ? 'note-card-pinned' : ''}">
        <div class="note-header">
          <span class="note-title">${n.pinned ? '<span class="ui-icon ui-icon--sm" data-icon="pin"></span> ' : ''}${this.escapeHtml(n.title)}</span>
          <span class="note-date">${this.escapeHtml(n.date || '')}</span>
        </div>
        <div class="note-body">${this.escapeHtml(n.body || '')}</div>
        <div class="note-actions">
          <button class="note-action-btn" onclick="App.togglePinNote(${this.inlineJsArg(n.id)})">${n.pinned ? '<span class="ui-icon ui-icon--sm" data-icon="pin"></span>' : '<span class="ui-icon ui-icon--sm" data-icon="pin"></span>'} ${n.pinned ? 'إلغاء التثبيت' : 'تثبيت'}</button>
          <button class="note-action-btn" onclick="App.deleteNote(${this.inlineJsArg(n.id)})"><span class="ui-icon ui-icon--sm" data-icon="trash"></span> حذف</button>
        </div>
      </div>`).join('');
  },

  showAddNoteModal() {
    const content = `
      <div class="input-group"><label>العنوان</label><input type="text" id="new-note-title" class="input-field" placeholder="عنوان الملاحظة"></div>
      <div class="input-group"><label>المحتوى</label><textarea id="new-note-body" class="input-field" rows="5" placeholder="اكتب ملاحظتك هنا..."></textarea></div>`;
    this.showModal('إضافة ملاحظة', content, [
      { label: 'إلغاء', class: 'btn btn-secondary', action: () => this.hideModal() },
      { label: 'حفظ', class: 'btn btn-primary', action: () => this.addNote() }
    ]);
  },

  addNote() {
    const title = document.getElementById('new-note-title')?.value.trim();
    if (!title) { this.showToast('أدخل عنوان الملاحظة', 'error'); return; }
    DB.add('notes', {
      title,
      body: document.getElementById('new-note-body')?.value.trim(),
      date: this.getArabicDate(),
      pinned: false
    });
    this.hideModal();
    this.showToast('تمت إضافة الملاحظة بنجاح', 'success');
    this.renderNotes();
  },

  togglePinNote(id) {
    const note = DB.find('notes', id);
    if (note) {
      DB.update('notes', id, { pinned: !note.pinned });
      this.renderNotes();
    }
  },

  deleteNote(id) {
    DB.remove('notes', id);
    this.showToast('تم حذف الملاحظة', 'success');
    this.renderNotes();
  },

  populateAttendanceSubjects() {
    const select = document.getElementById('attendance-subject-select');
    if (!select) return;
    const classId = document.getElementById('attendance-class-select')?.value;
    const cls = (DB.get('classes') || []).find(c => String(c.id) === String(classId));
    const subjects = new Set();
    if (cls) {
      if (Array.isArray(cls.subjects)) cls.subjects.forEach(s => subjects.add(typeof s === 'string' ? s : (s && s.name)));
      if (cls.subject) subjects.add(cls.subject);
    }
    (DB.get('grades') || []).forEach(g => {
      if (!classId || String(g.classId) === String(classId)) if (g.subject) subjects.add(g.subject);
    });
    const current = select.value;
    select.innerHTML = '<option value="">كل المواد</option>' +
      [...subjects].filter(Boolean).sort((a, b) => String(a).localeCompare(String(b), 'ar'))
        .map(s => `<option value="${this.escapeHtml(s)}">${this.escapeHtml(s)}</option>`).join('');
    select.value = current;
  },

  renderAttendance() {
    const classSelect = document.getElementById('attendance-class-select');
    const classes = DB.get('classes') || [];
    const previous = classSelect?.value;
    if (classSelect) {
      classSelect.innerHTML = '<option value="">اختر القسم</option>' +
        classes.map(c => `<option value="${c.id}">${this.escapeHtml(c.name || '')}</option>`).join('');
      if (previous && classes.some(c => String(c.id) === String(previous))) classSelect.value = previous;
    }

    const dateInput = document.getElementById('attendance-date');
    if (dateInput && !dateInput.value) dateInput.value = new Date().toISOString().split('T')[0];

    this.populateAttendanceSubjects();
    this.renderAttendanceList();
  },

  currentAttendanceKey() {
    return {
      classId: document.getElementById('attendance-class-select')?.value || '',
      date: document.getElementById('attendance-date')?.value || '',
      subject: document.getElementById('attendance-subject-select')?.value || ''
    };
  },

  renderAttendanceList() {
    const container = document.getElementById('attendance-list');
    if (!container) return;

    const { classId, date, subject } = this.currentAttendanceKey();
    this.attendanceData = { classId, date, subject, records: {}, savedRecords: {}, dirty: false };

    if (!classId || !date) {
      container.innerHTML = '<div class="empty-state"><div class="emoji"><span class="ui-icon ui-icon--sm" data-icon="users"></span></div><h3>اختر القسم والتاريخ</h3></div>';
      this.hydrateIcons(container);
      this.updateAttendanceStatus();
      return;
    }

    const students = DB.getStudentsByClass(classId);
    if (students.length === 0) {
      container.innerHTML = '<div class="empty-state"><p>لا تلاميذ في هذا القسم</p></div>';
      this.updateAttendanceStatus();
      return;
    }

    // Restore the saved day from the database — never reset it on render.
    const saved = DB.getAttendance(classId, date, subject);
    const savedMap = {};
    saved.forEach(a => { savedMap[String(a.studentId)] = a.status; });
    this.attendanceData = {
      classId, date, subject,
      records: { ...savedMap },
      savedRecords: { ...savedMap },
      dirty: false
    };

    const statusButtons = (s) => ['حاضر', 'غائب', 'متأخر', 'معذور'].map(status => {
      const active = savedMap[String(s.id)] === status ? ' active' : '';
      return `<button class="att-btn att-${status === 'حاضر' ? 'present' : status === 'غائب' ? 'absent' : status === 'متأخر' ? 'late' : 'excused'}${active}" ` +
        `data-sid="${this.escapeHtml(s.id)}" data-status="${status}" onclick="App.setAttendance(${this.inlineJsArg(s.id)},${this.inlineJsArg(status)},this)">${status}</button>`;
    }).join('');

    container.innerHTML = students.map(s => `
      <div class="attendance-item">
        <span class="attendance-name">${this.escapeHtml(this.studentName(s))}</span>
        <div class="attendance-buttons">${statusButtons(s)}</div>
      </div>`).join('');
    this.hydrateIcons(container);
    this.updateAttendanceStatus();
  },

  updateAttendanceStatus() {
    const el = document.getElementById('attendance-status');
    if (!el) return;
    const data = this.attendanceData || {};
    const saved = data.savedRecords || {};
    const current = data.records || {};
    const ids = new Set([...Object.keys(saved), ...Object.keys(current)]);
    let changed = 0;
    ids.forEach(id => { if ((saved[id] || '') !== (current[id] || '')) changed++; });
    const total = Object.values(current).filter(Boolean).length;
    el.className = 'attendance-status-bar' + (changed ? ' dirty' : (total ? ' saved' : ''));
    el.textContent = changed
      ? `تغييرات غير محفوظة: ${changed} — اضغط «حفظ الحضور»`
      : (total ? `محفوظ: ${total} سجل لهذا اليوم` : 'لا توجد سجلات محفوظة لهذا اليوم بعد');
  },

  setAttendance(studentId, status, btn) {
    if (!this.attendanceData) this.attendanceData = { records: {}, savedRecords: {} };
    this.attendanceData.records[String(studentId)] = status;
    this.attendanceData.dirty = true;
    const buttons = btn.parentElement.querySelectorAll('.att-btn');
    buttons.forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    this.updateAttendanceStatus();
  },

  askConfirm(title, message) {
    return new Promise(resolve => {
      this.showModal(title, `<p class="confirm-message">${message}</p>`, [
        { label: 'إلغاء', class: 'btn btn-outline', action: () => { this.hideModal(); resolve(false); } },
        { label: 'تأكيد', class: 'btn btn-primary', action: () => { this.hideModal(); resolve(true); } }
      ]);
    });
  },

  async saveAttendance() {
    const { classId, date, subject } = this.currentAttendanceKey();
    if (!classId || !date) { this.showToast('اختر القسم والتاريخ أولاً', 'error'); return; }

    const data = this.attendanceData;
    if (!data || String(data.classId) !== String(classId) || data.date !== date ||
        String(data.subject || '') !== String(subject)) {
      this.renderAttendanceList();
      this.showToast('تم تحديث بيانات اليوم، راجع الحضور ثم احفظ', 'info');
      return;
    }

    const records = { ...(data.records || {}) };
    if (!Object.keys(records).length) { this.showToast('اختر حالة لكل تلميذ قبل الحفظ', 'error'); return; }

    const existing = DB.getAttendance(classId, date, subject).length;
    if (existing) {
      const ok = await this.askConfirm('تأكيد تحديث الحضور',
        `توجد ${existing} سجلات محفوظة لهذا اليوم. سيتم تحديثها، مع الاحتفاظ بالسجلات السابقة في «سجل الحضور». هل تتابع؟`);
      if (!ok) { this.showToast('تم إلغاء الحفظ', 'info'); return; }
    }

    let result;
    try {
      result = DB.saveAttendanceBatch({ classId, date, subject, records, overwrite: true });
    } catch (e) {
      result = { ok: false, error: (e && e.message) || String(e) };
    }
    if (!result || !result.ok) {
      this.showToast((result && result.error) || 'تعذّر حفظ الحضور', 'error');
      return;
    }

    this.renderAttendanceList();
    this.showToast(`تم حفظ الحضور بنجاح — ${result.saved} جديد، ${result.edited} معدّل`, 'success');
  },

  showAttendanceHistory(date) {
    const dates = DB.getAttendanceDates();
    if (!dates.length) { this.showToast('لا توجد سجلات حضور محفوظة بعد', 'info'); return; }
    const selected = date || this.currentAttendanceKey().date || dates[dates.length - 1];
    const rows = DB.getAttendance(null, selected);
    const students = DB.get('students') || [];
    const classes = DB.get('classes') || [];

    const list = rows.length ? rows.map(a => {
      const s = students.find(x => String(x.id) === String(a.studentId));
      const cls = classes.find(x => String(x.id) === String(a.classId));
      const tone = a.status === 'حاضر' ? 'success' : a.status === 'معذور' ? 'info' : 'danger';
      return `<div class="history-row">
        <div class="history-name"><strong>${this.escapeHtml(s ? this.studentName(s) : String(a.studentId))}</strong>
          <small>${this.escapeHtml(cls ? cls.name : '')} ${a.subject ? '· ' + this.escapeHtml(a.subject) : ''}</small></div>
        <span class="st-badge st-badge--${tone}">${this.escapeHtml(a.status)}</span>
        <button class="btn btn-outline" data-attendance-edit onclick="App.editAttendanceDate(${this.inlineJsArg(selected)},${this.inlineJsArg(a.classId)},${this.inlineJsArg(a.subject || '')})">تعديل</button>
      </div>`;
    }).join('') : '<div class="empty-state"><p>لا سجلات لهذا التاريخ</p></div>';

    const dateButtons = dates.map(d =>
      `<button class="btn ${d === selected ? 'btn-primary' : 'btn-outline'}" onclick="App.showAttendanceHistory(${this.inlineJsArg(d)})">${this.escapeHtml(d)}</button>`
    ).join('');

    this.showModal('سجل الحضور',
      `<div class="history-dates">${dateButtons}</div><div class="history-list">${list}</div>` +
      `<p class="oc-muted">عدد السجلات: ${rows.length}</p>`,
      [{ label: 'إغلاق', class: 'btn btn-outline', action: () => this.hideModal() }]);
    this.hydrateIcons(document.getElementById('modal-body'));
  },

  editAttendanceDate(date, classId, subject) {
    this.hideModal();
    navigateTo('screen-attendance');
    const classSelect = document.getElementById('attendance-class-select');
    const dateInput = document.getElementById('attendance-date');
    if (classSelect) classSelect.value = classId;
    if (dateInput) dateInput.value = date;

    this.populateAttendanceSubjects();
    // Phase 18 fix: carry the saved subject through the edit path so the exact
    // (class, student, date, subject) record is loaded, not the blank bucket.
    const subjectSelect = document.getElementById('attendance-subject-select');
    const wanted = String(subject || '');
    if (subjectSelect) {
      if (wanted && ![...subjectSelect.options].some(option => option.value === wanted)) {
        const option = document.createElement('option');
        option.value = wanted;
        option.textContent = wanted;
        subjectSelect.appendChild(option);
      }
      subjectSelect.value = wanted;
    }
    this.renderAttendanceList();
    this.showToast('تم تحميل سجل اليوم للتعديل', 'info');
  },

  // ==================== Phase 16 — Student statistics ====================

  statFilters() {
    return {
      year: document.getElementById('stat-year-select')?.value || '',
      classId: document.getElementById('stat-class-select')?.value || '',
      subject: document.getElementById('stat-subject-select')?.value || '',
      period: document.getElementById('stat-period-select')?.value || ''
    };
  },

  populateStatFilters() {
    const classes = DB.get('classes') || [];
    const grades = DB.get('grades') || [];
    const years = [...new Set(classes.map(c => c.year).filter(Boolean))].sort();
    const subjects = new Set();
    const periods = new Set();
    classes.forEach(c => {
      if (c.subject) subjects.add(c.subject);
      if (Array.isArray(c.subjects)) c.subjects.forEach(s => subjects.add(typeof s === 'string' ? s : (s && s.name)));
    });
    grades.forEach(g => {
      if (g.subject) subjects.add(g.subject);
      const t = this.gradeType(g);
      if (t) periods.add(t);
    });
    const setOptions = (id, placeholder, options) => {
      const el = document.getElementById(id);
      if (!el) return;
      const current = el.value;
      el.innerHTML = `<option value="">${placeholder}</option>` +
        options.filter(Boolean).sort((a, b) => String(a).localeCompare(String(b), 'ar'))
          .map(v => `<option value="${this.escapeHtml(v)}">${this.escapeHtml(v)}</option>`).join('');
      el.value = current;
    };
    setOptions('stat-year-select', 'كل السنوات', years);
    setOptions('stat-subject-select', 'كل المواد', [...subjects]);
    setOptions('stat-period-select', 'كل الفترات', [...periods]);
    const classSelect = document.getElementById('stat-class-select');
    if (classSelect) {
      const current = classSelect.value;
      classSelect.innerHTML = '<option value="">كل الأقسام</option>' +
        classes.map(c => `<option value="${c.id}">${this.escapeHtml(c.name || '')}</option>`).join('');
      classSelect.value = current;
    }
  },

  /** Same scaled-average formula as DB.getStudentAverage / DB.getClassAverage. */
  statAverage(grades) {
    if (!grades || !grades.length) return null;
    const sum = grades.reduce((acc, g) =>
      acc + (Number(g.grade) / (Number(g.maxGrade) || 20)) * 20, 0);
    return Math.round((sum / grades.length) * 100) / 100;
  },

  buildStatistics(filters) {
    const f = filters || {};
    const classes = (DB.get('classes') || [])
      .filter(c => !f.year || String(c.year || '') === String(f.year))
      .filter(c => !f.classId || String(c.id) === String(f.classId));
    const classIds = new Set(classes.map(c => String(c.id)));
    let students = DB.get('students') || [];
    students = students.filter(s => !f.classId || String(s.classId) === String(f.classId))
      .filter(s => !f.year || classIds.has(String(s.classId)));

    const grades = (DB.get('grades') || []).filter(g =>
      g && !isNaN(Number(g.grade)) &&
      (!f.classId || String(g.classId) === String(f.classId)) &&
      (!f.subject || String(g.subject || '') === String(f.subject)) &&
      (!f.period || String(this.gradeType(g)) === String(f.period)) &&
      (!f.year || classIds.has(String(g.classId))));

    const rows = students.map(s => {
      const sg = grades.filter(g => String(g.studentId) === String(s.id));
      const cls = classes.find(c => String(c.id) === String(s.classId));
      const bySubject = {};
      sg.forEach(g => {
        const key = g.subject || '—';
        (bySubject[key] = bySubject[key] || []).push(g);
      });
      const subjectAvgs = Object.keys(bySubject).map(subject => ({
        subject, avg: this.statAverage(bySubject[subject]), grades: bySubject[subject]
      })).sort((a, b) => (b.avg === null ? -1 : b.avg) - (a.avg === null ? -1 : a.avg));

      // Historical progress is derived chronologically from real saved grade dates.
      const parseGradeDate = (d, createdAt) => {
        if (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}/.test(d)) return Date.parse(d.slice(0, 10)) || 0;
        const months = ['جانفي','فيفري','مارس','أفريل','ماي','جوان','جويلية','أوت','سبتمبر','أكتوبر','نوفمبر','ديسمبر'];
        const m = String(d || '').match(/(\d{1,2})\s+([\u0600-\u06FF]+)\s+(\d{4})/);
        if (m) {
          const mi = months.indexOf(m[2]);
          if (mi >= 0) return Date.UTC(Number(m[3]), mi, Number(m[1]));
        }
        return Date.parse(createdAt || d || '') || 0;
      };
      const dateOrder = new Map();
      sg.forEach(g => {
        if (!g.date) return;
        const ts = parseGradeDate(g.date, g.createdAt);
        if (!dateOrder.has(g.date) || ts < dateOrder.get(g.date)) dateOrder.set(g.date, ts);
      });
      const dates = [...dateOrder.keys()].sort((a, b) => (dateOrder.get(a) - dateOrder.get(b)) || String(a).localeCompare(String(b)));
      let progress = null;
      if (dates.length >= 2) {
        const first = this.statAverage(sg.filter(g => g.date === dates[0]));
        const last = this.statAverage(sg.filter(g => g.date === dates[dates.length - 1]));
        progress = {
          from: first, to: last,
          fromDate: dates[0], toDate: dates[dates.length - 1],
          delta: Math.round((last - first) * 100) / 100
        };
      }
      return {
        id: s.id, student: s, name: this.studentName(s),
        classId: s.classId, className: cls ? cls.name : '',
        year: cls ? cls.year : '', grades: sg, avg: this.statAverage(sg),
        subjectAvgs, progress, rank: 0
      };
    });

    rows.sort((a, b) =>
      ((b.avg === null ? -Infinity : b.avg) - (a.avg === null ? -Infinity : a.avg)) ||
      String(a.name).localeCompare(String(b.name), 'ar'));
    rows.forEach((r, i) => { r.rank = i + 1; });

    const graded = rows.filter(r => r.avg !== null);
    const pass = graded.filter(r => r.avg >= 10);
    const below = graded.filter(r => r.avg < 10);
    const attention = graded.filter(r => r.avg < 10 || (r.progress && r.progress.delta < -0.5));
    const top = graded.filter(r => r.rank <= 3);
    // Class average uses the same grade-level scaling as DB.getClassAverage:
    // every saved grade counts once, so unequal assessment counts stay fair.
    const scaled = grades.map(g => (Number(g.grade) / (Number(g.maxGrade) || 20)) * 20);
    const classAverage = scaled.length
      ? Math.round((scaled.reduce((sum, v) => sum + v, 0) / scaled.length) * 100) / 100 : null;
    const passPct = graded.length ? Math.round((pass.length / graded.length) * 1000) / 10 : null;

    const distribution = [0, 0, 0, 0, 0, 0];
    graded.forEach(r => {
      const v = r.avg;
      distribution[v < 8 ? 0 : v < 10 ? 1 : v < 12 ? 2 : v < 14 ? 3 : v < 16 ? 4 : 5]++;
    });

    const classStats = classes.map(cls => {
      const cr = rows.filter(r => String(r.classId) === String(cls.id));
      const cg = cr.filter(r => r.avg !== null);
      const cp = cg.filter(r => r.avg >= 10);
      const cgGrades = grades.filter(g => String(g.classId) === String(cls.id));
      const cgScaled = cgGrades.map(g => (Number(g.grade) / (Number(g.maxGrade) || 20)) * 20);
      const dist = [0, 0, 0, 0, 0, 0];
      cg.forEach(r => {
        const v = r.avg;
        dist[v < 8 ? 0 : v < 10 ? 1 : v < 12 ? 2 : v < 14 ? 3 : v < 16 ? 4 : 5]++;
      });
      return {
        cls, rows: cr, graded: cg, pass: cp, below: cg.filter(r => r.avg < 10),
        avg: cgScaled.length
          ? Math.round((cgScaled.reduce((s, v) => s + v, 0) / cgScaled.length) * 100) / 100 : null,
        highest: cg.length ? cg[0] : null,
        lowest: cg.length ? cg[cg.length - 1] : null,
        passPct: cg.length ? Math.round((cp.length / cg.length) * 1000) / 10 : null,
        distribution: dist
      };
    });

    return {
      rows, graded, pass, below, attention, top, classAverage, passPct,
      highest: graded.length ? graded[0] : null,
      lowest: graded.length ? graded[graded.length - 1] : null,
      distribution, classStats, filters: f
    };
  },

  renderStatistics() {
    const content = document.getElementById('stats-content');
    if (!content) return;
    this.populateStatFilters();
    const filters = this.statFilters();
    const data = this.buildStatistics(filters);
    this.lastStats = { filters, data };
    const tab = this.statTab || 'overview';
    content.innerHTML = tab === 'classes' ? this.renderStatsClasses(data)
      : tab === 'students' ? this.renderStatsStudents(data)
      : this.renderStatsOverview(data);
    this.hydrateIcons(content);
  },

  statBadge(avg) {
    if (avg === null || avg === undefined) return '<span class="st-badge st-badge--muted">بلا نقاط</span>';
    const tone = avg >= 10 ? 'success' : 'danger';
    return `<span class="st-badge st-badge--${tone}">${this.formatGrade(avg, 20)}</span>`;
  },

  studentStatRow(r) {
    const medal = r.rank <= 3
      ? `<span class="st-medal st-medal--${r.rank}"><span class="ui-icon" data-icon="medal"></span></span>`
      : `<span class="st-rank">#${r.rank}</span>`;
    const trend = r.progress
      ? `<span class="st-trend ${r.progress.delta >= 0 ? 'up' : 'down'}">${r.progress.delta >= 0 ? '▲' : '▼'} ${Math.abs(r.progress.delta)}</span>`
      : '';
    return `<div class="st-row">
      ${medal}
      <div class="st-row-main"><strong>${this.escapeHtml(r.name)}</strong>
        <small>${this.escapeHtml(r.className || '')} ${trend}</small></div>
      ${this.statBadge(r.avg)}
      <button class="btn btn-outline st-open" onclick="App.openStudentStats(${this.inlineJsArg(r.id)})">التفاصيل</button>
    </div>`;
  },

  renderDistribution(counts, labels) {
    const max = Math.max(1, ...counts);
    return `<div class="st-chart">` + counts.map((n, i) => `
      <div class="st-chart-col">
        <span class="st-chart-value">${n}</span>
        <div class="st-chart-bar" style="height:${Math.max(4, Math.round(n / max * 100))}%"></div>
        <span class="st-chart-label">${labels[i]}</span>
      </div>`).join('') + `</div>`;
  },

  statCategory(title, subtitle, rows, icon, emptyText) {
    return `<details class="st-category" open>
      <summary><span class="ui-icon" data-icon="${icon}"></span><span>${title}</span><span class="st-count">${rows.length}</span></summary>
      <p class="oc-muted">${subtitle}</p>
      ${rows.length ? `<div class="st-list">${rows.map(r => this.studentStatRow(r)).join('')}</div>`
        : `<p class="oc-muted">${emptyText}</p>`}
    </details>`;
  },

  renderStatsOverview(data) {
    const tiles = [
      { icon: 'users', label: 'عدد التلاميذ', value: String(data.rows.length), tone: '' },
      { icon: 'chart', label: 'المعدل العام', value: data.classAverage === null ? '-' : this.formatGrade(data.classAverage, 20), tone: '' },
      { icon: 'trophy', label: 'أعلى معدل', value: data.highest ? this.formatGrade(data.highest.avg, 20) : '-', tone: 'success' },
      { icon: 'alert', label: 'أقل معدل', value: data.lowest ? this.formatGrade(data.lowest.avg, 20) : '-', tone: 'danger' },
      { icon: 'check', label: '10/20 فأكثر', value: String(data.pass.length), tone: 'success' },
      { icon: 'alert', label: 'أقل من 10/20', value: String(data.below.length), tone: 'danger' },
      { icon: 'chart', label: 'نسبة النجاح', value: data.passPct === null ? '-' : data.passPct + '%', tone: 'success' },
      { icon: 'alert', label: 'تحتاج انتباهاً', value: String(data.attention.length), tone: 'warning' }
    ];
    const labels = ['<8', '8–10', '10–12', '12–14', '14–16', '16+'];
    return `<div class="st-grid">${tiles.map(t => `
      <div class="st-tile ${t.tone ? 'st-tile--' + t.tone : ''}">
        <span class="ui-icon" data-icon="${t.icon}"></span>
        <span class="st-tile-value">${t.value}</span>
        <span class="st-tile-label">${t.label}</span>
      </div>`).join('')}</div>

      <section class="st-panel">
        <h3>توزيع المعدلات</h3>
        ${this.renderDistribution(data.distribution, labels)}
        <p class="oc-muted">الحساب مبني على النقاط المحفوظة فعلياً فقط. التلاميذ بلا نقاط لا يُحتسبون في المعدل.</p>
      </section>

      ${this.statCategory('أفضل التلاميذ', 'أعلى ثلاثة معدلات في النطاق المحدد.', data.top, 'trophy', 'لا توجد نقاط مسجلة بعد')}
      ${this.statCategory('10/20 فأكثر', 'التلاميذ الذين بلغوا حد النجاح (بما في ذلك 10 بالضبط).', data.pass, 'check', 'لا يوجد تلاميذ في هذا التصنيف')}
      ${this.statCategory('أقل من 10/20', 'تلاميذ لم يبلغوا حد النجاح.', data.below, 'alert', 'لا يوجد تلاميذ في هذا التصنيف')}
      ${this.statCategory('تحتاج انتباهاً', 'معدل أقل من 10 أو تراجع مُثبت في النقاط المحفوظة.', data.attention, 'alert', 'لا يوجد تلاميذ في هذا التصنيف')}`;
  },

  renderStatsClasses(data) {
    if (!data.classStats.length) {
      return '<div class="empty-state"><p>لا توجد أقسام مطابقة للفلاتر</p></div>';
    }
    const labels = ['<8', '8–10', '10–12', '12–14', '14–16', '16+'];
    return data.classStats.map(cs => `
      <section class="st-panel st-class-panel">
        <header class="st-panel-header">
          <h3>${this.escapeHtml(cs.cls.name || '')}</h3>
          <span class="st-badge st-badge--info">${this.escapeHtml(String(cs.cls.year || ''))}</span>
        </header>
        <div class="st-mini-grid">
          <div><span>معدل القسم</span><strong>${cs.avg === null ? '-' : this.formatGrade(cs.avg, 20)}</strong></div>
          <div><span>الأعلى</span><strong>${cs.highest ? this.formatGrade(cs.highest.avg, 20) : '-'}</strong></div>
          <div><span>الأدنى</span><strong>${cs.lowest ? this.formatGrade(cs.lowest.avg, 20) : '-'}</strong></div>
          <div><span>نسبة النجاح</span><strong>${cs.passPct === null ? '-' : cs.passPct + '%'}</strong></div>
          <div><span>10/20 فأكثر</span><strong>${cs.pass.length}</strong></div>
          <div><span>أقل من 10/20</span><strong>${cs.below.length}</strong></div>
        </div>
        <h4>توزيع الدرجات</h4>
        ${this.renderDistribution(cs.distribution, labels)}
        <details class="st-category">
          <summary><span class="ui-icon" data-icon="users"></span><span>ترتيب القسم</span><span class="st-count">${cs.graded.length}</span></summary>
          ${cs.graded.length ? `<div class="st-list">${cs.graded.map(r => this.studentStatRow(r)).join('')}</div>`
            : '<p class="oc-muted">لا توجد نقاط مسجلة لهذا القسم</p>'}
        </details>
      </section>`).join('');
  },

  renderStatsStudents(data) {
    if (!data.rows.length) return '<div class="empty-state"><p>لا توجد تلاميذ مطابقون للفلاتر</p></div>';
    const podium = data.top.map(r => `
      <button class="st-podium st-podium--${r.rank}" onclick="App.openStudentStats(${this.inlineJsArg(r.id)})">
        <span class="ui-icon" data-icon="medal"></span>
        <strong>${this.escapeHtml(r.name)}</strong>
        <span>${this.formatGrade(r.avg, 20)}</span>
      </button>`).join('');
    return `<section class="st-panel">
        <h3>المركز الأول</h3>
        <div class="st-podium-row">${podium || '<p class="oc-muted">لا توجد نقاط مسجلة بعد</p>'}</div>
      </section>
      <section class="st-panel">
        <h3>الترتيب من الأعلى إلى الأقل (${data.rows.length})</h3>
        <div class="st-list">${data.rows.map(r => this.studentStatRow(r)).join('')}</div>
      </section>`;
  },

  openStudentStats(id) {
    const rows = (this.lastStats && this.lastStats.data && this.lastStats.data.rows) || [];
    const r = rows.find(x => String(x.id) === String(id));
    if (!r) { this.showToast('لم يتم العثور على التلميذ', 'error'); return; }

    const subjects = r.subjectAvgs.length ? `<table class="st-table">
      <thead><tr><th>المادة</th><th>المعدل</th><th>الحالة</th></tr></thead>
      <tbody>${r.subjectAvgs.map(s => `<tr>
        <td>${this.escapeHtml(s.subject)}</td>
        <td>${s.avg === null ? '-' : this.formatGrade(s.avg, 20)}</td>
        <td>${this.statBadge(s.avg)}</td>
      </tr>`).join('')}</tbody></table>`
      : '<p class="oc-muted">لا توجد نقاط مسجلة لهذا التلميذ</p>';

    const assessments = r.grades.length ? `<div class="st-list">${r.grades.map(g => `
      <div class="st-row st-row--compact">
        <span class="ui-icon" data-icon="file"></span>
        <div class="st-row-main"><strong>${this.escapeHtml(this.gradeType(g) || g.title || 'تقييم')}</strong>
          <small>${this.escapeHtml(g.date || '')} ${g.subject ? '· ' + this.escapeHtml(g.subject) : ''}</small></div>
        <span class="st-badge st-badge--info">${this.escapeHtml(String(g.grade))}/${this.escapeHtml(String(g.maxGrade || 20))}</span>
      </div>`).join('')}</div>`
      : '<p class="oc-muted">لا توجد نتائج تقييم محفوظة</p>';

    const strengths = r.subjectAvgs.filter(s => s.avg !== null && s.avg >= 12).map(s => s.subject);
    const weak = r.subjectAvgs.filter(s => s.avg !== null && s.avg < 10).map(s => s.subject);
    const progress = r.progress
      ? `<p>${this.formatGrade(r.progress.from, 20)} (${this.escapeHtml(r.progress.fromDate)}) ←
           ${this.formatGrade(r.progress.to, 20)} (${this.escapeHtml(r.progress.toDate)}) —
           <strong class="${r.progress.delta >= 0 ? 'grade-good' : 'grade-bad'}">${r.progress.delta >= 0 ? '+' : ''}${Number(r.progress.delta.toFixed(2))}</strong></p>`
      : '<p class="oc-muted">لا توجد بيانات تاريخية كافية لعرض التطور (يلزم تقييمان على تاريخين مختلفين).</p>';

    this.showModal(`الملف الإحصائي — ${r.name}`, `
      <div class="st-detail-hero">
        <div><span>المعدل العام</span><strong>${r.avg === null ? '-' : this.formatGrade(r.avg, 20)}</strong></div>
        <div><span>الترتيب</span><strong>#${r.rank}</strong></div>
        <div><span>القسم</span><strong>${this.escapeHtml(r.className || '-')}</strong></div>
      </div>
      <h4>النتائج حسب المادة</h4>${subjects}
      <h4>نتائج التقييمات</h4>${assessments}
      <h4>نقاط القوة والتحسين</h4>
      <p><strong>نقاط القوة:</strong> ${strengths.length ? this.escapeHtml(strengths.join('، ')) : 'لا توجد مواد ≥ 12/20 بعد'}</p>
      <p><strong>تحتاج تحسيناً:</strong> ${weak.length ? this.escapeHtml(weak.join('، ')) : 'لا توجد مواد أقل من 10/20'}</p>
      <h4>التطور التاريخي</h4>${progress}`,
      [{ label: 'إغلاق', class: 'btn btn-outline', action: () => this.hideModal() }]);
    this.hydrateIcons(document.getElementById('modal-body'));
  },

  renderTools() {
    // Tools are static HTML, just need click handlers
  },

  handleToolClick(tool) {
    const tools = {
      'grade-calculator': () => this.showGradeCalculator(),
      'average-calculator': () => this.showAverageCalculator(),
      'percentage-calculator': () => this.showPercentageCalculator(),
      'attendance-tracker': () => navigateTo('screen-attendance'),
      'student-sorter': () => this.showStudentRanking(),
      'random-student': () => this.showRandomStudent(),
      'timer': () => this.showTimer(),
      'quick-note': () => this.showQuickNote(),
      'export-grades': () => this.exportGrades()
    };
    if (tools[tool]) tools[tool]();
  },

  showGradeCalculator() {
    const content = `
      <div class="input-group"><label>النقطة المحصل عليها</label><input type="number" id="gc-grade" class="input-field" min="0" max="20" placeholder="النقطة"></div>
      <div class="input-group"><label>النقطة العظمى</label><input type="number" id="gc-total" class="input-field" min="1" value="20"></div>
      <div id="gc-result" style="margin-top:16px;text-align:center;font-size:18px;"></div>`;
    this.showModal('حاسبة النقاط', content, [
      { label: 'إلغاء', class: 'btn btn-secondary', action: () => this.hideModal() },
      { label: 'حساب', class: 'btn btn-primary', action: () => {
        const g = parseFloat(document.getElementById('gc-grade')?.value);
        const t = parseFloat(document.getElementById('gc-total')?.value) || 20;
        const res = document.getElementById('gc-result');
        if (isNaN(g)) { res.innerHTML = '<span style="color:var(--dusty-rose);">أدخل نقطة صالحة</span>'; return; }
        const pct = ((g / t) * 100).toFixed(1);
        const cls = g >= t * 0.5 ? 'grade-good' : 'grade-bad';
        res.innerHTML = `<span class="${cls}" style="font-size:24px;">${g}/${t}</span><br><span style="color:var(--text-muted);">${pct}%</span>`;
      }}
    ]);
  },

  showAverageCalculator() {
    const content = `
      <div class="input-group"><label>النقاط (مفصولة بفاصلة)</label><textarea id="avg-grades" class="input-field" rows="3" placeholder="15, 14, 16, 13, 17"></textarea></div>
      <div id="avg-result" style="margin-top:16px;text-align:center;font-size:18px;"></div>`;
    this.showModal('حاسبة المعدل', content, [
      { label: 'إلغاء', class: 'btn btn-secondary', action: () => this.hideModal() },
      { label: 'حساب', class: 'btn btn-primary', action: () => {
        const input = document.getElementById('avg-grades')?.value;
        const res = document.getElementById('avg-result');
        const nums = input.split(/[,\s]+/).map(Number).filter(n => !isNaN(n) && n >= 0);
        if (nums.length === 0) { res.innerHTML = '<span style="color:var(--dusty-rose);">أدخل نقاط صالحة</span>'; return; }
        const avg = nums.reduce((a, b) => a + b, 0) / nums.length;
        const cls = avg >= 10 ? 'grade-good' : avg >= 8 ? 'grade-ok' : 'grade-bad';
        res.innerHTML = `<span class="${cls}" style="font-size:24px;">${avg.toFixed(2)}/20</span><br><small style="color:var(--text-muted);">عدد النقاط: ${nums.length} | المجموع: ${nums.reduce((a, b) => a + b, 0)}</small>`;
      }}
    ]);
  },

  showPercentageCalculator() {
    const content = `
      <div class="input-group"><label>النقطة المحصل عليها</label><input type="number" id="pc-grade" class="input-field" min="0"></div>
      <div class="input-group"><label>النقطة العظمى</label><input type="number" id="pc-total" class="input-field" min="1" value="20"></div>
      <div id="pc-result" style="margin-top:16px;text-align:center;font-size:24px;"></div>`;
    this.showModal('حاسبة النسبة المئوية', content, [
      { label: 'إلغاء', class: 'btn btn-secondary', action: () => this.hideModal() },
      { label: 'حساب', class: 'btn btn-primary', action: () => {
        const g = parseFloat(document.getElementById('pc-grade')?.value);
        const t = parseFloat(document.getElementById('pc-total')?.value) || 20;
        const res = document.getElementById('pc-result');
        if (isNaN(g)) { res.innerHTML = '<span style="color:var(--dusty-rose);">أدخل نقطة صالحة</span>'; return; }
        const pct = ((g / t) * 100).toFixed(1);
        const cls = pct >= 50 ? 'grade-good' : 'grade-bad';
        res.innerHTML = `<span class="${cls}">${pct}%</span>`;
      }}
    ]);
  },

  showStudentRanking() {
    const classes = DB.get('classes') || [];
    const content = `
      <div class="input-group"><label>اختر القسم</label><select id="rank-class" class="input-field">
        <option value="">اختر القسم</option>${classes.map(c => `<option value="${this.escapeHtml(c.id)}">${this.escapeHtml(c.name)}</option>`).join('')}
      </select></div>
      <div id="rank-result" style="margin-top:16px;"></div>`;
    this.showModal('ترتيب التلاميذ حسب المعدل', content, [
      { label: 'إغلاق', class: 'btn btn-secondary', action: () => this.hideModal() },
      { label: 'ترتيب', class: 'btn btn-primary', action: () => {
        const classId = document.getElementById('rank-class')?.value;
        const res = document.getElementById('rank-result');
        if (!classId) { res.innerHTML = '<p style="color:var(--dusty-rose);">اختر القسم</p>'; return; }
        const students = DB.getStudentsByClass(classId);
        const avgs = students.map(s => ({
          name: this.studentName(s),
          avg: DB.getStudentAverage(s.id, classId)
        })).filter(s => s.avg !== null).sort((a, b) => b.avg - a.avg);

        if (avgs.length === 0) { res.innerHTML = '<p style="color:var(--text-muted);">لا نقاط مسجلة بعد</p>'; return; }
        res.innerHTML = avgs.map((s, i) => {
          const medal = i < 3
            ? '<span class="ui-icon ui-icon--sm ui-icon--brand" data-icon="medal"></span>'
            : `#${i + 1}`;
          const cls = s.avg >= 10 ? 'grade-good' : s.avg >= 8 ? 'grade-ok' : 'grade-bad';
          return `<div style="display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--beige);"><span>${medal} ${this.escapeHtml(s.name)}</span><span class="${cls}">${s.avg.toFixed(2)}/20</span></div>`;
        }).join('');
      }}
    ]);
  },

  showRandomStudent() {
    const classes = DB.get('classes') || [];
    const content = `
      <div class="input-group"><label>اختر القسم</label><select id="random-class" class="input-field">
        <option value="">اختر القسم</option>${classes.map(c => `<option value="${this.escapeHtml(c.id)}">${this.escapeHtml(c.name)}</option>`).join('')}
      </select></div>
      <div id="random-result" style="margin-top:20px;text-align:center;font-size:18px;min-height:60px;"></div>`;
    this.showModal('اختيار تلميذ عشوائي', content, [
      { label: 'إغلاق', class: 'btn btn-secondary', action: () => this.hideModal() },
      { label: '🎲 اختيار', class: 'btn btn-primary', action: () => {
        const classId = document.getElementById('random-class')?.value;
        const res = document.getElementById('random-result');
        if (!classId) { res.innerHTML = '<span style="color:var(--dusty-rose);">اختر القسم</span>'; return; }
        const students = DB.getStudentsByClass(classId);
        if (!students.length) { res.innerHTML = '<span style="color:var(--dusty-rose);">لا تلاميذ</span>'; return; }
        const s = students[Math.floor(Math.random() * students.length)];
        res.innerHTML = `<div style="padding:20px;background:var(--success-soft);border-radius:16px;"><div style="margin-bottom:8px;"><span class="ui-icon ui-icon--xl ui-icon--brand" data-icon="dice"></span></div><strong style="font-size:20px;">${this.escapeHtml(this.studentName(s))}</strong></div>`;
      }}
    ]);
  },

  showTimer() {
    const content = `
      <div id="timer-display" style="font-size:48px;text-align:center;font-weight:700;color:var(--brand-600);padding:20px;font-family:monospace;">00:00:00</div>
      <div id="timer-inputs">
        <div class="input-group"><label>الدقائق</label><input type="number" id="timer-minutes" class="input-field" value="5" min="0" max="999"></div>
        <div class="input-group"><label>الثواني</label><input type="number" id="timer-seconds" class="input-field" value="0" min="0" max="59"></div>
      </div>`;
    this.showModal('مؤقت تنازلي', content, [
      { label: 'إلغاء', class: 'btn btn-secondary', action: () => { this.clearTimer(); this.hideModal(); } },
      { label: '▶️ بدء', class: 'btn btn-primary', action: () => this.startTimer() }
    ]);
  },

  startTimer() {
    this.clearTimer();
    const m = parseInt(document.getElementById('timer-minutes')?.value) || 0;
    const s = parseInt(document.getElementById('timer-seconds')?.value) || 0;
    let total = m * 60 + s;
    if (total <= 0) { this.showToast('حدد وقتاً أكبر من صفر', 'error'); return; }

    const inputs = document.getElementById('timer-inputs');
    const display = document.getElementById('timer-display');
    if (inputs) inputs.style.display = 'none';

    const update = () => {
      const h = Math.floor(total / 3600);
      const min = Math.floor((total % 3600) / 60);
      const sec = total % 60;
      if (display) display.textContent = `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
    };

    update();
    this.timerInterval = setInterval(() => {
      total--;
      update();
      if (total <= 0) {
        this.clearTimer();
        this.showToast('⏰ انتهى الوقت!', 'success');
        if ('vibrate' in navigator) navigator.vibrate([300, 100, 300]);
      }
    }, 1000);
  },

  clearTimer() {
    if (this.timerInterval) { clearInterval(this.timerInterval); this.timerInterval = null; }
  },

  showQuickNote() {
    const content = `<div class="input-group"><label>الملاحظة</label><textarea id="quick-note-text" class="input-field" rows="4" placeholder="اكتب ملاحظتك..."></textarea></div>`;
    this.showModal('ملاحظة سريعة', content, [
      { label: 'إلغاء', class: 'btn btn-secondary', action: () => this.hideModal() },
      { label: 'حفظ', class: 'btn btn-primary', action: () => {
        const text = document.getElementById('quick-note-text')?.value.trim();
        if (!text) { this.showToast('اكتب شيئاً أولاً', 'error'); return; }
        DB.add('notes', { title: 'ملاحظة سريعة - ' + this.getArabicDate(), body: text, date: this.getArabicDate(), pinned: false });
        this.hideModal();
        this.showToast('تم حفظ الملاحظة', 'success');
      }}
    ]);
  },

  exportGrades() {
    const classes = DB.get('classes') || [];
    const content = `<div class="input-group"><label>اختر القسم</label><select id="export-class" class="input-field">
      <option value="">اختر القسم</option>${classes.map(c => `<option value="${this.escapeHtml(c.id)}">${this.escapeHtml(c.name)}</option>`).join('')}
    </select></div>`;
    this.showModal('تصدير النقاط', content, [
      { label: 'إلغاء', class: 'btn btn-secondary', action: () => this.hideModal() },
      { label: '📤 تصدير', class: 'btn btn-primary', action: () => {
        const classId = document.getElementById('export-class')?.value;
        if (!classId) { this.showToast('اختر القسم', 'error'); return; }
        const cls = DB.find('classes', classId);
        const students = DB.getStudentsByClass(classId);
        const grades = DB.getGradesByClass(classId);
        const csvCell = (val) => {
          let s = String(val ?? '');
          if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
          if (/[",\r\n]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
          return s;
        };

        let csv = '\uFEFFالتلميذ,المادة,التقييم,النقطة,التاريخ\n';
        students.forEach(s => {
          const sg = grades.filter(g => String(g.studentId) === String(s.id));
          if (sg.length === 0) {
            csv += `${csvCell(this.studentName(s))},,,,\n`;
          } else {
            sg.forEach(g => {
              csv += `${csvCell(this.studentName(s))},${csvCell(g.subject || '')},${csvCell(this.gradeType(g) || '')},${csvCell(g.grade)},${csvCell(g.date || '')}\n`;
            });
          }
        });

        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `نقاط_${cls?.name || ''}_${new Date().toISOString().split('T')[0]}.csv`;
        a.click();
        URL.revokeObjectURL(url);
        this.hideModal();
        this.showToast('تم التصدير بنجاح', 'success');
      }}
    ]);
  },

  showAddClassModal() {
    const content = `
      <div class="input-group"><label>اسم القسم</label>
        <div class="input-with-mic">
          <input type="text" id="new-class-name" class="input-field" placeholder="مثال: 3AS علوم تجريبية">
          <button type="button" class="input-mic" data-dictate="new-class-name"
            onclick="App.dictateField('new-class-name')" aria-label="إملاء اسم القسم"><span class="ui-icon ui-icon--sm" data-icon="mic"></span></button>
        </div>
      </div>
      <div class="input-group"><label>المادة</label>
        <div id="new-class-subjects" class="class-subjects-list"></div>
        <div style="display:flex;gap:8px;margin-top:8px;">
          <input type="text" id="new-class-subject-input" class="input-field" placeholder="أضف مادة..." style="flex:1;">
          <button type="button" class="btn btn-outline" id="btn-add-class-subject" style="padding:10px 14px;flex-shrink:0;">+ إضافة</button>
        </div>
        <div style="font-size:12px;color:var(--text-muted);margin-top:6px;">أضف المواد التي تدرسها لهذا القسم. يمكنك إضافة أكثر من مادة.</div>
      </div>
      <div class="input-group"><label>السنة الدراسية</label><input type="text" id="new-class-year" class="input-field" value="2025-2026"></div>`;
    this.showModal('إضافة قسم جديد', content, [
      { label: 'إلغاء', class: 'btn btn-secondary', action: () => this.hideModal() },
      { label: 'حفظ', class: 'btn btn-primary', action: () => this.addClass() }
    ]);
    this._newClassSubjects = [];
    this.renderNewClassSubjects();
    document.getElementById('btn-add-class-subject')?.addEventListener('click', () => this.addNewClassSubject());
    document.getElementById('new-class-subject-input')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); this.addNewClassSubject(); }
    });
  },

  renderNewClassSubjects() {
    const wrap = document.getElementById('new-class-subjects');
    if (!wrap) return;
    const subjects = this._newClassSubjects || [];
    if (!subjects.length) {
      wrap.innerHTML = '<div style="font-size:13px;color:var(--text-muted);padding:8px 0;">لا توجد مواد بعد — أضف مادة من الأسفل.</div>';
      return;
    }
    wrap.innerHTML = subjects.map((s, i) => `
      <div style="display:flex;align-items:center;gap:8px;padding:8px 10px;border:1px solid var(--border);border-radius:10px;margin-bottom:6px;background:var(--bg-soft,#f7f7f7);">
        <span style="flex:1;">${this.escapeAttr(s)}</span>
        <button type="button" class="btn btn-ghost" data-remove-subject="${i}" style="padding:4px 8px;color:#c0392b;">حذف</button>
      </div>`).join('');
    wrap.querySelectorAll('[data-remove-subject]').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.removeSubject);
        this._newClassSubjects.splice(idx, 1);
        this.renderNewClassSubjects();
      });
    });
  },

  addNewClassSubject() {
    const input = document.getElementById('new-class-subject-input');
    const value = (input?.value || '').trim();
    if (!value) return;
    this._newClassSubjects = this._newClassSubjects || [];
    if (!this._newClassSubjects.includes(value)) this._newClassSubjects.push(value);
    if (input) { input.value = ''; input.focus(); }
    this.renderNewClassSubjects();
  },

  addClass() {
    const name = document.getElementById('new-class-name')?.value.trim();
    if (!name) { this.showToast('أدخل اسم القسم', 'error'); return; }
    const pending = (document.getElementById('new-class-subject-input')?.value || '').trim();
    const subjects = [...(this._newClassSubjects || [])];
    if (pending && !subjects.includes(pending)) subjects.push(pending);
    const newClass = DB.add('classes', {
      name,
      subject: subjects[0] || '',
      subjects,
      year: document.getElementById('new-class-year')?.value.trim() || '2025-2026'
    });
    this._newClassSubjects = [];
    this.hideModal();
    this.currentClassId = String(newClass.id);
    this.renderGrades();
    this.showToast('تمت إضافة القسم بنجاح', 'success');
  },

  showAddStudentModal(classId) {
    const content = `
      <div class="input-group"><label>الاسم الكامل</label>
        <div class="input-with-mic">
          <input type="text" id="new-student-fullname" class="input-field" placeholder="اكتب الاسم الكامل أو استعمل المايك">
          <button type="button" class="input-mic" data-dictate="new-student-fullname"
            onclick="App.dictateStudentFullName(this)" aria-label="إملاء الاسم الكامل"><span class="ui-icon ui-icon--sm" data-icon="mic"></span></button>
        </div>
      </div>`;
    this.showModal('إضافة تلميذ', content, [
      { label: 'إلغاء', class: 'btn btn-secondary', action: () => this.hideModal() },
      { label: 'حفظ', class: 'btn btn-primary', action: () => this.addStudent(classId) }
    ]);
  },

  addStudent(classId) {
    const full = (document.getElementById('new-student-fullname')?.value || '').replace(/\s+/g, ' ').trim();
    if (!full) { this.showToast('أدخل الاسم الكامل', 'error'); return; }
    const parts = full.split(' ').filter(Boolean);
    const last = parts.length > 1 ? parts.pop() : '';
    const first = parts.length ? parts.join(' ') : full;
    DB.add('students', {
      firstName: first,
      lastName: last,
      name: full,
      matricule: '',
      classId
    });
    this.hideModal();
    this.renderGradesTable();
    this.renderScanTable();
    if (this.currentScreen === 'grades') this.renderGrades();
    this.showToast('تمت إضافة التلميذ بنجاح', 'success');
  },

  // Voice typing for the add-class / add-student forms. One tap starts a
  // single phrase (listenOnce), another cancels it. The field is filled on the
  // final result, then the button returns to normal.
  dictateField(inputId, options) {
    const opts = options || {};
    const input = document.getElementById(inputId);
    if (!input) return;

    if (!window.isSecureContext) {
      this.showVoiceError('insecure');
      return;
    }
    if (typeof VoiceGrading === 'undefined' || !VoiceGrading.isSupported()) {
      this.showVoiceError('not-supported');
      return;
    }

    const button = opts.button || document.querySelector(`[data-dictate="${inputId}"]`);
    // Keep the real hint on the element: a second tap (or a cancel) must
    // restore it even if the first call is the one being stopped.
    const placeholder = input.dataset.dictatePlaceholder || input.getAttribute('placeholder') || '';
    const stop = () => {
      button?.classList.remove('recording');
      input.setAttribute('placeholder', placeholder);
      delete input.dataset.dictatePlaceholder;
    };

    // Second tap = stop listening.
    if (button?.classList.contains('recording')) {
      VoiceGrading.stopListenOnce();
      stop();
      return;
    }

    document.querySelectorAll('.input-mic.recording').forEach(b => b.classList.remove('recording'));
    // Any field left in "listening" state by an earlier tap goes back to its
    // own hint (a cancelled recogniser has no reliable onend on Android).
    document.querySelectorAll('[data-dictate-placeholder]').forEach(el => {
      el.setAttribute('placeholder', el.dataset.dictatePlaceholder);
      delete el.dataset.dictatePlaceholder;
    });
    button?.classList.add('recording');
    input.dataset.dictatePlaceholder = placeholder;
    input.setAttribute('placeholder', 'جاري الاستماع…');
    input.focus();

    VoiceGrading.listenOnce({
      onFinal: (text) => {
        const clean = String(text || '').replace(/\s+/g, ' ').trim();
        if (!clean) return;
        if (opts.fullName) {
          this.fillStudentName(clean);
        } else if (opts.digits) {
          input.value = this.toAsciiDigits(clean).replace(/[^\d]/g, '');
        } else {
          input.value = clean;
        }
        input.dispatchEvent(new Event('input', { bubbles: true }));
      },
      onError: (err) => this.showVoiceError(err),
      onEnd: stop
    });
  },

  // "عبد الرحمن بن علي" → الاسم: عبد الرحمن · اللقب: علي
  fillStudentName(text) {
    const words = String(text || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
    if (!words.length) return;

    const compoundFirst = ['عبد', 'ابو', 'بو', 'ام'];
    const joints = ['بن', 'بنت', 'ابن', 'ابنه', 'ولد'];
    const normalized = words.map(w => VoiceGrading.normalizeWord(w));

    let firstCount = 1;
    if (compoundFirst.includes(normalized[0]) && words.length > 1) firstCount = 2;

    let jointAt = -1;
    for (let i = firstCount; i < normalized.length; i++) {
      if (joints.includes(normalized[i])) { jointAt = i; break; }
    }

    let first;
    let last;
    if (jointAt > 0) {
      first = words.slice(0, jointAt).join(' ');
      last = words.slice(jointAt + 1).join(' ');
    } else {
      first = words.slice(0, firstCount).join(' ');
      last = words.slice(firstCount).join(' ');
    }

    const firstInput = document.getElementById('new-student-first');
    const lastInput = document.getElementById('new-student-last');
    if (firstInput) firstInput.value = first;
    if (lastInput) lastInput.value = last;
    [firstInput, lastInput].forEach(el => {
      if (el) el.dispatchEvent(new Event('input', { bubbles: true }));
    });
  },

  dictateStudentFullName(button) {
    this.dictateField('new-student-fullname', { button });
  },

  renderSettings() {
    const settings = DB.getSettings() || {};
    const byId = (id) => document.getElementById(id);
    if (byId('setting-teacher-name')) byId('setting-teacher-name').value = settings.teacherName || '';
    if (byId('setting-school-name')) byId('setting-school-name').value = settings.schoolName || '';

    const geminiEnabled = byId('setting-gemini-enabled');
    const openaiEnabled = byId('setting-openai-enabled');
    const geminiKey = byId('setting-gemini-api-key');
    const openaiKey = byId('setting-openai-api-key');
    const openaiBase = byId('setting-openai-baseurl');
    const openaiModel = byId('setting-openai-model');
    const geminiModel = byId('setting-gemini-model');
    const allowedHosts = byId('setting-ai-allowed-hosts');
    const aiRev = byId('setting-scan-ai-reverse');
    const aiNames = byId('setting-scan-ai-send-names');
    const offlineOcr = byId('setting-offline-ocr-enabled');
    const ocrMode = byId('setting-ocr-mode');

    if (geminiEnabled) geminiEnabled.checked = !!settings.geminiEnabled;
    if (openaiEnabled) openaiEnabled.checked = !!settings.openaiEnabled;
    if (geminiKey) geminiKey.value = this.getSecretSetting('geminiApiKey');
    if (openaiKey) openaiKey.value = this.getSecretSetting('openaiApiKey');
    if (openaiBase) openaiBase.value = settings.openaiBaseUrl || '';
    if (openaiModel) openaiModel.value = settings.openaiModel || '';
    if (geminiModel) geminiModel.value = settings.geminiModel || this.AI_PROVIDER_DEFAULTS.gemini.defaultModel;
    if (allowedHosts) allowedHosts.value = settings.scanAiAllowedHosts || '';
    if (aiRev) aiRev.checked = !!settings.scanAiReverseColumns;
    if (aiNames) aiNames.checked = !!settings.scanAiSendNames;
    if (offlineOcr) offlineOcr.checked = settings.offlineOcrEnabled !== false;
    if (ocrMode) ocrMode.value = settings.ocrMode || 'offline-first';

    if (byId('setting-scan-ai-enabled')) byId('setting-scan-ai-enabled').checked = !!settings.scanAiEnabled;
    if (byId('setting-scan-ai-provider')) byId('setting-scan-ai-provider').value = settings.scanAiProvider || 'gemini';
    if (byId('setting-scan-ai-baseurl')) byId('setting-scan-ai-baseurl').value = settings.openaiBaseUrl || settings.scanAiBaseUrl || '';
    if (byId('setting-scan-ai-allowed-hosts')) byId('setting-scan-ai-allowed-hosts').value = settings.scanAiAllowedHosts || '';

    const serverField = byId('setting-license-server');
    if (serverField) serverField.value = settings.licenseServerUrl || '';
    const darkToggle = byId('setting-dark-mode');
    if (darkToggle) darkToggle.checked = settings.theme === 'dark';
    const langField = byId('setting-language');
    // Only ar/fr are offered: a legacy stored 'en' would leave the select empty
    // (no matching option) and the interface half-translated.
    if (langField && typeof TeacherI18n !== 'undefined') { const currentLang = TeacherI18n.lang(); langField.value = currentLang === 'fr' ? 'fr' : 'ar'; }
    else if (langField) langField.value = (settings.language || localStorage.getItem('appUiLanguage')) === 'fr' ? 'fr' : 'ar';
    const voiceLangField = byId('setting-voice-lang');
    if (voiceLangField) {
      // Stored values are full locales (ar-SA); the old UI saved short codes
      // (ar/fr/en) which no <option> matched, so the select looked empty.
      const legacyVoice = { ar: 'ar-SA', fr: 'fr-FR', en: 'en-US' };
      voiceLangField.value = legacyVoice[settings.voiceLang] || settings.voiceLang || 'ar-SA';
      if (!voiceLangField.value) voiceLangField.value = 'ar-SA';
    }
    const notif = byId('setting-notifications');
    if (notif) notif.checked = settings.notificationsEnabled !== false;

    this.bindSettingsActions();
    this.refreshAiSettingsUi();
    if (typeof License !== 'undefined') License.syncOwnerUi();
    if (typeof TeacherIntegration !== 'undefined') { TeacherIntegration.renderNotice(); TeacherIntegration.render(); }
  },

  setSaveStatus(text, tone) {
    const el = document.getElementById('settings-save-status');
    if (!el) return;
    el.textContent = text;
    el.dataset.tone = tone || '';
  },

  saveSettings() {
    const byId = (id) => document.getElementById(id);
    const geminiEnabled = !!byId('setting-gemini-enabled')?.checked;
    const openaiEnabled = !!byId('setting-openai-enabled')?.checked;
    const geminiKey = String(byId('setting-gemini-api-key')?.value || '').trim();
    const openaiKey = String(byId('setting-openai-api-key')?.value || '').trim();
    const openaiBaseUrl = String(byId('setting-openai-baseurl')?.value || '').trim();
    const openaiModel = String(byId('setting-openai-model')?.value || '').trim();
    const geminiModel = String(byId('setting-gemini-model')?.value || this.AI_PROVIDER_DEFAULTS.gemini.defaultModel).trim() || this.AI_PROVIDER_DEFAULTS.gemini.defaultModel;
    const allowedHosts = String(byId('setting-ai-allowed-hosts')?.value || '').trim();
    const sendNames = !!byId('setting-scan-ai-send-names')?.checked;
    const offlineOcrEnabled = !!byId('setting-offline-ocr-enabled')?.checked;
    const ocrMode = String(byId('setting-ocr-mode')?.value || 'offline-first');

    if (openaiEnabled) {
      const v = this.validateAiProviderConfig('openai', { enabled: true, apiKey: openaiKey, baseUrl: openaiBaseUrl, model: openaiModel, allowedHosts: this.aiAllowedHosts({ scanAiAllowedHosts: allowedHosts }) }, { requireEnabled: true });
      if (!v.ok) {
        const msg = 'لم يُحفظ شيء: إعداد المزود المخصص غير مكتمل — ' + v.issues[0];
        this.setSaveStatus(msg, 'error');
        this.showToast(msg, 'error');
        byId('setting-openai-baseurl')?.focus?.();
        return;
      }
    }
    if (geminiEnabled) {
      const v = this.validateAiProviderConfig('gemini', { enabled: true, apiKey: geminiKey, baseUrl: this.AI_PROVIDER_DEFAULTS.gemini.baseUrl, model: geminiModel }, { requireEnabled: true });
      if (!v.ok) {
        const msg = 'لم يُحفظ شيء: إعداد Gemini غير مكتمل — ' + v.issues[0];
        this.setSaveStatus(msg, 'error');
        this.showToast(msg, 'error');
        byId('setting-gemini-api-key')?.focus?.();
        return;
      }
    }

    this.setSecretSetting('geminiApiKey', geminiKey);
    this.setSecretSetting('openaiApiKey', openaiKey);

    const scanAiProvider = openaiEnabled && !geminiEnabled ? 'openai' : (openaiEnabled ? 'openai' : 'gemini');
    const scanAiEnabled = (geminiEnabled || openaiEnabled) && ocrMode !== 'offline-only';
    const selectedLang = String(byId('setting-language')?.value || '').trim();
    const selectedVoiceLang = String(byId('setting-voice-lang')?.value || '').trim();
    const serverUrl = byId('setting-license-server')?.value.trim() || '';
    const dark = !!byId('setting-dark-mode')?.checked;

    const prev = DB.getSettings() || {};
    let nextHost = 'generativelanguage.googleapis.com';
    if (scanAiProvider === 'openai') {
      try { nextHost = new URL(openaiBaseUrl).hostname.toLowerCase(); }
      catch (e) { nextHost = openaiBaseUrl.toLowerCase(); }
    }
    const nextSig = [scanAiProvider, nextHost, sendNames ? 'names' : 'nonames'].join('|');
    const consentChanged = !!(prev.aiConsentSignature && prev.aiConsentSignature !== nextSig);

    const patch = {
      teacherName: byId('setting-teacher-name')?.value.trim() || '',
      schoolName: byId('setting-school-name')?.value.trim() || '',
      geminiEnabled,
      openaiEnabled,
      openaiBaseUrl,
      openaiModel,
      geminiModel,
      scanAiAllowedHosts: allowedHosts,
      scanAiReverseColumns: !!byId('setting-scan-ai-reverse')?.checked,
      scanAiSendNames: sendNames,
      offlineOcrEnabled,
      ocrMode,
      notificationsEnabled: !!byId('setting-notifications')?.checked,
      scanAiProvider,
      scanAiEnabled,
      scanAiBaseUrl: openaiBaseUrl,
      scanAiModel: scanAiProvider === 'openai' ? openaiModel : geminiModel,
      licenseServerUrl: serverUrl,
      theme: dark ? 'dark' : 'light'
    };
    if (selectedLang) patch.language = selectedLang;
    if (selectedVoiceLang) patch.voiceLang = selectedVoiceLang;
    if (consentChanged) {
      patch.aiConsentGiven = false;
      patch.aiConsentAt = '';
      patch.aiConsentSignature = '';
    }
    if (typeof DB.saveSettings === 'function') DB.saveSettings(patch);
    else Object.keys(patch).forEach(k => DB.saveSetting(k, patch[k]));
    if (selectedLang && typeof AppI18n !== 'undefined' && AppI18n.set) AppI18n.set(selectedLang);
    this.applyTheme(dark ? 'dark' : 'light');
    this.setGreeting();
    if (typeof LicenseClient !== 'undefined' && LicenseClient.configIssue() === 'insecure') {
      const msg = 'حُفظت الإعدادات، لكن عنوان خادم التفعيل غير مشفّر: استخدم HTTPS (أو localhost للتطوير فقط).';
      this.setSaveStatus(msg, 'error');
      this.showToast(msg, 'error');
    } else {
      this.setSaveStatus('تم حفظ الإعدادات في هذا الجهاز.', 'ok');
      this.showToast('تم حفظ الإعدادات بنجاح', 'success');
    }
    this.refreshAiSettingsUi();
    // The notifications toggle and the account card are rendered by
    // TeacherIntegration: without a re-render the saved value looks inert.
    if (typeof TeacherIntegration !== 'undefined' && TeacherIntegration.render) TeacherIntegration.render();
  },

  showModal(title, body, actions = []) {
    const overlay = document.getElementById('modal-overlay');
    const titleEl = document.getElementById('modal-title');
    const bodyEl = document.getElementById('modal-body');
    const actionsEl = document.getElementById('modal-actions');

    if (titleEl) titleEl.textContent = title;
    if (bodyEl) bodyEl.innerHTML = body;
    if (actionsEl) {
      actionsEl.innerHTML = '';
      actions.forEach(a => {
        const btn = document.createElement('button');
        appSetUiText(btn, a.label);
        btn.className = a.class || 'btn btn-primary';
        btn.addEventListener('click', a.action);
        actionsEl.appendChild(btn);
      });
    }
    overlay?.classList.add('active');
  },

  hideModal() {
    // Closing the modal (including a backdrop click) counts as refusing AI consent.
    if (this._aiConsentResolve) {
      const deny = this._aiConsentResolve;
      this._aiConsentResolve = null;
      deny(false);
    }
    // A dictate tap may still be listening for a field inside this modal.
    if (typeof VoiceGrading !== 'undefined') VoiceGrading.stopListenOnce();
    document.querySelectorAll('.input-mic.recording, .btn.recording')
      .forEach(b => b.classList.remove('recording'));
    document.getElementById('modal-overlay')?.classList.remove('active');
    this.clearTimer();
  },

  showToast(message, type = 'info') {
    const toast = document.getElementById('toast');
    if (!toast) return;
    appSetUiText(toast, message);
    toast.className = `toast toast-${type}`;
    toast.classList.add('show');
    clearTimeout(this._toastTimeout);
    this._toastTimeout = setTimeout(() => toast.classList.remove('show'), 3000);
  },

  escapeHtml(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  },

  hydrateIcons(root) {
    if (typeof Icons !== 'undefined' && Icons.hydrate) Icons.hydrate(root || document);
  },

  formatGrade(grade, outOf = 20) {
    if (grade === null || grade === undefined || isNaN(grade)) return '-';
    const num = parseFloat(grade);
    return `${Number.isInteger(num) ? num : num.toFixed(2)}/${outOf}`;
  },

  // ---------------- Theme (light / dark) ----------------
  applyTheme(theme) {
    const value = theme || (DB.getSettings() || {}).theme || 'light';
    const dark = value === 'dark';
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    document.body.classList.toggle('theme-dark', dark);
    const toggle = document.getElementById('setting-dark-mode');
    if (toggle) toggle.checked = dark;
  },

  toggleTheme(dark) {
    DB.saveSetting('theme', dark ? 'dark' : 'light');
    this.applyTheme(dark ? 'dark' : 'light');
  },

  // ---------------- Backup / restore ----------------
  exportBackup() {
    if (!DB.backupData) { this.showToast('النسخة الاحتياطية غير متاحة', 'error'); return; }
    DB.backupData().then(payload => {
      if (!payload) { this.showToast('تعذّر إنشاء النسخة الاحتياطية', 'error'); return; }
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const stamp = new Date().toISOString().slice(0, 10);
      this.downloadBlob(blob, `daftari-backup-${stamp}.json`);
      this.showToast('تم تصدير النسخة الاحتياطية (بدون مفاتيح API)', 'success');
    }).catch(() => this.showToast('تعذّر إنشاء النسخة الاحتياطية', 'error'));
  },

  importBackup(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      let payload;
      try { payload = JSON.parse(String(reader.result)); }
      catch { this.showToast('ملف غير صالح: لا يمكن قراءة JSON', 'error'); return; }
      const keys = Object.keys((payload && payload.data) || {});
      this.showModal('استعادة النسخة الاحتياطية',
        `<p>سيتم دمج السجلات المحفوظة مع بياناتك الحالية دون حذف أي سجل.</p>` +
        `<p class="oc-muted">الملف يحتوي على ${keys.length} مجموعة بيانات.</p>` +
        `<p class="oc-muted">مفاتيح API وإعدادات الذكاء الاصطناعي والموافقة على الإرسال لا تُستعاد من الملف.</p>`,
        [
          { label: 'إلغاء', class: 'btn btn-outline', action: () => this.hideModal() },
          { label: 'استعادة', class: 'btn btn-primary', action: () => {
              const result = DB.restoreData(payload, { merge: true });
              this.hideModal();
              if (!result || !result.ok) {
                this.showToast((result && result.error) || 'تعذّر استعادة البيانات', 'error');
                return;
              }
              // Phase 18: settings are part of a verified restore now, so the
              // visible theme and greeting must follow the restored values.
              this.applyTheme();
              this.setGreeting();
              const updated = result.replaced
                ? Object.values(result.replaced).reduce((sum, n) => sum + Number(n || 0), 0)
                : 0;
              this.showToast(updated
                ? `تم استعادة النسخة بنجاح — ${updated} سجل مطابق تم تحديثه`
                : 'تم استعادة النسخة الاحتياطية بنجاح', 'success');
              if (this.currentScreen === 'attendance') this.renderAttendance();
              if (this.currentScreen === 'statistics') this.renderStatistics();
            } }
        ]);
    };
    reader.onerror = () => this.showToast('تعذّر قراءة الملف', 'error');
    reader.readAsText(file);
  }
};

document.addEventListener('DOMContentLoaded', () => {
  Promise.resolve(App.init()).catch(err => {
    console.error('[Daftari] init failed', err);
  });
});

