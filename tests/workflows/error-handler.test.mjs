import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadWorkflow, node, runCode } from '../lib/workflows.mjs';

const HANDLER = 'error-handler';
const FAILED = { execution: { id: '446', error: { message: 'Slack error response: "channel_not_found"' }, lastNodeExecuted: 'Ask approval' }, workflow: { id: 'incidentResponse', name: 'incident-response' } };
const normalize = (json = FAILED) => runCode(HANDLER, 'Read error', { input: [json] })[0];
const alert = (saved, failed) => runCode(HANDLER, 'Build alert', { input: [saved], nodes: { 'Read error': [normalize(failed)] } })[0].text;

test('com incidente, o aviso diz qual era e como ficou', () => {
  const text = alert({ protocol: 'INC-7', previous_status: 'Awaiting_Approval', new_status: 'Expired' });
  assert.match(text, /^🚨 O plantonista falhou no INC-7\nO incidente passou de Awaiting_Approval para Expired\./);
  assert.match(text, /incident-response · Nó: Ask approval · Execução 446/);
  assert.match(text, /channel_not_found/);
});

test('falha depois de o incidente fechar não inventa mudança', () => {
  assert.match(alert({ protocol: 'INC-7', previous_status: 'Resolved', new_status: 'Resolved' }), /O incidente continua Resolved\./);
});

test('sem incidente, o aviso cita workflow, execução e erro', () => {
  const text = alert({});
  assert.match(text, /^🚨 Falha em incident-response\n/);
  assert.match(text, /Execução 446[\s\S]*channel_not_found/);
  assert.doesNotMatch(text, /INC-/);
});

test('com o banco fora, o aviso sai e diz que o incidente pode estar desatualizado', () => {
  // Nó que falha com "continuar" devolve o erro ou a própria entrada.
  for (const saved of [{ error: 'connect ECONNREFUSED' }, normalize()]) assert.match(alert(saved), /^🚨 Falha em incident-response\n[\s\S]*banco não respondeu/);
  const { onError, alwaysOutputData } = node(loadWorkflow(HANDLER), 'Fail incident');
  assert.deepEqual([onError, alwaysOutputData], ['continueRegularOutput', true]);
});

test('falha no gatilho não tem execução nem nó', () => {
  const failed = { trigger: { error: { message: 'Webhook sem resposta' } }, workflow: FAILED.workflow };
  assert.deepEqual(normalize(failed), { workflow_name: 'incident-response', execution_id: null, failed_node: null, error_message: 'Webhook sem resposta' });
  assert.match(alert({}, failed), /Nó: não informado · Sem execução/);
});

test('o erro sai mascarado, sem marcação do Slack e dentro do limite', () => {
  const failed = (message) => ({ ...FAILED, execution: { ...FAILED.execution, error: { message } } });
  assert.match(alert({}, failed('cliente ana@exemplo.com <!channel>')), /cliente \[email\] &lt;!channel&gt;/);
  const huge = alert({ protocol: 'INC-7', previous_status: 'Open', new_status: 'Investigation_Error' }, failed('<'.repeat(10_000)));
  assert.ok(huge.length <= 2900);
  assert.doesNotMatch(huge, /&(?!amp;|lt;|gt;)/);
});

test('quem avisa não tem outro fluxo para avisar por ele', () => {
  assert.equal(loadWorkflow(HANDLER).settings.errorWorkflow, undefined);
});
