/* ============================================================================
 *  LAB PORTAL — student side
 * ============================================================================ */
(function () {
  const C = window.CONFIG;
  const LANG = C.LANGUAGE || 'c';
  const $ = id => document.getElementById(id);
  const esc = Grader.esc;
  const SKEY = 'labportal_session_' + (C.STORAGE_PREFIX || 'x');
  const KIND_LABEL = { lab: 'Program', prelab: 'Pre-lab quiz', viva: 'Viva quiz', assignment: 'Assignment', test: 'Practical test', slip: 'Slip test' };
  const QUIZ = { prelab: 1, viva: 1, slip: 1 };

  const state = { token: null, student: null, home: null, tab: 'labs', item: null, files: null, active: null, editor: null, run: null,
    guard: null, autosaveTimer: null, timer: null, dirty: false, startedItem: null, readOnly: false };
  const runner = new Runner();
  let runnerState = 'idle';

  /* ------------------------------------------------------------ helpers */
  function toast(msg, kind) {
    const t = document.createElement('div'); t.className = 'toast ' + (kind || ''); t.textContent = msg;
    $('toasts').appendChild(t); setTimeout(() => t.classList.add('show'), 10);
    setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 400); }, 3500);
  }
  function fmtTime(iso) { if (!iso) return ''; const d = new Date(typeof iso === 'number' ? iso : Date.parse(iso)); if (isNaN(d)) return String(iso); return d.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }); }
  async function api(action, data) {
    const r = await API.call(Object.assign({ action, token: state.token }, data || {}));
    if (r && r.relogin) { toast('Your session expired. Please log in again.', 'bad'); logout(true); }
    return r || { ok: false, error: 'No reply' };
  }
  function show(view) { ['loginView', 'pwView', 'homeView', 'workView'].forEach(v => $(v).classList.toggle('hidden', v !== view)); }
  function weekById(id) { return (state.home.weeks || []).find(w => w.id === String(id)); }
  function prog(id) { return (state.home.progress || {})[id] || null; }
  function statusChip(it) {
    const p = prog(it.id);
    if (!p || !p.status) return '<span class="chip">Not started</span>';
    if (p.locked && p.status !== 'SUBMITTED') return '<span class="chip bad">Locked</span>';
    if (p.status === 'SUBMITTED') {
      const sc = p.total ? `${p.passed}/${p.total}` : '';
      const cls = p.total && p.passed === p.total ? 'ok' : 'warn';
      return `<span class="chip ${cls}">Submitted ${sc}${p.late ? ' · late' : ''}</span>`;
    }
    return '<span class="chip info">In progress</span>';
  }

  /* ------------------------------------------------------------ login */
  function initLogin() {
    $('portalTitle').textContent = C.PORTAL_TITLE;
    document.title = C.PORTAL_TITLE;
    $('credit').textContent = C.CREDIT || '';
    if (API.DEMO) $('demoNote').classList.remove('hidden');
    $('loginBtn').onclick = login;
    $('pw').addEventListener('keydown', e => { if (e.key === 'Enter') login(); });
    $('pwBtn').onclick = changePw;
    $('logoutBtn').onclick = () => logout(false);
    try {
      const s = JSON.parse(sessionStorage.getItem(SKEY) || 'null');
      if (s && s.token) { state.token = s.token; state.student = s.student; loadHome(); return; }
    } catch (e) {}
    show('loginView');
  }
  async function login() {
    const userId = $('uid').value.trim(), password = $('pw').value;
    if (!userId) { $('loginMsg').textContent = 'Enter your user ID.'; return; }
    $('loginBtn').disabled = true; $('loginMsg').textContent = 'Checking…';
    const r = await API.call({ action: 'login', userId, password, deviceId: Device.id(), finger: await Device.fingerprint() });
    $('loginBtn').disabled = false;
    if (!r.ok) { $('loginMsg').textContent = r.error || 'Login failed.'; return; }
    state.token = r.token; state.student = r.student;
    sessionStorage.setItem(SKEY, JSON.stringify({ token: r.token, student: r.student }));
    $('loginMsg').textContent = '';
    if (r.mustChange) { show('pwView'); $('pwMsg').textContent = ''; $('np1').focus(); return; }
    loadHome();
  }
  async function changePw() {
    const a = $('np1').value, b = $('np2').value;
    if (a !== b) { $('pwMsg').textContent = 'The two passwords are different.'; return; }
    const r = await api('changePassword', { newPassword: a });
    if (!r.ok) { $('pwMsg').textContent = r.error; return; }
    toast('Password changed.', 'ok'); loadHome();
  }
  function logout(silent) {
    if (state.guard && !silent && !confirm('Leave now? Your work is saved.')) return;
    stopGuard(); clearInterval(state.autosaveTimer); clearInterval(state.timer);
    state.token = null; sessionStorage.removeItem(SKEY);
    $('who').textContent = ''; $('logoutBtn').classList.add('hidden');
    show('loginView');
  }

  /* ------------------------------------------------------------ home */
  async function loadHome(keepTab) {
    $('who').textContent = state.student ? `${state.student.name} (${state.student.userId})` : '';
    $('logoutBtn').classList.remove('hidden');
    const r = await api('home');
    if (!r.ok) { if (!r.relogin) { show('homeView'); $('homeBody').innerHTML = `<div class="card bad">${esc(r.error)}</div>`; } return; }
    state.home = r;
    if (r.title) { $('portalTitle').textContent = C.PORTAL_TITLE; }
    show('homeView');
    const q = new URLSearchParams(location.search).get('item');
    if (q && !state._deepLinked) { state._deepLinked = true; const it = r.items.find(i => i.id === q); if (it) { openItem(it); return; } }
    if (!keepTab) state.tab = state.tab || 'labs';
    renderHome();
    if (runnerState === 'idle') warmRunner();
  }
  function warmRunner() {
    runnerState = 'loading';
    const el = () => $('runtimeStatus');
    runner.onProgress = v => { if (el()) el().textContent = `Preparing the ${LANG === 'python' ? 'Python interpreter' : 'C compiler'} on this computer… ${Math.round(v * 100)}%`; };
    runner.onStatus = s => { if (el()) el().textContent = s === 'ready' ? readyText() : 'Restarting…'; };
    runner.init().then(() => { runnerState = 'ready'; if (el()) el().textContent = readyText(); })
      .catch(e => { runnerState = 'error'; if (el()) { el().textContent = 'Could not start the ' + (LANG === 'python' ? 'Python interpreter' : 'compiler') + ': ' + e.message; el().classList.add('bad'); } });
  }
  function readyText() { return (LANG === 'python' ? 'Python' : 'C compiler') + ' ready on this computer ✓'; }

  function renderHome() {
    const r = state.home;
    const items = r.items || [];
    const has = k => items.some(i => i.kind === k);
    const tabs = [['labs', 'Weekly Labs'], has('assignment') && ['assignment', 'Assignments'], has('test') && ['test', 'Practical Tests'], has('slip') && ['slip', 'Slip Tests'], ['marks', 'My CIE Marks']].filter(Boolean);
    if (!tabs.some(t => t[0] === state.tab)) state.tab = 'labs';
    $('homeTabs').innerHTML = tabs.map(t => `<button class="tab ${state.tab === t[0] ? 'active' : ''}" data-tab="${t[0]}">${t[1]}</button>`).join('');
    $('homeTabs').querySelectorAll('button').forEach(b => b.onclick = () => { state.tab = b.dataset.tab; renderHome(); });
    let html = `<div class="runtime" id="runtimeStatus">${runnerState === 'ready' ? readyText() : 'Preparing…'}</div>`;
    if (state.tab === 'labs') html += renderLabs();
    else if (state.tab === 'marks') html += renderMarks();
    else html += renderKindList(state.tab);
    $('homeBody').innerHTML = html;
    $('homeBody').querySelectorAll('[data-open]').forEach(b => b.onclick = () => { const it = items.find(i => i.id === b.dataset.open); if (it) openItem(it); });
  }
  function renderLabs() {
    const r = state.home, items = r.items || [];
    if (!r.weeks.length) return '<div class="card muted">No week is open yet.</div>';
    const now = Date.now();
    return r.weeks.slice().reverse().map(w => {
      const its = items.filter(i => i.week === w.id && (i.kind === 'lab' || i.kind === 'prelab' || i.kind === 'viva'));
      const pre = its.filter(i => i.kind === 'prelab'), labs = its.filter(i => i.kind === 'lab'), viva = its.filter(i => i.kind === 'viva');
      const preDone = !pre.length || pre.every(i => (prog(i.id) || {}).status === 'SUBMITTED');
      const labsDone = labs.length && labs.every(i => (prog(i.id) || {}).status === 'SUBMITTED');
      const over = w.deadlineMs && now > w.deadlineMs;
      const row = (it, locked, why) => `<div class="itemrow">
          <div><span class="kind">${KIND_LABEL[it.kind]}</span> <b>${esc(it.title)}</b>${it.co ? ` <span class="muted small">${esc(it.co)}</span>` : ''}</div>
          <div class="right">${statusChip(it)} ${locked ? `<span class="muted small">${esc(why)}</span>` : `<button class="btn small" data-open="${esc(it.id)}">Open</button>`}</div></div>`;
      let body = '';
      pre.forEach(i => body += row(i, false));
      labs.forEach(i => body += row(i, w.prelabRequired && !preDone, 'Do the pre-lab quiz first'));
      viva.forEach(i => body += row(i, !labsDone && !over, 'Opens after all programs are submitted'));
      if (!body) body = '<div class="muted">Programs for this week will appear here.</div>';
      return `<div class="card week"><div class="weekhead"><h3>${esc(w.title || 'Week ' + w.id)}</h3>
        <div class="muted small">${w.deadline ? (over ? '<span class="bad">Deadline over: ' : 'Submit by: ') + esc(fmtTime(w.deadlineMs)) + (over ? '</span>' : '') : ''}</div></div>${body}</div>`;
    }).join('');
  }
  function renderKindList(kind) {
    const items = (state.home.items || []).filter(i => i.kind === kind);
    if (!items.length) return '<div class="card muted">Nothing here yet.</div>';
    const rules = state.home.modes[kind] || {};
    const note = kind === 'assignment' || kind === 'test' || kind === 'slip'
      ? `<div class="card note">Rules: ${rules.fullscreen ? 'full screen, ' : ''}${rules.allowSwitch ? 'window switching allowed' : 'no switching windows/tabs (' + (rules.violationLimit || 3) + ' warnings → locked)'}, no copy-paste${rules.deviceLock ? ', use one computer only' : ''}.</div>` : '';
    return note + items.map(it => {
      const p = prog(it.id);
      return `<div class="card itemrow"><div><b>${esc(it.title)}</b> <span class="muted small">${it.week ? esc(it.week) + ' · ' : ''}${it.duration ? it.duration + ' min · ' : ''}${it.openTill ? 'closes ' + esc(fmtTime(it.openTillMs)) : ''}</span></div>
        <div class="right">${statusChip(it)} ${it.closed && !(p && p.status === 'SUBMITTED') ? '<span class="muted small">Closed</span>' : `<button class="btn small" data-open="${esc(it.id)}">${p && p.status === 'SUBMITTED' ? 'View' : 'Open'}</button>`}</div></div>`;
    }).join('');
  }
  function renderMarks() {
    const ca = state.home.ca, sc = state.home.scheme;
    if (!ca) return '<div class="card muted">No marks yet.</div>';
    const wk = Object.keys(ca.weeks || {});
    let rows = wk.map(w => { const x = ca.weeks[w]; const wt = weekById(w); return `<tr><td>${esc(wt ? wt.title : 'Week ' + w)}</td><td>${x.pre}</td><td>${x.exp}</td><td>${x.viva}</td><td>${x.recordEntered ? x.record : '<span class="muted">–</span>'}</td><td>${x.conduct}</td><td><b>${x.total}</b></td></tr>`; }).join('');
    if (!rows) rows = '<tr><td colspan="7" class="muted">No weeks counted yet.</td></tr>';
    return `<div class="card"><h3>Continuous Internal Evaluation</h3>
      <table class="tbl"><thead><tr><th>Week</th><th>Pre-lab (${sc.pre})</th><th>Experiment (${sc.exp})</th><th>Viva (${sc.viva})</th><th>Record (${sc.record})</th><th>Conduct (${sc.conduct})</th><th>Total (${ca.weeklyMax})</th></tr></thead><tbody>${rows}</tbody></table>
      <div class="marksum"><div>Average of all weeks: <b>${ca.weeklyAvg} / ${ca.weeklyMax}</b></div><div>Test-1: <b>${ca.t1}</b> · Test-2: <b>${ca.t2}</b> → average <b>${ca.tAvg} / ${ca.testMax}</b></div>
      <div class="big">CIE (so far): <b>${ca.cie} / ${ca.cieMax}</b></div></div>
      <p class="muted small">Record marks are entered by your teacher. Conduct includes punctuality (submitting before the deadline), regularity and typing your own code.</p></div>`;
  }

  /* ------------------------------------------------------------ open an item */
  async function openItem(it) {
    const rules = state.home.modes[ruleKind(it)] || {};
    const p = prog(it.id);
    const locked = !rules.allowSwitch || rules.fullscreen;
    if (locked && !(p && p.status === 'SUBMITTED')) {
      const ok = await confirmStart(it, rules);
      if (!ok) return;
      if (rules.fullscreen) await enterFullscreen();
    }
    const r = await api('start', { itemId: it.id, deviceId: Device.id(), finger: await Device.fingerprint() });
    if (!r.ok) { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); toast(r.error, 'bad'); return; }
    state.item = it; state.rules = rules; state.readOnly = !!r.readOnly; state.endsAt = r.endsAtMs; state.startResult = r;
    if (QUIZ[it.kind]) openQuiz(it, r); else openProgram(it, r);
    if (locked && !r.readOnly) startGuard(it, rules, r.violations || 0);
    startTimer();
  }
  function ruleKind(it) { return ({ assignment: 'assignment', test: 'test', slip: 'slip' })[it.kind] || 'lab'; }
  function confirmStart(it, rules) {
    return new Promise(resolve => {
      const m = $('modal');
      m.innerHTML = `<div class="modal-card"><h3>${esc(KIND_LABEL[it.kind])}: ${esc(it.title)}</h3>
        <ul>${rules.fullscreen ? '<li>The page will go <b>full screen</b>. Stay in full screen until you submit.</li>' : ''}
        ${!rules.allowSwitch ? `<li>Do <b>not</b> switch to another window or tab. After <b>${rules.violationLimit || 3}</b> warnings your work is submitted and locked.</li>` : ''}
        <li>Copy and paste are disabled — type everything yourself.</li>
        ${rules.deviceLock ? '<li>Use only <b>this computer</b> until you finish.</li>' : ''}
        ${it.duration ? `<li>Time allowed: <b>${it.duration} minutes</b> from when you start. It is submitted automatically when the time is over.</li>` : ''}</ul>
        <div class="row"><button class="btn" id="mStart">Start</button><button class="btn ghost" id="mCancel">Cancel</button></div></div>`;
      m.classList.remove('hidden');
      $('mStart').onclick = () => { m.classList.add('hidden'); resolve(true); };
      $('mCancel').onclick = () => { m.classList.add('hidden'); resolve(false); };
    });
  }
  async function enterFullscreen() { try { if (!document.fullscreenElement) await document.documentElement.requestFullscreen(); } catch (e) {} }

  /* ------------------------------------------------------------ program workspace */
  function defaultFiles(it) {
    const name = LANG === 'python' ? 'main.py' : 'main.c';
    const extra = (it.extra && it.extra.files) || null;      // { 'pkg/__init__.py': '' , ...}
    const f = {}; f[name] = it.starter || '';
    if (extra) Object.keys(extra).forEach(k => f[k] = extra[k]);
    return f;
  }
  function localKey(it) { return 'labportal_code_' + (C.STORAGE_PREFIX || 'x') + '_' + (state.student && state.student.userId) + '_' + it.id; }
  function baseLen(it) { return Object.values(defaultFiles(it)).join('').length; }

  function openProgram(it, r) {
    let files = r.files;
    if (!files) { try { const loc = JSON.parse(localStorage.getItem(localKey(it)) || 'null'); if (loc && loc.files) files = loc.files; } catch (e) {} }
    if (!files || !Object.keys(files).length) files = defaultFiles(it);
    state.files = files; state.active = mainFile(files);
    show('workView');
    const kindNote = it.kind === 'lab' ? `Week ${esc(it.week)}` : KIND_LABEL[it.kind];
    $('workView').innerHTML = `
      <div class="wk-top"><button class="btn ghost small" id="backBtn">← Back</button><div class="wk-title"><span class="kind">${kindNote}</span> ${esc(it.title)}</div>
        <div class="wk-right"><span id="timerBox" class="timer hidden"></span><span id="saveState" class="muted small"></span></div></div>
      <div class="wk-grid">
        <div class="wk-left">
          <div class="card desc">${Grader.md(it.description)}</div>
          <div class="card"><h4>Test cases</h4><div id="testList">${testListHtml(it, null)}</div>
            ${it.rules && (it.rules.require || it.rules.forbid) ? `<div class="muted small rules">${(it.rules.require || []).map(x => 'must use <code>' + esc(x) + '</code>').concat((it.rules.forbid || []).map(x => 'must not use <code>' + esc(x) + '</code>')).join(' · ')}</div>` : ''}
          </div>
        </div>
        <div class="wk-right-col">
          <div class="filetabs" id="fileTabs"></div>
          <div class="edhost" id="edHost"></div>
          <div class="toolbar">
            <button class="btn" id="runBtn">▶ Run</button>
            <button class="btn ghost" id="stopBtn" disabled>■ Stop</button>
            <button class="btn ghost" id="sampleBtn">Run sample tests</button>
            <span class="spacer"></span>
            <button class="btn primary" id="submitBtn">${it.kind === 'lab' ? 'Submit' : 'Final submit'}</button>
          </div>
          <div class="console" id="console"><div class="muted small">Click ▶ Run to run your program. When it asks for input, type in the console and press Enter.</div></div>
          <div id="figs"></div>
        </div>
      </div>`;
    state.editor = new CodeEditor($('edHost'), {
      blockPaste: state.rules.blockPaste !== false,
      onPasteBlocked: (w) => toast(w === 'paste' || w === 'drop' ? 'Paste is not allowed. Type the code yourself.' : 'Copying is disabled in this portal.', 'bad'),
      onChange: () => { state.dirty = true; state.files[state.active] = state.editor.value; $('saveState').textContent = 'Not saved yet'; }
    });
    try { const st = JSON.parse(localStorage.getItem(localKey(it) + '_stats') || 'null'); if (st) Object.assign(state.editor.stats, st); } catch (e) {}
    renderFileTabs();
    state.editor.value = state.files[state.active] || '';
    state.editor.setReadOnly(state.readOnly);
    $('backBtn').onclick = back;
    $('runBtn').onclick = runInteractive;
    $('stopBtn').onclick = () => { runner.stop(); state.run = null; $('stopBtn').disabled = true; $('runBtn').disabled = false; appendConsole('\n— stopped —', 'bad'); };
    $('sampleBtn').onclick = () => runSamples(it);
    $('submitBtn').onclick = () => submitProgram(it, false);
    if (state.readOnly) { $('submitBtn').disabled = true; $('submitBtn').textContent = 'Submitted'; }
    const pr = prog(it.id);
    const lastResult = (pr && pr.result) || r.result;
    if (lastResult && lastResult.total) $('testList').innerHTML = testListHtml(it, lastResult);
    clearInterval(state.autosaveTimer);
    if (!state.readOnly) state.autosaveTimer = setInterval(() => save(false), ((C.AUTOSAVE_SECONDS || 30) + Math.random() * 10) * 1000);
    state.editor.focus();
  }
  function renderFileTabs() {
    const names = Object.keys(state.files).sort((a, b) => (a === mainFile(state.files) ? -1 : b === mainFile(state.files) ? 1 : a.localeCompare(b)));
    const canAdd = LANG === 'python' && !state.readOnly && (state.item.extra && state.item.extra.allowFiles !== false);
    const given = defaultFiles(state.item);
    $('fileTabs').innerHTML = names.map(n => `<button class="ftab ${n === state.active ? 'active' : ''}" data-f="${esc(n)}">${esc(n)}${given[n] === undefined && canAdd ? ' <span class="x" data-del="' + esc(n) + '">×</span>' : ''}</button>`).join('')
      + (canAdd ? '<button class="ftab add" id="addFile" title="Add a file (module, package, data file)">+ file</button>' : '');
    $('fileTabs').querySelectorAll('[data-f]').forEach(b => b.onclick = (e) => {
      if (e.target.dataset.del) { if (confirm('Delete ' + e.target.dataset.del + '?')) { delete state.files[e.target.dataset.del]; if (state.active === e.target.dataset.del) state.active = mainFile(state.files); state.editor.value = state.files[state.active]; state.dirty = true; renderFileTabs(); } return; }
      state.files[state.active] = state.editor.value; state.active = b.dataset.f; state.editor.value = state.files[state.active] || ''; renderFileTabs(); state.editor.focus();
    });
    if ($('addFile')) $('addFile').onclick = () => {
      const n = (prompt('File name (use folders for packages), e.g.  utils.py   mypkg/__init__.py   data.txt') || '').trim().replace(/^\/+/, '');
      if (!n) return;
      if (!/^[A-Za-z0-9_.\/-]+$/.test(n) || n.includes('..')) { toast('Use only letters, digits, _ . / - in file names.', 'bad'); return; }
      if (state.files[n] !== undefined) { toast('That file already exists.', 'bad'); return; }
      state.files[state.active] = state.editor.value; state.files[n] = ''; state.active = n; state.editor.value = ''; state.dirty = true; renderFileTabs(); state.editor.focus();
    };
  }
  function testListHtml(it, result) {
    const det = {}; ((result && result.details) || []).forEach(d => det[d.id] = d);
    let html = '';
    if (result && result.compileErrors) html += `<div class="bad small"><b>${LANG === 'python' ? 'Syntax error' : 'Compilation error'}</b><pre class="err">${esc(result.compileErrors.join('\n'))}</pre>${LANG === 'c' ? '<div class="muted small">If the error is in a line after your code, check that your function names and parameters are exactly as given.</div>' : ''}</div>`;
    html += (it.tests || []).map((t, i) => {
      const d = det[t.id];
      const icon = !d ? '<span class="ti">○</span>' : d.ok ? '<span class="ti ok">✔</span>' : d.status === 'timeout' ? '<span class="ti bad">⏱</span>' : '<span class="ti bad">✘</span>';
      let body = '';
      if (t.visible) {
        body += t.type === 'io' ? `<div class="small">Input:</div><pre class="io">${esc(t.stdin || '(none)')}</pre><div class="small">Expected in your output: <code>${esc(t.expect || '')}</code></div>`
          : `${t.code ? `<div class="small">Test code:</div><pre class="io">${esc(t.code.replace(/^\s{4,8}/gm, ''))}</pre>` : ''}${t.stdin ? `<div class="small">Input:</div><pre class="io">${esc(t.stdin)}</pre>` : ''}<div class="small">Expected output:</div><pre class="io">${esc(t.expect || '')}</pre>`;
        if (d && !d.ok && d.got !== undefined) body += `<div class="small">Your output:</div><pre class="io bad">${esc(d.got || '(nothing)')}</pre>`;
      } else body += '<div class="muted small">Hidden test</div>';
      if (d && d.message) body += `<pre class="err small">${esc(d.message)}</pre>`;
      if (d && d.status === 'timeout') body += '<div class="bad small">Time limit exceeded (infinite loop?)</div>';
      return `<details class="test" ${t.visible ? 'open' : ''}><summary>${icon} Test ${i + 1}: ${esc(t.name || '')} ${t.visible ? '<span class="chip">sample</span>' : ''}</summary>${body}</details>`;
    }).join('');
    if (result && result.ruleViolations && result.ruleViolations.length) html += `<div class="bad small">Rule not followed: ${esc(result.ruleViolations.join(', '))} (score halved)</div>`;
    if (result && result.total) html += `<div class="score">Passed ${result.passed} of ${result.total}</div>`;
    return html || '<div class="muted">No test cases.</div>';
  }

  /* interactive console */
  async function runInteractive() {
    if (!state.editor) return;
    state.files[state.active] = state.editor.value;
    state.run = { files: JSON.parse(JSON.stringify(state.files)), inputs: [] };
    $('console').innerHTML = `<div class="muted small">${LANG === 'python' ? 'Running' : 'Compiling and running'} on this computer…</div>`;
    $('figs').innerHTML = '';
    await stepRun();
  }
  async function stepRun() {
    const run = state.run; if (!run || run.busy) return;
    run.busy = true; $('runBtn').disabled = true; $('stopBtn').disabled = false;
    let r; try { r = await runner.runInteractive(run.files, run.inputs); } catch (e) { r = { status: 'error', log: [], errors: [], runtimeError: e.message }; }
    run.busy = false;
    if (state.run !== run) return;
    renderRun(r);
  }
  function renderRun(r) {
    const el = $('console');
    const errs = (r.errors || []).filter(l => !/^Error: process exited/.test(l));
    if (r.status === 'compile' || errs.length) {
      el.innerHTML = `<div class="bad"><b>Compilation errors</b></div><pre class="err">${esc(errs.join('\n'))}</pre>`; finishRun(); return;
    }
    let body = '';
    (r.log || []).forEach(x => { if (x.out !== undefined) body += esc(x.out); else if (x.err !== undefined) body += `<span class="bad">${esc(x.err)}</span>`; else body += `<span class="tin">${esc(x.in)}</span>`; });
    let tail = '';
    if (r.status === 'need') tail = '<input class="termin" id="termIn" autocomplete="off" spellcheck="false">';
    else if (r.status === 'timeout') tail = '\n<span class="bad">— stopped: time limit (infinite loop, or waiting too long) —</span>';
    else if (r.status === 'error' && r.runtimeError) tail = `\n<span class="bad">— runtime error: ${esc(r.runtimeError)} —</span>`;
    else tail = `\n<span class="muted">— program finished${r.exitCode ? ' (exit code ' + r.exitCode + ')' : ''} —</span>`;
    el.innerHTML = `<pre class="term">${body}${tail}</pre>`;
    if (r.figures && r.figures.length) $('figs').innerHTML = r.figures.map(b => `<img class="fig" src="data:image/png;base64,${b}">`).join('');
    el.scrollTop = el.scrollHeight;
    if (r.status === 'need') {
      const inp = $('termIn'); inp.focus();
      inp.addEventListener('paste', e => { e.preventDefault(); toast('Type the input.', 'bad'); });
      inp.addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); state.run.inputs.push(inp.value + '\n'); inp.disabled = true; stepRun(); }
      });
    } else finishRun();
  }
  function finishRun() { $('runBtn').disabled = false; $('stopBtn').disabled = true; }
  function appendConsole(text, cls) { const el = $('console'); const s = document.createElement('span'); if (cls) s.className = cls; s.textContent = text; (el.querySelector('pre') || el).appendChild(s); }

  async function runSamples(it) {
    state.files[state.active] = state.editor.value;
    $('sampleBtn').disabled = true; $('testList').innerHTML = '<div class="muted">Running sample tests on this computer…</div>';
    const r = await Grader.runTests(it, state.files, runner, { onlyVisible: true });
    $('sampleBtn').disabled = false;
    $('testList').innerHTML = testListHtml(it, Object.assign({}, r, { total: 0 }));
  }

  function statsNow() {
    const s = state.editor ? state.editor.stats : { keys: 0, typed: 0, pastes: 0 };
    return { keys: s.keys, typed: s.typed, pastes: s.pastes, base: state.item ? baseLen(state.item) : 0, codeLen: Object.values(state.files || {}).join('').length };
  }
  function saveLocal() {
    if (!state.item || !state.files) return;
    try { localStorage.setItem(localKey(state.item), JSON.stringify({ t: Date.now(), files: state.files })); localStorage.setItem(localKey(state.item) + '_stats', JSON.stringify(state.editor ? state.editor.stats : {})); } catch (e) {}
  }
  async function save(manual) {
    if (!state.item || !state.files || state.readOnly || QUIZ[state.item.kind]) return;
    state.files[state.active] = state.editor.value;
    saveLocal();
    if (!state.dirty && !manual) return;
    const r = await api('save', { itemId: state.item.id, files: state.files, stats: statsNow() });
    if (r.ok) { state.dirty = false; $('saveState').textContent = 'Saved ' + new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }); }
    else { $('saveState').textContent = 'Not saved: ' + (r.error || ''); if (r.locked) lockedNow(); }
    return r;
  }

  async function submitProgram(it, auto) {
    if (!state.editor) return;
    state.files[state.active] = state.editor.value;
    if (!auto) {
      if (!Grader.attempted(state.files, it.starter)) { toast('Write your program first.', 'bad'); return; }
      const final = it.kind !== 'lab';
      if (!confirm(final ? 'Final submit? You cannot change the code after this.' : 'Run all test cases and submit? (You can improve and submit again before the deadline.)')) return;
    }
    $('submitBtn').disabled = true; $('submitBtn').textContent = 'Evaluating…';
    $('testList').innerHTML = '<div class="muted">Running all test cases on this computer…</div>';
    let result;
    try { result = await Grader.runTests(it, state.files, runner); }
    catch (e) { result = { passed: 0, total: (it.tests || []).length, details: [], compileErrors: ['Evaluation failed: ' + e.message] }; }
    $('testList').innerHTML = testListHtml(it, result);
    const slim = { passed: result.passed, total: result.total, compileErrors: result.compileErrors, ruleViolations: result.ruleViolations, at: result.at,
      details: result.details.map(d => ({ id: d.id, ok: d.ok, status: d.status, visible: d.visible, message: d.message ? String(d.message).slice(0, 300) : undefined })) };
    const r = await api('submit', { itemId: it.id, files: state.files, stats: statsNow(), result: slim, auto: !!auto });
    $('submitBtn').textContent = it.kind === 'lab' ? 'Submit' : 'Final submit';
    if (!r.ok) { $('submitBtn').disabled = false; toast('Not submitted: ' + r.error, 'bad'); return; }
    state.dirty = false; saveLocal();
    $('saveState').textContent = 'Submitted ' + new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
    state.home.progress[it.id] = Object.assign(state.home.progress[it.id] || {}, { status: 'SUBMITTED', passed: result.passed, total: result.total, score: r.score, max: r.max, late: r.late, result: slim });
    toast(`Submitted: ${result.passed}/${result.total} test cases passed${r.late ? ' (after the deadline)' : ''}.`, result.passed === result.total ? 'ok' : '');
    if (it.kind !== 'lab') { state.readOnly = true; state.editor.setReadOnly(true); $('submitBtn').textContent = 'Submitted'; stopGuard(); clearInterval(state.timer); clearInterval(state.autosaveTimer); if ($('timerBox')) $('timerBox').classList.add('hidden'); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); }
    else $('submitBtn').disabled = false;
  }

  /* ------------------------------------------------------------ quizzes */
  function openQuiz(it, r) {
    show('workView');
    const answers = r.answers || {};
    const done = r.readOnly || r.status === 'SUBMITTED';
    const res = (prog(it.id) || {}).result || r.result;
    $('workView').innerHTML = `<div class="wk-top"><button class="btn ghost small" id="backBtn">← Back</button><div class="wk-title"><span class="kind">${KIND_LABEL[it.kind]}</span> ${esc(it.title)}</div><div class="wk-right"><span id="timerBox" class="timer hidden"></span></div></div>
      <div class="quiz">${it.description ? `<div class="card desc">${Grader.md(it.description)}</div>` : ''}
      ${(it.questions || []).map((q, i) => `<div class="card q"><div class="qtext"><b>${i + 1}.</b> ${Grader.md(q.q)}</div>${q.code ? `<pre class="mdcode">${esc(q.code)}</pre>` : ''}
        ${q.type === 'order' ? orderHtml(q, i, answers[i], done) : q.options.map((o, j) => `<label class="opt"><input type="radio" name="q${i}" value="${j}" ${String(answers[i]) === String(j) ? 'checked' : ''} ${done ? 'disabled' : ''}> ${esc(o)}</label>`).join('')}
        ${done && res && res.detail ? resultLine(res.detail[i]) : ''}</div>`).join('')}
      ${done ? `<div class="card score">Submitted${(prog(it.id) || {}).total ? ': ' + prog(it.id).passed + ' / ' + prog(it.id).total + ' marks' : ''}</div>` : '<button class="btn primary" id="quizSubmit">Submit answers</button>'}</div>`;
    $('backBtn').onclick = back;
    if (!done) { $('quizSubmit').onclick = () => submitQuiz(it, false); wireOrder(); }
  }
  function resultLine(v) {
    v = Number(v) || 0;
    if (v >= 1) return '<div class="ok small">✔ correct</div>';
    if (v > 0) return `<div class="warn small">◐ ${Math.round(v * 100)}% of the steps in the right place</div>`;
    return '<div class="bad small">✘ wrong</div>';
  }
  /* "Arrange in order" question: boxes the student drags (or moves with ↑ ↓) into the right sequence */
  function orderHtml(q, i, saved, done) {
    let seq = Array.isArray(saved) && saved.length === q.options.length ? saved : q.options.map((_, k) => k);
    return `<div class="order" data-q="${i}">${seq.map((k, pos) => `<div class="obox" draggable="${done ? 'false' : 'true'}" data-k="${k}">
      <span class="onum">${pos + 1}</span><span class="otext">${esc(q.options[k])}</span>
      ${done ? '' : '<span class="omove"><button type="button" class="btn small ghost oup" title="Move up">↑</button><button type="button" class="btn small ghost odown" title="Move down">↓</button></span>'}</div>`).join('')}</div>
      ${done ? '' : '<div class="muted small">Drag the boxes (or use ↑ ↓) to put the steps in the correct order.</div>'}`;
  }
  function renumber(list) { list.querySelectorAll('.obox').forEach((b, k) => b.querySelector('.onum').textContent = k + 1); }
  function wireOrder() {
    let dragged = null;
    document.querySelectorAll('.order').forEach(list => {
      list.querySelectorAll('.obox').forEach(box => {
        box.querySelector('.oup').onclick = () => { const p = box.previousElementSibling; if (p) list.insertBefore(box, p); renumber(list); };
        box.querySelector('.odown').onclick = () => { const n = box.nextElementSibling; if (n) list.insertBefore(n, box); renumber(list); };
        box.addEventListener('dragstart', e => { dragged = box; box.classList.add('dragging'); try { e.dataTransfer.setData('text/x-order', '1'); } catch (x) {} });
        box.addEventListener('dragend', () => { if (dragged) dragged.classList.remove('dragging'); dragged = null; renumber(list); });
        box.addEventListener('dragover', e => {
          if (!dragged || dragged.parentNode !== list || dragged === box) return;
          e.preventDefault();
          const r = box.getBoundingClientRect();
          list.insertBefore(dragged, e.clientY < r.top + r.height / 2 ? box : box.nextSibling);
        });
        box.addEventListener('drop', e => e.preventDefault());
      });
    });
  }
  function quizAnswers(it) {
    const a = {};
    (it.questions || []).forEach((q, i) => {
      if (q.type === 'order') { const l = document.querySelector(`.order[data-q="${i}"]`); if (l) a[i] = [...l.querySelectorAll('.obox')].map(b => +b.dataset.k); return; }
      const c = document.querySelector(`input[name="q${i}"]:checked`); if (c) a[i] = +c.value;
    });
    return a;
  }
  async function submitQuiz(it, auto) {
    const a = quizAnswers(it);
    if (!auto) {
      const missing = (it.questions || []).length - Object.keys(a).length;
      if (!confirm(missing ? `${missing} question(s) not answered. Submit anyway?` : 'Submit your answers? You cannot change them later.')) return;
    }
    const r = await api('quizSubmit', { itemId: it.id, answers: a, auto: !!auto });
    if (!r.ok) { toast(r.error, 'bad'); return; }
    state.home.progress[it.id] = { status: 'SUBMITTED', passed: r.correct, total: r.total, score: r.score, max: r.max, result: { detail: r.detail } };
    stopGuard(); clearInterval(state.timer); if ($('timerBox')) $('timerBox').classList.add('hidden');
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    toast(`Submitted: ${r.correct} / ${r.total} marks.`, 'ok');
    openQuiz(it, { answers: a, readOnly: true, status: 'SUBMITTED' });
  }

  /* ------------------------------------------------------------ leaving */
  async function back() {
    if (state.guard && !confirm('Leave this page? Your code is saved, but you are still being monitored until you submit.')) return;
    if (state.item && !QUIZ[state.item.kind]) await save(true);
    stopGuard(); clearInterval(state.autosaveTimer); clearInterval(state.timer);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    if (state.run) { state.run = null; }
    state.item = null; state.editor = null;
    loadHome(true);
  }
  window.addEventListener('beforeunload', (e) => {
    if (state.item && state.files && !state.readOnly && !QUIZ[state.item.kind]) {
      if (state.editor) state.files[state.active] = state.editor.value;
      saveLocal();
      API.beacon({ action: 'save', token: state.token, itemId: state.item.id, files: state.files, stats: statsNow() });
    }
    if (state.guard) { e.preventDefault(); e.returnValue = ''; }
  });

  /* ------------------------------------------------------------ locked mode (assignments / tests / slip tests) */
  function startGuard(it, rules, violations) {
    stopGuard();
    const g = { it, rules, violations, last: 0, warn: false };
    state.guard = g;
    const hit = (why) => {
      const now = Date.now(); if (now - g.last < 2500 || state.guard !== g) return; g.last = now;
      if (rules.allowSwitch && why !== 'fullscreen') return;
      violation(why);
    };
    g.onVis = () => { if (document.hidden) hit('switched tab/window'); };
    g.onBlur = () => setTimeout(() => { if (!document.hasFocus()) hit('left the window'); }, 300);
    g.onFs = () => { if (rules.fullscreen && !document.fullscreenElement) { hit('fullscreen'); showFsOverlay(); } };
    g.onKey = (e) => { if (e.key === 'F12' || ((e.ctrlKey || e.metaKey) && e.shiftKey && /^[ijc]$/i.test(e.key)) || ((e.ctrlKey || e.metaKey) && /^u$/i.test(e.key))) e.preventDefault(); };
    document.addEventListener('visibilitychange', g.onVis);
    window.addEventListener('blur', g.onBlur);
    document.addEventListener('fullscreenchange', g.onFs);
    document.addEventListener('keydown', g.onKey, true);
    $('guardBadge').classList.remove('hidden');
    $('guardBadge').textContent = `Monitored · warnings ${violations}/${rules.violationLimit || '∞'}`;
  }
  function stopGuard() {
    const g = state.guard; if (!g) return;
    document.removeEventListener('visibilitychange', g.onVis);
    window.removeEventListener('blur', g.onBlur);
    document.removeEventListener('fullscreenchange', g.onFs);
    document.removeEventListener('keydown', g.onKey, true);
    state.guard = null; $('guardBadge').classList.add('hidden'); $('fsOverlay').classList.add('hidden');
  }
  async function violation(why) {
    const g = state.guard; if (!g) return;
    const r = await api('event', { itemId: g.it.id, type: 'violation', detail: why });
    if (!r.ok) return;
    g.violations = r.violations || g.violations + 1;
    $('guardBadge').textContent = `Monitored · warnings ${g.violations}/${r.limit || '∞'}`;
    if (r.locked) { await lockedNow(); return; }
    toast(`Warning ${g.violations}/${r.limit}: you ${why === 'fullscreen' ? 'left full screen' : why}. At ${r.limit} your work is submitted and locked.`, 'bad');
  }
  async function lockedNow() {
    const it = state.item; if (!it) return;
    toast('Locked: too many warnings. Your work is being submitted.', 'bad');
    if (QUIZ[it.kind]) await submitQuiz(it, true); else await submitProgram(it, true);
    stopGuard();
    if (state.editor) state.editor.setReadOnly(true);
    state.readOnly = true;
  }
  function showFsOverlay() {
    if (!state.guard || state.readOnly) return;
    const o = $('fsOverlay'); o.classList.remove('hidden');
    $('fsBack').onclick = async () => { await enterFullscreen(); o.classList.add('hidden'); };
  }

  /* ------------------------------------------------------------ timer */
  function startTimer() {
    clearInterval(state.timer);
    const box = $('timerBox'); if (!box) return;
    if (!state.endsAt || state.readOnly) { box.classList.add('hidden'); return; }
    box.classList.remove('hidden');
    const tick = () => {
      const left = state.endsAt - Date.now();
      if (left <= 0) {
        clearInterval(state.timer); box.textContent = 'Time over';
        const it = state.item; if (!it || state.readOnly) return;
        toast('Time is over — submitting.', 'bad');
        if (QUIZ[it.kind]) submitQuiz(it, true); else submitProgram(it, true);
        return;
      }
      const m = Math.floor(left / 60000), s = Math.floor(left % 60000 / 1000);
      box.textContent = `⏱ ${m}:${String(s).padStart(2, '0')}`; box.classList.toggle('bad', left < 120000);
    };
    tick(); state.timer = setInterval(tick, 1000);
  }

  /* block copy / right-click on the whole page (problem text cannot be copied either) */
  blockPageCopy(() => !!state.token);
  document.addEventListener('DOMContentLoaded', initLogin);
})();
