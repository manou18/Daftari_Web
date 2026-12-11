const VoiceGrading = {
  // The recogniser currently in use. A fresh one is created for every attempt
  // (see _begin): Android keeps the previous instance in the "started" state
  // until its onend fires, so reusing it is what threw InvalidStateError.
  recognition: null,
  // A one-shot recogniser used by listenOnce() for form fields.
  _oneShot: null,
  supported: false,
  isRecording: false,
  shouldRestart: false,
  transcript: '',
  onResult: null,
  onChunk: null,
  onInterim: null,
  onStart: null,
  onEnd: null,
  onError: null,

  init() {
    this.supported = !!(window.SpeechRecognition || window.webkitSpeechRecognition);
    this.recognition = null;
    return this;
  },

  // A brand-new recogniser with its own handlers. Handlers ignore events from
  // any instance that is no longer the current one, so a late onend/onerror
  // from an aborted session cannot derail the next one.
  buildRecognition() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return null;

    let rec;
    try {
      rec = new SR();
    } catch (e) {
      return null;
    }

    const configuredLang = (typeof DB !== 'undefined' && DB.getSettings) ? (DB.getSettings().voiceLang || 'ar-SA') : 'ar-SA';
    rec.lang = configuredLang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 3;

    rec.onresult = (event) => {
      if (rec !== this.recognition) return;
      let interimText = '';
      // A working result means the service is reachable again.
      this._restartDelay = 250;
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (result.isFinal) {
          const chunk = result[0].transcript;
          this.transcript += chunk;
          if (typeof this.onResult === 'function') {
            this.onResult(this.transcript, true);
          }
          // The unsaved delta is what the column-by-column cursor consumes;
          // replaying the whole transcript would duplicate every mark.
          if (typeof this.onChunk === 'function') {
            this.onChunk(chunk);
          }
        } else {
          interimText += result[0].transcript;
          if (typeof this.onInterim === 'function') {
            this.onInterim(interimText);
          }
        }
      }
    };

    rec.onend = () => {
      if (rec !== this.recognition) return;
      // Chrome ends the session on silence; Android ends it after nearly
      // every phrase. Keep listening while the teacher is still working.
      this.isRecording = false;
      if (this.shouldRestart) {
        clearTimeout(this._restartTimer);
        this._restartTimer = setTimeout(() => {
          if (this.shouldRestart) this._begin(true);
        }, this._restartDelay || 250);
        return;
      }
      if (typeof this.onEnd === 'function') {
        this.onEnd();
      }
    };

    rec.onerror = (event) => {
      if (rec !== this.recognition) return;
      const error = event.error;
      // Silence and deliberate stops are normal, not failures.
      if (error === 'no-speech' || error === 'aborted') return;
      // These are fatal: retrying would just loop on the same error.
      if (error === 'not-allowed' || error === 'service-not-allowed' || error === 'audio-capture') {
        this.isRecording = false;
        this.shouldRestart = false;
        clearTimeout(this._restartTimer);
        this._restartTimer = null;
      }
      // No connection to the speech service: keep trying, but slowly.
      if (error === 'network') {
        this._restartDelay = 2000;
      }
      if (typeof this.onError === 'function') {
        this.onError(error);
      }
    };

    return rec;
  },

  async start() {
    if (!this.supported) {
      if (typeof this.onError === 'function') {
        this.onError('not-supported');
      }
      return;
    }
    if (this.isRecording || this._starting) return;

    // A form field may still be listening through listenOnce().
    this.stopListenOnce();

    this._starting = true;
    this.transcript = '';
    this.shouldRestart = true;

    // Android Chrome rejects recognition.start() with NotAllowedError until
    // the page actually holds the microphone. Asking for it first is also what
    // makes the phone show its permission dialog.
    try {
      await this.ensureMicrophone();
    } catch (e) {
      this._starting = false;
      this.shouldRestart = false;
      console.warn('[voice] microphone unavailable:', e && (e.name + ': ' + e.message));
      if (typeof this.onError === 'function') {
        this.onError(this.errorName(e));
      }
      return;
    }

    this._starting = false;
    // The overlay may have been closed while the permission dialog was up.
    if (!this.shouldRestart) return;
    this._begin(false);
  },

  // One getUserMedia call per page load: it shows the OS prompt, verifies a
  // mic exists, and satisfies Chrome's requirement. The stream is released
  // immediately, before recognition takes the microphone.
  async ensureMicrophone() {
    if (this._micReady) return true;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return false;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach(track => track.stop());
    // Let the OS hand the microphone back before the recogniser asks for it.
    await new Promise(resolve => setTimeout(resolve, 120));
    this._micReady = true;
    return true;
  },

  // DOMException from getUserMedia/start → the names the app already knows.
  errorName(error) {
    const name = (error && error.name) || String(error || '');
    if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
      return 'not-allowed';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'NotReadableError' || name === 'TrackStartError') {
      return 'audio-capture';
    }
    if (name === 'NetworkError') return 'network';
    if (name === 'NotSupportedError') return 'not-supported';
    return name || 'start-failed';
  },

  _begin(fromRestart) {
    clearTimeout(this._restartTimer);
    this._restartTimer = null;

    const previous = this.recognition;
    const rec = this.buildRecognition();
    if (!rec) {
      this.shouldRestart = false;
      if (typeof this.onError === 'function') this.onError('not-supported');
      return;
    }
    // Swap first: any event still queued on the old instance is now ignored.
    this.recognition = rec;
    if (previous) {
      try { previous.abort(); } catch (e) { /* ignore */ }
    }

    try {
      rec.start();
      this.isRecording = true;
      this._retries = 0;
      // onStart re-renders the sheet; an automatic restart must not wipe the
      // transcript or scroll the board back on every silence.
      if (!fromRestart && typeof this.onStart === 'function') {
        this.onStart();
      }
    } catch (e) {
      this.isRecording = false;
      // A session that is still closing can make the first call throw; retry
      // once on a brand-new instance before telling the teacher it failed.
      if (e && e.name === 'InvalidStateError' && (this._retries || 0) < 2) {
        this._retries = (this._retries || 0) + 1;
        this._restartTimer = setTimeout(() => {
          if (this.shouldRestart) this._begin(fromRestart);
        }, 350);
        return;
      }
      this.shouldRestart = false;
      this._retries = 0;
      console.warn('[voice] start failed:', e && (e.name + ': ' + e.message));
      if (typeof this.onError === 'function') {
        this.onError(this.errorName(e));
      }
    }
  },

  stop() {
    this.shouldRestart = false;
    clearTimeout(this._restartTimer);
    this._restartTimer = null;
    this.isRecording = false;
    const rec = this.recognition;
    // Forget the instance before aborting, so its late events are ignored.
    this.recognition = null;
    if (rec) {
      // abort() ends the session at once; stop() waits for the current phrase.
      try { rec.abort(); } catch (e) { /* ignore */ }
    }
  },

  // One phrase into a single form field (class name, student name…). Unlike
  // start(), this is not the gradebook session: it stops on the first final
  // result and leaves no listener behind. `handlers` gets
  // { onFinal(text), onError(code), onStart(), onEnd() }.
  listenOnce(handlers) {
    const h = handlers || {};
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      if (typeof h.onError === 'function') h.onError('not-supported');
      if (typeof h.onEnd === 'function') h.onEnd();
      return null;
    }

    // Never let two recognisers fight over the microphone.
    this.stopListenOnce();

    let rec;
    try {
      rec = new SR();
    } catch (e) {
      if (typeof h.onError === 'function') h.onError('not-supported');
      if (typeof h.onEnd === 'function') h.onEnd();
      return null;
    }

    const defaultLang = (typeof DB !== 'undefined' && DB.getSettings) ? (DB.getSettings().voiceLang || 'ar-SA') : 'ar-SA';
    rec.lang = h.lang || defaultLang;
    rec.continuous = false;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    let done = false;
    const finish = (error) => {
      if (done) return;
      done = true;
      if (this._oneShot === rec) this._oneShot = null;
      if (error && typeof h.onError === 'function') h.onError(error);
      if (typeof h.onEnd === 'function') h.onEnd();
    };

    rec.onresult = (event) => {
      if (done || rec._listenCancelled) return;
      let finalText = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (result.isFinal) finalText += result[0] ? result[0].transcript : '';
      }
      if (!finalText.trim()) return;

      const text = finalText.trim();
      done = true;
      if (this._oneShot === rec) this._oneShot = null;
      if (typeof h.onFinal === 'function') h.onFinal(text);
      try { rec.stop(); } catch (e) { /* ignore */ }
      if (typeof h.onEnd === 'function') h.onEnd();
    };

    rec.onerror = (event) => {
      if (done || rec._listenCancelled) return;
      const error = event.error;
      // Silence and a deliberate cancel are not failures worth a popup.
      if (error === 'no-speech' || error === 'aborted') {
        finish();
        return;
      }
      finish(error);
    };

    rec.onend = () => {
      if (!done) finish();
    };

    this._oneShot = rec;
    Promise.resolve(this.ensureMicrophone()).then(() => {
      if (this._oneShot !== rec) return;
      try {
        rec.start();
        if (typeof h.onStart === 'function') h.onStart();
      } catch (e) {
        finish(this.errorName(e));
      }
    }).catch(error => finish(this.errorName(error)));

    return rec;
  },

  stopListenOnce() {
    const rec = this._oneShot;
    this._oneShot = null;
    if (!rec) return;
    rec._listenCancelled = true;
    try { rec.abort(); } catch (e) { /* ignore */ }
  },

  toggle() {
    if (this.isRecording) {
      this.stop();
    } else {
      this.start();
    }
  },

  isSupported() {
    return this.supported;
  },

  formatTime(ms) {
    if (typeof ms !== 'number' || isNaN(ms) || ms < 0) return '00:00';
    const totalSeconds = Math.floor(ms / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return String(minutes).padStart(2, '0') + ':' + String(seconds).padStart(2, '0');
  },

  // Arabic-Indic and Persian digits → ASCII, so a phone keyboard or the
  // recognizer cannot hide a mark. Arabic decimal/comma marks are unified too,
  // because Android's recognizer likes to punctuate the end of a phrase.
  toAsciiDigits(text) {
    return String(text || '')
      .replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x0660))
      .replace(/[\u06F0-\u06F9]/g, d => String(d.charCodeAt(0) - 0x06F0))
      .replace(/[\u066B]/g, '.')   // Arabic decimal separator ٫
      .replace(/[\u066C\u060C]/g, ' ');  // Arabic thousands ٬ and comma ،
  },

  // Strips diacritics and unifies alef/ya/ta-marbuta so «خمسة» and «خمسه»
  // land on the same key.
  normalizeWord(word) {
    return String(word || '')
      .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
      .replace(/[أإآٱ]/g, 'ا')
      .replace(/ى/g, 'ي')
      .replace(/ؤ/g, 'و')
      .replace(/ئ/g, 'ي')
      .replace(/ة/g, 'ه')
      .replace(/[^\u0621-\u064A]/g, '');
  },

  // 0–10 and 20. Maghrebi forms are included because this is an Algerian
  // classroom: «زوج» 2, «ربعة» 4, «ثمنية» 8.
  numberWords: {
    'صفر': 0, 'واحد': 1, 'واحده': 1, 'احد': 1, 'وحده': 1,
    'اثنان': 2, 'اثنين': 2, 'اثنتان': 2, 'زوج': 2,
    'ثلاثه': 3, 'ثلاث': 3, 'تلاثه': 3,
    'اربعه': 4, 'اربع': 4, 'ربعه': 4,
    'خمسه': 5, 'خمس': 5,
    'سته': 6, 'ست': 6,
    'سبعه': 7, 'سبع': 7,
    'ثمانيه': 8, 'ثمان': 8, 'ثمنيه': 8,
    'تسعه': 9, 'تسع': 9,
    'عشره': 10, 'عشر': 10,
    'عشرون': 20, 'عشرين': 20
  },

  // 11–19, MSA plus the spoken forms heard most often.
  teenWords: {
    'احد عشر': 11, 'حداش': 11, 'احدا عشر': 11, 'حدعش': 11,
    'اثنا عشر': 12, 'اثني عشر': 12, 'طناش': 12, 'اطناش': 12, 'طنعش': 12,
    'ثلاثه عشر': 13, 'تلطاش': 13, 'تلتعش': 13,
    'اربعه عشر': 14, 'ربعطاش': 14, 'ربعتاش': 14, 'ربعتعش': 14,
    'خمسه عشر': 15, 'خمسطاش': 15, 'خمستاش': 15, 'خمستعش': 15,
    'سته عشر': 16, 'سطاش': 16, 'ستاش': 16, 'ستعش': 16,
    'سبعه عشر': 17, 'سبعطاش': 17, 'سبعتاش': 17, 'سبعتعش': 17,
    'ثمانيه عشر': 18, 'ثمنطاش': 18, 'ثمنتاش': 18, 'ثمنتعش': 18,
    'تسعه عشر': 19, 'تسعطاش': 19, 'تسعتاش': 19, 'تسعتعش': 19
  },

  // A single token → number, accepting «و» glued to the front («وخمسة»).
  wordValue(raw) {
    const word = this.normalizeWord(raw);
    if (!word) return undefined;
    if (this.numberWords[word] !== undefined) return this.numberWords[word];
    if (this.teenWords[word] !== undefined) return this.teenWords[word];
    if (word.startsWith('و') && word.length > 1) {
      const rest = word.slice(1);
      if (this.numberWords[rest] !== undefined) return this.numberWords[rest];
      if (this.teenWords[rest] !== undefined) return this.teenWords[rest];
    }
    return undefined;
  },

  // "14" / "14.5" / "١٤." → number; anything else → null. The recognizer
  // often appends a full stop or comma, so edge punctuation is ignored.
  digitsOf(raw) {
    const token = String(raw || '')
      // Arabic-Indic / Persian digits, then drop everything that is not a
      // digit or a decimal point — Arabic punctuation (؛ ، ؟) lives inside the
      // Arabic Unicode block and would otherwise survive the filter.
      .replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x0660))
      .replace(/[\u06F0-\u06F9]/g, d => String(d.charCodeAt(0) - 0x06F0))
      .replace(/[^\d.,]/g, '')
      .replace(/^[.,]+/, '')
      .replace(/[.,]+$/, '');
    if (!/^\d{1,2}(?:[.,]\d{1,2})?$/.test(token)) return null;
    const value = parseFloat(token.replace(',', '.'));
    return value >= 0 && value <= 20 ? value : null;
  },

  // Fraction suffix attached to a previously parsed mark ("15 ونص" -> 15.5, "15 وربع" -> 15.25)
  fractionAddon(raw) {
    const w = this.normalizeWord(raw);
    if (w === 'نص' || w === 'نصف' || w === 'ونص' || w === 'ونصف') return 0.5;
    if (w === 'ربع' || w === 'وربع') return 0.25;
    if (w === 'ثلاثهارباع' || w === 'وثلاثهارباع') return 0.75;
    return null;
  },

  // Every number in an utterance, in the order it was spoken. Accepts digits
  // ("12", "١٢") and words ("اثنا عشر", "حداش") in the same phrase.
  parseNumbers(text) {
    const tokens = this.toAsciiDigits(text).split(/\s+/).filter(Boolean);
    const out = [];
    let i = 0;

    while (i < tokens.length) {
      if (out.length) {
        const w = this.normalizeWord(tokens[i]);
        const frac = this.fractionAddon(tokens[i]);
        if (frac !== null && Number.isInteger(out[out.length - 1]) && out[out.length - 1] + frac <= 20) {
          out[out.length - 1] = Math.round((out[out.length - 1] + frac) * 100) / 100;
          i++;
          continue;
        }
        if ((w === 'فاصل' || w === 'فاصله' || w === 'نقطه') && i + 1 < tokens.length) {
          const nextNum = this.digitsOf(tokens[i + 1]) ?? this.wordValue(tokens[i + 1]);
          if (nextNum !== undefined && nextNum !== null && Number.isInteger(out[out.length - 1])) {
            const dec = parseFloat(String(out[out.length - 1]) + '.' + String(Math.floor(nextNum)));
            if (dec >= 0 && dec <= 20) {
              out[out.length - 1] = dec;
              i += 2;
              continue;
            }
          }
        }
      }

      const digits = this.digitsOf(tokens[i]);
      if (digits !== null) {
        out.push(digits);
        i++;
        continue;
      }

      // Two-word teens first, so «خمسة عشر» is 15 and not 5 then 10.
      if (i + 1 < tokens.length) {
        const two = this.normalizeWord(tokens[i]) + ' ' + this.normalizeWord(tokens[i + 1]);
        if (this.teenWords[two] !== undefined) {
          out.push(this.teenWords[two]);
          i += 2;
          continue;
        }
      }

      const one = this.wordValue(tokens[i]);
      if (one !== undefined) out.push(one);
      i++;
    }

    return out;
  },

  // Splits a phrase into spoken names + their marks, so one utterance can be
  // "أحمد بن علي 15 16 14 12" or even two students back to back. Number tokens
  // are removed from the name wherever they appear.
  //
  //   { groups: [{ name: 'أحمد بن علي', numbers: [15, 16, 14, 12] }],
  //     pendingName: '' }
  //
  // A trailing name with no numbers yet (recognizer paused before the marks)
  // comes back as `pendingName`, to be completed by the next phrase.
  parseUtterance(text) {
    const tokens = this.toAsciiDigits(text).split(/\s+/).filter(Boolean);
    const groups = [];
    let names = [];
    let numbers = [];
    let i = 0;

    const clean = list => list.join(' ')
      .replace(/[.,؟!؛:،…«»"'()\[\]{}–—_]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    const flush = () => {
      if (!numbers.length) return;
      groups.push({ name: clean(names), numbers });
      names = [];
      numbers = [];
    };

    while (i < tokens.length) {
      if (numbers.length) {
        const frac = this.fractionAddon(tokens[i]);
        if (frac !== null && Number.isInteger(numbers[numbers.length - 1]) && numbers[numbers.length - 1] + frac <= 20) {
          numbers[numbers.length - 1] = Math.round((numbers[numbers.length - 1] + frac) * 100) / 100;
          i++;
          continue;
        }
        const w = this.normalizeWord(tokens[i]);
        if ((w === 'فاصل' || w === 'فاصله' || w === 'نقطه') && i + 1 < tokens.length) {
          const nextNum = this.digitsOf(tokens[i + 1]) ?? this.wordValue(tokens[i + 1]);
          if (nextNum !== undefined && nextNum !== null && Number.isInteger(numbers[numbers.length - 1])) {
            const dec = parseFloat(String(numbers[numbers.length - 1]) + '.' + String(Math.floor(nextNum)));
            if (dec >= 0 && dec <= 20) {
              numbers[numbers.length - 1] = dec;
              i += 2;
              continue;
            }
          }
        }
      }

      let value;
      let consumed = 1;

      const digits = this.digitsOf(tokens[i]);
      if (digits !== null) {
        value = digits;
      } else if (i + 1 < tokens.length) {
        const two = this.normalizeWord(tokens[i]) + ' ' + this.normalizeWord(tokens[i + 1]);
        if (this.teenWords[two] !== undefined) {
          value = this.teenWords[two];
          consumed = 2;
        }
      }

      if (value === undefined) {
        const one = this.wordValue(tokens[i]);
        if (one !== undefined) value = one;
      }

      if (value !== undefined) {
        numbers.push(value);
        i += consumed;
        continue;
      }

      // A word after a run of numbers closes the student whose marks they were.
      if (numbers.length) flush();
      names.push(tokens[i]);
      i++;
    }

    if (numbers.length) {
      flush();
      return { groups, pendingName: '' };
    }

    return { groups, pendingName: clean(names) };
  },
};

// The object literal's initializer must run explicitly: `constructor()` in an
// object literal is just a normal property, it is never called by the engine.
VoiceGrading.init();
