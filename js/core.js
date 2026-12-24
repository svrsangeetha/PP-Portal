/* ============================================================================
 *  LAB PORTAL — BACKEND CORE (shared)
 *  The same file runs in two places:
 *    1. Google Apps Script (as Core.gs) with the Google Sheet as the database
 *    2. The browser, in DEMO mode (no Apps Script URL), with localStorage as the database
 *  All storage goes through a small "db" adapter (get / put / all / where / del / session / lock).
 * ============================================================================ */
var Core = (function () {
  'use strict';

  /* ------------------------------------------------------------------ tables */
  var TABLES = {
    Settings: ['Key', 'Value', 'Notes'],
    Students: ['Key', 'Password', 'Name', 'Roll', 'Seq', 'Batch', 'Email', 'MustChange', 'Notes'],
    Weeks: ['Key', 'Title', 'LabDate', 'Deadline', 'Open', 'Count', 'PrelabRequired', 'AllowLate', 'Experiment', 'CO'],
    Items: ['Key', 'Kind', 'Week', 'Order', 'Title', 'Description', 'Starter', 'Tests', 'Reference', 'Marks', 'CO', 'OpenFrom', 'OpenTill', 'Visible', 'Group', 'Duration', 'Extra'],
    Progress: ['Key', 'UserId', 'ItemId', 'Files', 'Status', 'Passed', 'Total', 'Score', 'Max', 'Keys', 'Typed', 'Base', 'CodeLen', 'Pastes', 'Violations', 'StartedAt', 'SubmittedAt', 'LastSaved', 'Locked', 'Device', 'Finger', 'Late', 'Result'],
    Marks: ['Key', 'UserId', 'Week', 'Record', 'Pre', 'Exp', 'Viva', 'Conduct', 'Remarks'],
    Events: ['Key', 'Time', 'UserId', 'ItemId', 'Type', 'Detail']
  };

  var DEFAULT_SETTINGS = {
    TEACHER_KEY: ['teacher123', 'Password for the teacher page. CHANGE IT.'],
    COURSE_TITLE: ['Lab Portal', 'Shown on the portal'],
    TIMEZONE_OFFSET: ['+05:30', 'Used for deadlines typed as 2026-12-10 16:00'],
    CA_SCHEME: ['{"pre":5,"exp":10,"viva":5,"record":5,"conduct":5,"test":20}', 'Marks of each CIE part. Weekly total = pre+exp+viva+record+conduct'],
    MODE_lab: ['{"allowSwitch":true,"fullscreen":false,"deviceLock":false,"violationLimit":0,"blockPaste":true}', 'Weekly lab rules'],
    MODE_assignment: ['{"allowSwitch":false,"fullscreen":true,"deviceLock":true,"violationLimit":3,"blockPaste":true}', 'Assignment rules'],
    MODE_test: ['{"allowSwitch":false,"fullscreen":true,"deviceLock":true,"violationLimit":3,"blockPaste":true}', 'Practical test (T1/T2) rules'],
    MODE_slip: ['{"allowSwitch":false,"fullscreen":true,"deviceLock":true,"violationLimit":3,"blockPaste":true}', 'Slip test (MCQ) rules'],
    DEVICE_HOURS: ['3', 'A computer used by one student for an assignment/test is blocked for others for this many hours'],
    LATE_PUNCTUALITY: ['1', 'Punctuality marks (out of 2) for programs submitted after the deadline'],
    VIVA_AFTER: ['5', 'The viva (post-experiment) quiz opens after the student submits this many programs of the week (all of them if the week has fewer)']
  };

  /* --------------------------------------------------------------- helpers */
  function str(v) { return v === null || v === undefined ? '' : String(v); }
  function num(v, d) { var n = parseFloat(v); return isNaN(n) ? (d === undefined ? 0 : d) : n; }
  function isBlank(v) { return v === null || v === undefined || String(v).trim() === ''; }
  function yes(v, dflt) { if (isBlank(v)) return !!dflt; return /^(y|yes|true|1)$/i.test(String(v).trim()); }
  function json(v, d) { if (isBlank(v)) return d; try { return typeof v === 'string' ? JSON.parse(v) : v; } catch (e) { return d; } }
  function nowIso(db) { return new Date(db.now()).toISOString(); }
  function round2(x) { return Math.round(x * 100) / 100; }
  function err(msg, extra) { var o = { ok: false, error: msg }; if (extra) for (var k in extra) o[k] = extra[k]; return o; }

  /* Small synchronous SHA-256 (used for password hashes in both environments). */
  function sha256(ascii) {
    function rr(v, a) { return (v >>> a) | (v << (32 - a)); }
    var maxWord = Math.pow(2, 32), result = '', words = [], i, j;
    ascii = unescape(encodeURIComponent(ascii));
    var asciiBitLength = ascii.length * 8, hash = [], k = [], primeCounter = 0, isComposite = {};
    for (var candidate = 2; primeCounter < 64; candidate++) {
      if (!isComposite[candidate]) {
        for (i = 0; i < 313; i += candidate) isComposite[i] = candidate;
        hash[primeCounter] = (Math.pow(candidate, .5) * maxWord) | 0;
        k[primeCounter++] = (Math.pow(candidate, 1 / 3) * maxWord) | 0;
      }
    }
    hash = hash.slice(0, 8);
    ascii += '\x80';
    while (ascii.length % 64 - 56) ascii += '\x00';
    for (i = 0; i < ascii.length; i++) { j = ascii.charCodeAt(i); words[i >> 2] |= j << ((3 - i) % 4) * 8; }
    words[words.length] = ((asciiBitLength / maxWord) | 0);
    words[words.length] = (asciiBitLength);
    for (j = 0; j < words.length;) {
      var w = words.slice(j, j += 16), oldHash = hash;
      hash = hash.slice(0, 8);
      for (i = 0; i < 64; i++) {
        var w15 = w[i - 15], w2 = w[i - 2], a = hash[0], e = hash[4];
        var temp1 = hash[7] + (rr(e, 6) ^ rr(e, 11) ^ rr(e, 25)) + ((e & hash[5]) ^ ((~e) & hash[6])) + k[i] +
          (w[i] = (i < 16) ? w[i] : (w[i - 16] + (rr(w15, 7) ^ rr(w15, 18) ^ (w15 >>> 3)) + w[i - 7] + (rr(w2, 17) ^ rr(w2, 19) ^ (w2 >>> 10))) | 0);
        var temp2 = (rr(a, 2) ^ rr(a, 13) ^ rr(a, 22)) + ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
        hash = [(temp1 + temp2) | 0].concat(hash);
        hash[4] = (hash[4] + temp1) | 0;
      }
      for (i = 0; i < 8; i++) hash[i] = (hash[i] + oldHash[i]) | 0;
    }
    for (i = 0; i < 8; i++) for (j = 3; j + 1; j--) { var b = (hash[i] >> (j * 8)) & 255; result += ((b < 16) ? 0 : '') + b.toString(16); }
    return result;
  }
  /* Fixed shuffle for "arrange in order" questions: the same for everyone, never the correct order. */
  function orderPerm(n, seed) {
    var h = sha256(String(seed)), perm = [], i;
    for (i = 0; i < n; i++) perm.push(i);
    for (i = n - 1; i > 0; i--) { var r = parseInt(h.substr((i * 2) % 56, 8), 16) % (i + 1); var t = perm[i]; perm[i] = perm[r]; perm[r] = t; }
    var same = perm.every(function (v, k) { return v === k; });
    if (same && n > 1) perm.push(perm.shift());
    return perm;           /* perm[displayPosition] = original index */
  }
  function pwHash(userId, pw) { return 'h:' + sha256(String(userId).trim().toLowerCase() + ':' + pw); }
  function token() { var s = ''; for (var i = 0; i < 32; i++) s += 'abcdefghijklmnopqrstuvwxyz0123456789'.charAt(Math.floor(Math.random() * 36)); return s; }

  /* Deadlines may be typed by the teacher as "2026-12-10 16:00", "10/12/2026 16:00" or be ISO strings / Date objects. */
  function parseTime(v, settings) {
    if (isBlank(v)) return null;
    if (Object.prototype.toString.call(v) === '[object Date]') return v.getTime();
    var s = String(v).trim();
    if (/[zZ]$|[+-]\d\d:?\d\d$/.test(s) && /T/.test(s)) { var t = Date.parse(s); return isNaN(t) ? null : t; }
    var off = (settings && settings.TIMEZONE_OFFSET) || '+05:30';
    var om = /^([+-])(\d\d):?(\d\d)$/.exec(off); var offMin = om ? (om[1] === '-' ? -1 : 1) * (parseInt(om[2], 10) * 60 + parseInt(om[3], 10)) : 330;
    var m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(s);
    var y, mo, d, h = 23, mi = 59, se = 59;
    if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; if (m[4] !== undefined) { h = +m[4]; mi = +m[5]; se = m[6] ? +m[6] : 0; } }
    else {
      m = /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(s);
      if (!m) { var t2 = Date.parse(s); return isNaN(t2) ? null : t2; }
      d = +m[1]; mo = +m[2]; y = +m[3]; if (m[4] !== undefined) { h = +m[4]; mi = +m[5]; se = m[6] ? +m[6] : 0; }
    }
    return Date.UTC(y, mo - 1, d, h, mi, se) - offMin * 60000;
  }

  function settingsOf(db) {
    var out = {};
    for (var k in DEFAULT_SETTINGS) out[k] = DEFAULT_SETTINGS[k][0];
    db.all('Settings').forEach(function (r) { if (r.Key) out[r.Key] = str(r.Value); });
    return out;
  }
  function modeRules(settings, kind) {
    var d = json(DEFAULT_SETTINGS['MODE_' + kind] ? DEFAULT_SETTINGS['MODE_' + kind][0] : DEFAULT_SETTINGS.MODE_lab[0], {});
    var s = json(settings['MODE_' + kind], {});
    for (var k in s) d[k] = s[k];
    return d;
  }
  function scheme(settings) {
    var d = json(DEFAULT_SETTINGS.CA_SCHEME[0], {}), s = json(settings.CA_SCHEME, {});
    for (var k in s) d[k] = num(s[k]);
    return d;
  }
  function kindOf(item) { var k = str(item.Kind).trim().toLowerCase(); return k || 'lab'; }
  var QUIZ_KINDS = { prelab: 1, viva: 1, slip: 1 };
  var LOCKED_BASE = { assignment: 'assignment', test: 'test', slip: 'slip' };
  function ruleKind(item) { var k = kindOf(item); return LOCKED_BASE[k] || 'lab'; }

  /* ------------------------------------------------------------- sessions */
  function sessionUser(db, req) {
    if (!req.token) return null;
    var uid = db.session.get(req.token);
    if (!uid) return null;
    return db.get('Students', uid);
  }

  /* ------------------------------------------------------- item helpers */
  function sanitizeItem(item) {
    var kind = kindOf(item);
    var tests = json(item.Tests, {});
    var o = {
      id: str(item.Key), kind: kind, week: str(item.Week), order: num(item.Order), title: str(item.Title),
      description: str(item.Description), starter: str(item.Starter), marks: num(item.Marks, 10), co: str(item.CO),
      openFrom: str(item.OpenFrom), openTill: str(item.OpenTill), duration: num(item.Duration), group: str(item.Group),
      extra: json(item.Extra, {})
    };
    if (QUIZ_KINDS[kind]) {
      o.questions = (tests.questions || []).map(function (q, qi) {
        if (q.type === 'order') {
          var perm = orderPerm(q.options.length, str(item.Key) + '|' + qi);
          return { q: q.q, type: 'order', options: perm.map(function (k) { return q.options[k]; }), code: q.code || '' };
        }
        return { q: q.q, options: q.options, code: q.code || '' };
      });
    } else {
      o.tests = (tests.tests || []).map(function (t) {
        var x = { id: t.id, name: t.name, type: t.type || 'func', code: t.code || '', stdin: t.stdin || '', visible: !!t.visible, points: num(t.points, 1) };
        if (t.visible) x.expect = t.expect;
        if (x.type === 'io') x.tokens = t.tokens; else x.hash = t.hash;
        return x;
      });
      o.rules = tests.rules || {};
    }
    return o;
  }
  function itemOpenWindow(item, settings, now) {
    var f = parseTime(item.OpenFrom, settings), t = parseTime(item.OpenTill, settings);
    if (f && now < f) return { open: false, reason: 'Opens at ' + str(item.OpenFrom) };
    if (t && now > t) return { open: false, reason: 'Closed at ' + str(item.OpenTill), closed: true };
    return { open: true };
  }
  /* Items a student may see right now. Grouped items (same Group) are allotted one per student: item[(Seq-1) % n]. */
  function visibleItemsFor(db, student, settings, ctx) {
    var now = db.now();
    var weeks = {}; (ctx.weeks || db.all('Weeks')).forEach(function (w) { weeks[str(w.Key)] = w; });
    var items = (ctx.items || db.all('Items')).filter(function (it) { return it.Key && (isBlank(it.Visible) || yes(it.Visible)); });
    var groups = {};
    items.forEach(function (it) { var g = str(it.Group).trim(); if (g) (groups[g] = groups[g] || []).push(it); });
    var seq = Math.max(1, num(student.Seq, 0) || num(student.Roll, 0) || 1);
    var allowed = {};
    for (var g in groups) {
      var arr = groups[g].sort(function (a, b) { return num(a.Order) - num(b.Order) || str(a.Key).localeCompare(str(b.Key)); });
      allowed[str(arr[(seq - 1) % arr.length].Key)] = true;
    }
    return items.filter(function (it) {
      if (str(it.Group).trim() && !allowed[str(it.Key)]) return false;
      var k = kindOf(it);
      if (k === 'lab' || k === 'prelab' || k === 'viva') {
        var w = weeks[str(it.Week)];
        if (!w || !yes(w.Open, false)) return false;
      }
      var win = itemOpenWindow(it, settings, now);
      if (!win.open && !win.closed) return false;   // not yet open: hidden
      return true;
    });
  }

  /* ------------------------------------------------------------- CA marks */
  function computeCA(db, onlyUser) {
    var settings = settingsOf(db), sc = scheme(settings), now = db.now();
    var students = onlyUser ? [onlyUser] : db.all('Students').filter(function (s) { return s.Key; });
    var weeks = db.all('Weeks').filter(function (w) { return w.Key; });
    var items = db.all('Items').filter(function (i) { return i.Key && (isBlank(i.Visible) || yes(i.Visible)); });
    var progress = onlyUser ? db.where('Progress', 'UserId', str(onlyUser.Key)) : db.all('Progress');
    var marks = onlyUser ? db.where('Marks', 'UserId', str(onlyUser.Key)) : db.all('Marks');
    var P = {}; progress.forEach(function (p) { P[str(p.UserId) + '|' + str(p.ItemId)] = p; });
    var M = {}; marks.forEach(function (m) { M[str(m.UserId) + '|' + str(m.Week)] = m; });
    var byWeek = {}; items.forEach(function (it) { var w = str(it.Week); (byWeek[w] = byWeek[w] || []).push(it); });
    var lateP = num(settings.LATE_PUNCTUALITY, 1);
    /* Count = Y: always counted; N: never; AUTO/blank: counted once the week is open or its deadline has passed */
    function counts(w) {
      var c = str(w.Count).trim().toUpperCase();
      if (c === 'N' || c === 'NO') return false;
      if (c === 'Y' || c === 'YES') return true;
      var dl = parseTime(w.Deadline, settings);
      return yes(w.Open, false) || (dl !== null && now > dl);
    }
    var counted = weeks.filter(function (w) { return counts(w) && (byWeek[str(w.Key)] || []).some(function (i) { return kindOf(i) === 'lab'; }); })
      .sort(function (a, b) { return num(a.Key) - num(b.Key) || str(a.Key).localeCompare(str(b.Key)); });

    function ov(m, col) { return m && !isBlank(m[col]) ? num(m[col]) : null; }
    function frac(p) { if (!p || str(p.Status) !== 'SUBMITTED') return 0; var mx = num(p.Max); return mx > 0 ? Math.max(0, Math.min(1, num(p.Score) / mx)) : 0; }

    var out = students.map(function (s) {
      var uid = str(s.Key), wk = {}, sum = 0;
      counted.forEach(function (w) {
        var wid = str(w.Key), its = byWeek[wid] || [], m = M[uid + '|' + wid];
        var labs = its.filter(function (i) { return kindOf(i) === 'lab'; });
        var pre = its.filter(function (i) { return kindOf(i) === 'prelab'; })[0];
        var viva = its.filter(function (i) { return kindOf(i) === 'viva'; })[0];
        var dl = parseTime(w.Deadline, settings);
        var r = { auto: {} };
        r.auto.pre = pre ? round2(frac(P[uid + '|' + pre.Key]) * sc.pre) : null;
        r.auto.viva = viva ? round2(frac(P[uid + '|' + viva.Key]) * sc.viva) : null;
        var ef = 0; labs.forEach(function (i) { ef += frac(P[uid + '|' + i.Key]); });
        r.auto.exp = labs.length ? round2(ef / labs.length * sc.exp) : 0;
        /* conduct: punctuality 2 + regularity 1 + integrity 2  (scaled to sc.conduct) */
        var subm = 0, onTime = 0, started = 0, pastes = 0, typed = 0, written = 0;
        labs.forEach(function (i) {
          var p = P[uid + '|' + i.Key]; if (!p) return;
          if (!isBlank(p.StartedAt)) started++;
          if (str(p.Status) === 'SUBMITTED') { subm++; if (str(p.Late) !== 'Y') onTime++; }
          pastes += num(p.Pastes); typed += num(p.Typed); written += Math.max(0, num(p.CodeLen) - num(p.Base));
        });
        var punct = labs.length ? (onTime * 2 + (subm - onTime) * lateP) / labs.length : 0;
        var reg = (started || subm) ? 1 : 0;
        var ratio = written < 20 ? 1 : typed / written;
        var integ = (!started && !subm) ? 0 : (pastes === 0 && ratio >= 0.6 ? 2 : (pastes <= 2 && ratio >= 0.3 ? 1 : 0));
        r.auto.conduct = round2((punct + reg + integ) / 5 * sc.conduct);
        r.integrity = { pastes: pastes, typedRatio: round2(Math.min(9.99, ratio)) };
        r.pre = ov(m, 'Pre') !== null ? ov(m, 'Pre') : (r.auto.pre === null ? 0 : r.auto.pre);
        r.exp = ov(m, 'Exp') !== null ? ov(m, 'Exp') : r.auto.exp;
        r.viva = ov(m, 'Viva') !== null ? ov(m, 'Viva') : (r.auto.viva === null ? 0 : r.auto.viva);
        r.conduct = ov(m, 'Conduct') !== null ? ov(m, 'Conduct') : r.auto.conduct;
        r.record = ov(m, 'Record') !== null ? ov(m, 'Record') : 0;
        r.recordEntered = ov(m, 'Record') !== null;
        r.total = round2(r.pre + r.exp + r.viva + r.record + r.conduct);
        r.overdue = dl ? now > dl : false;
        wk[wid] = r; sum += r.total;
      });
      var weeklyMax = sc.pre + sc.exp + sc.viva + sc.record + sc.conduct;
      var weeklyAvg = counted.length ? round2(sum / counted.length) : 0;
      /* practical tests: items of kind "test" whose Week is T1 / T2 */
      var tests = {};
      ['T1', 'T2'].forEach(function (slot) {
        var its = (byWeek[slot] || []).filter(function (i) { return kindOf(i) === 'test'; });
        var best = 0; its.forEach(function (i) { best = Math.max(best, frac(P[uid + '|' + i.Key])); });
        var o = ov(M[uid + '|' + slot], 'Exp');
        tests[slot] = o !== null ? o : round2(best * sc.test);
      });
      var tAvg = round2((tests.T1 + tests.T2) / 2);
      return {
        userId: uid, name: str(s.Name), roll: str(s.Roll), weeks: wk, weeklyAvg: weeklyAvg, weeklyMax: weeklyMax,
        t1: tests.T1, t2: tests.T2, tAvg: tAvg, testMax: sc.test,
        cie: Math.round(weeklyAvg + tAvg), cieMax: weeklyMax + sc.test
      };
    });
    return { scheme: sc, weeks: counted.map(function (w) { return { id: str(w.Key), title: str(w.Title) }; }), students: out };
  }

  /* ------------------------------------------------------------- device rules */
  function checkDevice(db, settings, student, item, prog, deviceId) {
    var rules = modeRules(settings, ruleKind(item));
    if (!rules.deviceLock || !deviceId) return null;
    if (prog && !isBlank(prog.Device) && str(prog.Device) !== str(deviceId))
      return 'You started this on another computer. Continue on that computer, or ask your teacher to reset the computer lock.';
    var hours = num(settings.DEVICE_HOURS, 3), now = db.now();
    var others = db.where('Progress', 'Device', str(deviceId)).filter(function (p) {
      if (str(p.UserId) === str(student.Key)) return false;
      var t = Date.parse(str(p.LastSaved) || str(p.StartedAt)); return !isNaN(t) && now - t < hours * 3600000;
    });
    if (others.length) return 'This computer was used by another student (' + str(others[0].UserId) + ') for an assignment/test in the last ' + hours + ' hours. Use your own computer or ask your teacher.';
    return null;
  }

  function logEvent(db, uid, itemId, type, detail) {
    try { db.put('Events', { Key: new Date(db.now()).toISOString() + '-' + Math.floor(Math.random() * 1e6), Time: nowIso(db), UserId: uid, ItemId: itemId || '', Type: type, Detail: str(detail).slice(0, 500) }); } catch (e) {}
  }

  function weekOf(db, id) { return db.get('Weeks', str(id)); }
  function progKey(uid, itemId) { return str(uid) + '|' + str(itemId); }

  /* Is the item usable by the student right now? returns null if OK, or an error message. */
  function gate(db, settings, student, item, prog, forWrite) {
    if (!item || !(isBlank(item.Visible) || yes(item.Visible))) return 'This item is not available.';
    var visible = visibleItemsFor(db, student, settings, {}).some(function (i) { return str(i.Key) === str(item.Key); });
    if (!visible) return 'This item is not open now.';
    var kind = kindOf(item), now = db.now();
    var win = itemOpenWindow(item, settings, now);
    if (forWrite && !win.open) return win.reason || 'Closed.';
    if (forWrite && prog && yes(prog.Locked)) return 'Locked. Ask your teacher to unlock.';
    if (kind === 'lab' || kind === 'viva' || kind === 'prelab') {
      var w = weekOf(db, item.Week);
      var dl = w ? parseTime(w.Deadline, settings) : null;
      if (forWrite && dl && now > dl && !yes(w.AllowLate, true)) return 'The deadline for this week is over.';
      if (kind === 'lab' && w && yes(w.PrelabRequired, false)) {
        var pre = db.all('Items').filter(function (i) { return kindOf(i) === 'prelab' && str(i.Week) === str(item.Week) && (isBlank(i.Visible) || yes(i.Visible)); })[0];
        if (pre) { var pp = db.get('Progress', progKey(student.Key, pre.Key)); if (!pp || str(pp.Status) !== 'SUBMITTED') return 'Complete the pre-lab quiz of this week first.'; }
      }
      if (kind === 'viva') {
        var labs = db.all('Items').filter(function (i) { return kindOf(i) === 'lab' && str(i.Week) === str(item.Week) && (isBlank(i.Visible) || yes(i.Visible)); });
        var need = Math.min(Math.max(1, num(settings.VIVA_AFTER, 5)), labs.length);
        var subm = labs.filter(function (i) { var p = db.get('Progress', progKey(student.Key, i.Key)); return p && str(p.Status) === 'SUBMITTED'; }).length;
        if (subm < need && !(dl && now > dl)) return 'The viva opens after you submit ' + need + ' program' + (need === 1 ? '' : 's') + ' of this week.';
      }
    }
    return null;
  }

  /* ================================================================ handlers */
  var H = {};

  H.ping = function () { return { ok: true, time: new Date().toISOString() }; };

  H.login = function (db, req) {
    var uid = str(req.userId).trim();
    if (!uid) return err('Enter your user ID.');
    var s = db.get('Students', uid);
    if (!s) { var lower = uid.toLowerCase(); s = db.all('Students').filter(function (x) { return str(x.Key).trim().toLowerCase() === lower; })[0]; }
    if (!s) return err('User ID not found.');
    var stored = str(s.Password), pw = str(req.password);
    var ok = stored.indexOf('h:') === 0 ? stored === pwHash(s.Key, pw) : (stored === pw || (stored === '' && pw === str(s.Key)));
    if (!ok) return err('Wrong password.');
    var t = token();
    db.session.set(t, str(s.Key));
    logEvent(db, s.Key, '', 'login', str(req.deviceId) + ' ' + str(req.finger));
    var settings = settingsOf(db);
    return { ok: true, token: t, mustChange: stored.indexOf('h:') !== 0 || yes(s.MustChange), student: { userId: str(s.Key), name: str(s.Name), roll: str(s.Roll) }, title: settings.COURSE_TITLE };
  };

  H.changePassword = function (db, req) {
    var s = sessionUser(db, req); if (!s) return err('Session expired. Log in again.', { relogin: true });
    var p = str(req.newPassword);
    if (p.length < 4) return err('Password must have at least 4 characters.');
    if (p === str(s.Key)) return err('Password cannot be the same as your user ID.');
    db.put('Students', { Key: s.Key, Password: pwHash(s.Key, p), MustChange: 'N' });
    return { ok: true };
  };

  H.home = function (db, req) {
    var s = sessionUser(db, req); if (!s) return err('Session expired. Log in again.', { relogin: true });
    var settings = settingsOf(db);
    var weeks = db.all('Weeks').filter(function (w) { return w.Key && yes(w.Open, false); });
    var items = db.all('Items');
    var vis = visibleItemsFor(db, s, settings, { weeks: db.all('Weeks'), items: items });
    var progress = {};
    db.where('Progress', 'UserId', str(s.Key)).forEach(function (p) {
      progress[str(p.ItemId)] = { status: str(p.Status), passed: num(p.Passed), total: num(p.Total), score: num(p.Score), max: num(p.Max), locked: yes(p.Locked), late: str(p.Late) === 'Y', submittedAt: str(p.SubmittedAt), startedAt: str(p.StartedAt), violations: num(p.Violations) };
    });
    var modes = {}; ['lab', 'assignment', 'test', 'slip'].forEach(function (k) { modes[k] = modeRules(settings, k); });
    var ca = computeCA(db, s).students[0];
    return {
      ok: true, now: new Date(db.now()).toISOString(), title: settings.COURSE_TITLE, scheme: scheme(settings), modes: modes, vivaAfter: Math.max(1, num(settings.VIVA_AFTER, 5)),
      student: { userId: str(s.Key), name: str(s.Name), roll: str(s.Roll) },
      weeks: weeks.map(function (w) { return { id: str(w.Key), title: str(w.Title), experiment: str(w.Experiment), co: str(w.CO), labDate: str(w.LabDate), deadline: str(w.Deadline), deadlineMs: parseTime(w.Deadline, settings), prelabRequired: yes(w.PrelabRequired, false), allowLate: yes(w.AllowLate, true) }; })
        .sort(function (a, b) { return num(a.id) - num(b.id) || a.id.localeCompare(b.id); }),
      items: vis.map(function (it) { var o = sanitizeItem(it); var w = itemOpenWindow(it, settings, db.now()); o.closed = !w.open; o.openTillMs = parseTime(it.OpenTill, settings); return o; })
        .sort(function (a, b) { return a.order - b.order || a.id.localeCompare(b.id); }),
      progress: progress, ca: ca
    };
  };

  /* Open an item: checks the rules, records the start, returns the saved code. */
  H.start = function (db, req) {
    var s = sessionUser(db, req); if (!s) return err('Session expired. Log in again.', { relogin: true });
    var settings = settingsOf(db), item = db.get('Items', str(req.itemId));
    var key = progKey(s.Key, req.itemId), p = db.get('Progress', key);
    var g = gate(db, settings, s, item, p, false); if (g) return err(g);
    var submitted = p && str(p.Status) === 'SUBMITTED';
    var kind = kindOf(item), rk = ruleKind(item), rules = modeRules(settings, rk);
    var finalOnce = rk !== 'lab' || QUIZ_KINDS[kind];          // assignments/tests/quizzes: one final submission
    if (!(submitted && finalOnce)) {
      var dev = checkDevice(db, settings, s, item, p, req.deviceId); if (dev) return err(dev, { deviceBlocked: true });
      if (p && yes(p.Locked)) return err('This is locked (too many window switches). Ask your teacher to unlock it.', { locked: true });
    }
    var now = nowIso(db);
    if (!p) { p = { Key: key, UserId: s.Key, ItemId: item.Key, Status: 'IN PROGRESS', StartedAt: now, LastSaved: now }; if (rules.deviceLock) { p.Device = str(req.deviceId); p.Finger = str(req.finger); } db.put('Progress', p); }
    else if (rules.deviceLock && isBlank(p.Device) && !submitted) db.put('Progress', { Key: key, Device: str(req.deviceId), Finger: str(req.finger) });
    var startedMs = Date.parse(str(p.StartedAt));
    var dur = num(item.Duration);
    return { ok: true, files: json(p.Files, null), status: str(p.Status) || 'IN PROGRESS', readOnly: !!(submitted && finalOnce), startedAt: str(p.StartedAt),
      endsAtMs: dur > 0 && !isNaN(startedMs) ? startedMs + dur * 60000 : null, violations: num(p.Violations), rules: rules, result: json(p.Result, null), answers: QUIZ_KINDS[kind] ? json(p.Files, null) : null };
  };

  function statsCols(st) {
    st = st || {};
    var o = {};
    if (st.keys !== undefined) o.Keys = num(st.keys);
    if (st.typed !== undefined) o.Typed = num(st.typed);
    if (st.base !== undefined) o.Base = num(st.base);
    if (st.codeLen !== undefined) o.CodeLen = num(st.codeLen);
    if (st.pastes !== undefined) o.Pastes = num(st.pastes);
    return o;
  }

  H.save = function (db, req) {
    var s = sessionUser(db, req); if (!s) return err('Session expired. Log in again.', { relogin: true });
    var key = progKey(s.Key, req.itemId), p = db.get('Progress', key);
    if (!p) return err('Open the item first.');
    var item = db.get('Items', str(req.itemId)), rk = ruleKind(item);
    if (str(p.Status) === 'SUBMITTED' && rk !== 'lab') return err('Already submitted.');
    if (yes(p.Locked)) return err('Locked.', { locked: true });
    var files = JSON.stringify(req.files || {});
    if (files.length > 45000) return err('Your code is too long to save (limit 45,000 characters).');
    var o = statsCols(req.stats); o.Key = key; o.Files = files; o.LastSaved = nowIso(db);
    if (str(p.Status) !== 'SUBMITTED') o.Status = 'IN PROGRESS';
    db.put('Progress', o);
    return { ok: true, savedAt: o.LastSaved };
  };

  H.submit = function (db, req) {
    var s = sessionUser(db, req); if (!s) return err('Session expired. Log in again.', { relogin: true });
    var settings = settingsOf(db), item = db.get('Items', str(req.itemId));
    if (!item) return err('Item not found.');
    var key = progKey(s.Key, req.itemId), p = db.get('Progress', key);
    if (!p) return err('Open the item first.');
    var rk = ruleKind(item), auto = !!req.auto;
    if (str(p.Status) === 'SUBMITTED' && rk !== 'lab') return err('Already submitted.');
    if (!auto) { var g = gate(db, settings, s, item, p, true); if (g && !(rk !== 'lab' && /Closed|Locked/.test(g))) return err(g); }
    var r = req.result || {}, passed = num(r.passed), total = num(r.total), mx = num(item.Marks, 10);
    var f = total > 0 ? passed / total : 0;
    if (r.ruleViolations && r.ruleViolations.length) f = f * 0.5;
    var files = JSON.stringify(req.files || {});
    if (files.length > 45000) files = files.slice(0, 45000);
    var o = statsCols(req.stats);
    o.Key = key; o.Files = files; o.Status = 'SUBMITTED'; o.Passed = passed; o.Total = total; o.Max = mx; o.Score = round2(f * mx);
    o.SubmittedAt = nowIso(db); o.LastSaved = o.SubmittedAt; o.Result = JSON.stringify(r).slice(0, 40000);
    if (kindOf(item) === 'lab') {
      var w = weekOf(db, item.Week), dl = w ? parseTime(w.Deadline, settings) : null;
      o.Late = dl && db.now() > dl ? 'Y' : 'N';
    }
    db.put('Progress', o);
    logEvent(db, s.Key, item.Key, auto ? 'auto-submit' : 'submit', passed + '/' + total);
    return { ok: true, score: o.Score, max: mx, late: o.Late === 'Y' };
  };

  H.quizSubmit = function (db, req) {
    var s = sessionUser(db, req); if (!s) return err('Session expired. Log in again.', { relogin: true });
    var settings = settingsOf(db), item = db.get('Items', str(req.itemId));
    if (!item || !QUIZ_KINDS[kindOf(item)]) return err('Quiz not found.');
    var key = progKey(s.Key, req.itemId), p = db.get('Progress', key);
    if (p && str(p.Status) === 'SUBMITTED') return err('Already submitted.');
    if (!req.auto) { var g = gate(db, settings, s, item, p, true); if (g) return err(g); }
    var qs = (json(item.Tests, {}).questions || []), ans = req.answers || {}, correct = 0, detail = [];
    qs.forEach(function (q, i) {
      var a = ans[i];
      if (q.type === 'order') {
        /* answer = the shown boxes in the student's order; marks = share of steps in the right place */
        var perm = orderPerm(q.options.length, str(item.Key) + '|' + i), n = q.options.length, inPlace = 0;
        if (Object.prototype.toString.call(a) === '[object Array]' && a.length === n) a.forEach(function (d, pos) { if (perm[num(d, -1)] === pos) inPlace++; });
        var f = n ? round2(inPlace / n) : 0; correct += f; detail.push(f);
        return;
      }
      var ok = a !== undefined && a !== null && num(a, -1) === num(q.ans, -2); if (ok) correct++; detail.push(ok ? 1 : 0);
    });
    correct = round2(correct);
    var mx = num(item.Marks, qs.length || 1), sc = qs.length ? round2(correct / qs.length * mx) : 0;
    var o = { Key: key, UserId: s.Key, ItemId: item.Key, Files: JSON.stringify(ans), Status: 'SUBMITTED', Passed: correct, Total: qs.length, Max: mx, Score: sc, SubmittedAt: nowIso(db), LastSaved: nowIso(db), Result: JSON.stringify({ detail: detail }) };
    if (!p) o.StartedAt = o.SubmittedAt;
    db.put('Progress', o);
    logEvent(db, s.Key, item.Key, 'quiz', correct + '/' + qs.length);
    return { ok: true, correct: correct, total: qs.length, score: sc, max: mx, detail: detail };
  };

  /* Window switch / full-screen exit etc. in locked modes. */
  H.event = function (db, req) {
    var s = sessionUser(db, req); if (!s) return err('Session expired.', { relogin: true });
    var settings = settingsOf(db), item = db.get('Items', str(req.itemId));
    logEvent(db, s.Key, req.itemId, str(req.type), req.detail);
    if (!item || str(req.type) !== 'violation') return { ok: true };
    var rules = modeRules(settings, ruleKind(item));
    var key = progKey(s.Key, req.itemId), p = db.get('Progress', key);
    if (!p || str(p.Status) === 'SUBMITTED') return { ok: true };
    var v = num(p.Violations) + 1, o = { Key: key, Violations: v };
    var locked = rules.violationLimit > 0 && v >= rules.violationLimit;
    if (locked) o.Locked = 'Y';
    db.put('Progress', o);
    return { ok: true, violations: v, limit: rules.violationLimit, locked: locked };
  };

  /* ------------------------------------------------------------- teacher */
  function teacherOk(db, req) { var s = settingsOf(db); return req.key && str(req.key) === str(s.TEACHER_KEY); }
  function T(fn) { return function (db, req) { if (!teacherOk(db, req)) return err('Wrong teacher key.'); return fn(db, req); }; }

  H.tLogin = T(function (db) { var s = settingsOf(db); return { ok: true, title: s.COURSE_TITLE }; });

  H.tData = T(function (db) {
    var settings = settingsOf(db);
    var prog = db.all('Progress').map(function (p) { var o = {}; for (var k in p) if (k !== 'Files' && k !== 'Result') o[k] = p[k]; return o; });
    return { ok: true, now: new Date(db.now()).toISOString(), settings: settings, scheme: scheme(settings),
      students: db.all('Students').filter(function (s) { return s.Key; }).map(function (s) { var o = {}; for (var k in s) if (k !== 'Password') o[k] = s[k]; o.PasswordChanged = str(s.Password).indexOf('h:') === 0; return o; }),
      weeks: db.all('Weeks').filter(function (w) { return w.Key; }), items: db.all('Items').filter(function (i) { return i.Key; }), progress: prog, marks: db.all('Marks') };
  });

  H.tReport = T(function (db) { var r = computeCA(db); r.ok = true; return r; });

  H.tSaveItem = T(function (db, req) {
    var it = req.item || {}; if (!str(it.Key).trim()) return err('Item ID is required.');
    var o = {}; TABLES.Items.forEach(function (c) { if (it[c] !== undefined) o[c] = typeof it[c] === 'object' ? JSON.stringify(it[c]) : it[c]; });
    o.Key = str(it.Key).trim();
    db.put('Items', o);
    return { ok: true };
  });
  H.tDeleteItem = T(function (db, req) { db.del('Items', str(req.itemId)); return { ok: true }; });
  H.tSaveWeek = T(function (db, req) {
    var w = req.week || {}; if (!str(w.Key).trim()) return err('Week ID is required.');
    var o = {}; TABLES.Weeks.forEach(function (c) { if (w[c] !== undefined) o[c] = w[c]; }); o.Key = str(w.Key).trim();
    db.put('Weeks', o); return { ok: true };
  });
  H.tDeleteWeek = T(function (db, req) { db.del('Weeks', str(req.weekId)); return { ok: true }; });
  H.tSaveSetting = T(function (db, req) { db.put('Settings', { Key: str(req.name), Value: str(req.value) }); return { ok: true }; });

  H.tSetMarks = T(function (db, req) {
    var rows = req.rows || [{ userId: req.userId, week: req.week, field: req.field, value: req.value }];
    rows.forEach(function (r) {
      if (['Record', 'Pre', 'Exp', 'Viva', 'Conduct', 'Remarks'].indexOf(r.field) < 0) return;
      var k = str(r.userId) + '|' + str(r.week), o = { Key: k, UserId: str(r.userId), Week: str(r.week) };
      o[r.field] = isBlank(r.value) ? '' : (r.field === 'Remarks' ? str(r.value) : num(r.value));
      db.put('Marks', o);
    });
    return { ok: true };
  });

  H.tProgressFull = T(function (db, req) {
    var rows = req.itemId ? db.where('Progress', 'ItemId', str(req.itemId), true) : (req.userId ? db.where('Progress', 'UserId', str(req.userId), true) : db.all('Progress', true));
    return { ok: true, rows: rows.map(function (p) { var o = {}; for (var k in p) o[k] = p[k]; o.Files = json(p.Files, null); o.Result = json(p.Result, null); return o; }) };
  });

  H.tSaveRegrade = T(function (db, req) {
    (req.updates || []).forEach(function (u) {
      var key = progKey(u.userId, u.itemId), p = db.get('Progress', key); if (!p) return;
      var item = db.get('Items', str(u.itemId)), mx = num(item && item.Marks, 10), f = u.total > 0 ? u.passed / u.total : 0;
      if (u.result && u.result.ruleViolations && u.result.ruleViolations.length) f *= 0.5;
      var o = { Key: key, Passed: u.passed, Total: u.total, Max: mx, Result: JSON.stringify(u.result || {}).slice(0, 40000) };
      if (str(p.Status) === 'SUBMITTED') o.Score = round2(f * mx);
      db.put('Progress', o);
    });
    return { ok: true };
  });

  H.tStudentAction = T(function (db, req) {
    var uid = str(req.userId), a = str(req.op);
    if (a === 'resetPassword') { db.put('Students', { Key: uid, Password: uid, MustChange: 'Y' }); return { ok: true, message: 'Password reset to the user ID.' }; }
    var key = progKey(uid, req.itemId), p = db.get('Progress', key);
    if (!p) return err('No progress row for this student and item.');
    if (a === 'unlock') db.put('Progress', { Key: key, Locked: 'N', Violations: 0 });
    else if (a === 'reopen') db.put('Progress', { Key: key, Status: 'IN PROGRESS', Locked: 'N', Violations: 0, SubmittedAt: '' });
    else if (a === 'resetDevice') db.put('Progress', { Key: key, Device: '', Finger: '' });
    else if (a === 'delete') db.del('Progress', key);
    else return err('Unknown action.');
    logEvent(db, uid, req.itemId, 'teacher-' + a, '');
    return { ok: true };
  });

  H.tAddStudents = T(function (db, req) {
    var n = 0;
    (req.students || []).forEach(function (s) {
      var id = str(s.userId).trim(); if (!id) return;
      var ex = db.get('Students', id);
      var o = { Key: id, Name: str(s.name), Roll: str(s.roll || id), Seq: str(s.seq || ''), Batch: str(s.batch || ''), Email: str(s.email || '') };
      if (!ex) { o.Password = id; o.MustChange = 'Y'; }
      db.put('Students', o); n++;
    });
    return { ok: true, count: n };
  });

  H.tEvents = T(function (db, req) {
    var rows = req.userId ? db.where('Events', 'UserId', str(req.userId)) : db.all('Events').slice(-500);
    return { ok: true, rows: rows };
  });

  /* ------------------------------------------------------------- dispatch */
  function handle(db, req) {
    try {
      var fn = H[req && req.action];
      if (!fn) return err('Unknown action: ' + (req && req.action));
      return fn(db, req || {});
    } catch (e) {
      return err('Server error: ' + (e && e.message ? e.message : e));
    }
  }

  return { TABLES: TABLES, DEFAULT_SETTINGS: DEFAULT_SETTINGS, handle: handle, computeCA: computeCA, sha256: sha256, parseTime: parseTime, pwHash: pwHash };
})();
if (typeof module !== 'undefined') module.exports = Core;
