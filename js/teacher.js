/* ============================================================================
 *  LAB PORTAL — teacher page
 * ============================================================================ */
(function () {
  const C = window.CONFIG, LANG = C.LANGUAGE || 'c';
  const $ = id => document.getElementById(id);
  const esc = Grader.esc;
  const TKEY = 'labportal_teacher_' + (C.STORAGE_PREFIX || 'x');
  const KINDS = ['lab', 'prelab', 'viva', 'assignment', 'test', 'slip'];
  const KIND_LABEL = { lab: 'Lab program', prelab: 'Pre-lab quiz', viva: 'Viva quiz', assignment: 'Assignment', test: 'Practical test (T1/T2)', slip: 'Slip test (MCQ)' };
  const QUIZ = { prelab: 1, viva: 1, slip: 1 };
  const S = { key: null, data: null, tab: 'items', report: null, selItem: null, selWeek: null, runner: null };

  function toast(msg, kind) {
    const t = document.createElement('div'); t.className = 'toast ' + (kind || ''); t.textContent = msg;
    $('toasts').appendChild(t); setTimeout(() => t.classList.add('show'), 10);
    setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 400); }, 4000);
  }
  async function api(action, data) { const r = await API.call(Object.assign({ action, key: S.key }, data || {})); if (!r.ok) toast(r.error || 'Failed', 'bad'); return r; }
  function fmt(iso) { if (!iso) return ''; const d = new Date(iso); return isNaN(d) ? String(iso) : d.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }); }
  function json(v, d) { try { return typeof v === 'string' ? (v ? JSON.parse(v) : d) : (v || d); } catch (e) { return d; } }
  function num(v) { const n = parseFloat(v); return isNaN(n) ? 0 : n; }
  function kindOf(it) { return String(it.Kind || 'lab').toLowerCase(); }
  function runner() {
    if (!S.runner) { S.runner = new Runner(); S.runner.onProgress = v => setRt(`Preparing ${LANG === 'python' ? 'Python' : 'the C compiler'}… ${Math.round(v * 100)}%`); }
    return S.runner.init().then(() => { setRt((LANG === 'python' ? 'Python' : 'C compiler') + ' ready ✓'); return S.runner; });
  }
  function setRt(t) { const e = $('rt'); if (e) e.textContent = t; }
  function sortItems(a, b) { return String(a.Week).localeCompare(String(b.Week), undefined, { numeric: true }) || num(a.Order) - num(b.Order) || String(a.Key).localeCompare(String(b.Key)); }
  function modal(html) { const m = $('modal'); m.innerHTML = `<div class="modal-card wide">${html}</div>`; m.classList.remove('hidden'); m.onclick = e => { if (e.target === m) m.classList.add('hidden'); }; return m; }
  function closeModal() { $('modal').classList.add('hidden'); }

  /* files written as  "### FILE: name"  blocks; the first block (or text without a header) is the main file */
  const MAIN = LANG === 'python' ? 'main.py' : 'main.c';
  function parseFiles(text) {
    const out = {}; const parts = String(text || '').split(/^### FILE:\s*(.+)$/m);
    if (parts[0].trim() || parts.length === 1) out[MAIN] = parts[0].replace(/^\n+/, '');
    for (let i = 1; i < parts.length; i += 2) out[parts[i].trim()] = (parts[i + 1] || '').replace(/^\n/, '');
    return out;
  }
  function filesText(files) {
    files = files || {}; const names = Object.keys(files);
    if (names.length === 1 && names[0] === MAIN) return files[MAIN];
    return names.sort((a, b) => a === MAIN ? -1 : b === MAIN ? 1 : a.localeCompare(b)).map(n => `### FILE: ${n}\n${files[n]}`).join('\n');
  }

  /* ------------------------------------------------------------ login */
  async function init() {
    $('portalTitle').textContent = C.PORTAL_TITLE + ' — Teacher';
    document.title = C.PORTAL_TITLE + ' — Teacher';
    $('credit').textContent = C.CREDIT || '';
    if (API.DEMO) $('demoNote').classList.remove('hidden');
    $('tLoginBtn').onclick = login;
    $('tkey').addEventListener('keydown', e => { if (e.key === 'Enter') login(); });
    $('tLogout').onclick = () => { sessionStorage.removeItem(TKEY); location.reload(); };
    const k = sessionStorage.getItem(TKEY);
    if (k) { S.key = k; const r = await API.call({ action: 'tLogin', key: k }); if (r.ok) return start(); }
  }
  async function login() {
    S.key = $('tkey').value;
    const r = await API.call({ action: 'tLogin', key: S.key });
    if (!r.ok) { $('tMsg').textContent = r.error; return; }
    sessionStorage.setItem(TKEY, S.key); start();
  }
  async function start() {
    $('tLoginView').classList.add('hidden'); $('tMain').classList.remove('hidden'); $('tLogout').classList.remove('hidden');
    $('tTabs').querySelectorAll('button').forEach(b => b.onclick = () => { S.tab = b.dataset.tab; render(); });
    await reload();
  }
  async function reload() {
    const r = await api('tData');
    if (!r.ok) return;
    S.data = r; render();
  }
  function render() {
    $('tTabs').querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.tab === S.tab));
    const f = { items: renderItems, subs: renderSubs, report: renderReport, students: renderStudents, settings: renderSettings, events: renderEvents }[S.tab];
    f();
  }

  /* ============================================================ WEEKS & ITEMS */
  function renderItems() {
    const d = S.data;
    const weeks = d.weeks.slice().sort((a, b) => String(a.Key).localeCompare(String(b.Key), undefined, { numeric: true }));
    const items = d.items.slice().sort(sortItems);
    let html = `<div class="card"><div class="row" style="justify-content:space-between"><h3>Weeks</h3><button class="btn small" id="addWeek">+ Add week</button></div>
      <p class="muted small">Students see only weeks with <b>Open = Y</b>. Deadline format: <code>2026-12-10 16:00</code>. <b>Count</b>: AUTO → included in the CIE average once the week is open or its deadline has passed; Y = always; N = never. To stop submissions after the lab, set <b>Allow late = N</b> (keep the week open so students can still see it). <b>Pre-lab required</b> → programs unlock after the pre-lab quiz.</p>
      <div class="tgrid"><table><thead><tr><th>Week</th><th class="l">Title</th><th>Lab date</th><th>Deadline</th><th>Open</th><th>Count</th><th>Pre-lab required</th><th>Allow late</th><th></th></tr></thead><tbody>
      ${weeks.map(w => `<tr data-w="${esc(w.Key)}"><td><b>${esc(w.Key)}</b></td><td class="l"><input class="wf" data-f="Title" value="${esc(w.Title)}" style="width:260px"></td>
        <td><input class="wf" data-f="LabDate" value="${esc(w.LabDate)}" style="width:110px"></td><td><input class="wf" data-f="Deadline" value="${esc(w.Deadline)}" style="width:140px"></td>
        ${['Open', 'Count', 'PrelabRequired', 'AllowLate'].map(f => { const opts = f === 'Count' ? ['AUTO', 'Y', 'N'] : ['Y', 'N']; const cur = String(w[f] || (f === 'Count' ? 'AUTO' : f === 'AllowLate' ? 'Y' : 'N')).toUpperCase();
          return `<td><select class="wf" data-f="${f}">${opts.map(o => `<option ${cur === o || (o.length === 1 && cur.startsWith(o) && cur !== 'AUTO') ? 'selected' : ''}>${o}</option>`).join('')}</select></td>`; }).join('')}
        <td class="row"><button class="btn small" data-savew="${esc(w.Key)}">Save</button><button class="btn small ghost" data-addto="${esc(w.Key)}" title="Add a program to this week">+ Program</button></td></tr>`).join('')}
      </tbody></table></div></div>`;
    html += `<div class="card"><div class="row" style="justify-content:space-between"><h3>Programs, quizzes, assignments, tests</h3>
      <div class="row"><select id="kindFilter"><option value="">All kinds</option>${KINDS.map(k => `<option value="${k}" ${S.kindFilter === k ? 'selected' : ''}>${KIND_LABEL[k]}</option>`).join('')}</select>
      <button class="btn small" id="addItem">+ Add item</button></div></div>
      <div class="tgrid"><table><thead><tr><th>ID</th><th>Kind</th><th>Week</th><th>Order</th><th class="l">Title</th><th>Tests / Qs</th><th>Marks</th><th>Open from</th><th>Open till</th><th>Group</th><th>Visible</th><th></th></tr></thead><tbody>
      ${items.filter(i => !S.kindFilter || kindOf(i) === S.kindFilter).map(i => { const t = json(i.Tests, {}); const n = QUIZ[kindOf(i)] ? (t.questions || []).length + ' Qs' : (t.tests || []).length + ' tests';
        const ready = QUIZ[kindOf(i)] || (t.tests || []).every(x => x.hash || x.tokens);
        return `<tr><td>${esc(i.Key)}</td><td>${esc(kindOf(i))}</td><td>${esc(i.Week)}</td><td>${esc(i.Order)}</td><td class="l">${esc(i.Title)}</td><td class="${ready ? '' : 'cell-bad'}">${n}${ready ? '' : ' ⚠'}</td><td>${esc(i.Marks)}</td><td>${esc(i.OpenFrom)}</td><td>${esc(i.OpenTill)}</td><td>${esc(i.Group)}</td><td>${esc(i.Visible || 'Y')}</td>
        <td class="row"><button class="btn small" data-edit="${esc(i.Key)}">Edit</button>${kindOf(i) === 'slip' || kindOf(i) === 'assignment' || kindOf(i) === 'test' ? `<button class="btn small ghost" data-qr="${esc(i.Key)}">QR</button>` : ''}</td></tr>`; }).join('')}
      </tbody></table></div><p class="muted small">⚠ = expected outputs not generated yet (open the item and click <b>Generate expected outputs</b>).</p></div>`;
    $('tBody').innerHTML = html;
    $('addWeek').onclick = () => { const id = prompt('Week ID (e.g. 11)'); if (!id) return; api('tSaveWeek', { week: { Key: id.trim(), Title: 'Week ' + id.trim(), Open: 'N', Count: 'AUTO', PrelabRequired: 'N', AllowLate: 'Y' } }).then(r => r.ok && reload()); };
    $('tBody').querySelectorAll('[data-savew]').forEach(b => b.onclick = async () => {
      const tr = b.closest('tr'), w = { Key: tr.dataset.w };
      tr.querySelectorAll('.wf').forEach(x => w[x.dataset.f] = x.value);
      const r = await api('tSaveWeek', { week: w }); if (r.ok) { toast('Week saved', 'ok'); reload(); }
    });
    $('kindFilter').onchange = e => { S.kindFilter = e.target.value; renderItems(); };
    $('addItem').onclick = () => editItem(null);
    $('tBody').querySelectorAll('[data-addto]').forEach(b => b.onclick = () => editItem(null, { Week: b.dataset.addto, Kind: 'lab' }));
    $('tBody').querySelectorAll('[data-edit]').forEach(b => b.onclick = () => editItem(S.data.items.find(i => i.Key === b.dataset.edit)));
    $('tBody').querySelectorAll('[data-qr]').forEach(b => b.onclick = () => showQR(b.dataset.qr));
  }

  function showQR(id) {
    const url = new URL('index.html', location.href); url.searchParams.set('item', id);
    const q = qrcode(0, 'M'); q.addData(url.href); q.make();
    const it = S.data.items.find(i => i.Key === id) || {};
    modal(`<h3>${esc(it.Title || id)}</h3><p class="muted small">Students scan this, log in, and the item opens directly.</p>
      <div class="qr">${q.createSvgTag({ cellSize: 8, margin: 2 })}</div><p><code>${esc(url.href)}</code></p>
      <div class="row"><button class="btn" onclick="window.print()">Print</button><button class="btn ghost" id="mClose">Close</button></div>`);
    $('mClose').onclick = closeModal;
  }

  /* ---------- quiz text format ----------
     1. Question text
     a) option
     *b) correct option
     c) option                                         (blank line between questions; ``` code ``` allowed in the question) */
  function quizToText(qs) {
    return (qs || []).map((q, i) => `${i + 1}. ${q.q}${q.code ? '\n```\n' + q.code + '\n```' : ''}\n` + q.options.map((o, j) => `${j === q.ans ? '*' : ''}${'abcdefgh'[j]}) ${o}`).join('\n')).join('\n\n');
  }
  function textToQuiz(text) {
    const blocks = String(text || '').replace(/\r/g, '').split(/\n\s*\n(?=\s*\d+[.)]\s)/);
    const out = [];
    blocks.forEach(b => {
      b = b.trim(); if (!b) return;
      let code = ''; b = b.replace(/```[a-z]*\n([\s\S]*?)```/i, (m, c) => { code = c.replace(/\n$/, ''); return ''; });
      const lines = b.split('\n').map(l => l.trimEnd()).filter(l => l.trim());
      const qLines = [], opts = []; let ans = -1;
      lines.forEach(l => {
        const m = /^\s*(\*?)\s*([a-h])[).]\s+(.*)$/i.exec(l);
        if (m && (opts.length || qLines.length)) { if (m[1]) ans = opts.length; opts.push(m[3].trim()); }
        else if (!opts.length) qLines.push(l.replace(/^\s*\d+[.)]\s*/, ''));
      });
      if (qLines.length && opts.length) out.push({ q: qLines.join('\n'), options: opts, ans, code });
    });
    return out;
  }

  /* Suggested ID and order for a new item, e.g. week 3 lab -> PY3A, PY3B ...; pre-lab -> PY3-PRE; viva -> PY3-VIVA;
     assignment -> ASG1; practical test -> T1-1; slip test -> SLIP1 */
  const PREFIX = C.ITEM_PREFIX || (LANG === 'python' ? 'PY' : 'DS');
  function suggestId(kind, week) {
    const have = new Set(S.data.items.map(i => String(i.Key).toUpperCase()));
    const free = (c) => !have.has(c.toUpperCase());
    week = String(week || '').trim();
    if (kind === 'lab') { if (!week) return ''; for (const L of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') { const c = PREFIX + week + L; if (free(c)) return c; } return ''; }
    if (kind === 'prelab' || kind === 'viva') { if (!week) return ''; const base = PREFIX + week + (kind === 'prelab' ? '-PRE' : '-VIVA'); if (free(base)) return base; for (let n = 2; n < 50; n++) if (free(base + n)) return base + n; return ''; }
    const base = kind === 'assignment' ? 'ASG' : kind === 'slip' ? 'SLIP' : ((week || 'T1').toUpperCase() + '-');
    for (let n = 1; n < 500; n++) if (free(base + n)) return base + n;
    return '';
  }
  function suggestOrder(kind, week) {
    if (kind === 'prelab') return '0';
    if (kind === 'viva') return '99';
    const same = S.data.items.filter(i => kindOf(i) === kind && String(i.Week) === String(week).trim());
    return String(same.reduce((m, i) => Math.max(m, num(i.Order)), 0) + 1);
  }
  function editItem(item, preset) {
    const isNew = !item;
    item = item || Object.assign({ Key: '', Kind: 'lab', Week: '', Order: '1', Title: '', Description: '', Starter: '', Tests: '{"tests":[]}', Reference: '{}', Marks: '10', Visible: 'Y' }, preset || {});
    const kind = kindOf(item), tests = json(item.Tests, {}), ref = json(item.Reference, {}), extra = json(item.Extra, {});
    const starterFiles = Object.assign({ [MAIN]: item.Starter || '' }, extra.files || {});
    const refFiles = typeof ref.solution === 'string' ? { [MAIN]: ref.solution } : (ref.solution || { [MAIN]: '' });
    const quiz = QUIZ[kind];
    const tRows = (tests.tests || []).map(t => Object.assign({}, t, { expectText: t.type === 'io' ? (ref.expectText && ref.expectText[t.id]) || '' : '', refOutput: (ref.outputs && ref.outputs[t.id]) || t.expect || '' }));
    S.edit = { item, isNew, tests: tRows };
    $('tBody').innerHTML = `<div class="card"><div class="row" style="justify-content:space-between"><h3>${isNew ? 'New item' : 'Edit ' + esc(item.Key)}</h3><div class="row"><span class="muted small" id="rt"></span><button class="btn ghost small" id="eBack">← Back to list</button></div></div>
      <div class="formgrid">
        <label>Kind<select id="eKind">${KINDS.map(k => `<option value="${k}" ${k === kind ? 'selected' : ''}>${KIND_LABEL[k]}</option>`).join('')}</select></label>
        <label>Week (1, 2 … or T1 / T2 for tests)<input id="eWeek" list="weekList" value="${esc(item.Week)}"><datalist id="weekList">${S.data.weeks.map(w => `<option value="${esc(w.Key)}">`).join('')}<option value="T1"><option value="T2"></datalist></label>
        <label>Item ID ${isNew ? '<span class="muted small">(filled in for you)</span>' : ''}<input id="eKey" value="${esc(item.Key)}" ${isNew ? '' : 'readonly'}></label>
        <label>Marks<input id="eMarks" value="${esc(item.Marks)}"></label>
        <label>CO<input id="eCO" value="${esc(item.CO)}"></label>
      </div>
      <details id="eMore" ${(item.OpenFrom || item.OpenTill || num(item.Duration) || item.Group || String(item.Visible).toUpperCase() === 'N' || ['assignment', 'test', 'slip'].includes(kind)) ? 'open' : ''}>
        <summary class="small" style="cursor:pointer;color:var(--brand)">More options (order, open time, duration, group, visible)</summary>
        <div class="formgrid">
        <label>Order (position in the week)<input id="eOrder" value="${esc(item.Order)}"></label>
        <label>Open from (optional)<input id="eFrom" value="${esc(item.OpenFrom)}" placeholder="2026-12-10 09:00"></label>
        <label>Open till (optional)<input id="eTill" value="${esc(item.OpenTill)}" placeholder="2026-12-10 12:00"></label>
        <label>Duration in minutes (0 = none)<input id="eDur" value="${esc(item.Duration)}"></label>
        <label>Group (same group = one item per student)<input id="eGroup" value="${esc(item.Group)}"></label>
        <label>Visible<select id="eVis"><option ${String(item.Visible || 'Y').toUpperCase() !== 'N' ? 'selected' : ''}>Y</option><option ${String(item.Visible).toUpperCase() === 'N' ? 'selected' : ''}>N</option></select></label>
        </div>
      </details>
      <label>Title<input id="eTitle" value="${esc(item.Title)}"></label>
      <label>Description shown to students (supports \`code\`, **bold**, - lists, \`\`\` code blocks \`\`\`)<textarea id="eDesc" class="code" style="min-height:140px">${esc(item.Description)}</textarea></label>
      <div id="quizPart" class="${quiz ? '' : 'hidden'}">
        <label>Questions — format: <code>1. question</code>, then options <code>a) …</code>; put <b>*</b> before the correct option. Blank line between questions.
        <textarea id="eQuiz" class="code" style="min-height:260px">${esc(quizToText(tests.questions))}</textarea></label>
      </div>
      <div id="progPart" class="${quiz ? 'hidden' : ''}">
        <label>Starter code given to students ${LANG === 'python' ? '(extra starter files: add <code>### FILE: pkg/__init__.py</code> blocks)' : ''}<textarea id="eStarter" class="code">${esc(filesText(starterFiles))}</textarea></label>
        <label>Reference solution (never shown to students; used to make the expected outputs)<textarea id="eRef" class="code">${esc(filesText(refFiles))}</textarea></label>
        <div class="formgrid"><label>Must use (comma separated, optional)<input id="eReq" value="${esc((tests.rules && tests.rules.require || []).join(', '))}"></label>
        <label>Must not use (comma separated, optional)<input id="eForbid" value="${esc((tests.rules && tests.rules.forbid || []).join(', '))}"></label></div>
        <h4>Test cases</h4>
        <p class="muted small"><b>func</b>: ${LANG === 'c' ? 'C statements that call the student\'s functions and printf the results (they become one case of a test main(); the student\'s own main() is not used)' : 'Python code that calls the student\'s functions/classes and prints the results (the student\'s top-level code is not run)'}. Output must match exactly.<br>
        <b>io</b>: the student's whole program runs with the given input. The expected words/numbers must appear in order (prompts are ignored). Leave "Expected" empty to use the numbers printed by the reference solution.</p>
        <div id="eTests"></div>
        <div class="row"><button class="btn small ghost" id="addTest">+ Add test</button></div>
      </div>
      <div class="row" style="margin-top:12px"><button class="btn primary" id="eSave">${quiz ? 'Save' : 'Generate expected outputs & Save'}</button>
      ${quiz ? '' : '<button class="btn ghost" id="eTry">Run reference only</button>'}
      ${isNew ? '' : '<button class="btn danger" id="eDel">Delete item</button>'}<span id="eMsg" class="small"></span></div>
      <pre id="eOut" class="err hidden"></pre></div>`;
    renderTests();
    $('eBack').onclick = () => renderItems();
    /* new items: ID and order are filled in automatically from the kind and week (you can still type your own ID) */
    let keyTyped = !isNew, orderTyped = !isNew;
    const autoFill = () => {
      const k = $('eKind').value;
      if (k === 'test' && !$('eWeek').value.trim()) $('eWeek').value = 'T1';
      if (!keyTyped) $('eKey').value = suggestId(k, $('eWeek').value);
      if (!orderTyped) $('eOrder').value = suggestOrder(k, $('eWeek').value);
      if (isNew && QUIZ[k] && $('eMarks').value === '10') $('eMarks').value = '5';
      if (isNew && !QUIZ[k] && $('eMarks').value === '5') $('eMarks').value = '10';
      if (['assignment', 'test', 'slip'].includes(k)) $('eMore').open = true;
    };
    $('eKey').addEventListener('input', () => { keyTyped = $('eKey').value.trim() !== ''; });
    $('eOrder').addEventListener('input', () => { orderTyped = true; });
    $('eWeek').addEventListener('input', autoFill);
    if (isNew) autoFill();
    $('eKind').onchange = () => { autoFill(); const q = QUIZ[$('eKind').value]; $('quizPart').classList.toggle('hidden', !q); $('progPart').classList.toggle('hidden', !!q); $('eSave').textContent = q ? 'Save' : 'Generate expected outputs & Save'; };
    $('addTest').onclick = () => { collectTests(); const n = S.edit.tests.length + 1; S.edit.tests.push({ id: 't' + n + '_' + Math.random().toString(36).slice(2, 5), name: 'Test ' + n, type: 'func', visible: n === 1, points: 1, code: '', stdin: '' }); renderTests(); };
    $('eSave').onclick = saveItem;
    if ($('eTry')) $('eTry').onclick = tryRef;
    if ($('eDel')) $('eDel').onclick = async () => { if (!confirm('Delete ' + item.Key + '? Student progress rows stay in the sheet.')) return; const r = await api('tDeleteItem', { itemId: item.Key }); if (r.ok) { toast('Deleted', 'ok'); await reload(); S.tab = 'items'; render(); } };
  }
  function renderTests() {
    $('eTests').innerHTML = S.edit.tests.map((t, i) => `<div class="testrow" data-i="${i}">
      <div class="row"><b>#${i + 1}</b><input class="tf" data-f="name" value="${esc(t.name)}" style="width:240px">
      <select class="tf" data-f="type"><option ${t.type !== 'io' ? 'selected' : ''}>func</option><option ${t.type === 'io' ? 'selected' : ''}>io</option></select>
      <label class="row" style="margin:0"><input type="checkbox" class="tf" data-f="visible" ${t.visible ? 'checked' : ''}> sample (visible to students)</label>
      points <input class="tf minput" data-f="points" value="${esc(t.points || 1)}"><span class="spacer"></span><button class="btn small ghost" data-del="${i}">Remove</button></div>
      <div class="formgrid" style="grid-template-columns:2fr 1fr 1fr">
        <label>${t.type === 'io' ? 'Test code (not used for io)' : 'Test code'}<textarea class="tf" data-f="code">${esc(t.code)}</textarea></label>
        <label>Input (stdin)<textarea class="tf" data-f="stdin">${esc(t.stdin)}</textarea></label>
        <label>${t.type === 'io' ? 'Expected words/numbers (optional)' : 'Expected (generated)'}<textarea class="tf" data-f="${t.type === 'io' ? 'expectText' : 'refOutput'}" ${t.type === 'io' ? `placeholder="${esc('auto: ' + (t.autoTokens || (t.tokens ? Grader.decTokens(t.tokens).join(' ') : '(numbers printed by the reference)')))}"` : 'readonly'}>${esc(t.type === 'io' ? t.expectText || '' : t.refOutput || '')}</textarea></label>
      </div></div>`).join('') || '<div class="muted">No test cases yet.</div>';
    $('eTests').querySelectorAll('[data-del]').forEach(b => b.onclick = () => { collectTests(); S.edit.tests.splice(+b.dataset.del, 1); renderTests(); });
    $('eTests').querySelectorAll('select.tf').forEach(s => s.onchange = () => { collectTests(); renderTests(); });
  }
  function collectTests() {
    $('eTests').querySelectorAll('.testrow').forEach(row => {
      const t = S.edit.tests[+row.dataset.i];
      row.querySelectorAll('.tf').forEach(x => { const f = x.dataset.f; t[f] = x.type === 'checkbox' ? x.checked : x.value; });
      t.points = num(t.points) || 1;
    });
  }
  function gather() {
    const kind = $('eKind').value;
    const o = { Key: $('eKey').value.trim(), Kind: kind, Week: $('eWeek').value.trim(), Order: $('eOrder').value.trim(), Marks: $('eMarks').value.trim(), CO: $('eCO').value.trim(),
      OpenFrom: $('eFrom').value.trim(), OpenTill: $('eTill').value.trim(), Duration: $('eDur').value.trim(), Group: $('eGroup').value.trim(), Visible: $('eVis').value, Title: $('eTitle').value, Description: $('eDesc').value };
    return o;
  }
  function itemForGrader(o, tests, rules) { return { id: o.Key, tests, rules }; }
  async function tryRef() {
    collectTests();
    const o = gather(); const refFiles = parseFiles($('eRef').value);
    $('eMsg').textContent = 'Running the reference solution…'; $('eOut').classList.add('hidden');
    const rn = await runner();
    const res = await Grader.makeExpected(itemForGrader(o, S.edit.tests, {}), refFiles, rn);
    if (res.error) { $('eMsg').textContent = ''; $('eOut').textContent = res.error; $('eOut').classList.remove('hidden'); return null; }
    res.tests.forEach((t, i) => { S.edit.tests[i].refOutput = t.refOutput; if (t.type === 'io' && !S.edit.tests[i].expectText) S.edit.tests[i].autoTokens = t.expect; });
    renderTests();
    $('eMsg').textContent = 'Reference solution ran on all tests ✓';
    return res;
  }
  async function saveItem() {
    const o = gather();
    if (!o.Key) { toast('Item ID is required', 'bad'); return; }
    if (S.edit.isNew && S.data.items.some(i => i.Key === o.Key)) { toast('That item ID already exists', 'bad'); return; }
    if (QUIZ[o.Kind]) {
      const qs = textToQuiz($('eQuiz').value);
      const bad = qs.findIndex(q => q.ans < 0);
      if (!qs.length) { toast('No questions found — check the format.', 'bad'); return; }
      if (bad >= 0) { toast(`Question ${bad + 1}: mark the correct option with *`, 'bad'); return; }
      o.Tests = JSON.stringify({ questions: qs }); o.Reference = '';
      if (!o.Marks) o.Marks = String(qs.length);
    } else {
      collectTests();
      if (!S.edit.tests.length) { toast('Add at least one test case.', 'bad'); return; }
      const res = await tryRef(); if (!res) return;
      const starter = parseFiles($('eStarter').value), refFiles = parseFiles($('eRef').value);
      const rules = {}; const rq = $('eReq').value.split(',').map(x => x.trim()).filter(Boolean), fb = $('eForbid').value.split(',').map(x => x.trim()).filter(Boolean);
      if (rq.length) rules.require = rq; if (fb.length) rules.forbid = fb;
      const outputs = {}, expectText = {};
      const tests = res.tests.map(t => {
        outputs[t.id] = t.refOutput; if (t.type === 'io' && t.expectText) expectText[t.id] = t.expectText;
        const x = { id: t.id, name: t.name, type: t.type || 'func', code: t.code || '', stdin: t.stdin || '', visible: !!t.visible, points: num(t.points) || 1 };
        if (x.type === 'io') { x.tokens = t.tokens; if (x.visible) x.expect = t.expect; } else { x.hash = t.hash; if (x.visible) x.expect = t.expect; }
        return x;
      });
      o.Starter = starter[MAIN] || '';
      const ex = json(S.edit.item.Extra, {}); const others = {}; Object.keys(starter).forEach(k => { if (k !== MAIN) others[k] = starter[k]; });
      if (Object.keys(others).length) ex.files = others; else delete ex.files;
      o.Extra = JSON.stringify(ex);
      o.Tests = JSON.stringify({ tests, rules });
      o.Reference = JSON.stringify({ solution: Object.keys(refFiles).length === 1 ? refFiles[MAIN] : refFiles, outputs, expectText });
    }
    const r = await api('tSaveItem', { item: o });
    if (r.ok) { toast('Saved ' + o.Key, 'ok'); await reload(); S.tab = 'items'; const it = S.data.items.find(i => i.Key === o.Key); if (it) editItem(it); }
  }

  /* ============================================================ SUBMISSIONS */
  function renderSubs() {
    const d = S.data;
    const weeks = Array.from(new Set(d.items.map(i => String(i.Week)).filter(Boolean))).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    S.selWeek = S.selWeek || weeks[0] || '';
    const its = d.items.filter(i => String(i.Week) === S.selWeek).sort(sortItems);
    const studs = d.students.slice().sort((a, b) => String(a.Roll || a.Key).localeCompare(String(b.Roll || b.Key), undefined, { numeric: true }));
    const P = {}; d.progress.forEach(p => P[p.UserId + '|' + p.ItemId] = p);
    let html = `<div class="card"><div class="row"><b>Week / slot:</b><select id="wSel">${weeks.map(w => `<option ${w === S.selWeek ? 'selected' : ''}>${esc(w)}</option>`).join('')}</select>
      <button class="btn small ghost" id="refresh">Refresh</button><span class="spacer"></span><span class="muted small" id="rt"></span></div>
      <p class="muted small">Green = all tests passed · yellow = some passed · blue = in progress · red = locked/failed. Click a cell to see the code and actions. Pastes = blocked paste attempts; typed = typed ÷ written characters.</p>
      <div class="tgrid"><table><thead><tr><th class="l">Roll</th><th class="l">Name</th>${its.map(i => `<th title="${esc(i.Title)}">${esc(i.Key)}<br><span class="muted small">${esc(kindOf(i))}</span><br><button class="btn small ghost" data-regrade="${esc(i.Key)}" ${QUIZ[kindOf(i)] ? 'disabled' : ''}>re-evaluate</button></th>`).join('')}</tr></thead><tbody>
      ${studs.map(s => `<tr><td class="l">${esc(s.Roll || s.Key)}</td><td class="l">${esc(s.Name)}</td>${its.map(i => {
        const p = P[s.Key + '|' + i.Key];
        if (!p) return '<td class="muted">–</td>';
        const sub = p.Status === 'SUBMITTED', full = num(p.Total) > 0 && num(p.Passed) === num(p.Total);
        const cls = p.Locked === 'Y' && !sub ? 'cell-bad' : !sub ? 'cell-prog' : full ? 'cell-ok' : num(p.Passed) > 0 ? 'cell-part' : 'cell-bad';
        const ratio = num(p.CodeLen) - num(p.Base) > 20 ? (num(p.Typed) / (num(p.CodeLen) - num(p.Base))).toFixed(2) : '';
        return `<td class="${cls}" style="cursor:pointer" data-cell="${esc(s.Key)}|${esc(i.Key)}">${sub ? `${esc(p.Passed)}/${esc(p.Total)}` : (p.Locked === 'Y' ? 'locked' : 'started')}${p.Late === 'Y' ? ' <span class="bad">L</span>' : ''}${num(p.Pastes) ? ` <span class="bad" title="paste attempts">P${esc(p.Pastes)}</span>` : ''}${num(p.Violations) ? ` <span class="warn" title="window switches">W${esc(p.Violations)}</span>` : ''}${ratio && ratio < 0.6 ? ` <span class="bad" title="typed ratio">t${ratio}</span>` : ''}</td>`;
      }).join('')}</tr>`).join('')}</tbody></table></div></div>`;
    $('tBody').innerHTML = html;
    $('wSel').onchange = e => { S.selWeek = e.target.value; renderSubs(); };
    $('refresh').onclick = reload;
    $('tBody').querySelectorAll('[data-cell]').forEach(td => td.onclick = () => { const [u, i] = td.dataset.cell.split('|'); viewSub(u, i); });
    $('tBody').querySelectorAll('[data-regrade]').forEach(b => b.onclick = () => regrade(b.dataset.regrade));
  }
  async function viewSub(uid, itemId) {
    const r = await api('tProgressFull', { userId: uid }); if (!r.ok) return;
    const p = r.rows.find(x => x.ItemId === itemId); if (!p) return;
    const it = S.data.items.find(i => i.Key === itemId) || {}, st = S.data.students.find(s => s.Key === uid) || {};
    const quiz = QUIZ[kindOf(it)];
    const res = p.Result || {};
    const code = quiz ? JSON.stringify(p.Files) : filesText(p.Files || {});
    modal(`<h3>${esc(st.Name || uid)} · ${esc(it.Title || itemId)}</h3>
      <div class="small">Status <b>${esc(p.Status)}</b> · ${esc(p.Passed)}/${esc(p.Total)} · score ${esc(p.Score)}/${esc(p.Max)} ${p.Late === 'Y' ? '· <span class="bad">late</span>' : ''}<br>
      Started ${esc(fmt(p.StartedAt))} · submitted ${esc(fmt(p.SubmittedAt))} · last saved ${esc(fmt(p.LastSaved))}<br>
      Paste attempts ${esc(p.Pastes || 0)} · window warnings ${esc(p.Violations || 0)} · keys ${esc(p.Keys || 0)} · typed ${esc(p.Typed || 0)} chars / code ${esc(p.CodeLen || 0)} (starter ${esc(p.Base || 0)}) · locked ${esc(p.Locked || 'N')}</div>
      ${res.compileErrors ? `<pre class="err">${esc(res.compileErrors.join('\n'))}</pre>` : ''}
      ${res.details ? `<div class="small">${res.details.map((d, k) => `${d.ok ? '✔' : '✘'} T${k + 1}${d.status && d.status !== 'pass' && d.status !== 'fail' ? ' (' + esc(d.status) + ')' : ''}`).join(' · ')}</div>` : ''}
      ${res.ruleViolations && res.ruleViolations.length ? `<div class="bad small">Rules: ${esc(res.ruleViolations.join(', '))}</div>` : ''}
      <pre class="mdcode" style="max-height:45vh">${esc(code || '(empty)')}</pre>
      <div class="row"><button class="btn small" data-a="unlock">Unlock</button><button class="btn small" data-a="reopen">Reopen (allow resubmit)</button><button class="btn small" data-a="resetDevice">Reset computer lock</button>
      <button class="btn small danger" data-a="delete">Delete attempt</button><span class="spacer"></span><button class="btn small ghost" id="mClose">Close</button></div>`);
    $('mClose').onclick = closeModal;
    $('modal').querySelectorAll('[data-a]').forEach(b => b.onclick = async () => {
      if (b.dataset.a === 'delete' && !confirm('Delete this attempt completely?')) return;
      const r2 = await api('tStudentAction', { userId: uid, itemId, op: b.dataset.a });
      if (r2.ok) { toast('Done', 'ok'); closeModal(); reload(); }
    });
  }
  async function regrade(itemId) {
    const it = S.data.items.find(i => i.Key === itemId); if (!it) return;
    const inc = confirm('Re-evaluate ' + itemId + ' for all students in this browser?\n\nOK = submitted attempts only\nCancel = stop');
    if (!inc) return;
    const r = await api('tProgressFull', { itemId }); if (!r.ok) return;
    const rows = r.rows.filter(p => p.Status === 'SUBMITTED' && p.Files);
    const item = { id: it.Key, tests: json(it.Tests, {}).tests || [], rules: json(it.Tests, {}).rules || {} };
    const rn = await runner();
    const updates = [];
    for (let k = 0; k < rows.length; k++) {
      setRt(`Re-evaluating ${k + 1}/${rows.length}…`);
      const p = rows[k];
      const res = await Grader.runTests(item, p.Files, rn);
      updates.push({ userId: p.UserId, itemId, passed: res.passed, total: res.total, result: { passed: res.passed, total: res.total, compileErrors: res.compileErrors, ruleViolations: res.ruleViolations, at: res.at, regraded: true, details: res.details.map(d => ({ id: d.id, ok: d.ok, status: d.status, visible: d.visible })) } });
      if (updates.length >= 15) { await api('tSaveRegrade', { updates: updates.splice(0) }); }
    }
    if (updates.length) await api('tSaveRegrade', { updates });
    setRt(`Re-evaluated ${rows.length} submissions ✓`); toast('Re-evaluation finished', 'ok'); reload();
  }

  /* ============================================================ CIE REPORT */
  async function renderReport() {
    $('tBody').innerHTML = '<div class="card muted">Computing CIE marks…</div>';
    const r = await api('tReport'); if (!r.ok) return;
    S.report = r;
    const sc = r.scheme;
    const wMax = sc.pre + sc.exp + sc.viva + sc.record + sc.conduct;
    const editW = S.editWeek || '';
    let html = `<div class="card"><div class="row"><h3 style="margin:0">CIE report</h3><span class="spacer"></span>
      <label class="row" style="margin:0">Enter / override marks for week <select id="editW"><option value="">—</option>${r.weeks.map(w => `<option ${w.id === editW ? 'selected' : ''} value="${esc(w.id)}">${esc(w.title || w.id)}</option>`).concat(['T1', 'T2'].map(t => `<option ${t === editW ? 'selected' : ''}>${t}</option>`)).join('')}</select></label>
      <button class="btn small" id="csv">Download CSV</button></div>
      <p class="muted small">Weekly CIE (${wMax}) = Pre-lab ${sc.pre} + Experiment ${sc.exp} + Viva ${sc.viva} + Record ${sc.record} + Conduct ${sc.conduct}; averaged over all counted weeks. Tests: average of T1, T2 (${sc.test}). Auto marks can be overridden — leave a box empty to use the automatic mark.</p>`;
    if (editW) html += reportEditTable(r, editW); else html += reportTable(r);
    html += '</div>';
    $('tBody').innerHTML = html;
    $('editW').onchange = e => { S.editWeek = e.target.value; renderReport(); };
    $('csv').onclick = () => downloadCSV(r);
    if (editW) $('saveMarks').onclick = saveMarks;
  }
  function reportTable(r) {
    return `<div class="tgrid"><table><thead><tr><th class="l">Roll</th><th class="l">Name</th>${r.weeks.map(w => `<th>${esc(w.title || 'W' + w.id)}</th>`).join('')}<th>Weekly avg</th><th>T1</th><th>T2</th><th>Test avg</th><th>CIE</th></tr></thead><tbody>
      ${r.students.slice().sort((a, b) => String(a.roll || a.userId).localeCompare(String(b.roll || b.userId), undefined, { numeric: true })).map(s => `<tr><td class="l">${esc(s.roll || s.userId)}</td><td class="l">${esc(s.name)}</td>
        ${r.weeks.map(w => { const x = s.weeks[w.id] || {}; return `<td title="pre ${x.pre} · exp ${x.exp} · viva ${x.viva} · record ${x.recordEntered ? x.record : '–'} · conduct ${x.conduct} (pastes ${x.integrity ? x.integrity.pastes : 0}, typed ${x.integrity ? x.integrity.typedRatio : '-'})" class="${x.recordEntered ? '' : 'cell-part'}">${x.total !== undefined ? x.total : ''}</td>`; }).join('')}
        <td><b>${s.weeklyAvg}</b></td><td>${s.t1}</td><td>${s.t2}</td><td>${s.tAvg}</td><td><b>${s.cie}</b> / ${s.cieMax}</td></tr>`).join('')}</tbody></table></div>
      <p class="muted small">Yellow = record marks not entered yet. Hover a week cell for the breakdown.</p>`;
  }
  function reportEditTable(r, w) {
    const M = {}; S.data.marks.forEach(m => M[m.UserId + '|' + m.Week] = m);
    const isT = w === 'T1' || w === 'T2';
    const cols = isT ? [['Exp', 'Test marks (override)']] : [['Record', 'Record'], ['Pre', 'Pre-lab'], ['Exp', 'Experiment'], ['Viva', 'Viva'], ['Conduct', 'Conduct']];
    return `<div class="tgrid"><table><thead><tr><th class="l">Roll</th><th class="l">Name</th>${cols.map(c => `<th>${c[1]}</th>`).join('')}<th class="l">Remarks</th></tr></thead><tbody>
      ${r.students.slice().sort((a, b) => String(a.roll || a.userId).localeCompare(String(b.roll || b.userId), undefined, { numeric: true })).map(s => {
        const m = M[s.userId + '|' + w] || {}, x = s.weeks[w] || {}, auto = x.auto || {};
        return `<tr data-u="${esc(s.userId)}"><td class="l">${esc(s.roll || s.userId)}</td><td class="l">${esc(s.name)}</td>${cols.map(c => {
          const ph = isT ? (w === 'T1' ? s.t1 : s.t2) : c[0] === 'Record' ? '' : auto[c[0].toLowerCase()];
          return `<td><input class="minput mk" data-f="${c[0]}" value="${esc(m[c[0]] || '')}" placeholder="${ph === null || ph === undefined ? '' : ph}"></td>`; }).join('')}
          <td class="l"><input class="mk" data-f="Remarks" value="${esc(m.Remarks || '')}" style="width:200px"></td></tr>`;
      }).join('')}</tbody></table></div><div class="row" style="margin-top:8px"><button class="btn primary" id="saveMarks">Save marks for ${esc(w)}</button><span class="muted small">Grey numbers = automatic marks. Type a number only to override.</span></div>`;
  }
  async function saveMarks() {
    const w = S.editWeek, rows = [];
    const M = {}; S.data.marks.forEach(m => M[m.UserId + '|' + m.Week] = m);
    $('tBody').querySelectorAll('tr[data-u]').forEach(tr => {
      const u = tr.dataset.u, m = M[u + '|' + w] || {};
      tr.querySelectorAll('.mk').forEach(i => { if (String(i.value) !== String(m[i.dataset.f] || '')) rows.push({ userId: u, week: w, field: i.dataset.f, value: i.value }); });
    });
    if (!rows.length) { toast('Nothing changed'); return; }
    const r = await api('tSetMarks', { rows });
    if (r.ok) { toast(`Saved ${rows.length} mark(s)`, 'ok'); await reload(); S.tab = 'report'; render(); }
  }
  function downloadCSV(r) {
    const head = ['Roll', 'UserId', 'Name'];
    r.weeks.forEach(w => ['Pre', 'Exp', 'Viva', 'Record', 'Conduct', 'Total'].forEach(f => head.push(`${w.title || 'W' + w.id} ${f}`)));
    head.push('Weekly avg', 'T1', 'T2', 'Test avg', 'CIE');
    const lines = [head];
    r.students.forEach(s => {
      const row = [s.roll, s.userId, s.name];
      r.weeks.forEach(w => { const x = s.weeks[w.id] || {}; row.push(x.pre, x.exp, x.viva, x.recordEntered ? x.record : '', x.conduct, x.total); });
      row.push(s.weeklyAvg, s.t1, s.t2, s.tAvg, s.cie); lines.push(row);
    });
    const csv = lines.map(l => l.map(v => { v = v === undefined || v === null ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(',')).join('\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' })); a.download = (C.STORAGE_PREFIX || 'lab') + '-CIE.csv'; a.click();
  }

  /* ============================================================ STUDENTS */
  function renderStudents() {
    const d = S.data;
    $('tBody').innerHTML = `<div class="card"><h3>Students (${d.students.length})</h3>
      <p class="muted small">You can also type/paste students directly into the <b>Students</b> sheet: Key = user ID (roll no.), Password = initial password (leave empty → user ID), Name, Roll, Seq (serial number used to allot grouped questions), Batch, Email.</p>
      <details><summary class="btn small ghost">+ Add students (paste)</summary>
      <p class="small">One per line: <code>userId, name, roll, seq, batch, email</code> (only userId and name needed). Initial password = user ID.</p>
      <textarea id="stuPaste" class="code" style="min-height:120px"></textarea><button class="btn small" id="stuAdd">Add / update</button></details>
      <div class="tgrid"><table><thead><tr><th class="l">User ID</th><th class="l">Name</th><th>Roll</th><th>Seq</th><th>Batch</th><th>Password changed</th><th></th></tr></thead><tbody>
      ${d.students.slice().sort((a, b) => String(a.Roll || a.Key).localeCompare(String(b.Roll || b.Key), undefined, { numeric: true })).map(s => `<tr><td class="l">${esc(s.Key)}</td><td class="l">${esc(s.Name)}</td><td>${esc(s.Roll)}</td><td>${esc(s.Seq)}</td><td>${esc(s.Batch)}</td><td>${s.PasswordChanged ? 'yes' : 'no'}</td>
        <td><button class="btn small ghost" data-reset="${esc(s.Key)}">Reset password</button></td></tr>`).join('')}</tbody></table></div></div>`;
    $('stuAdd').onclick = async () => {
      const list = $('stuPaste').value.split('\n').map(l => l.split(/\t|,/).map(x => x.trim())).filter(a => a[0]).map(a => ({ userId: a[0], name: a[1] || '', roll: a[2] || a[0], seq: a[3] || '', batch: a[4] || '', email: a[5] || '' }));
      if (!list.length) return;
      const r = await api('tAddStudents', { students: list }); if (r.ok) { toast(`${r.count} student(s) saved`, 'ok'); reload(); }
    };
    $('tBody').querySelectorAll('[data-reset]').forEach(b => b.onclick = async () => { if (!confirm('Reset the password of ' + b.dataset.reset + ' to the user ID?')) return; const r = await api('tStudentAction', { userId: b.dataset.reset, op: 'resetPassword' }); if (r.ok) toast(r.message, 'ok'); });
  }

  /* ============================================================ SETTINGS */
  function renderSettings() {
    const s = S.data.settings;
    $('tBody').innerHTML = `<div class="card"><h3>Settings</h3>
      <p class="muted small">Rules per mode (JSON): <code>allowSwitch</code> window switching allowed, <code>fullscreen</code>, <code>deviceLock</code> one computer per student, <code>violationLimit</code> warnings before lock, <code>blockPaste</code>.</p>
      <div class="tgrid"><table><tbody>${Object.keys(s).sort().map(k => `<tr><td class="l"><b>${esc(k)}</b><div class="muted small">${esc((Core.DEFAULT_SETTINGS[k] || [])[1] || '')}</div></td>
        <td class="l"><input class="sv" data-k="${esc(k)}" value="${esc(k === 'TEACHER_KEY' ? '' : s[k])}" placeholder="${k === 'TEACHER_KEY' ? 'type a new key to change it' : ''}" style="width:560px"></td><td><button class="btn small" data-save="${esc(k)}">Save</button></td></tr>`).join('')}</tbody></table></div></div>`;
    $('tBody').querySelectorAll('[data-save]').forEach(b => b.onclick = async () => {
      const k = b.dataset.save, v = $('tBody').querySelector(`.sv[data-k="${k}"]`).value;
      if (k === 'TEACHER_KEY' && v.length < 6) { toast('Use at least 6 characters', 'bad'); return; }
      if (/^MODE_|CA_SCHEME/.test(k)) { try { JSON.parse(v); } catch (e) { toast('Not valid JSON', 'bad'); return; } }
      const r = await api('tSaveSetting', { name: k, value: v });
      if (r.ok) { toast('Saved', 'ok'); if (k === 'TEACHER_KEY') { S.key = v; sessionStorage.setItem(TKEY, v); } reload(); }
    });
  }

  /* ============================================================ EVENTS */
  async function renderEvents() {
    const r = await api('tEvents', {}); if (!r.ok) return;
    $('tBody').innerHTML = `<div class="card"><h3>Recent events (last 500)</h3><div class="tgrid"><table><thead><tr><th>Time</th><th>User</th><th>Item</th><th>Type</th><th class="l">Detail</th></tr></thead><tbody>
      ${r.rows.slice().reverse().map(e => `<tr class="${/violation/.test(e.Type) ? 'cell-part' : ''}"><td>${esc(fmt(e.Time))}</td><td>${esc(e.UserId)}</td><td>${esc(e.ItemId)}</td><td>${esc(e.Type)}</td><td class="l">${esc(e.Detail)}</td></tr>`).join('')}</tbody></table></div></div>`;
  }

  document.addEventListener('DOMContentLoaded', init);
})();
