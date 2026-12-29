import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseEnv } from 'node:util';
import { test } from 'node:test';
import { createEnv } from '../../scripts/env-init.mjs';
import { cleanWorkflow } from '../../scripts/n8n-export.mjs';
import { sql } from '../../scripts/lib/compose.mjs';
import { assertImported, inactiveWorkflowIds, loadWorkflows, renderCredentials, webhookWorkflowIds } from '../../scripts/setup.mjs';

const template = '[{"id":"mcpOpsToken","name":"MCP ops token","type":"httpBearerAuth","data":{"token":"${MCP_OPS_TOKEN}"}}]';

test('preenche segredos e recusa variável vazia', () => {
  assert.equal(renderCredentials(template, { MCP_OPS_TOKEN: 'a"b' })[0].data.token, 'a"b');
  assert.throws(() => renderCredentials(template, {}), /MCP_OPS_TOKEN/);
  assert.throws(() => renderCredentials(template, { MCP_OPS_TOKEN: '' }), /MCP_OPS_TOKEN/);
});

test('o template real cobre as oito credenciais e só usa variáveis do .env.example', () => {
  const real = fs.readFileSync('configs/credentials.template.json', 'utf8');
  const example = parseEnv(fs.readFileSync('.env.example', 'utf8'));
  const filled = Object.fromEntries(Object.keys(example).map((key) => [key, 'x']));
  assert.deepEqual(renderCredentials(real, filled).map((c) => c.id).sort(), [
    'geminiAccount', 'geminiDemoAccount', 'mcpOpsToken', 'n8nApiRead',
    'n8nApiRetry', 'postgresApp', 'postgresReader', 'slackAccount',
  ]);
});

test('uma só chave do Gemini abastece as duas credenciais, que falham separadas', () => {
  const real = JSON.parse(fs.readFileSync('configs/credentials.template.json', 'utf8'));
  const gemini = real.filter(({ type }) => type === 'googlePalmApi');
  assert.deepEqual(gemini.map(({ id, data }) => [id, data.apiKey]), [['geminiAccount', '${GEMINI_API_KEY}'], ['geminiDemoAccount', '${GEMINI_API_KEY}']]);
});

test('importação parcial é tratada como falha', () => {
  assert.doesNotThrow(() => assertImported('Successfully imported 8 credentials.', 8, 'credential'));
  assert.doesNotThrow(() => assertImported('Successfully imported 1 workflow.', 1, 'workflow'));
  assert.throws(() => assertImported('Successfully imported 7 credentials.', 8, 'credential'), /8/);
  assert.throws(() => assertImported('An error occurred while importing credentials.', 8, 'credential'), /An error occurred/);
});

test('a instalação sabe de quais fluxos esperar o webhook', () => {
  const flow = (id, active, ...types) => ({ id, active, nodes: types.map((type) => ({ type })) });
  assert.deepEqual(webhookWorkflowIds([
    flow('hook', true, 'n8n-nodes-base.webhook'),
    flow('form', true, 'n8n-nodes-base.postgres', 'n8n-nodes-base.formTrigger'),
    flow('mcp', true, '@n8n/n8n-nodes-langchain.mcpTrigger'),
    flow('desligado', false, 'n8n-nodes-base.webhook'),
    flow('semGatilho', true, 'n8n-nodes-base.respondToWebhook', 'n8n-nodes-base.errorTrigger'),
  ]), ['hook', 'form', 'mcp']);
  assert.deepEqual(webhookWorkflowIds(loadWorkflows()).sort(), ['manualIncident', 'mcpOpsServer', 'mockOrdersApi', 'orderSync', 'ticketTriage']);
});

test('a instalação percebe fluxo que devia estar ativo e não está', () => {
  const flows = [{ id: 'a', active: true }, { id: 'b', active: true }, { id: 'manual', active: false }];
  assert.deepEqual(inactiveWorkflowIds(flows, ['a']), ['b']);
  assert.deepEqual(inactiveWorkflowIds(flows, ['a', 'b', 'outro']), []);
});

test('todo fluxo ativo do repositório está ativo na instância', () => {
  assert.deepEqual(inactiveWorkflowIds(loadWorkflows(), sql('SELECT id FROM workflow_entity WHERE active').map(({ id }) => id)), []);
});

test('gera segredos aleatórios, deixa as chaves externas vazias e não sobrescreve', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'env-init-'));
  const target = path.join(dir, '.env');
  createEnv('.env.example', target);
  const env = parseEnv(fs.readFileSync(target, 'utf8'));
  const generated = ['N8N_ENCRYPTION_KEY', 'POSTGRES_PASSWORD', 'ONCALL_APP_PASSWORD', 'ONCALL_READER_PASSWORD', 'MCP_OPS_TOKEN', 'GRAFANA_ADMIN_PASSWORD'];
  for (const key of generated) assert.match(env[key], /^[a-f0-9]{48}$/, key);
  assert.equal(new Set(generated.map((key) => env[key])).size, 6);
  const external = Object.keys(env).filter((key) => !generated.includes(key)).sort();
  assert.deepEqual(external, ['GEMINI_API_KEY', 'N8N_API_KEY_READ', 'N8N_API_KEY_RETRY', 'SLACK_BOT_TOKEN']);
  for (const key of external) assert.equal(env[key], '', key);
  assert.throws(() => createEnv('.env.example', target), /já existe/);
  fs.rmSync(dir, { recursive: true });
});

test('a exportação remove o que muda a cada instância', () => {
  const cleaned = cleanWorkflow({
    id: 'orderSync', name: 'order-sync', active: true, nodes: [], connections: {}, settings: { errorWorkflow: 'incidentResponse' },
    createdAt: 'x', updatedAt: 'x', versionId: 'x', activeVersionId: 'x', activeVersion: {}, shared: [], staticData: {}, pinData: {}, meta: {}, versionCounter: 3, triggerCount: 1,
  });
  assert.deepEqual(Object.keys(cleaned), ['id', 'name', 'active', 'nodes', 'connections', 'settings']);
});
