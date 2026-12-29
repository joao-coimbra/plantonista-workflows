import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { setFault } from '../../scripts/fault.mjs';
import { sql } from '../../scripts/lib/compose.mjs';
import { trigger } from '../../scripts/trigger.mjs';
import { expectOrdersFailure } from '../lib/quiet.mjs';
import { connect, post } from '../lib/mcp.mjs';
import { runCode } from '../lib/workflows.mjs';

const summarize = (execution, execution_id = '41') => runCode('mcp-get-execution-error', 'Summarize error', {
  input: [execution], nodes: { 'Execution requested': [{ execution_id }] },
})[0];
const times = { startedAt: '2026-12-27T19:00:00.000Z', stoppedAt: '2026-12-27T19:00:01.250Z' };

test('execução que parou: nó, mensagem, duração e nós executados', () => {
  assert.deepEqual(summarize({ status: 'error', ...times, data: { resultData: {
    lastNodeExecuted: 'Fetch orders', error: { message: 'Service unavailable', description: 'service unavailable' },
    runData: { 'Sync request': [{ data: { main: [[{ json: {} }]] } }], 'Fetch orders': [{ error: { message: 'Service unavailable' } }] },
  } } }), {
    execution_id: '41', status: 'error', failed_node: 'Fetch orders', error_message: 'Service unavailable',
    duration_ms: 1250, nodes_executed: ['Sync request', 'Fetch orders'],
  });
});

const handled = (description) => ({ status: 'waiting', ...times, data: { resultData: {
  lastNodeExecuted: 'Show failure',
  runData: {
    'Ticket form': [{ data: { main: [[{ json: {} }]] } }],
    'Gemini demo model': [{ error: { message: 'Bad request - please check your parameters', description }, data: { ai_languageModel: [[{ json: {} }]] } }],
    'Classify ticket': [{ data: { main: [[], [{ json: { protocol: 'SUP-1', error: 'Bad request - please check your parameters' } }]] } }],
    'Save error': [{ data: { main: [[{ json: { protocol: 'SUP-1' } }]] } }],
  },
} } });

test('falha tratada: aponta o nó da IA e traz o motivo real, que só o subnó tem', () => {
  const result = summarize(handled('[400 Bad Request] API key not valid. Please pass a valid API key.'));
  assert.equal(result.failed_node, 'Classify ticket');
  assert.equal(result.error_message, 'Bad request - please check your parameters | Gemini demo model: [400 Bad Request] API key not valid. Please pass a valid API key.');
});

test('resposta cortada: mostra o motivo da parada do modelo e ignora a dica do parser', () => {
  const model = (finishReason) => [{ data: { ai_languageModel: [[{ json: { response: { generations: [[{ text: '{', generationInfo: { finishReason } }]] } } }]] } }];
  const run = (finishReason) => summarize({ status: 'waiting', ...times, data: { resultData: { lastNodeExecuted: 'Show failure', runData: {
    'Gemini demo model': model(finishReason),
    'Ticket schema': [{ error: { message: "Model output doesn't fit required format", description: "To continue the execution when this happens, change the 'On Error' parameter" }, data: { ai_outputParser: [[{ json: {} }]] } }],
    'Classify ticket': [{ data: { main: [[], [{ json: { error: "Model output doesn't fit required format" } }]] } }],
  } } } }).error_message;
  assert.equal(run('MAX_TOKENS'), "Model output doesn't fit required format | Gemini demo model: finishReason MAX_TOKENS");
  assert.equal(run('STOP'), "Model output doesn't fit required format");
});

test('a mensagem sai mascarada e com até 500 caracteres', () => {
  const { error_message } = summarize(handled(`Bearer segredo-123 de ana@exemplo.com ${'x'.repeat(900)}`));
  assert.equal(error_message.length, 500);
  assert.match(error_message, /Bearer \[token\] de \[email\]/);
});

test('execução sem erro devolve campos vazios', () => {
  const { failed_node, error_message } = summarize({ status: 'success', ...times, data: { resultData: { lastNodeExecuted: 'Save orders', runData: { 'Save orders': [{ data: { main: [[{ json: {} }]] } }] } } } });
  assert.deepEqual({ failed_node, error_message }, { failed_node: null, error_message: null });
});

test('execução inexistente não quebra, e outra recusa não se passa por inexistente', () => {
  assert.deepEqual(summarize({ error: 'The resource you are requesting could not be found' }, '999999'), { execution_id: '999999', error: 'not_found' });
  assert.deepEqual(summarize({ error: 'Authorization failed - please check your credentials' }), { execution_id: '41', error: 'unavailable' });
});

let client;
let failedExecution;
before(async () => {
  setFault('orders_api_down', true);
  const last = () => Number(sql(`SELECT coalesce(max(id), 0) AS id FROM execution_entity WHERE "workflowId" = 'orderSync' AND status = 'error'`)[0].id);
  const previous = last();
  const incident = expectOrdersFailure();
  await trigger('order-sync');
  for (let i = 0; i < 40 && last() === previous; i++) await sleep(500);
  failedExecution = last();
  assert.ok(failedExecution > previous, 'o order-sync não falhou');
  await incident.arrived().finally(incident.remove);
  client = await connect();
});
after(() => setFault('orders_api_down', false));

test('sem token, o servidor recusa', async () => {
  const { status } = await post({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  assert.ok([401, 403].includes(status), String(status));
});

test('publica exatamente as três ferramentas de leitura', async () => {
  const { tools } = await client.request('tools/list');
  assert.deepEqual(tools.map(({ name }) => name).sort(), ['find_recent_failures', 'get_execution_error', 'get_workflow_health']);
  assert.deepEqual(Object.keys(tools.find(({ name }) => name === 'find_recent_failures').inputSchema.properties).sort(), ['days', 'workflow_name']);
});

test('get_execution_error explica a falha real, cinco vezes seguidas', async () => {
  for (let i = 0; i < 5; i++) {
    const [result] = [await client.callTool('get_execution_error', { execution_id: String(failedExecution) })].flat();
    assert.equal(result.failed_node, 'Fetch orders');
    assert.match(result.error_message, /Service unavailable/);
  }
});

test('get_execution_error responde not_found para execução inexistente', async () => {
  const [result] = [await client.callTool('get_execution_error', { execution_id: '99999999' })].flat();
  assert.deepEqual(result, { execution_id: '99999999', error: 'not_found' });
});

test('find_recent_failures trata o nome como texto, não como SQL', async () => {
  assert.deepEqual(await client.callTool('find_recent_failures', { workflow_name: "x' OR '1'='1", days: 30 }), []);
});

test('get_workflow_health conta execuções e erros do fluxo', async () => {
  const [health] = await client.callTool('get_workflow_health', { workflow_name: 'order-sync' });
  assert.equal(health.workflow_name, 'order-sync');
  assert.ok(health.executions >= health.errors && health.errors >= 1, JSON.stringify(health));
});
