import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { allWorkflows } from '../lib/workflows.mjs';

const IDS = {
  'incident-response': 'incidentResponse',
  'incident-investigation': 'incidentInvestigation',
  'mcp-ops-server': 'mcpOpsServer',
  'mcp-get-execution-error': 'mcpGetExecutionError',
  'knowledge-ingestion': 'knowledgeIngestion',
  'error-handler': 'errorHandler',
  'evaluation-run': 'evaluationRun',
  'order-sync': 'orderSync',
  'mock-orders-api': 'mockOrdersApi',
  'ticket-triage': 'ticketTriage',
  'manual-incident': 'manualIncident',
};
const ERROR_WORKFLOWS = { orderSync: 'incidentResponse', incidentResponse: 'errorHandler', mcpOpsServer: 'errorHandler' };
const HTTP_REQUESTS = ['orderSync/Fetch orders', 'incidentResponse/Retry execution'];
const SECRET = /AIza[\w-]{20,}|AQ\.[\w-]{20,}|xox[abp]-[\w-]{8,}|Bearer [\w.-]{16,}|eyJ[\w-]{20,}/;

const credentials = new Map(JSON.parse(fs.readFileSync('configs/credentials.template.json', 'utf8')).map((c) => [c.id, c]));
const workflows = allWorkflows();

test('existem os workflows da demonstração', () => {
  const names = workflows.map(({ file }) => file);
  for (const name of ['order-sync', 'mock-orders-api', 'ticket-triage', 'incident-response']) assert.ok(names.includes(name), name);
});

// O n8n só publica um fluxo depois dos que ele chama. Em um ciclo, nenhum dos dois é publicado.
test('fluxos não se chamam em círculo por referência fixa', () => {
  const calls = new Map(workflows.map(({ workflow }) => [workflow.id, workflow.nodes
    .map(({ parameters }) => parameters.workflowId?.value).filter((id) => id && !id.startsWith('='))]));
  const visit = (id, path) => {
    assert.ok(!path.includes(id), [...path, id].join(' > '));
    for (const next of calls.get(id) ?? []) visit(next, [...path, id]);
  };
  for (const id of calls.keys()) visit(id, []);
});

for (const { file, workflow } of workflows) {
  test(`${file}: nome e ID são os do projeto`, () => {
    assert.equal(workflow.name, file);
    assert.equal(workflow.id, IDS[file]);
  });

  test(`${file}: conexões apontam para nós existentes e nenhum nó fica solto`, () => {
    const names = new Set(workflow.nodes.map(({ name }) => name));
    assert.equal(names.size, workflow.nodes.length, 'nomes repetidos');
    const linked = new Set();
    for (const [source, outputs] of Object.entries(workflow.connections)) {
      for (const target of Object.values(outputs).flat(2).filter(Boolean)) {
        for (const name of [source, target.node]) {
          assert.ok(names.has(name), `${name} não existe`);
          linked.add(name);
        }
      }
    }
    const loose = workflow.nodes.filter(({ name, type }) => !linked.has(name) && !type.endsWith('.stickyNote'));
    assert.deepEqual(loose.map(({ name }) => name), []);
  });

  test(`${file}: credenciais existem no template`, () => {
    for (const { name, credentials: used = {} } of workflow.nodes) {
      for (const [type, { id, name: label }] of Object.entries(used)) {
        assert.deepEqual({ type: credentials.get(id)?.type, name: credentials.get(id)?.name }, { type, name: label }, name);
      }
    }
  });

  test(`${file}: sem segredo no texto`, () => {
    assert.doesNotMatch(JSON.stringify(workflow), SECRET);
  });

  test(`${file}: HTTP Request só onde não há nó nativo`, () => {
    const used = workflow.nodes.filter(({ type }) => type.endsWith('.httpRequest')).map(({ name }) => `${workflow.id}/${name}`);
    assert.deepEqual(used.filter((name) => !HTTP_REQUESTS.includes(name)), []);
  });

  test(`${file}: error workflow é o do desenho`, () => {
    assert.equal(workflow.settings.errorWorkflow, ERROR_WORKFLOWS[workflow.id]);
  });
}
