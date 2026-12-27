import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { loadWorkflow, node, runCode } from '../lib/workflows.mjs';

const EXPECTED = {
  runbooks: ['RB-01', 'RB-02', 'RB-03', 'RB-04', 'RB-05', 'RB-06'],
  services: ['SVC-order-sync', 'SVC-ticket-triage'],
  history: ['HIST-01', 'HIST-02', 'HIST-03'],
};
const KIND = { runbooks: 'runbook', services: 'service', history: 'history' };

const documents = Object.keys(EXPECTED).flatMap((folder) => {
  const dir = path.join('knowledge', folder);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((name) => name.endsWith('.md')).map((name) => {
    const [, header, body] = fs.readFileSync(path.join(dir, name), 'utf8').match(/^---\n([\s\S]+?)\n---\n([\s\S]+)$/) ?? [];
    assert.ok(header, `${name}: sem cabeçalho`);
    const fields = Object.fromEntries(header.split('\n').map((line) => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1).trim()]));
    return { folder, name, fields, body: body.trim() };
  });
});

for (const [folder, ids] of Object.entries(EXPECTED)) {
  test(`${folder}: os documentos do desenho existem`, () => {
    assert.deepEqual(documents.filter((d) => d.folder === folder).map((d) => d.fields.doc_id).sort(), [...ids].sort());
  });
}

for (const { folder, name, fields, body } of documents) {
  test(`${name}: cabeçalho e tamanho`, () => {
    assert.equal(fields.kind, KIND[folder]);
    assert.ok(name.startsWith(fields.doc_id), 'doc_id diferente do nome do arquivo');
    assert.ok(fields.title);
    assert.equal(Boolean(fields.workflow), folder === 'services', 'só as fichas têm workflow');
    assert.ok(body.length <= 1400, `${body.length} caracteres`);
  });

  if (folder === 'runbooks') {
    test(`${name}: seções e link para a documentação`, () => {
      for (const section of ['Sintoma', 'Causa', 'Verificação', 'Correção']) assert.match(body, new RegExp(`^## ${section}$`, 'm'));
      assert.match(body, /https:\/\//);
    });
  }
}

const files = documents.map(({ folder, name }) => ({ data: fs.readFileSync(path.join('knowledge', folder, name), 'utf8') }));

test('a ingestão separa cabeçalho e texto e define a camada de busca', () => {
  const rows = runCode('knowledge-ingestion', 'Parse header', { input: files, executionId: '77' });
  assert.equal(rows.length, 11);
  const tiers = Object.fromEntries(rows.map(({ doc_id, tier }) => [doc_id, tier]));
  assert.equal(tiers['RB-04'], 'curated');
  assert.equal(tiers['HIST-01'], 'curated');
  assert.equal(tiers['SVC-order-sync'], 'service');
  const sheet = rows.find(({ doc_id }) => doc_id === 'SVC-order-sync');
  assert.deepEqual({ kind: sheet.kind, workflow: sheet.workflow, ingestion_id: sheet.ingestion_id }, { kind: 'service', workflow: 'order-sync', ingestion_id: '77' });
  assert.ok(sheet.text.startsWith('# order-sync'), 'o cabeçalho não entra no texto');
});

test('arquivo salvo no Windows, com CRLF, é lido do mesmo jeito', () => {
  const [row] = runCode('knowledge-ingestion', 'Parse header', { input: [{ data: files[0].data.replaceAll('\n', '\r\n') }] });
  assert.equal(row.doc_id, documents[0].fields.doc_id);
});

test('documento sem cabeçalho interrompe a ingestão', () => {
  assert.throws(() => runCode('knowledge-ingestion', 'Parse header', { input: [{ data: '# Sem cabeçalho' }] }), /cabeçalho/);
});

test('a versão anterior só é apagada depois de gravar a nova, e uma única vez', () => {
  const workflow = loadWorkflow('knowledge-ingestion');
  assert.equal(workflow.connections['Save chunks'].main[0][0].node, 'Remove previous version');
  assert.equal(node(workflow, 'Remove previous version').executeOnce, true);
});
