/* Talks to the Google Apps Script backend (storage only — all compiling/running happens in the browser).
 * If CONFIG.APPS_SCRIPT_URL is empty the portal runs in DEMO mode: the same backend logic (core.js)
 * runs inside this browser with localStorage as the database. */
(function () {
  const URL_ = ((window.CONFIG && CONFIG.APPS_SCRIPT_URL) || '').trim();
  const DEMO = !URL_;

  /* ------------------------------------------------------------ remote */
  async function post(payload, attempts) {
    attempts = attempts || 3;
    let lastErr;
    for (let i = 0; i < attempts; i++) {
      try {
        const r = await fetch(URL_, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(payload), redirect: 'follow' });
        const txt = await r.text();
        let j; try { j = JSON.parse(txt); } catch (e) { throw new Error(/<html/i.test(txt) ? 'The Apps Script did not answer with data (check the deployment access: "Anyone").' : 'Bad reply from server'); }
        return j;
      } catch (e) {
        lastErr = e;
        if (i < attempts - 1) await new Promise(res => setTimeout(res, 700 * Math.pow(2, i) + Math.random() * 1200));
      }
    }
    return { ok: false, offline: true, error: 'Network problem: ' + ((lastErr && lastErr.message) || 'no response') };
  }
  function beacon(payload) {
    if (DEMO) { call(payload); return true; }
    const body = JSON.stringify(payload);
    try { if (navigator.sendBeacon && navigator.sendBeacon(URL_, new Blob([body], { type: 'text/plain;charset=utf-8' }))) return true; } catch (e) {}
    try { fetch(URL_, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body, keepalive: true }); return true; } catch (e) { return false; }
  }

  /* ------------------------------------------------------------ demo db */
  const DBKEY = 'labportal_demo_' + ((window.CONFIG && CONFIG.STORAGE_PREFIX) || 'x');
  function loadDb() {
    let d = null; try { d = JSON.parse(localStorage.getItem(DBKEY) || 'null'); } catch (e) {}
    if (!d) {
      d = {}; Object.keys(Core.TABLES).forEach(t => d[t] = []);
      const S = window.SEED || {};
      Object.keys(Core.DEFAULT_SETTINGS).forEach(k => d.Settings.push({ Key: k, Value: Core.DEFAULT_SETTINGS[k][0], Notes: '' }));
      if (S.settings) Object.keys(S.settings).forEach(k => { const r = d.Settings.find(x => x.Key === k); if (r) r.Value = S.settings[k]; else d.Settings.push({ Key: k, Value: S.settings[k] }); });
      (S.weeks || []).forEach(w => d.Weeks.push(Object.assign({}, w)));
      (S.items || []).forEach(it => { const o = {}; Object.keys(it).forEach(k => o[k] = typeof it[k] === 'object' ? JSON.stringify(it[k]) : String(it[k])); d.Items.push(o); });
      for (let i = 1; i <= 5; i++) d.Students.push({ Key: 'test' + i, Password: 'test' + i, Name: 'Demo Student ' + i, Roll: 'test' + i, Seq: String(i), MustChange: 'Y' });
      d.__sessions = {};
      localStorage.setItem(DBKEY, JSON.stringify(d));
    }
    return d;
  }
  function str(v) { return v === null || v === undefined ? '' : String(v); }
  function makeDemoDb() {
    let d = loadDb();
    const persist = () => { try { localStorage.setItem(DBKEY, JSON.stringify(d)); } catch (e) { console.warn('demo db full', e); } };
    return {
      get: (t, k) => { const r = (d[t] || []).find(x => str(x.Key) === str(k)); return r ? Object.assign({}, r) : null; },
      all: (t) => (d[t] || []).map(x => Object.assign({}, x)),
      where: (t, c, v) => (d[t] || []).filter(x => str(x[c]) === str(v)).map(x => Object.assign({}, x)),
      put: (t, o) => {
        d[t] = d[t] || [];
        const r = d[t].find(x => str(x.Key) === str(o.Key));
        const clean = {}; Object.keys(o).forEach(k => clean[k] = o[k] === null || o[k] === undefined ? '' : String(o[k]));
        if (r) Object.assign(r, clean); else d[t].push(clean);
        persist();
      },
      del: (t, k) => { d[t] = (d[t] || []).filter(x => str(x.Key) !== str(k)); persist(); },
      session: { get: (tok) => (d.__sessions || {})[tok] || null, set: (tok, uid) => { d.__sessions = d.__sessions || {}; d.__sessions[tok] = uid; persist(); } },
      now: () => Date.now()
    };
  }

  async function call(payload) {
    if (DEMO) {
      await new Promise(r => setTimeout(r, 60));
      return JSON.parse(JSON.stringify(Core.handle(makeDemoDb(), payload)));
    }
    return post(payload);
  }

  /* ------------------------------------------------------------ this computer's identity */
  const DKEY = 'labportal_device_id';
  function deviceId() {
    let id = null;
    try { id = localStorage.getItem(DKEY); } catch (e) {}
    if (!id) { const m = /(?:^|; )labportal_device_id=([^;]+)/.exec(document.cookie || ''); if (m) id = m[1]; }
    if (!id) id = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));
    try { localStorage.setItem(DKEY, id); } catch (e) {}
    try { document.cookie = `${DKEY}=${id}; max-age=${60 * 60 * 24 * 400}; path=/; SameSite=Lax`; } catch (e) {}
    return id;
  }
  async function fingerprint() {
    let canvas = '';
    try { const c = document.createElement('canvas'); c.width = 220; c.height = 30; const g = c.getContext('2d'); g.textBaseline = 'top'; g.font = '16px Arial'; g.fillStyle = '#f60'; g.fillRect(0, 0, 100, 20); g.fillStyle = '#069'; g.fillText('lab-portal ☺ 123', 2, 4); canvas = c.toDataURL(); } catch (e) {}
    const parts = [navigator.userAgent, navigator.platform, (navigator.languages || []).join(','), screen.width + 'x' + screen.height + 'x' + screen.colorDepth, Intl.DateTimeFormat().resolvedOptions().timeZone, navigator.hardwareConcurrency, navigator.deviceMemory, canvas].join('|');
    try { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(parts)); return Array.from(new Uint8Array(b)).slice(0, 12).map(x => x.toString(16).padStart(2, '0')).join(''); } catch (e) { return ''; }
  }

  window.API = { call, beacon, DEMO };
  window.Device = { id: deviceId, fingerprint };
})();
