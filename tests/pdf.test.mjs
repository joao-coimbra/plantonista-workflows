import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { fillSummary, hasPdftotext, headingsOf, OUTPUT, pagesOf, settle, SOURCE } from '../scripts/build-pdf.mjs';

const HTML = '<h1 class="pre">Resumo</h1><ol id="sumario"></ol><h1>1 Introdução</h1><h2>1.1 Um <code>nó</code></h2><h1 class="sem-numero">Referências</h1>';
const pages = [['capa'], ['resumo'], ['sumario', '1 introducao 4', '1.1 um no 4', 'referencias 5'], ['1 introducao', 'texto', '1.1 um no', 'texto'], ['referencias', 'fim']];

test('o sumário sai dos títulos, sem os pré-textuais', () => {
  assert.deepEqual(headingsOf(HTML), [{ level: 1, title: '1 Introdução' }, { level: 2, title: '1.1 Um nó' }, { level: 1, title: 'Referências' }]);
});

test('cada entrada recebe a página em que o título está, e não a do sumário', () => {
  const filled = fillSummary(HTML, pages);
  assert.deepEqual([...filled.matchAll(/<span class="pagina">(\d+)<\/span>/g)].map(([, page]) => Number(page)), [4, 4, 5]);
});

test('título que não aparece no PDF interrompe a geração', () => {
  assert.throws(() => fillSummary(HTML, pages.slice(0, 4)), /Referências/);
});

test('repete até as páginas pararem de mudar, com limite', () => {
  // Na primeira medição o sumário ainda está vazio, e o texto fica uma página antes.
  const shifted = [pages[0], pages[1], pages[3], pages[4]];
  const measures = [shifted, pages, pages];
  let calls = 0;
  assert.match(settle(HTML, () => measures[calls++]), /<span class="pagina">5<\/span>/);
  assert.equal(calls, 3);
  let flip = 0;
  assert.throws(() => settle(HTML, () => (flip++ % 2 ? pages : shifted)), /não estabilizou/);
});

test('no PDF entregue, cada título está na página que o sumário indica', { skip: hasPdftotext() ? false : 'pdftotext não encontrado' }, () => {
  const headings = headingsOf(fs.readFileSync(SOURCE, 'utf8'));
  const delivered = pagesOf(OUTPUT);
  const key = (text) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const summary = delivered.find((lines) => lines.includes('sumario'));
  assert.ok(headings.length >= 15);
  for (const { title } of headings) {
    const entry = summary.find((line) => line.startsWith(`${key(title)} `));
    const page = delivered[Number(entry?.match(/(\d+)$/)?.[1]) - 1];
    assert.ok(page?.includes(key(title)), `${title}: ${entry}`);
    assert.notEqual(page.indexOf(key(title)), page.length - 1, `${title} ficou solto no fim da página`);
  }
});
