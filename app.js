(function () {
    const micBtn   = document.getElementById('micBtn');
    const micTxt   = document.getElementById('micTxt');
    const statusEl = document.getElementById('status');
    const listEl   = document.getElementById('list');
  
    // Aliases UI
    const aliasesPanel   = document.getElementById('aliasesPanel');
    const toggleAliases  = document.getElementById('toggleAliases');
    const aliasForm      = document.getElementById('aliasForm');
    const aliasSpokenInp = document.getElementById('aliasSpoken');
    const aliasTargetInp = document.getElementById('aliasTarget');
    const aliasListEl    = document.getElementById('aliasList');
    const itemListData   = document.getElementById('itemList');
    const clearAliasesBtn= document.getElementById('clearAliases');
  
    // =========================
    // Persistence (localStorage)
    // =========================
    const STORAGE_KEY   = 'voiceChecklistData.v8';
    const ALIAS_KEY     = 'voiceChecklistAliases.v1';
  
    function saveState() {
      const sections = Array.from(listEl.querySelectorAll('.section')).map(section => {
        const heading = section.querySelector('strong')?.textContent.trim() || '';
        const items = Array.from(section.querySelectorAll('li[data-text]')).map(li => ({
          text: li.querySelector('label')?.textContent.trim() || '',
          checked: !!li.querySelector('input[type="checkbox"]')?.checked,
          highlighted: li.classList.contains('highlighted')
        }));
        return { heading, items };
      });
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(sections)); } catch {}
    }
  
    function saveAliases() {
      try { localStorage.setItem(ALIAS_KEY, JSON.stringify(aliases)); } catch {}
    }
  
    function loadAliases() {
      try {
        const raw = localStorage.getItem(ALIAS_KEY);
        aliases = raw ? JSON.parse(raw) : {};
      } catch { aliases = {}; }
    }
  
    let saveTimer = null;
    function saveStateDebounced(ms = 200) {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => { saveState(); saveAliases(); }, ms);
    }
  
    function loadState() {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      try {
        const sectionsData = JSON.parse(raw);
        sectionsData.forEach(sectionData => {
          const sectionEl = Array.from(listEl.querySelectorAll('.section'))
            .find(sec => sec.querySelector('strong')?.textContent.trim() === sectionData.heading);
          if (!sectionEl) return;
          const grid = sectionEl.querySelector('.grid');
          if (!grid) return;
          grid.innerHTML = '';
          sectionData.items.forEach(item => {
            const li = createItemLi(item.text);
            const cb = li.querySelector('input[type="checkbox"]');
            if (item.checked) { cb.checked = true; li.classList.add('done'); }
            if (item.highlighted) { li.classList.add('highlighted'); }
            grid.appendChild(li);
          });
        });
        rescanItems();
        refreshItemDatalist();
        renderAliases();
        updateRecognizerGrammar();
      } catch (err) {
        console.error('Failed to load saved checklist:', err);
      }
    }
  
    // =========================
    // Items model (dynamic DOM)
    // =========================
    let items = [];
    function rescanItems() {
      items = Array.from(listEl.querySelectorAll('li[data-text]')).map((li) => ({
        li,
        text: (li.dataset.text || '').toLowerCase(),
        cb:  li.querySelector('input[type="checkbox"]')
      }));
      items.forEach(({li}) => li.setAttribute('draggable', 'true'));
    }
  
    function refreshItemDatalist() {
      itemListData.innerHTML = '';
      Array.from(new Set(items.map(it => it.text))).sort().forEach(t => {
        const opt = document.createElement('option');
        opt.value = t;
        itemListData.appendChild(opt);
      });
    }
  
    function getItemByText(textLower) {
      const t = norm(textLower);
      return items.find(it => it.text === t);
    }
  
    // Utilities
    const norm = s => (s || '').toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  
    function tokenContains(haystack, needle) {
      const esc = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`\\b${esc}\\b`, 'i').test(haystack);
    }
  
    // --- Fuzzy matching ---
    function levenshtein(a, b) {
      a = norm(a); b = norm(b);
      const m = a.length, n = b.length;
      if (m === 0) return n;
      if (n === 0) return m;
      const dp = new Array(n + 1);
      for (let j = 0; j <= n; j++) dp[j] = j;
      for (let i = 1; i <= m; i++) {
        let prev = dp[0], tmp;
        dp[0] = i;
        for (let j = 1; j <= n; j++) {
          tmp = dp[j];
          if (a[i-1] === b[j-1]) dp[j] = prev;
          else dp[j] = Math.min(prev + 1, dp[j] + 1, dp[j-1] + 1);
          prev = tmp;
        }
      }
      return dp[n];
    }
    function similarity(a, b) {
      const d = levenshtein(a, b);
      const maxLen = Math.max(norm(a).length, norm(b).length) || 1;
      return 1 - d / maxLen;
    }
  
    // =========================
    // Aliases (learn pronunciations)
    // =========================
    let aliases = {};
    let lastUnknownUtterance = '';
    loadAliases();
  
    function addAlias(aliasSpoken, itemName) {
      const a = norm(aliasSpoken);
      const item = getItemByText(itemName) || getItemByText(norm(itemName));
      if (!a || !item) { statusEl.textContent = `Couldn’t add alias. Check item name.`; return false; }
      aliases[a] = item.text; // map to canonical lowercase item text
      saveAliases();
      renderAliases();
      updateRecognizerGrammar();
      statusEl.textContent = `Learned: “${aliasSpoken}” → “${itemName}”.`;
      return true;
    }
  
    function removeAlias(key) {
      delete aliases[key];
      saveAliases();
      renderAliases();
      updateRecognizerGrammar();
      statusEl.textContent = `Removed alias “${key}”.`;
    }
  
    function clearAllAliases() {
      aliases = {};
      saveAliases();
      renderAliases();
      updateRecognizerGrammar();
      statusEl.textContent = 'Cleared all aliases.';
    }
  
    function resolveAlias(utterance) {
      const u = norm(utterance);
      if (aliases[u]) return aliases[u];
      // fuzzy alias
      let bestKey = '', bestScore = 0;
      for (const k in aliases) {
        const s = similarity(u, k);
        if (s > bestScore) { bestScore = s; bestKey = k; }
      }
      if (bestScore >= 0.86) return aliases[bestKey];
      return null;
    }
  
    // =========================
    // Matching items (with aliases)
    // =========================
    function matchItems(utterance, threshold = 0.78) {
      const resolved = resolveAlias(utterance);
      if (resolved) {
        const hit = getItemByText(resolved);
        return hit ? [hit] : [];
      }
  
      const u = norm(utterance);
      const exact = items.filter(it => tokenContains(u, it.text) || tokenContains(it.text, u));
      if (exact.length) return exact;
  
      let best = [], bestScore = 0;
      for (const it of items) {
        const s = similarity(u, it.text);
        if (s >= threshold) {
          best.push([s, it]);
          if (s > bestScore) bestScore = s;
        }
      }
      best = best.filter(([s]) => bestScore - s <= 0.03).map(([,it]) => it);
  
      if (!best.length) {
        let aBest = [], aBestScore = 0;
        for (const k in aliases) {
          const s = similarity(u, k);
          if (s >= 0.82) {
            aBest.push([s, aliases[k]]);
            if (s > aBestScore) aBestScore = s;
          }
        }
        aBest = aBest.filter(([s]) => aBestScore - s <= 0.03).map(([,mapped]) => mapped);
        const uniq = Array.from(new Set(aBest));
        const mappedHits = uniq.map(t => getItemByText(t)).filter(Boolean);
        if (mappedHits.length) return mappedHits;
      }
      return best;
    }
  
    // =========================
    // Create item <li>
    // =========================
    function createItemLi(text) {
      const li = document.createElement('li');
      li.dataset.text = text.toLowerCase();
      li.innerHTML = `<input type="checkbox"><label></label><button class="del" title="Remove">×</button>`;
      li.querySelector('label').textContent = text;
      li.setAttribute('draggable','true');
      return li;
    }
  
    // =========================
    // Add / Remove
    // =========================
    document.addEventListener('submit', (e) => {
      const form = e.target.closest('.adder');
      if (!form) return;
      e.preventDefault();
      const input = form.querySelector('input');
      const pretty = (input.value || '').trim();
      if (!norm(pretty)) return;
      const grid = form.parentElement.nextElementSibling;
      grid.appendChild(createItemLi(pretty));
      input.value = '';
      rescanItems();
      refreshItemDatalist();
      updateRecognizerGrammar();
      saveStateDebounced();
      statusEl.textContent = `Added "${pretty}".`;
    });
  
    document.addEventListener('click', (e) => {
      const delBtn = e.target.closest('.del');
      if (delBtn) {
        const li = delBtn.closest('li[data-text]');
        const name = li?.querySelector('label')?.textContent.trim() || li?.dataset.text || '';
        li?.parentElement?.removeChild(li);
        rescanItems();
        refreshItemDatalist();
        updateRecognizerGrammar();
        saveStateDebounced();
        statusEl.textContent = `Removed "${name}".`;
        return;
      }
    });
  
    // =========================
    // Drag & Drop
    // =========================
    let dragEl = null;
  
    listEl.addEventListener('dragstart', (e) => {
      const li = e.target.closest('li[data-text]');
      if (!li) return;
      dragEl = li;
      li.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', li.dataset.text || '');
    });
  
    listEl.addEventListener('dragend', () => {
      if (dragEl) dragEl.classList.remove('dragging');
      dragEl = null;
      clearDropIndicators();
      rescanItems();
      saveStateDebounced();
    });
  
    listEl.addEventListener('dragover', (e) => {
      if (!dragEl) return;
      const grid = e.target.closest('.grid');
      const li = e.target.closest('li[data-text]');
      if (!grid && !li) return;
      e.preventDefault();
  
      document.querySelectorAll('.grid').forEach(g => g.classList.remove('drag-over'));
      if (grid) grid.classList.add('drag-over');
  
      clearDropIndicators();
      if (li && li !== dragEl && li.parentElement === grid) {
        const rect = li.getBoundingClientRect();
        const before = (e.clientY - rect.top) < rect.height / 2;
        li.classList.add(before ? 'drop-before' : 'drop-after');
      }
    });
  
    listEl.addEventListener('drop', (e) => {
      if (!dragEl) return;
      const grid = e.target.closest('.grid');
      const li = e.target.closest('li[data-text]');
      if (!grid && !li) return;
  
      e.preventDefault();
      document.querySelectorAll('.grid').forEach(g => g.classList.remove('drag-over'));
  
      if (li && li !== dragEl) {
        const rect = li.getBoundingClientRect();
        const before = (e.clientY - rect.top) < rect.height / 2;
        if (before) li.parentElement.insertBefore(dragEl, li);
        else li.parentElement.insertBefore(dragEl, li.nextSibling);
      } else if (grid) {
        grid.appendChild(dragEl);
      }
      clearDropIndicators();
      rescanItems();
      saveStateDebounced();
    });
  
    function clearDropIndicators() {
      listEl.querySelectorAll('.drop-before,.drop-after')
        .forEach(el => el.classList.remove('drop-before','drop-after'));
    }
  
    // =========================
    // Click / Shift+Click / Edit
    // =========================
    document.addEventListener('change', (e) => {
      if (e.target.type === 'checkbox') {
        const li = e.target.closest('li[data-text]');
        if (li) li.classList.toggle('done', e.target.checked);
        saveStateDebounced();
      }
    });
  
    document.addEventListener('click', (e) => {
      if (e.target.closest('.del') || e.target.closest('.adder') || e.target.closest('input[type="checkbox"]')) return;
  
      const row = e.target.closest('li[data-text]');
      if (!row) return;
  
      const clickedLabel = e.target.closest('label');
      if (clickedLabel && !e.shiftKey) {
        startLabelEdit(clickedLabel, row);
        return;
      }
  
      if (document.activeElement && document.activeElement.isContentEditable) return;
  
      if (e.shiftKey) {
        row.classList.toggle('highlighted');
        saveStateDebounced();
        return;
      }
  
      const cb = row.querySelector('input[type="checkbox"]');
      if (cb) {
        cb.checked = !cb.checked;
        row.classList.toggle('done', cb.checked);
        if (cb.checked) row.classList.remove('highlighted');
        saveStateDebounced();
      }
    });
  
    document.addEventListener('dblclick', (e) => {
      const lbl = e.target.closest('label');
      const row = e.target.closest('li[data-text]');
      if (!lbl || !row) return;
      startLabelEdit(lbl, row);
    });
  
    function startLabelEdit(lbl, row) {
      const original = lbl.textContent;
      lbl.setAttribute('contenteditable', 'true');
      lbl.dataset.original = original;
      lbl.focus();
  
      const range = document.createRange();
      range.selectNodeContents(lbl);
      const sel = window.getSelection();
      sel.removeAllRanges(); sel.addRange(range);
  
      const onKey = (ev) => {
        if (ev.key === 'Enter') { ev.preventDefault(); finishEdit(true); }
        else if (ev.key === 'Escape') { ev.preventDefault(); finishEdit(false); }
      };
      const onBlur = () => finishEdit(true);
  
      lbl.addEventListener('keydown', onKey);
      lbl.addEventListener('blur', onBlur, { once: true });
  
      function finishEdit(commit) {
        lbl.removeEventListener('keydown', onKey);
        lbl.removeEventListener('blur', onBlur);
        lbl.removeAttribute('contenteditable');
  
        const newText = commit ? (lbl.textContent || '').trim() : lbl.dataset.original;
        if (!newText) {
          lbl.textContent = lbl.dataset.original || original;
        } else {
          lbl.textContent = newText;
          row.dataset.text = newText.toLowerCase();
        }
        delete lbl.dataset.original;
  
        rescanItems();
        refreshItemDatalist();
        updateRecognizerGrammar();
        saveStateDebounced();
        statusEl.textContent = `Item renamed to "${lbl.textContent}".`;
      }
    }
  
    // Global spacebar mic toggle — disabled while editing
    document.addEventListener('keydown', (e) => {
      if (e.code === 'Space' && !e.repeat) {
        if (document.activeElement && document.activeElement.isContentEditable) return;
        e.preventDefault();
        micBtn.click();
      }
    });
  
    // =========================
    // Aliases panel UI
    // =========================
    toggleAliases.addEventListener('click', () => {
      aliasesPanel.classList.toggle('open');
      toggleAliases.textContent = aliasesPanel.classList.contains('open') ? 'Aliases ▾' : 'Aliases ▸';
    });
  
    aliasForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const spoken = (aliasSpokenInp.value || '').trim();
      const target = (aliasTargetInp.value || '').trim();
      if (!spoken || !target) return;
      if (addAlias(spoken, target)) {
        aliasSpokenInp.value = '';
        aliasTargetInp.value = '';
      }
    });
  
    clearAliasesBtn.addEventListener('click', () => {
      if (confirm('Clear all learned aliases?')) clearAllAliases();
    });
  
    function renderAliases() {
      aliasListEl.innerHTML = '';
      const keys = Object.keys(aliases).sort();
      if (!keys.length) {
        const li = document.createElement('li');
        li.className = 'alias-empty';
        li.textContent = 'No aliases yet. Add one above or say “learn <alias> for <item>”.';
        aliasListEl.appendChild(li);
        return;
      }
      keys.forEach(k => {
        const li = document.createElement('li');
        li.className = 'alias-row';
        li.innerHTML = `
          <span class="alias-key">“${k}”</span>
          <span class="alias-arrow">→</span>
          <span class="alias-val">“${aliases[k]}”</span>
          <button class="alias-del" title="Delete alias" aria-label="Delete alias ${k}">✖</button>
        `;
        li.querySelector('.alias-del').addEventListener('click', () => removeAlias(k));
        aliasListEl.appendChild(li);
      });
    }
  
    // =========================
    // Voice recognition (grammar + alternatives + fuzzy + aliases)
    // =========================
    const SR  = window.SpeechRecognition || window.webkitSpeechRecognition;
    const SGL = window.SpeechGrammarList || window.webkitSpeechGrammarList;
    const isSecure = location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  
    if (!SR) {
      statusEl.textContent = 'SpeechRecognition not supported in this browser.';
    } else if (!isSecure) {
      statusEl.textContent = 'Microphone needs HTTPS or http://localhost for voice.';
    }
  
    let rec = null, recognizing = false, lastMatch = '', lastTime = 0;
    const COOLDOWN_MS = 350;
  
    function buildGrammarString() {
      const vocab = Array.from(new Set(items.map(it => it.text))).filter(Boolean);
      const aliasKeys = Object.keys(aliases || {});
      const esc = s => s.replace(/[();=|]/g, ' ').replace(/\s+/g, ' ').trim();
  
      const terms = [...vocab, ...aliasKeys].map(esc).filter(Boolean).join(' | ') || 'placeholder';
      const commands = [
        'check', 'uncheck', 'sub', 'unhighlight',
        'clear highlights', 'remove highlights', 'reset',
        'check all', 'uncheck all',
        'learn', 'alias', 'this means'
      ].join(' | ');
  
      return `#JSGF V1.0; grammar items; public <cmd> = ${commands}; public <item> = ${terms};`;
    }
  
    function updateRecognizerGrammar() {
      if (!SGL || !rec) return;
      const grammars = new SGL();
      try {
        grammars.addFromString(buildGrammarString(), 1.0);
        rec.grammars = grammars;
      } catch { /* ignore */ }
    }
  
    function createRecognizer() {
      rec = new SR();
      rec.lang = 'en-US';
      rec.interimResults = true;
      rec.continuous = true;
      try { rec.maxAlternatives = 5; } catch {}
  
      updateRecognizerGrammar();
  
      rec.onstart = () => {
        recognizing = true;
        micBtn.setAttribute('aria-pressed', 'true');
        micTxt.textContent = 'Listening…';
        statusEl.textContent = 'Say “sub <item>”, “check/uncheck <item>”, or “learn <alias> for <item>”.';
      };
      rec.onend = () => {
        recognizing = false;
        micBtn.setAttribute('aria-pressed', 'false');
        micTxt.textContent = 'Start listening';
        if (document.hasFocus()) statusEl.textContent = 'Mic off.';
        rec = null;
      };
      rec.onerror = (e) => {
        const m = e.error;
        let msg = 'Mic error: ' + m;
        if (m === 'not-allowed') msg = 'Permission denied. Allow microphone in site settings.';
        if (m === 'no-speech') msg = 'Heard nothing. Try again.';
        statusEl.textContent = msg;
      };
      rec.onresult = (e) => {
        let interim = '';
        let finalAlts = [];
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const r = e.results[i];
          if (r.isFinal) {
            for (let k = 0; k < r.length; k++) finalAlts.push(r[k].transcript);
          } else {
            interim += r[0].transcript + ' ';
          }
        }
  
        const now = Date.now();
  
        // INTERIM
        if (interim) {
          const s = norm(interim);
          statusEl.textContent = '… ' + s;
  
          if (s === 'unhighlight all' || s === 'clear highlights' || s === 'clear highlight' || s === 'remove highlights') { unhighlightAll(); return; }
          if (s.startsWith('unhighlight '))      { unhighlightByText(s.slice(12)); return; }
          if (s.startsWith('remove highlight ')) { unhighlightByText(s.slice(16)); return; }
  
          // learning
          if (s.startsWith('this means ')) {
            const itemName = s.slice(11);
            if (lastUnknownUtterance) {
              if (addAlias(lastUnknownUtterance, itemName)) lastUnknownUtterance = '';
            } else {
              statusEl.textContent = 'No recent unknown phrase to learn from.';
            }
            return;
          }
          if (s.startsWith('learn ')) {
            const m = s.match(/^learn\s+(.+?)\s+(?:for|to)\s+(.+)$/);
            if (m) { addAlias(m[1], m[2]); return; }
          }
          if (s.startsWith('alias ')) {
            const m = s.match(/^alias\s+(.+?)\s+(?:to|for)\s+(.+)$/);
            if (m) { addAlias(m[1], m[2]); return; }
          }
  
          if (s.startsWith('sub ')) { fastHighlightFromUtterance(s, true); return; }
          fastHighlightFromUtterance(s, false);
          if (now - lastTime > COOLDOWN_MS) {
            const did = fastCheckOrUncheckFromUtterance(s) || false;
            if (did) { lastTime = now; lastMatch = s; saveStateDebounced(); }
          }
        }
  
        // FINAL
        const bestFinal = pickBestAlt(finalAlts);
        const finalText = norm(bestFinal);
        if (finalText) {
          const changed = handleVoice(finalText);
          if (!changed) {
            const hits = matchItems(finalText);
            if (!hits.length &&
                !finalText.startsWith('learn ') &&
                !finalText.startsWith('alias ') &&
                !finalText.startsWith('this means ') &&
                !finalText.startsWith('check ') &&
                !finalText.startsWith('uncheck ') &&
                !finalText.startsWith('sub ') &&
                !finalText.startsWith('unhighlight ') &&
                finalText !== 'check all' &&
                finalText !== 'uncheck all' &&
                finalText !== 'reset' &&
                finalText !== 'clear highlights' &&
                finalText !== 'remove highlights' &&
                finalText !== 'unhighlight all' &&
                finalText !== 'clear highlight') {
              lastUnknownUtterance = bestFinal.trim();
              statusEl.textContent = `Heard: “${bestFinal.trim()}” — say “this means <item>” to teach me.`;
            } else {
              statusEl.textContent = 'Heard: "' + finalText + '"';
            }
          } else {
            statusEl.textContent = 'Heard: "' + finalText + '"';
            saveStateDebounced();
          }
          lastMatch = finalText; lastTime = now;
        }
      };
    }
  
    function pickBestAlt(alts) {
      if (!alts || !alts.length) return '';
      let bestAlt = alts[0], bestScore = -1;
      for (const alt of alts) {
        const matches = matchItems(alt);
        const score = matches.length ? 1 : 0;
        if (score > bestScore) { bestScore = score; bestAlt = alt; }
      }
      return bestAlt;
    }
  
    async function ensureMicPermission() {
      try { await navigator.mediaDevices.getUserMedia({ audio: true }); return true; }
      catch { statusEl.textContent = 'Microphone access blocked. Allow mic in site settings.'; return false; }
    }
  
    async function start() {
      if (!SR) return;
      if (!isSecure) { statusEl.textContent = 'Mic needs HTTPS or http://localhost.'; return; }
      const ok = await ensureMicPermission(); if (!ok) return;
      if (!rec) createRecognizer();
      try { rec.start(); }
      catch { setTimeout(() => { try { rec && rec.start(); } catch {} }, 200); }
    }
    function stop() { try { rec && rec.stop(); } catch {} }
  
    micBtn.addEventListener('click', () => recognizing ? stop() : start());
  
    // ---- Voice helpers ----
    function checkAndUnhighlight(it) {
      setItem(it, true);
      it.li.classList.remove('highlighted');
      statusEl.textContent = `Checked "${it.text}".`;
    }
  
    function fastHighlightFromUtterance(s, uncheckIfChecked) {
      if (!s) return;
      if (s.startsWith('sub ')) {
        highlightByText(s.slice(4), { uncheckIfChecked, clearOthers: false });
        return;
      }
      const hits = matchItems(s);
      hits.forEach(it => it.li.classList.add('highlighted'));
    }
  
    function fastCheckOrUncheckFromUtterance(s) {
      if (!s || s === lastMatch) return false;
  
      if (s.startsWith('check '))     { toggleByText(s.slice(6), true);  return true; }
      if (s.startsWith('uncheck '))   { toggleByText(s.slice(8), false); return true; }
      if (s === 'check all')          { setAll(true);  return true; }
      if (s === 'uncheck all' || s === 'reset') { setAll(false); return true; }
  
      let did = false;
      const hits = matchItems(s);
      hits.forEach(it => {
        if (it.li.classList.contains('highlighted')) checkAndUnhighlight(it);
        else { setItem(it, true); statusEl.textContent = `Checked "${it.text}".`; }
        did = true;
      });
      return did;
    }
  
    function handleVoice(s) {
      let changed = false;
  
      // Learning
      if (s.startsWith('this means ')) {
        const itemName = s.slice(11);
        if (lastUnknownUtterance) {
          addAlias(lastUnknownUtterance, itemName);
          lastUnknownUtterance = '';
        } else {
          statusEl.textContent = 'No recent unknown phrase to learn from.';
        }
        return true;
      }
      if (s.startsWith('learn ')) {
        const m = s.match(/^learn\s+(.+?)\s+(?:for|to)\s+(.+)$/);
        if (m) { addAlias(m[1], m[2]); return true; }
      }
      if (s.startsWith('alias ')) {
        const m = s.match(/^alias\s+(.+?)\s+(?:to|for)\s+(.+)$/);
        if (m) { addAlias(m[1], m[2]); return true; }
      }
  
      // Global
      if (s === 'check all')   { setAll(true);  return (changed = true); }
      if (s === 'uncheck all' || s === 'reset') { setAll(false); return (changed = true); }
      if (s === 'unhighlight all' || s === 'clear highlights' || s === 'clear highlight' || s === 'remove highlights') {
        unhighlightAll(); return (changed = true);
      }
  
      // Specific
      if (s.startsWith('unhighlight '))      { unhighlightByText(s.slice(12)); return (changed = true); }
      if (s.startsWith('remove highlight ')) { unhighlightByText(s.slice(16)); return (changed = true); }
      if (s.startsWith('uncheck '))          { toggleByText(s.slice(8), false); return (changed = true); }
      if (s.startsWith('check '))            { toggleByText(s.slice(6), true);  return (changed = true); }
      if (s.startsWith('sub '))              { highlightByText(s.slice(4), { uncheckIfChecked: true, clearOthers: false }); return (changed = true); }
  
      const hits = matchItems(s);
      if (hits.length) {
        hits.forEach(it => {
          if (it.li.classList.contains('highlighted')) checkAndUnhighlight(it);
          else { setItem(it, true); statusEl.textContent = `Checked "${it.text}".`; }
        });
        return true;
      }
  
      return false;
    }
  
    // =========================
    // Setters
    // =========================
    function setItem(it, checked) {
      it.cb.checked = !!checked;
      it.li.classList.toggle('done', !!checked);
    }
    function setAll(checked) {
      items.forEach(it => setItem(it, checked));
      if (checked) items.forEach(it => it.li.classList.remove('highlighted'));
      statusEl.textContent = checked ? 'Checked all.' : 'Unchecked all.';
    }
  
    // =========================
    // Init
    // =========================
    rescanItems();
    refreshItemDatalist();
    loadState();
    rescanItems();
  
    // Mic
    micBtn.addEventListener('click', () => recognizing ? stop() : start());
  
    // Security hint
    if (!SR) statusEl.textContent = 'SpeechRecognition not supported in this browser.';
    else if (!isSecure) statusEl.textContent = 'Microphone needs HTTPS or http://localhost for voice.';
  })();
  
  
  
  
  
  
  
  