/* One background worker per page that runs the student's program on THIS computer
 * (C: Clang/WebAssembly, Python: Pyodide/WebAssembly). Jobs run one at a time; a job that runs too long
 * (infinite loop) is stopped by restarting the worker. */
(function () {
  const LANG = (window.CONFIG && CONFIG.LANGUAGE) || 'c';
  class Runner {
    constructor() { this.worker = null; this.ready = null; this.pending = new Map(); this.seq = 0; this.chain = Promise.resolve(); this.onProgress = null; this.onStatus = null; }
    _spawn() {
      const url = LANG === 'python' ? 'js/py-worker.js?v=' + (window.CONFIG.VERSION || '1') : 'js/c-worker.js?v=' + (window.CONFIG.VERSION || '1');
      this.worker = new Worker(url);
      this.ready = new Promise((resolve, reject) => {
        this.worker.onmessage = (e) => {
          const m = e.data;
          if (m.type === 'progress') { if (this.onProgress) this.onProgress(m.value); return; }
          if (m.type === 'ready') { resolve(true); return; }
          if (m.type === 'init-error') { reject(new Error(m.message)); return; }
          if (m.type === 'result') { const p = this.pending.get(m.id); if (p) { this.pending.delete(m.id); p.resolve(m.result); } }
        };
        this.worker.onerror = (e) => reject(new Error(e.message || 'worker error'));
      });
      this.worker.postMessage({ type: 'init', cfg: { base: (window.CONFIG && CONFIG.PYODIDE_BASE) || '../pyodide/', packages: (window.CONFIG && CONFIG.PYODIDE_PACKAGES_URL) || '' } });
      return this.ready;
    }
    init() { if (!this.ready) this._spawn(); return this.ready; }
    _restart() {
      try { this.worker.terminate(); } catch (e) {}
      this.pending.forEach(p => p.resolve({ status: 'timeout', log: [], errors: [] }));
      this.pending.clear();
      this.ready = null;
      if (this.onStatus) this.onStatus('restarting');
      this.init().then(() => this.onStatus && this.onStatus('ready')).catch(() => {});
    }
    stop() { this._restart(); }
    _job(msg, timeoutMs) {
      const job = async () => {
        await this.init();
        const id = ++this.seq;
        return await new Promise((resolve) => {
          const timer = setTimeout(() => {
            if (this.pending.has(id)) { this.pending.delete(id); resolve({ status: 'timeout', log: [], errors: [], stdout: '' }); this._restart(); }
          }, timeoutMs || (window.CONFIG && CONFIG.RUN_TIMEOUT_MS) || 10000);
          this.pending.set(id, { resolve: (r) => { clearTimeout(timer); resolve(r); } });
          this.worker.postMessage(Object.assign({ id }, msg));
        });
      };
      const p = this.chain.then(job, job);
      this.chain = p.catch(() => {});
      return p;
    }
    /* files = { 'main.c': '...' }  or  { 'main.py': '...', 'pkg/__init__.py': '' } */
    runInteractive(files, inputs, timeoutMs) {
      if (LANG === 'python') return this._job({ type: 'interactive', files, main: mainFile(files), inputs: inputs || [] }, timeoutMs || pyTimeout(files));
      return this._job({ type: 'interactive', code: files[mainFile(files)] || '', inputs: inputs || [] }, timeoutMs);
    }
    /* C only: compile + run a complete source with stdin / argv */
    runC(code, stdin, args, timeoutMs) { return this._job({ type: 'run', code, stdin: stdin || '', args: args || [] }, timeoutMs); }
    /* C only: input/output test, input fed line by line */
    runCio(code, stdin, timeoutMs) { return this._job({ type: 'iorun', code, stdin: stdin || '' }, timeoutMs); }
    /* Python only */
    runPy(files, mode, code, stdin, timeoutMs) { return this._job({ type: 'test', files, main: mainFile(files), mode, code: code || '', stdin: stdin || '' }, timeoutMs || pyTimeout(files, code)); }
  }
  /* Longer limit the first time NumPy / Matplotlib / Pandas have to be downloaded. */
  function pyTimeout(files, extra) {
    const all = Object.values(files).join('\n') + (extra || '');
    const base = (window.CONFIG && CONFIG.RUN_TIMEOUT_MS) || 10000;
    return /\b(numpy|matplotlib|pandas)\b/.test(all) ? Math.max(base, 90000) : Math.max(base, 15000);
  }
  function mainFile(files) {
    const want = LANG === 'python' ? 'main.py' : 'main.c';
    if (files[want] !== undefined) return want;
    const ext = LANG === 'python' ? '.py' : '.c';
    return Object.keys(files).find(k => k.endsWith(ext)) || want;
  }
  window.Runner = Runner;
  window.mainFile = mainFile;
})();
