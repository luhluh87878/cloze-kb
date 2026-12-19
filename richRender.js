/* =========================================================
   richRender.js｜表格、LaTeX 公式與特殊字元渲染引擎
   保留原文精確字元索引 [start, end]，不破壞題庫與空格定位
   ========================================================= */

let katexLib = (typeof window !== 'undefined' && window.katex) ? window.katex : null;
if (typeof window !== 'undefined' && !katexLib) {
  import('https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.mjs')
    .then((mod) => {
      katexLib = mod.default || mod;
      window.katex = katexLib;
    })
    .catch(() => {
      // 離線時自動使用內建輕量公式備援渲染
    });
}

const SEP_ROW_RE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/;

function isPipeTableLine(line) {
  const trimmed = line.trim();
  if (!trimmed) return false;
  if (!trimmed.includes('|')) return false;
  // 至少包含兩個 | 或符合分隔線格式
  const pipeCount = (trimmed.match(/\|/g) || []).length;
  return pipeCount >= 2 || SEP_ROW_RE.test(trimmed);
}

function parseTableAlignments(sepLine) {
  const cells = splitPipeCellsWithOffsets(sepLine, 0);
  return cells.map((c) => {
    const t = sepLine.slice(c.start, c.end).trim();
    if (t.startsWith(':') && t.endsWith(':')) return 'center';
    if (t.endsWith(':')) return 'right';
    return 'left';
  });
}

function splitPipeCellsWithOffsets(lineText, lineStartOffset) {
  const cells = [];
  let i = 0;
  const len = lineText.length;
  // 跳過前導空白與第一個 |
  while (i < len && /\s/.test(lineText[i])) i++;
  if (i < len && lineText[i] === '|') i++;

  // 若行尾有 |，排除最後一個空尾段
  let effectiveEnd = len;
  let k = len - 1;
  while (k >= i && /\s/.test(lineText[k])) k--;
  if (k >= i && lineText[k] === '|') effectiveEnd = k;

  let cellStart = i;
  for (let p = i; p <= effectiveEnd; p++) {
    if (p === effectiveEnd || lineText[p] === '|') {
      let s = cellStart;
      let e = p;
      while (s < e && /\s/.test(lineText[s])) s++;
      while (e > s && /\s/.test(lineText[e - 1])) e--;
      cells.push({
        start: lineStartOffset + s,
        end: lineStartOffset + e,
      });
      cellStart = p + 1;
    }
  }
  return cells;
}

/**
 * 將原文切分為具備精確 [start, end] 偏移量的「段落」或「Markdown 表格」區塊
 */
export function parseRichBlocks(content) {
  const text = String(content || '');
  const lines = [];
  let pos = 0;
  while (pos < text.length) {
    const nl = text.indexOf('\n', pos);
    const end = nl === -1 ? text.length : nl;
    lines.push({ start: pos, end, text: text.slice(pos, end) });
    if (nl === -1) break;
    pos = nl + 1;
  }

  const blocks = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.text.trim()) {
      i++;
      continue;
    }

    // 偵測 Markdown 表格（至少 2 行且第 2 行為 | --- | 分隔線，或連續 2+ 行 pipe 表格）
    if (
      isPipeTableLine(line.text) &&
      i + 1 < lines.length &&
      (SEP_ROW_RE.test(lines[i + 1].text) || isPipeTableLine(lines[i + 1].text))
    ) {
      const tableStart = line.start;
      const rows = [];
      let alignments = [];
      let hasHeader = false;

      let j = i;
      while (j < lines.length && isPipeTableLine(lines[j].text)) {
        const cur = lines[j];
        if (j === i + 1 && SEP_ROW_RE.test(cur.text)) {
          hasHeader = true;
          alignments = parseTableAlignments(cur.text);
          j++;
          continue;
        }
        rows.push({
          isHeader: hasHeader ? false : (j === i && i + 1 < lines.length && SEP_ROW_RE.test(lines[i + 1].text)),
          start: cur.start,
          end: cur.end,
          cells: splitPipeCellsWithOffsets(cur.text, cur.start),
        });
        j++;
      }

      if (rows.length > 0 && hasHeader) {
        rows[0].isHeader = true;
      }

      blocks.push({
        type: 'table',
        start: tableStart,
        end: lines[j - 1].end,
        alignments,
        rows,
      });
      i = j;
      continue;
    }

    // 一般段落：將非空、非表格的連續行合併為同一個邏輯區塊（或逐段呈現）
    blocks.push({
      type: 'paragraph',
      start: line.start,
      end: line.end,
    });
    i++;
  }

  return blocks;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fallbackLatexToHtml(tex) {
  let s = escapeHtml(tex);
  s = s.replace(/\\text\{([^{}]*)\}/g, '$1');
  s = s.replace(/\\(?:mathrm|textbf|mathbf)\{([^{}]*)\}/g, '$1');
  // 支援 \frac{a}{b} 堆疊分數
  for (let i = 0; i < 3; i++) {
    s = s.replace(
      /\\(?:frac|dfrac|tfrac)\{([^{}]*)\}\{([^{}]*)\}/g,
      '<span class="math-frac"><span class="math-num">$1</span><span class="math-den">$2</span></span>'
    );
  }
  s = s.replace(/\\times/g, '×')
    .replace(/\\div/g, '÷')
    .replace(/\\pm/g, '±')
    .replace(/\\cdot/g, '·')
    .replace(/\\sim/g, '~')
    .replace(/\\approx/g, '≈')
    .replace(/\\geq?/g, '≥')
    .replace(/\\leq?/g, '≤')
    .replace(/\\neq/g, '≠')
    .replace(/\\implies/g, '⇒')
    .replace(/\\iff/g, '⇔')
    .replace(/\\(?:to|rightarrow)/g, '→')
    .replace(/\\leftarrow/g, '←')
    .replace(/\\Delta/g, 'Δ')
    .replace(/\\alpha/g, 'α')
    .replace(/\\beta/g, 'β')
    .replace(/\\gamma/g, 'γ')
    .replace(/\\%/g, '%')
    .replace(/\\ /g, ' ')
    .replace(/_\{([^{}]*)\}/g, '<sub>$1</sub>')
    .replace(/\^\{([^{}]*)\}/g, '<sup>$1</sup>')
    .replace(/_([A-Za-z0-9])/g, '<sub>$1</sub>')
    .replace(/\^([A-Za-z0-9])/g, '<sup>$1</sup>');
  return s;
}

/**
 * 嘗試使用 KaTeX 渲染單一公式字串（若未載入 KaTeX 或離線則使用輕量 HTML/Unicode 備援）
 */
export function renderFormulaHtml(tex, displayMode = false) {
  const k = katexLib || (typeof window !== 'undefined' ? window.katex : null);
  if (k && typeof k.renderToString === 'function') {
    try {
      return k.renderToString(tex, {
        displayMode,
        output: 'html',
        throwOnError: false,
        strict: false,
      });
    } catch {
      return fallbackLatexToHtml(tex);
    }
  }
  return fallbackLatexToHtml(tex);
}

const LATEX_CMD_RE = /\\(?:text|textbf|mathrm|mathbf|frac|dfrac|tfrac|sqrt|sum|prod|int|lim|sim|approx|ge|geq|le|leq|neq|equiv|times|div|pm|mp|cdot|implies|iff|to|rightarrow|leftarrow|leftrightarrow|Delta|alpha|beta|gamma|delta|theta|lambda|mu|pi|sigma|omega|circ|degree)\b/;

function appendBareLatexOrText(container, text) {
  if (!text) return;
  if (!LATEX_CMD_RE.test(text)) {
    container.appendChild(document.createTextNode(text));
    return;
  }

  // 若整段為獨立公式（例如不含括號外 CJK 或含 \frac/\implies/= 等），直接以區塊公式渲染
  const trimmed = text.trim();
  const strippedTextCmd = trimmed.replace(/\\text\{[^{}]*\}/g, '');
  const hasCjkOutsideText = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(strippedTextCmd);
  if (!hasCjkOutsideText && (trimmed.includes('\\frac') || trimmed.includes('\\implies') || trimmed.includes('='))) {
    const html = renderFormulaHtml(trimmed, true);
    if (html) {
      const div = document.createElement('div');
      div.className = 'math-block';
      div.innerHTML = html;
      container.appendChild(div);
      return;
    }
  }

  // 混合中文字句時，擷取連續 ASCII/LaTeX 數學片段（保留 \text{...} 內中文）
  const bareRe = /(?:\\text\{[^{}]*\}|[A-Za-z0-9_^{}()[\]=+\-*/.,%<>|\\ ])+/g;
  let lastIdx = 0;
  let m;
  while ((m = bareRe.exec(text)) !== null) {
    const seg = m[0];
    if (!LATEX_CMD_RE.test(seg)) continue;

    // 修剪前後空白
    const leadWs = seg.match(/^\s*/)[0].length;
    const trailWs = seg.match(/\s*$/)[0].length;
    const start = m.index + leadWs;
    const end = m.index + seg.length - trailWs;
    if (end <= start) continue;

    if (start > lastIdx) {
      container.appendChild(document.createTextNode(text.slice(lastIdx, start)));
    }
    const expr = text.slice(start, end);
    const html = renderFormulaHtml(expr, false);
    if (html) {
      const span = document.createElement('span');
      span.className = 'math-inline';
      span.innerHTML = html;
      container.appendChild(span);
    } else {
      container.appendChild(document.createTextNode(expr));
    }
    lastIdx = end;
  }

  if (lastIdx < text.length) {
    container.appendChild(document.createTextNode(text.slice(lastIdx)));
  }
}

/**
 * 將純文字片段中的 $$...$$、\[...\]、\(...\)、$...$、裸 LaTeX 與 `code` 轉為 DOM 節點
 */
export function appendFormattedText(container, text) {
  if (!text) return;
  const tokenRe = /(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|\$(?!\s)([^\$\n]+?)(?<!\s)\$|`([^`\n]+?)`)/g;
  let lastIdx = 0;
  let match;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIdx) {
      appendBareLatexOrText(container, text.slice(lastIdx, match.index));
    }
    const full = match[0];

    if (full.startsWith('$$') && full.endsWith('$$')) {
      const tex = full.slice(2, -2).trim();
      const html = renderFormulaHtml(tex, true);
      if (html) {
        const div = document.createElement('div');
        div.className = 'math-block';
        div.innerHTML = html;
        container.appendChild(div);
      } else {
        container.appendChild(document.createTextNode(full));
      }
    } else if (full.startsWith('\\[') && full.endsWith('\\]')) {
      const tex = full.slice(2, -2).trim();
      const html = renderFormulaHtml(tex, true);
      if (html) {
        const div = document.createElement('div');
        div.className = 'math-block';
        div.innerHTML = html;
        container.appendChild(div);
      } else {
        container.appendChild(document.createTextNode(full));
      }
    } else if (full.startsWith('\\(') && full.endsWith('\\)')) {
      const tex = full.slice(2, -2).trim();
      const html = renderFormulaHtml(tex, false);
      if (html) {
        const span = document.createElement('span');
        span.className = 'math-inline';
        span.innerHTML = html;
        container.appendChild(span);
      } else {
        container.appendChild(document.createTextNode(full));
      }
    } else if (full.startsWith('$') && full.endsWith('$')) {
      const tex = full.slice(1, -1).trim();
      const html = renderFormulaHtml(tex, false);
      if (html) {
        const span = document.createElement('span');
        span.className = 'math-inline';
        span.innerHTML = html;
        container.appendChild(span);
      } else {
        container.appendChild(document.createTextNode(full));
      }
    } else if (full.startsWith('`') && full.endsWith('`')) {
      const code = document.createElement('code');
      code.className = 'inline-code';
      code.textContent = full.slice(1, -1);
      container.appendChild(code);
    }

    lastIdx = match.index + full.length;
  }

  if (lastIdx < text.length) {
    appendBareLatexOrText(container, text.slice(lastIdx));
  }
}

/**
 * 在 [segStart, segEnd] 範圍內交錯渲染公式／文字與互動區間（空格／標亮／批改結果）
 */
export function renderSegmentWithSpans(container, content, segStart, segEnd, spans, renderSpanFn) {
  let cursor = segStart;
  for (const span of spans) {
    if (span.start < cursor || span.end > segEnd) continue;
    if (span.start > cursor) {
      appendFormattedText(container, content.slice(cursor, span.start));
    }
    const node = renderSpanFn(span);
    if (node) container.appendChild(node);
    cursor = span.end;
  }
  if (cursor < segEnd) {
    appendFormattedText(container, content.slice(cursor, segEnd));
  }
}

/**
 * 渲染整個 Rich 區塊（支援表格與公式）到指定父容器
 */
export function renderRichContent(container, content, spans, renderSpanFn, options = {}) {
  const { focusQuestions = null, viewMode = 'full' } = options;
  const blocks = parseRichBlocks(content);

  if (viewMode === 'focus' && Array.isArray(focusQuestions)) {
    const blockHasQ = blocks.map((b) =>
      focusQuestions.some((q) => q.start >= b.start && q.end <= b.end)
    );
    const showFlags = blocks.map((_, idx) =>
      blockHasQ[idx]
      || (idx > 0 && blockHasQ[idx - 1])
      || (idx + 1 < blocks.length && blockHasQ[idx + 1])
    );

    let omittedBefore = false;
    blocks.forEach((block, idx) => {
      if (!showFlags[idx]) {
        if (!omittedBefore) {
          const elip = document.createElement('p');
          elip.className = 'prose-para para-ellipsis';
          elip.textContent = '⋯';
          container.appendChild(elip);
          omittedBefore = true;
        }
        return;
      }
      omittedBefore = false;
      renderSingleBlock(container, content, block, spans, renderSpanFn, !blockHasQ[idx]);
    });
    return;
  }

  for (const block of blocks) {
    renderSingleBlock(container, content, block, spans, renderSpanFn, false);
  }
}

function renderSingleBlock(container, content, block, spans, renderSpanFn, isContextOnly) {
  if (block.type === 'table') {
    const wrap = document.createElement('div');
    wrap.className = 'rich-table-wrap';
    const table = document.createElement('table');
    table.className = 'rich-table';

    const headerRows = block.rows.filter((r) => r.isHeader);
    const bodyRows = block.rows.filter((r) => !r.isHeader);

    if (headerRows.length > 0) {
      const thead = document.createElement('thead');
      for (const r of headerRows) {
        thead.appendChild(buildTableRow(content, r, block.alignments, spans, renderSpanFn, true));
      }
      table.appendChild(thead);
    }

    if (bodyRows.length > 0) {
      const tbody = document.createElement('tbody');
      for (const r of bodyRows) {
        tbody.appendChild(buildTableRow(content, r, block.alignments, spans, renderSpanFn, false));
      }
      table.appendChild(tbody);
    }

    wrap.appendChild(table);
    container.appendChild(wrap);
    return;
  }

  const p = document.createElement('p');
  p.className = `prose-para ${isContextOnly ? 'para-context' : ''}`;
  const blockSpans = spans.filter((s) => s.start >= block.start && s.end <= block.end);
  renderSegmentWithSpans(p, content, block.start, block.end, blockSpans, renderSpanFn);
  container.appendChild(p);
}

function buildTableRow(content, row, alignments, spans, renderSpanFn, isHeader) {
  const tr = document.createElement('tr');
  row.cells.forEach((cell, colIdx) => {
    const td = document.createElement(isHeader ? 'th' : 'td');
    const align = alignments[colIdx];
    if (align) td.style.textAlign = align;
    const cellSpans = spans.filter((s) => s.start >= cell.start && s.end <= cell.end);
    renderSegmentWithSpans(td, content, cell.start, cell.end, cellSpans, renderSpanFn);
    tr.appendChild(td);
  });
  return tr;
}
