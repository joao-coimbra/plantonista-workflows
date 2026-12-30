import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { allWorkflows, loadWorkflow, runCode } from '../lib/workflows.mjs';

const source = fs.readFileSync('configs/mask-sensitive.js', 'utf8').trim();
const maskSensitive = new Function(`${source}\nreturn maskSensitive;`)();

const cases = {
  'fale com ana.silva@exemplo.com': 'fale com [email]',
  'CPF 123.456.789-09': 'CPF [cpf]',
  'cpf 12345678909': 'cpf [cpf]',
  'ligue (11) 98765-4321': 'ligue [phone]',
  'fone +5511987654321': 'fone [phone]',
  'fone +55 (11) 98765-4321.': 'fone [phone].',
  'fone (11) 98765 4321': 'fone [phone]',
  'fone 11 98765 4321': 'fone [phone]',
  'fone 11-98765-4321': 'fone [phone]',
  'fixo 11 3456-7890': 'fixo [phone]',
  'pedido 12 de 2026-12-27 10:00, 3f2504e0-4f89-11d3-9a0c-0305e82c3301, código +1200': 'pedido 12 de 2026-12-27 10:00, 3f2504e0-4f89-11d3-9a0c-0305e82c3301, código +1200',
  'Authorization: Bearer abc.def-123': 'Authorization: Bearer [token]',
  [`key=AIza${'x'.repeat(35)}`]: 'key=[api_key]',
  [`chave AQ.${'x'.repeat(40)}`]: 'chave [api_key]',
  [`token xoxb-${'1'.repeat(12)}`]: 'token [slack_token]',
  [`chave eyJ${'a'.repeat(20)}.eyJ${'b'.repeat(20)}.${'c'.repeat(20)}`]: 'chave [token]',
  'status 503 em 1200 ms, execução 41': 'status 503 em 1200 ms, execução 41',
  'em 2026-12-27, timestamp 1798398872227, modelo gemini-3.5-flash-lite': 'em 2026-12-27, timestamp 1798398872227, modelo gemini-3.5-flash-lite',
};

for (const [input, expected] of Object.entries(cases)) {
  test(`máscara: ${input}`, () => assert.equal(maskSensitive(input), expected));
}

test('valor ausente vira texto vazio', () => {
  assert.equal(maskSensitive(undefined), '');
  assert.equal(maskSensitive(null), '');
});

test('ticket-triage mascara o erro antes de gravar', () => {
  const workflow = loadWorkflow('ticket-triage');
  assert.deepEqual(workflow.connections['Classify ticket'].main[1].map((target) => target.node), ['Mask error']);
  assert.deepEqual(workflow.connections['Mask error'].main[0].map((target) => target.node), ['Save error']);
  const mask = (error) => runCode('ticket-triage', 'Mask error', { input: [{ error }] });
  assert.deepEqual(mask('recusado para ana.silva@exemplo.com'), [{ error: 'recusado para [email]' }]);
  assert.deepEqual(mask({ message: 'CPF 123.456.789-09' }), [{ error: 'CPF [cpf]' }]);
});

test('todo nó Code que mascara usa a mesma função do arquivo', () => {
  for (const { file, workflow } of allWorkflows()) {
    for (const { name, parameters } of workflow.nodes) {
      if (parameters.jsCode?.includes('function maskSensitive')) assert.ok(parameters.jsCode.replaceAll('\r\n', '\n').includes(source.replaceAll('\r\n', '\n')), `${file}/${name}`);
    }
  }
});
