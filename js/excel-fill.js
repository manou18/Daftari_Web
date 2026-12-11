/* Daftari — scan-to-Excel worksheet filling engine.
 *
 * Pure, testable logic shared by the browser app and the Node test suite.
 * It never invents names or marks, never creates worksheets, and only writes
 * into an exact-matching worksheet. The workbook is loaded from bytes in
 * memory, so the original file on the device is never modified.
 */
(function (global) {
  'use strict';

  var ARABIC_TATWEEL = /\u0640/g;
  var ARABIC_DIACRITICS = /[\u064B-\u065F\u0670\u064D]/g;
  var TRAILING_ARABIC_TATWEEL = /[\u0640\s]+$/;

  function cellRawText(v) {
    if (v === null || v === undefined) return '';
    if (typeof v === 'object') {
      if (Array.isArray(v.richText)) return v.richText.map(function (r) { return r && r.text ? r.text : ''; }).join('');
      if (v.text !== undefined) return String(v.text);
      if (v.result !== undefined) return String(v.result);
      if (v.formula !== undefined) return '';
      return '';
    }
    return String(v);
  }

  function normText(v) {
    if (v === null || v === undefined) return '';
    v = cellRawText(v);
    return String(v).normalize('NFKC')
      .replace(ARABIC_TATWEEL, '')
      .replace(ARABIC_DIACRITICS, '')
      .toLowerCase()
      .replace(/[\u2019'\u2018`]/g, '')
      .replace(/[\u0021-\u002F\u003A-\u0040\u005B-\u0060\u007B-\u007E\u060C\u061B\u061F\u066A-\u066D]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // Class / worksheet identity: exact after harmless whitespace + Unicode
  // normalization. NFKC in normText already folds Arabic presentation forms;
  // letters such as أ/ا and ة/ه are deliberately kept distinct so two
  // genuinely different class names are never conflated. Page markers are
  // NOT stripped here — a worksheet name is never inferred from a partial or
  // decorated match.
  function normClass(v) {
    return normText(v)
      .replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '')
      .replace(/ى/g, 'ي').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
      .toUpperCase();
  }

  function cellText(ws, row, col) {
    return normText(ws.getCell(row, col).value);
  }

  var HEADERS = {
    family: ['nom', 'اللقب', 'لقب', 'name', 'lastname', 'surname'],
    given: ['prenom', 'prénom', 'الاسم', 'اسم', 'firstname', 'first name'],
    // The first mark column ships with different wordings depending on the
    // school year: المراقبة المستمرة (older) and التقييم المنتظم للأنشطة
    // (current official « وثيقة حجز النقاط »). Both are accepted.
    continuous: ['01', 'المراقبة المستمرة', 'التقييم المنتظم للأنشطة', 'التقييم المنتظم للنشاطات',
      'معدل التقييم المنتظم للأنشطة', 'معدل تقويم النشاطات', 'تقويم النشاطات',
      'continuous', 'control'],
    test: ['04', 'الفرض', 'test', 'devoir'],
    exam: ['09', 'الاختبار', 'الإختبار', 'اختبار', 'exam'],
    // Remarks column: written only when it is a real, empty text cell. A cell
    // that holds a formula is the teacher's own calculation and is never
    // replaced; it simply recalculates when the file is opened.
    note: ['ملاحظة', 'ملاحظات', 'الملاحظة', 'الملاحظات', 'التقديرات', 'التقدير', 'تقديرات',
      'note', 'notes', 'obs', 'observation', 'observations', 'remark', 'remarks',
      'remarque', 'remarques', 'appreciation']
  };

  function headerKind(text) {
    for (var kind in HEADERS) {
      if (!Object.prototype.hasOwnProperty.call(HEADERS, kind)) continue;
      for (var i = 0; i < HEADERS[kind].length; i++) {
        var want = normText(HEADERS[kind][i]);
        // « التقييم المنتظم للأنشطة /20 » and a glued final "20" also match.
        var bare = text.replace(/\s*\/?\s*20\s*$/, '').replace(/[\s:]+$/, '');
        if (text === want || bare === want || text.indexOf(want + ' /20') === 0 || text.indexOf(want + '20') === 0) {
          return kind;
        }
      }
    }
    return null;
  }

  /* Inspect the real structure of a worksheet: header rows, name columns,
   * mark columns and student rows. Returns null with a reason if the sheet
   * cannot be understood safely. */
  function inspectSheet(ws) {
    if (!ws) return { ok: false, reason: 'worksheet-not-found' };
    var limit = Math.min(ws.rowCount || 0, 20);
    var nameCols = {}, markCols = {}, headerRows = [];
    var noteCol;
    for (var r = 1; r <= limit; r++) {
      for (var c = 1; c <= (ws.columnCount || 12); c++) {
        var kind = headerKind(cellText(ws, r, c));
        if (!kind) continue;
        if (headerRows.indexOf(r) < 0) headerRows.push(r);
        if (kind === 'family' || kind === 'given') {
          if (nameCols[kind] === undefined) nameCols[kind] = c;
        } else if (kind === 'note') {
          if (noteCol === undefined) noteCol = c;
        } else {
          if (markCols[kind] === undefined) markCols[kind] = c;
        }
      }
    }
    if (headerRows.length === 0 || nameCols.family === undefined || nameCols.given === undefined) {
      return {
        ok: false,
        reason: 'worksheet-structure-unclear',
        detail: 'No recognizable name header row was found in the selected worksheet.'
      };
    }
    if (Object.keys(markCols).length === 0) {
      return {
        ok: false,
        reason: 'mark-columns-unclear',
        detail: 'No recognizable mark column was found in the selected worksheet.'
      };
    }
    var lastHeaderRow = Math.max.apply(null, headerRows);
    var students = [];
    for (var rr = lastHeaderRow + 1; rr <= (ws.rowCount || 0); rr++) {
      var family = cellRawText(ws.getCell(rr, nameCols.family).value).replace(TRAILING_ARABIC_TATWEEL, '');
      var given = cellRawText(ws.getCell(rr, nameCols.given).value).replace(TRAILING_ARABIC_TATWEEL, '');
      if (!normText(family) && !normText(given)) continue;
      students.push({
        row: rr,
        family: family,
        given: given,
        display: (family + ' ' + given).trim(),
        fullNorm: normText(family + ' ' + given),
        reversedNorm: normText(given + ' ' + family)
      });
    }
    return {
      ok: true,
      sheet: ws,
      sheetName: ws.name,
      headerRows: headerRows,
      firstStudentRow: students.length ? students[0].row : lastHeaderRow + 1,
      nameCols: nameCols,
      markCols: markCols,
      noteCol: noteCol,
      students: students
    };
  }

  /* Exact worksheet matching only. Harmless whitespace and Unicode
   * normalization are allowed; partial matches never select a sheet. */
  function findExactSheet(workbook, className) {
    var wanted = normClass(className);
    if (!wanted) return { ok: false, reason: 'class-name-missing' };
    var matches = workbook.worksheets.filter(function (ws) {
      return normClass(ws.name) === wanted;
    });
    if (matches.length === 0) {
      return {
        ok: false,
        reason: 'worksheet-not-found',
        detail: 'No worksheet exactly matching class "' + className + '" was found. No other worksheet was filled.'
      };
    }
    if (matches.length > 1) {
      return {
        ok: false,
        reason: 'worksheet-ambiguous',
        candidates: matches.map(function (ws) { return ws.name; }),
        detail: 'Several worksheets match the class name exactly. Please resolve the ambiguity.'
      };
    }
    return { ok: true, sheet: matches[0], sheetName: matches[0].name };
  }

  function markTypeOf(row) {
    if (!row) return null;
    var t = normText(row.type || row.markType || '');
    var byType = { '01': 'continuous', 'المراقبة المستمرة': 'continuous', 'continuous': 'continuous',
      '04': 'test', 'الفرض': 'test', 'test': 'test',
      '09': 'exam', 'اختبار': 'exam', 'الاختبار': 'exam', 'exam': 'exam' };
    if (byType[t]) return byType[t];
    var col = String(row.col || row.column || '');
    if (col === '5') return 'continuous';
    if (col === '6') return 'test';
    if (col === '7') return 'exam';
    return null;
  }

  function isUncertain(row, type) {
    if (!row || !row.uncertain) return false;
    var keys = [type];
    if (type === 'continuous') keys.push('المراقبة المستمرة', 'continuous', '01');
    if (type === 'test') keys.push('الفرض', 'test', '04');
    if (type === 'exam') keys.push('اختبار', 'الاختبار', 'exam', '09');
    return keys.some(function (key) { return row.uncertain[key] === true || Number(row.uncertain[key]) === 1; });
  }

  function markValueOf(row, type) {
    if (!row) return '';
    var marks = row.marks || {};
    var candidates = [marks[type]];
    if (type === 'continuous') candidates.push(marks['المراقبة المستمرة'], marks['01']);
    if (type === 'test') candidates.push(marks['الفرض'], marks['04']);
    if (type === 'exam') candidates.push(marks['اختبار'], marks['الاختبار'], marks['09']);
    for (var i = 0; i < candidates.length; i++) {
      var m = candidates[i];
      if (m === null || m === undefined) continue;
      var v = (typeof m === 'object' && m.value !== undefined) ? m.value : m;
      if (v === '' || v === null || v === undefined) continue;
      if (isUncertain(row, type)) continue;
      return v;
    }
    return '';
  }

  /* Build a complete review plan. Nothing is written to the workbook here. */
  function planFill(options) {
    var workbook = options.workbook;
    var className = options.className;
    var rows = options.rows || [];
    var sheetMatch = findExactSheet(workbook, className);
    if (!sheetMatch.ok) return Object.assign({ ok: false }, sheetMatch);

    var structure = inspectSheet(sheetMatch.sheet);
    if (!structure.ok) return Object.assign({ ok: false, sheetName: sheetMatch.sheetName }, structure);

    var byNorm = {};
    structure.students.forEach(function (s) {
      [s.fullNorm, s.reversedNorm].forEach(function (key) {
        if (!key) return;
        if (!byNorm[key]) byNorm[key] = [];
        byNorm[key].push(s);
      });
    });

    var writes = [], unmatched = [], ambiguous = [], uncertain = [], locked = [];
    var usedRows = {};
    var marksOnly = [];

    rows.forEach(function (row, index) {
      var name = String(row.originalName || row.name || '').trim();
      var norm = normText(name);
      if (!norm) {
        marksOnly.push({ index: index, row: row });
        return;
      }
      var candidates = byNorm[norm] || [];
      // A reversed-normalized key can point at the same row twice.
      var unique = [], seen = {};
      candidates.forEach(function (s) {
        if (!seen[s.row]) { seen[s.row] = true; unique.push(s); }
      });
      if (unique.length === 0) {
        unmatched.push({ name: name, index: index, reason: 'no-exact-name-match' });
        return;
      }
      if (unique.length > 1) {
        ambiguous.push({ name: name, index: index, rows: unique.map(function (s) { return s.row; }) });
        return;
      }
      var student = unique[0];
      if (Object.prototype.hasOwnProperty.call(usedRows, student.row)) {
        ambiguous.push({ name: name, index: index, rows: [student.row, usedRows[student.row]], reason: 'duplicate-scanned-name' });
        return;
      }
      usedRows[student.row] = index;
      appendWrites(writes, structure, student, row, index, uncertain, locked);
    });

    if (marksOnly.length) {
      if (options.marksOnlyRowOrderConfirmed !== true) {
        marksOnly.forEach(function (m) {
          unmatched.push({ name: '', index: m.index, reason: 'marks-only-needs-row-order-confirmation' });
        });
      } else {
        marksOnly.forEach(function (m, i) {
          var student = structure.students[i];
          if (!student || Object.prototype.hasOwnProperty.call(usedRows, student.row)) {
            unmatched.push({ name: '', index: m.index, reason: 'no-row-available' });
            return;
          }
          usedRows[student.row] = m.index;
          appendWrites(writes, structure, student, m.row, m.index, uncertain, locked);
        });
      }
    }

    var overwrite = writes.filter(function (w) { return w.existing !== '' && String(w.existing) !== String(w.value); });
    return {
      ok: true,
      className: className,
      sheetName: sheetMatch.sheetName,
      workbookName: options.fileName || '',
      structure: structure,
      writes: writes,
      unmatched: unmatched,
      ambiguous: ambiguous,
      uncertain: uncertain,
      locked: locked,
      overwrite: overwrite,
      scannedStudents: rows.length,
      matchedStudents: writes.length ? Object.keys(writes.reduce(function (a, w) { a[w.row] = 1; return a; }, {})).length : 0,
      markCount: writes.filter(function (w) { return w.type !== 'note'; }).length,
      noteCount: writes.filter(function (w) { return w.type === 'note'; }).length
    };
  }

  function hasUncertainMark(row, type) {
    if (!isUncertain(row, type)) return false;
    var marks = row.marks || {};
    var candidates = [marks[type]];
    if (type === 'continuous') candidates.push(marks['المراقبة المستمرة'], marks['01']);
    if (type === 'test') candidates.push(marks['الفرض'], marks['04']);
    if (type === 'exam') candidates.push(marks['اختبار'], marks['الاختبار'], marks['09']);
    return candidates.some(function (m) {
      if (m === null || m === undefined) return false;
      var v = (typeof m === 'object' && m.value !== undefined) ? m.value : m;
      return !(v === '' || v === null || v === undefined);
    });
  }

  function appendWrites(writes, structure, student, row, index, uncertain, locked) {
    Object.keys(structure.markCols).forEach(function (type) {
      var value = markValueOf(row, type);
      if (value === '') {
        if (hasUncertainMark(row, type)) {
          uncertain.push({ name: student.display, index: index, type: type });
        }
        return;
      }
      var col = structure.markCols[type];
      var cell = structure.sheet ? structure.sheet.getCell(student.row, col) : null;
      var existing = cell ? cell.value : '';
      writes.push({
        row: student.row,
        col: col,
        sheetName: structure.sheetName,
        student: student.display,
        type: type,
        value: value,
        existing: existing === null || existing === undefined ? '' : existing,
        sourceIndex: index === undefined ? null : index
      });
    });

    // الملاحظة / التقديرات — the remark the teacher typed or the automatic
    // one for the average. Never invented, never forced onto a formula cell.
    if (!structure.noteCol) return;
    var noteText = String(row.note === null || row.note === undefined ? '' : row.note)
      .replace(/\s+/g, ' ').trim();
    if (!noteText) return;
    var noteCell = structure.sheet ? structure.sheet.getCell(student.row, structure.noteCol) : null;
    var existingNote = noteCell ? noteCell.value : '';
    if (existingNote && typeof existingNote === 'object' &&
        (existingNote.formula || existingNote.sharedFormula)) {
      locked.push({ name: student.display, index: index, type: 'note' });
      return;
    }
    var existingText = existingNote === null || existingNote === undefined ? '' : cellRawText(existingNote);
    if (String(existingText).trim() === noteText) return;
    writes.push({
      row: student.row,
      col: structure.noteCol,
      sheetName: structure.sheetName,
      student: student.display,
      type: 'note',
      value: noteText,
      existing: existingText,
      sourceIndex: index === undefined ? null : index
    });
  }

  /* Apply a reviewed plan to the in-memory workbook and return new bytes.
   * The caller keeps the original bytes; the source file is never touched. */
  async function applyFill(workbook, plan, ExcelJSRef) {
    if (!plan || !plan.ok) throw new Error('Refusing to apply an invalid fill plan');
    var sheet = workbook.getWorksheet(plan.sheetName);
    if (!sheet) throw new Error('Worksheet disappeared before writing: ' + plan.sheetName);
    var applied = [];
    plan.writes.forEach(function (w) {
      var cell = sheet.getCell(w.row, w.col);
      cell.value = w.value; // value only — style, formulas and merges stay intact
      applied.push({ row: w.row, col: w.col, value: w.value, student: w.student, type: w.type });
    });
    // Remarks columns are often a formula (IF/AVERAGE). Asking every editor
    // to recalculate on open makes those cells show the new value instead of
    // the empty result cached in the original file.
    try {
      workbook.calcProperties = workbook.calcProperties || {};
      workbook.calcProperties.fullCalcOnLoad = true;
    } catch (e) { /* older ExcelJS: keep the file as it is */ }
    // ExcelJS misreads <strike val="0"/> as enabled; strip the flag before writing.
    try {
      if (workbook && Array.isArray(workbook.worksheets)) {
        workbook.worksheets.forEach(function (ws) {
          if (!ws || typeof ws.eachRow !== 'function') return;
          ws.eachRow({ includeEmpty: true }, function (row) {
            if (!row || typeof row.eachCell !== 'function') return;
            row.eachCell({ includeEmpty: true }, function (cell) {
              if (cell && cell.font) {
                var f = {};
                for (var k in cell.font) if (Object.prototype.hasOwnProperty.call(cell.font, k)) f[k] = cell.font[k];
                delete f.strike;
                cell.font = f;
              }
            });
          });
        });
      }
    } catch (e) { /* ignore */ }
    var ExcelJSLib = ExcelJSRef || global.ExcelJS;
    var buffer = await workbook.xlsx.writeBuffer();
    return { buffer: buffer, applied: applied, sheetName: plan.sheetName, ExcelJS: ExcelJSLib };
  }

  function summary(plan) {
    return {
      file: plan.workbookName,
      className: plan.className,
      worksheet: plan.sheetName,
      scanned: plan.scannedStudents,
      matched: plan.matchedStudents,
      marks: plan.markCount,
      notes: plan.noteCount || 0,
      unmatched: plan.unmatched.map(function (u) { return u.name || '(marks without name)'; }),
      ambiguous: plan.ambiguous.map(function (a) { return a.name; }),
      uncertain: plan.uncertain.map(function (u) { return u.name + ' — ' + u.type; }),
      locked: (plan.locked || []).map(function (u) { return u.name; }),
      overwrite: plan.overwrite.length
    };
  }

  // ExcelJS reads OOXML workbooks. Legacy binary .xls is NOT supported.
  function supportedExtension(fileName) {
    var name = String(fileName || '').toLowerCase();
    return /\.xlsx$|\.xlsm$/.test(name);
  }

  global.ExcelFill = {
    supportedExtension: supportedExtension,
    normText: normText,
    normClass: normClass,
    inspectSheet: inspectSheet,
    findExactSheet: findExactSheet,
    planFill: planFill,
    applyFill: applyFill,
    summary: summary
  };
})(typeof window !== 'undefined' ? window : globalThis);
