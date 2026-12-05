/* Auto-evaluation. Each program has test cases of two types:
 *   func : the test calls the student's functions (C: a test main() is added and the student's main() is
 *          renamed; Python: only the student's functions/classes are loaded, then the test code runs).
 *          The output must match exactly (after removing extra spaces/blank lines). Hidden answers are
 *          stored only as SHA-256 hashes.
 *   io   : the student's whole program runs with the given input; the expected numbers/words must appear
 *          in the output in the same order (the student's own prompts like "Enter n:" are ignored).
 */
(function () {
  const LANG = (window.CONFIG && CONFIG.LANGUAGE) || 'c';
  const enc = new TextEncoder();

  async function sha256(s) {
    const buf = await crypto.subtle.digest('SHA-256', enc.encode(s));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
  }
  function normalize(out) {
    return String(out || '').replace(/\r/g, '').split('\n').map(l => l.trim().split(/\s+/).join(' ')).filter(l => l !== '').join('\n');
  }
  function hashOf(itemId, testId, out) { return sha256(itemId + '|' + testId + '|' + normalize(out)); }
  function tokenize(s) { return (String(s || '').match(/-?\d+(?:\.\d+)?|[A-Za-z_][A-Za-z_0-9]*/g) || []).map(t => t.toLowerCase()); }
  function numbersOnly(s) { return String(s || '').match(/-?\d+(?:\.\d+)?/g) || []; }
  function encTokens(arr) { return btoa(unescape(encodeURIComponent(JSON.stringify(arr)))).split('').reverse().join(''); }
  function decTokens(s) { try { return JSON.parse(decodeURIComponent(escape(atob(String(s || '').split('').reverse().join(''))))); } catch (e) { return []; } }
  function tokEq(exp, got) {
    const ne = /^-?\d+(\.\d+)?$/.test(exp), ng = /^-?\d+(\.\d+)?$/.test(got);
    if (ne && ng) {
      const d = (exp.split('.')[1] || '').length, g = parseFloat(got), e = parseFloat(exp);
      if (d === 0) return Math.abs(g - e) < 1e-9;
      return Math.abs(Math.round(g * Math.pow(10, d)) - Math.round(e * Math.pow(10, d))) === 0;
    }
    return exp === got;
  }
  /* expected tokens must appear in order inside the output tokens */
  function tokensMatch(expected, output) {
    const got = tokenize(output);
    if (got.length > Math.max(200, expected.length * 10)) return false;   // printing everything is not an answer
    let j = 0;
    for (let i = 0; i < got.length && j < expected.length; i++) if (tokEq(String(expected[j]).toLowerCase(), got[i])) j++;
    return j === expected.length;
  }

  function stripComments(code) {
    if (LANG === 'python') return String(code || '').replace(/#[^\n]*/g, ' ');
    return String(code || '').replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ');
  }
  function hasConstruct(code, word) {
    if (/^[A-Za-z_][A-Za-z_0-9]*$/.test(word)) return new RegExp('\\b' + word + '\\b').test(code);
    return code.indexOf(word) >= 0;
  }
  function checkRules(rules, files) {
    const code = stripComments(Object.values(files || {}).join('\n'));
    const v = [];
    ((rules && rules.require) || []).forEach(w => { if (!hasConstruct(code, w)) v.push('must use ' + w); });
    ((rules && rules.forbid) || []).forEach(w => { if (hasConstruct(code, w)) v.push('must not use ' + w); });
    return v;
  }
  function attempted(files, starter) {
    const a = stripComments(Object.values(files || {}).join('\n')).replace(/\s+/g, '');
    const b = stripComments(starter || '').replace(/\s+/g, '');
    return a.length > 0 && a !== b;
  }

  /* C: student's code + a test main() that runs test number argv[1] */
  function cHarness(student, funcTests) {
    let s = '#define main __student_main\n#line 1\n' + student + '\n#undef main\n#include <stdio.h>\n#include <stdlib.h>\n#include <string.h>\n';
    s += 'int main(int argc, char **argv) {\n    int __t = argc > 1 ? atoi(argv[1]) : 0;\n    switch (__t) {\n';
    funcTests.forEach((t, i) => { s += `    case ${i + 1}: {\n${t.code}\n    } break;\n`; });
    s += '    }\n    return 0;\n}\n';
    return s;
  }
  function cleanErrors(errs) { return (errs || []).filter(l => !/^Error: process exited/.test(l)); }

  /* Runs every test. Returns { passed, total, details:[...], compileErrors, ruleViolations }.
     opts.onlyVisible = run only sample tests;  opts.plain = return raw outputs (used to make expected answers) */
  async function runTests(item, files, runner, opts) {
    opts = opts || {};
    const tests = (item.tests || []).filter(t => !opts.onlyVisible || t.visible);
    const details = []; let compileErrors = null;
    const main = window.mainFile(files);
    const funcTests = tests.filter(t => (t.type || 'func') === 'func');
    const ioTests = tests.filter(t => t.type === 'io');
    const outputs = {};
    if (LANG === 'c') {
      const student = files[main] || '';
      if (funcTests.length) {
        const prog = cHarness(student, funcTests);
        for (let i = 0; i < funcTests.length; i++) {
          const t = funcTests[i];
          const r = await runner.runC(prog, t.stdin || '', [String(i + 1)]);
          if (r.status === 'compile') { compileErrors = cleanErrors(r.errors); break; }
          outputs[t.id] = r;
        }
      }
      if (!compileErrors) for (const t of ioTests) {
        const r = await runner.runC(student, t.stdin || '', []);
        if (r.status === 'compile') { compileErrors = cleanErrors(r.errors); break; }
        outputs[t.id] = r;
      }
    } else {
      for (const t of tests) {
        const r = await runner.runPy(files, t.type === 'io' ? 'io' : 'func', t.code || '', t.stdin || '');
        outputs[t.id] = r;
        if (r.status === 'error' && /SyntaxError|IndentationError|TabError/.test(r.runtimeError || '') && /File "[^"]*\.py"/.test(r.runtimeError || '')) { compileErrors = [r.runtimeError]; break; }
      }
    }
    let passed = 0, total = 0;
    for (const t of tests) {
      const pts = t.points || 1; total += pts;
      const r = outputs[t.id];
      const d = { id: t.id, name: t.name, visible: !!t.visible, type: t.type || 'func', points: pts, ok: false };
      if (compileErrors || !r) d.status = 'compile';
      else if (r.status === 'timeout') d.status = 'timeout';
      else if (r.status === 'error' && !(r.stdout || '').trim() && LANG === 'c') { d.status = 'error'; d.message = r.runtimeError; }
      else {
        const out = r.stdout || '';
        if (opts.plain) d.output = out;
        if (LANG === 'python' && r.status === 'error') d.message = r.runtimeError;
        if (r.status === 'error' && LANG === 'c') d.message = r.runtimeError;
        if (t.type === 'io') {
          const exp = t.visible && t.expectTokens ? t.expectTokens : decTokens(t.tokens);
          d.ok = !d.message && exp.length > 0 && tokensMatch(exp, out);
        } else {
          d.ok = !d.message && !!t.hash && (await hashOf(item.id, t.id, out)) === t.hash;
        }
        d.status = d.ok ? 'pass' : (d.message ? 'error' : 'fail');
        if (t.visible) { d.got = out; d.expect = t.expect; }
      }
      if (d.ok) passed += pts;
      details.push(d);
    }
    const ruleViolations = checkRules(item.rules, files);
    return { passed, total, details, compileErrors, ruleViolations, at: new Date().toISOString() };
  }

  /* Teacher: run the reference solution to make the expected answers. For io tests the expected tokens
     are the teacher's "expect" text if given, otherwise the numbers printed by the reference solution. */
  async function makeExpected(item, refFiles, runner) {
    const tmp = Object.assign({}, item, { tests: (item.tests || []).map(t => Object.assign({}, t, { hash: 'x', tokens: encTokens(['__never__']) })) });
    const r = await runTests(tmp, refFiles, runner, { plain: true });
    if (r.compileErrors) return { error: 'The reference solution does not compile:\n' + r.compileErrors.join('\n') };
    const out = [];
    for (const t of item.tests || []) {
      const d = r.details.find(x => x.id === t.id) || {};
      if (d.status === 'timeout' || d.status === 'error') return { error: `Test "${t.name}": the reference solution ${d.status === 'timeout' ? 'timed out' : 'crashed'}${d.message ? ':\n' + d.message : ''}` };
      const raw = d.output || '';
      const nt = Object.assign({}, t);
      if ((t.type || 'func') === 'io') {
        const toks = (t.expectText && t.expectText.trim()) ? tokenize(t.expectText) : numbersOnly(raw);
        nt.expectTokens = toks; nt.tokens = encTokens(toks); nt.expect = toks.join(' '); delete nt.hash;
      } else {
        nt.expect = normalize(raw); nt.hash = await hashOf(item.id, t.id, raw); delete nt.tokens;
      }
      nt.refOutput = normalize(raw);
      out.push(nt);
    }
    return { tests: out };
  }

  /* ---------- tiny markdown for problem statements: ```code```, `code`, **bold**, - lists, tables-free ---------- */
  function esc(s) { return String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function md(text) {
    const parts = String(text || '').split(/```[a-zA-Z]*\n?/);
    return parts.map((p, i) => {
      if (i % 2 === 1) return '<pre class="mdcode">' + esc(p.replace(/\n$/, '')) + '</pre>';
      const lines = esc(p).split('\n'); let html = '', inList = false;
      lines.forEach(l => {
        const li = /^\s*[-*]\s+(.*)$/.exec(l);
        if (li) { if (!inList) { html += '<ul>'; inList = true; } html += '<li>' + inline(li[1]) + '</li>'; return; }
        if (inList) { html += '</ul>'; inList = false; }
        const h = /^(#{1,3})\s+(.*)$/.exec(l);
        if (h) { html += `<h${h[1].length + 2}>${inline(h[2])}</h${h[1].length + 2}>`; return; }
        html += l.trim() === '' ? '<div class="gap"></div>' : '<div>' + inline(l) + '</div>';
      });
      if (inList) html += '</ul>';
      return html;
    }).join('');
    function inline(s) { return s.replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>'); }
  }

  window.Grader = { runTests, makeExpected, normalize, sha256, hashOf, tokenize, encTokens, decTokens, attempted, checkRules, esc, md, cHarness };
})();
