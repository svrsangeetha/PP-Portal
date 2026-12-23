/* Typing-only code editor: copy, cut, paste, drag-and-drop and right-click are blocked.
 * Also counts how much of the code was actually typed (used for the "Conduct / plagiarism" marks). */
(function () {
  const PAIRS_INDENT = { '{': 1, '(': 1, '[': 1, ':': 1 };
  class CodeEditor {
    constructor(host, opts) {
      this.opts = Object.assign({ blockPaste: true, onPasteBlocked: null, onChange: null, tab: '    ' }, opts || {});
      this.stats = { keys: 0, typed: 0, pastes: 0 };
      host.innerHTML = '<div class="ed"><pre class="ed-gutter" aria-hidden="true">1</pre><textarea class="ed-text" spellcheck="false" autocomplete="off" autocorrect="off" autocapitalize="off" wrap="off"></textarea></div>';
      this.gutter = host.querySelector('.ed-gutter');
      this.ta = host.querySelector('.ed-text');
      this.readOnly = false;
      this.prev = '';
      const ta = this.ta, self = this;
      const block = (e, what) => {
        if (!self.opts.blockPaste) return;
        e.preventDefault(); e.stopPropagation();
        if (what === 'paste' || what === 'drop') self.stats.pastes++;
        if (self.opts.onPasteBlocked) self.opts.onPasteBlocked(what);
      };
      ta.addEventListener('paste', e => block(e, 'paste'));
      ta.addEventListener('copy', e => block(e, 'copy'));
      ta.addEventListener('cut', e => block(e, 'cut'));
      ta.addEventListener('drop', e => block(e, 'drop'));
      ta.addEventListener('dragstart', e => block(e, 'drag'));
      ta.addEventListener('contextmenu', e => block(e, 'menu'));
      ta.addEventListener('beforeinput', e => {
        if (self.readOnly) { e.preventDefault(); return; }
        if (self.opts.blockPaste && /^(insertFromPaste|insertFromDrop|insertFromYank|insertReplacementText)$/.test(e.inputType)) block(e, 'paste');
      });
      ta.addEventListener('keydown', e => this._key(e));
      ta.addEventListener('input', e => {
        const v = ta.value, before = this.prev;
        const added = v.length - before.length;
        /* a big chunk appearing in one go without our own auto-indent = pasted by some other route */
        if (self.opts.blockPaste && added > 30 && !this._internal && e.inputType !== 'insertText') {
          ta.value = before; this.stats.pastes++;
          if (self.opts.onPasteBlocked) self.opts.onPasteBlocked('paste');
        } else if (added > 0 && !this._internal) {
          this.stats.typed += Math.min(added, 30);
        } else if (added > 0 && this._internal) {
          this.stats.typed += 1;      /* Enter + auto indent counts as one key */
        }
        this._internal = false;
        this.prev = ta.value;
        this._gutter();
        if (self.opts.onChange) self.opts.onChange();
      });
      ta.addEventListener('scroll', () => { this.gutter.scrollTop = ta.scrollTop; });
    }
    _insert(text) {
      this._internal = true;
      if (!document.execCommand('insertText', false, text)) {
        const s = this.ta.selectionStart, e = this.ta.selectionEnd, v = this.ta.value;
        this.ta.value = v.slice(0, s) + text + v.slice(e);
        this.ta.selectionStart = this.ta.selectionEnd = s + text.length;
        this.ta.dispatchEvent(new Event('input'));
      }
    }
    _key(e) {
      if (this.readOnly) { if (!(e.ctrlKey || e.metaKey) || !/^(a|f)$/i.test(e.key)) { if (e.key.length === 1 || /Backspace|Delete|Enter|Tab/.test(e.key)) e.preventDefault(); } return; }
      const k = e.key;
      if (this.opts.blockPaste && (e.ctrlKey || e.metaKey) && /^(v|c|x)$/i.test(k)) { e.preventDefault(); if (/v/i.test(k)) this.stats.pastes++; if (this.opts.onPasteBlocked) this.opts.onPasteBlocked(/v/i.test(k) ? 'paste' : 'copy'); return; }
      if (this.opts.blockPaste && e.shiftKey && k === 'Insert') { e.preventDefault(); this.stats.pastes++; if (this.opts.onPasteBlocked) this.opts.onPasteBlocked('paste'); return; }
      if (this.opts.blockPaste && (e.ctrlKey || e.metaKey) && k === 'Insert') { e.preventDefault(); return; }
      if (k.length === 1 && !e.ctrlKey && !e.metaKey) this.stats.keys++;
      if (k === 'Tab') {
        e.preventDefault();
        const ta = this.ta, v = ta.value, s = ta.selectionStart, en = ta.selectionEnd;
        if (s !== en && v.slice(s, en).includes('\n')) {
          const ls = v.lastIndexOf('\n', s - 1) + 1;
          const block = v.slice(ls, en);
          const changed = e.shiftKey ? block.replace(/^( {1,4}|\t)/gm, '') : block.replace(/^/gm, this.opts.tab);
          ta.selectionStart = ls; ta.selectionEnd = en; this._insert(changed);
          ta.selectionStart = ls; ta.selectionEnd = ls + changed.length;
        } else if (!e.shiftKey) this._insert(this.opts.tab);
        return;
      }
      if (k === 'Enter' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        const ta = this.ta, v = ta.value, s = ta.selectionStart;
        const ls = v.lastIndexOf('\n', s - 1) + 1;
        const line = v.slice(ls, s);
        let ind = (/^[ \t]*/.exec(line) || [''])[0];
        const last = line.trimEnd().slice(-1);
        if (PAIRS_INDENT[last] && !(last === ':' && window.CONFIG.LANGUAGE !== 'python')) ind += this.opts.tab;
        this._insert('\n' + ind);
        return;
      }
      if (k === '}' && !e.ctrlKey) {
        const ta = this.ta, v = ta.value, s = ta.selectionStart;
        const ls = v.lastIndexOf('\n', s - 1) + 1;
        const line = v.slice(ls, s);
        if (/^[ \t]+$/.test(line)) { e.preventDefault(); ta.selectionStart = ls + Math.max(0, line.length - this.opts.tab.length); ta.selectionEnd = s; this._insert('}'); }
      }
    }
    _gutter() {
      const n = this.ta.value.split('\n').length;
      if (n !== this._lines) { this._lines = n; let s = ''; for (let i = 1; i <= n; i++) s += i + '\n'; this.gutter.textContent = s; }
      this.gutter.scrollTop = this.ta.scrollTop;
    }
    get value() { return this.ta.value; }
    set value(v) { this.ta.value = v || ''; this.prev = this.ta.value; this._gutter(); }
    setReadOnly(ro) { this.readOnly = !!ro; this.ta.readOnly = !!ro; this.ta.classList.toggle('ro', !!ro); }
    focus() { this.ta.focus(); }
  }
  window.CodeEditor = CodeEditor;

  /* page-wide: block copying problem text / screenshots of text selection in strict pages */
  window.blockPageCopy = function (on) {
    const h = e => {
      if (!on()) return; const t = e.target;
      if (t && t.classList && t.classList.contains('ed-text')) return;
      if ((e.type === 'dragstart' || e.type === 'drop') && t && t.closest && t.closest('.obox')) return;   /* arrange-in-order boxes */
      e.preventDefault();
    };
    ['copy', 'cut', 'paste', 'contextmenu', 'dragstart', 'drop'].forEach(ev => document.addEventListener(ev, h, true));
  };
})();
