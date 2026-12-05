/* Runs Python (Pyodide = CPython compiled to WebAssembly) inside this browser, in a background thread.
 * Nothing is sent to any server. NumPy / Matplotlib are downloaded once, only when a program imports them. */
let py = null, pyReady = null, cfg = {};
const dec = new TextDecoder();
let sink = null;          // where program output goes for the current run

function loadCore() {
  if (pyReady) return pyReady;
  pyReady = (async () => {
    const base = new URL(cfg.base || '../pyodide/', self.location.href).href;
    importScripts(base + 'pyodide.js');
    self.postMessage({ type: 'progress', value: 0.3 });
    py = await self.loadPyodide({ indexURL: base, packageBaseUrl: cfg.packages || undefined });
    self.postMessage({ type: 'progress', value: 0.9 });
    py.setStdout({ write: (b) => { const s = dec.decode(b); if (sink) sink.out(s); return b.length; } });
    py.setStderr({ write: (b) => { const s = dec.decode(b); if (sink) sink.err(s); return b.length; } });
    py.globals.set('__portal_next', () => { const v = sink ? sink.next() : undefined; return v === null ? undefined : v; });
    py.runPython(PRELUDE);
    return py;
  })();
  return pyReady;
}

const PRELUDE = String.raw`
import builtins, sys, os, ast, io, shutil, traceback, base64, importlib
os.environ['MPLBACKEND'] = 'AGG'
class PortalNeedInput(BaseException): pass
class PortalNoMoreInput(EOFError): pass
__portal_mode = ['interactive']
def __portal_input(prompt=''):
    sys.stdout.write(str(prompt)); sys.stdout.flush()
    v = __portal_next()
    if v is None:
        if __portal_mode[0] == 'interactive': raise PortalNeedInput()
        raise PortalNoMoreInput('EOF when reading a line (the test gives no more input)')
    return str(v)
builtins.input = __portal_input
WORK = '/home/pyodide/work'
def __portal_prepare(files):
    for name in list(sys.modules):
        m = sys.modules.get(name)
        f = getattr(m, '__file__', None) or ''
        if f.startswith(WORK): del sys.modules[name]
    os.chdir('/')
    if os.path.isdir(WORK): shutil.rmtree(WORK)
    os.makedirs(WORK)
    for path, text in files.items():
        p = os.path.join(WORK, path)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, 'w') as fh: fh.write(text)
    os.chdir(WORK)
    if WORK in sys.path: sys.path.remove(WORK)
    sys.path.insert(0, WORK)
    importlib.invalidate_caches()
def __portal_tb(e):
    tb = [f for f in traceback.extract_tb(e.__traceback__) if f.filename.startswith(WORK) or f.filename == 'test']
    lines = []
    if tb: lines = ['Traceback (most recent call last):\n'] + traceback.format_list(tb)
    lines += traceback.format_exception_only(type(e), e)
    return ''.join(lines).replace(WORK + '/', '')
def __portal_figs():
    out = []
    if 'matplotlib.pyplot' in sys.modules:
        plt = sys.modules['matplotlib.pyplot']
        for n in plt.get_fignums():
            buf = io.BytesIO(); plt.figure(n).savefig(buf, format='png', dpi=80, bbox_inches='tight')
            out.append(base64.b64encode(buf.getvalue()).decode())
        plt.close('all')
    return out
def __portal_run_main(main):
    import runpy
    try:
        runpy.run_path(os.path.join(WORK, main), run_name='__main__')
        return ''
    except PortalNeedInput: raise
    except SystemExit: return ''
    except BaseException as e:
        return __portal_tb(e)
_IO_CALLS = {'input', 'print', 'open'}
def __portal_safe(node):
    for n in ast.walk(node):
        if isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id in _IO_CALLS: return False
    return True
def __portal_run_func(main, test_code):
    path = os.path.join(WORK, main)
    try:
        src = open(path).read()
        tree = ast.parse(src, path)
    except BaseException as e:
        return __portal_tb(e)
    keep = [n for n in tree.body if isinstance(n, (ast.Import, ast.ImportFrom, ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef))
            or (isinstance(n, (ast.Assign, ast.AnnAssign, ast.AugAssign)) and __portal_safe(n))]
    g = {'__name__': 'student_main', '__file__': path, '__builtins__': builtins}
    try:
        exec(compile(ast.Module(body=keep, type_ignores=[]), path, 'exec'), g)
        exec(compile(test_code, 'test', 'exec'), g)
        return ''
    except BaseException as e:
        return __portal_tb(e)
`;

function allCode(files) { return Object.keys(files).filter(k => k.endsWith('.py')).map(k => files[k]).join('\n'); }

async function withPackages(files, extra) {
  const errs = [];
  try { await py.loadPackagesFromImports(allCode(files) + '\n' + (extra || ''), { messageCallback: () => {}, errorCallback: (m) => errs.push(m) }); }
  catch (e) { errs.push(String((e && e.message) || e)); }
  if (errs.length) throw new Error('Could not download a Python package (NumPy / Matplotlib) on this computer. Check the internet connection and try ▶ Run again.');
}

self.onmessage = async (e) => {
  const m = e.data;
  if (m.type === 'init') {
    cfg = m.cfg || {};
    try { await loadCore(); self.postMessage({ type: 'ready' }); }
    catch (err) { self.postMessage({ type: 'init-error', message: String((err && err.message) || err) }); }
    return;
  }
  await loadCore();
  const files = m.files || {};
  const main = m.main || 'main.py';
  /* Interactive run (see c-worker.js): re-run with the lines typed so far. */
  if (m.type === 'interactive') {
    const log = []; let idx = 0, result;
    sink = { out: s => log.push({ out: s }), err: s => log.push({ err: s }), next: () => { if (idx < m.inputs.length) { const v = m.inputs[idx++].replace(/\n$/, ''); log.push({ in: v + '\n' }); return v; } return null; } };
    try {
      await withPackages(files);
      py.globals.get('__portal_mode').set(0, 'interactive');
      py.globals.get('__portal_prepare')(py.toPy(files));
      let tb = '';
      try { tb = py.globals.get('__portal_run_main')(main); }
      catch (err) { if (/PortalNeedInput/.test(String(err))) { result = { status: 'need', log, errors: [] }; } else throw err; }
      if (!result) {
        const figs = py.globals.get('__portal_figs')().toJs();
        if (tb) log.push({ err: tb });
        result = { status: tb ? 'error' : 'done', log, errors: [], figures: figs, exitCode: tb ? 1 : 0 };
      } else { try { py.globals.get('__portal_figs')(); } catch (x) {} }
    } catch (err) {
      result = { status: 'error', log, errors: [], runtimeError: String((err && err.message) || err).split('\n').slice(-3).join('\n') };
    }
    sink = null;
    self.postMessage({ type: 'result', id: m.id, result });
    return;
  }
  /* Test run: mode 'io' runs the whole program with the given stdin; mode 'func' runs only the
     student's definitions (functions, classes, imports, constants) and then the test code. */
  if (m.type === 'test') {
    let out = '', errText = '', result;
    const lines = String(m.stdin || '').replace(/\r/g, '').split('\n'); if (lines.length && lines[lines.length - 1] === '') lines.pop();
    let idx = 0;
    /* in io tests a new line is added where the program reads input (as if the student pressed Enter),
       so a prompt like "Enter name" is not glued to the next output */
    sink = { out: s => { out += s; }, err: s => { errText += s; }, next: () => { if (idx < lines.length) { if (m.mode === 'io') out += '\n'; return lines[idx++]; } return null; } };
    try {
      await withPackages(files, m.code);
      py.globals.get('__portal_mode').set(0, 'test');
      py.globals.get('__portal_prepare')(py.toPy(files));
      const tb = m.mode === 'func' ? py.globals.get('__portal_run_func')(main, m.code || '') : py.globals.get('__portal_run_main')(main);
      try { py.globals.get('__portal_figs')(); } catch (x) {}
      result = { status: tb ? 'error' : 'done', stdout: out, stderr: errText, runtimeError: tb || '' };
    } catch (err) {
      result = { status: 'error', stdout: out, runtimeError: String((err && err.message) || err).split('\n').slice(-3).join('\n') };
    }
    sink = null;
    self.postMessage({ type: 'result', id: m.id, result });
  }
};
