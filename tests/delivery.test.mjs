import assert from 'node:assert/strict';
import { test } from 'node:test';
import { brokenLinks, evaluationMismatches, findSecrets, isPng, missingFiles, orphanImages, pendingMarks } from '../scripts/validate-delivery.mjs';

// Montados em pedaços para este arquivo não ser apontado pela própria conferência.
const FAKE = { gemini: 'AIza' + 'x'.repeat(35), geminiNew: 'AQ.' + 'Ab1'.repeat(16), slack: 'xoxb-' + '1234567890-1234567890-abcdefABCDEF', n8n: 'eyJ' + 'hbGciOiJIUzI1NiJ9.eyJ' + 'zdWIiOiIxMjM0NTY3ODkwIn0.' + 'a'.repeat(43) };

test('acha cada formato de segredo e diz onde, sem repetir o valor', () => {
  for (const [name, value] of Object.entries(FAKE)) {
    const [found] = findSecrets('config.json', `linha 1\n"key": "${value}"`);
    assert.match(found, /^config\.json:2 /, name);
    assert.ok(!found.includes(value), name);
  }
});

test('acha um valor do .env mesmo sem formato conhecido', () => {
  assert.equal(findSecrets('a.md', 'senha: abc123def456ghi789', { POSTGRES_PASSWORD: 'abc123def456ghi789' }).length, 1);
  assert.deepEqual(findSecrets('a.md', 'texto comum', { POSTGRES_PASSWORD: 'abc123def456ghi789', VAZIA: '' }), []);
});

test('exemplo curto de documentação não é segredo', () => {
  assert.deepEqual(findSecrets('a.md', 'chaves `AIza...`, `AQ....` e tokens `xox...`, `xoxb-...`'), []);
});

test('reconhece PNG pela assinatura, não pela extensão', () => {
  assert.equal(isPng(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])), true);
  assert.equal(isPng(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), false);
});

const README = '[guia](n8n/SETUP.md#passo) [site](https://exemplo.com) [aqui](#sumario)\n![Tela](docs/images/a.png)';

test('aponta link relativo quebrado e ignora site e âncora', () => {
  assert.deepEqual(brokenLinks('README.md', README, (file) => file === 'docs/images/a.png'), ['README.md aponta para n8n/SETUP.md, que não existe']);
  assert.deepEqual(brokenLinks('n8n/GUIA.md', '[volta](../README.md)', (file) => file === 'README.md'), []);
});

test('aponta print que ninguém mostra e arquivo que falta', () => {
  assert.deepEqual(orphanImages(README, ['a.png', 'b.png']), ['docs/images/b.png não aparece no README']);
  assert.deepEqual(missingFiles(['x.md', 'y.md'], (file) => file === 'x.md'), ['Falta y.md']);
});

test('aponta marcação de pendência esquecida', () => {
  assert.deepEqual(pendingMarks('README.md', 'ok\n| 1 | PENDENTE |'), ['README.md:2 ainda está PENDENTE']);
});

test('números de avaliação do README têm de ser os do banco', () => {
  const table = '| Documento certo entre os encontrados | 100% | 90% |\n| Classe da falha certa | 89% | 80% |\n| Só fontes consultadas de verdade | 100% | – |\n| Resultado esperado | 92% | – |';
  const row = { doc_hit_rate: 1, class_hit_rate: 0.89, valid_sources_rate: 1, outcome_hit_rate: 0.92 };
  assert.deepEqual(evaluationMismatches(table, row), []);
  assert.deepEqual(evaluationMismatches(table, { ...row, class_hit_rate: 0.78 }), ['Classe da falha certa: o README diz 89%, o banco diz 78%']);
  assert.deepEqual(evaluationMismatches('', row).length, 4);
});
