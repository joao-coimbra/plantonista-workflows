import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sqlTx } from '../../scripts/lib/compose.mjs';
import { register } from '../lib/sql.mjs';

const NAMES = { workflow_id: 'orderSync', workflow_name: 'order-sync' };

test('v_recent_failures não mostra incidentes de teste', () => {
  const rows = sqlTx([
    'DELETE FROM oncall.incidents',
    register(NAMES),
    register({ ...NAMES, failed_node: 'Other', is_test: true }),
    'SELECT * FROM oncall.v_recent_failures',
  ]);
  assert.equal(rows.length, 1);
  assert.deepEqual(Object.keys(rows[0]).sort(), ['failure_class', 'feedback', 'opened_at', 'protocol', 'status', 'workflow_name']);
});

test('v_workflow_health soma as falhas tratadas, que o n8n marca como sucesso', () => {
  const [before, after] = [[], [register({ ...NAMES, source: 'handled', execution_id: '1' }), register({ ...NAMES, source: 'handled', execution_id: '2' }), register({ ...NAMES, source: 'crash', failed_node: 'Other' })]]
    .map((extra) => sqlTx(['DELETE FROM oncall.incidents', ...extra, "SELECT * FROM oncall.v_workflow_health WHERE workflow_name = 'order-sync'"])[0]);
  assert.equal(before.handled_failures, 0);
  assert.equal(after.handled_failures, 2);
  assert.equal(after.errors, before.errors);
});

test('v_recovered_executions segue a cadeia de reexecuções até a execução original', () => {
  const run = (id, retryOf, success) => `INSERT INTO public.execution_entity (id, finished, mode, status, "startedAt", "workflowId", "retryOf", "retrySuccessId")
    VALUES (${id}, false, 'webhook', 'error', now(), 'orderSync', ${retryOf ? `'${retryOf}'` : 'NULL'}, ${success ? `'${success}'` : 'NULL'})`;
  const rows = sqlTx([
    // 900001 falhou, foi refeita como 900002, que falhou, e a 900003 deu certo. 900004 nunca foi refeita.
    run(900001), run(900002, 900001, 900003), run(900004),
    'SET LOCAL ROLE oncall_app',
    "SELECT execution_id FROM oncall.v_recovered_executions WHERE execution_id LIKE '90000%' ORDER BY 1",
  ]);
  assert.deepEqual(rows.map((r) => r.execution_id), ['900001', '900002']);
});

test('o usuário de leitura consulta as views', () => {
  const rows = sqlTx(['SET LOCAL ROLE oncall_reader', 'SELECT (SELECT count(*) FROM oncall.v_recent_failures) >= 0 AS recent, (SELECT count(*) FROM oncall.v_workflow_health) >= 0 AS health']);
  assert.deepEqual(rows, [{ recent: true, health: true }]);
});
