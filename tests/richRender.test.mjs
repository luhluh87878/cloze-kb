import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRichBlocks, renderFormulaHtml } from '../richRender.js';

test('renderFormulaHtml converts bare LaTeX fractions and symbols cleanly even offline', () => {
  const html = renderFormulaHtml('\\frac{1}{2} \\times \\frac{1}{4} = \\frac{1}{8}');
  assert.ok(html.includes('math-frac'));
  assert.ok(html.includes('×'));
  assert.ok(!html.includes('\\frac'));
  assert.ok(!html.includes('\\times'));
});

test('parseRichBlocks parses Markdown table with exact cell offsets', () => {
  const content = [
    '前言說明：$\\Delta G = \\Delta H - T\\Delta S$',
    '',
    '| 反應類型 | 自由能變化 | 符號 |',
    '| :--- | :---: | ---: |',
    '| 放能反應 | $\\Delta G < 0$ | → |',
    '| 吸能反應 | $\\Delta G > 0$ | ← |',
  ].join('\n');

  const blocks = parseRichBlocks(content);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].type, 'paragraph');
  assert.equal(blocks[1].type, 'table');
  assert.deepEqual(blocks[1].alignments, ['left', 'center', 'right']);
  assert.equal(blocks[1].rows.length, 3);
  assert.equal(blocks[1].rows[0].isHeader, true);

  const firstBodyRow = blocks[1].rows[1];
  assert.equal(content.slice(firstBodyRow.cells[0].start, firstBodyRow.cells[0].end), '放能反應');
  assert.equal(content.slice(firstBodyRow.cells[1].start, firstBodyRow.cells[1].end), '$\\Delta G < 0$');
  assert.equal(content.slice(firstBodyRow.cells[2].start, firstBodyRow.cells[2].end), '→');
});

test('parseRichBlocks preserves offsets for cloze spans inside table cells', () => {
  const content = '| 術語 | 定義 |\n| --- | --- |\n| 主動運輸 | 需要消耗 ATP |';
  const target = '主動運輸';
  const start = content.indexOf(target);
  const end = start + target.length;

  const blocks = parseRichBlocks(content);
  const table = blocks[0];
  const cell = table.rows[1].cells[0];
  assert.ok(start >= cell.start && end <= cell.end);
  assert.equal(content.slice(start, end), target);
});
