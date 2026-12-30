import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sql, sqlAsync, sqlTx } from '../../scripts/lib/compose.mjs';
import { lit, register } from '../lib/sql.mjs';

// Cada caso roda em uma transação desfeita, então o banco da demonstração não muda.
const LAST = '(SELECT max(id) FROM oncall.incidents)';
const move = (from, to, data = {}) => `SELECT oncall.move_incident(${LAST}, ${lit(from)}, ${lit(to)}, ${lit(data)}) AS moved`;
const toApproval = move(['Open'], 'Awaiting_Approval', { failure_class: 'upstream_unavailable' });
const incident = (columns = 'status') => `SELECT ${columns} FROM oncall.incidents WHERE id = ${LAST}`;
const one = (statements) => {
  const rows = sqlTx(statements);
  assert.equal(rows.length, 1);
  return rows[0];
};

/** Leva o incidente mais recente a um status, pelo caminho que ele teria na vida real. */
const PATHS = {
  Open: [],
  Awaiting_Approval: [toApproval],
  Manual_Action: [move(['Open'], 'Manual_Action')],
  Acting: [toApproval, `SELECT * FROM oncall.start_action(${LAST})`],
  Rejected: [toApproval, move(['Awaiting_Approval'], 'Rejected')],
  Resolved: [move(['Open'], 'Manual_Action'), move(['Manual_Action'], 'Resolved', { action_result: 'manual' })],
};

test('mesma falha com números, caixa e UUID diferentes tem a mesma impressão digital', () => {
  const [row] = sql(`SELECT
    oncall.fingerprint('w', 'n', 'Ticket 12 failed') = oncall.fingerprint('w', 'n', 'ticket 98 FAILED') AS same_number,
    oncall.fingerprint('w', 'n', 'id 3f2504e0-4f89-11d3-9a0c-0305e82c3301') = oncall.fingerprint('w', 'n', 'id a81bc81b-dead-4e5d-abff-90865d1e13b1') AS same_uuid,
    oncall.fingerprint('w', 'n', 'x') = oncall.fingerprint('w', 'other', 'x') AS other_node,
    oncall.fingerprint('w', NULL, NULL) IS NOT NULL AS accepts_null`);
  assert.deepEqual(row, { same_number: true, same_uuid: true, other_node: false, accepts_null: true });
});

test('a primeira falha abre um incidente com protocolo e uma ocorrência', () => {
  const row = one([register()]);
  assert.equal(row.decision, 'opened');
  assert.match(row.protocol, /^INC-\d+$/);
  assert.equal(row.occurrence_count, 1);
});

for (const status of ['Open', 'Awaiting_Approval', 'Manual_Action']) {
  test(`falha repetida em ${status} junta a ocorrência`, () => {
    const row = one([register(), ...PATHS[status], register({ execution_id: '42' })]);
    assert.equal(row.decision, 'joined');
    assert.equal(row.occurrence_count, 2);
  });
}

for (const status of ['Open', 'Awaiting_Approval', 'Manual_Action', 'Acting']) {
  test(`${status} com prazo vencido é encerrado e a falha abre outro`, () => {
    const rows = sqlTx([
      register(), ...PATHS[status],
      `UPDATE oncall.incidents SET active_until = now() - interval '1 second' WHERE id = ${LAST}`,
      register({ execution_id: '42' }),
      `SELECT status, closed_at IS NOT NULL AS closed FROM oncall.incidents WHERE workflow_id = 'wfTest' ORDER BY id`,
    ]);
    assert.deepEqual(rows, [{ status: 'Expired', closed: true }, { status: 'Open', closed: false }]);
  });
}

for (const [minutes, decision] of [[59, 'suppressed'], [61, 'opened']]) {
  test(`falha ${minutes} minutos depois de uma rejeição: ${decision}`, () => {
    const row = one([
      register(), ...PATHS.Rejected,
      `UPDATE oncall.incidents SET closed_at = now() - interval '${minutes} minutes' WHERE id = ${LAST}`,
      register({ execution_id: '42' }),
    ]);
    assert.equal(row.decision, decision);
  });
}

test('a ocorrência silenciada continua registrada no incidente encerrado', () => {
  const row = one([register(), ...PATHS.Rejected, register({ execution_id: '42' })]);
  assert.equal(row.decision, 'suppressed');
  assert.equal(row.occurrence_count, 2);
});

test('falha logo depois de resolvido abre outro incidente', () => {
  assert.equal(one([register(), ...PATHS.Resolved, register({ execution_id: '42' })]).decision, 'opened');
});

test('falha nova durante a ação abre outro incidente', () => {
  const rows = sqlTx([
    register(), ...PATHS.Acting, register({ execution_id: '42' }),
    `SELECT status FROM oncall.incidents WHERE workflow_id = 'wfTest' ORDER BY id`,
  ]);
  assert.deepEqual(rows.map((r) => r.status), ['Acting', 'Open']);
});

test('aviso de reexecução do plantonista só vira evento', () => {
  const row = one([
    register(), ...PATHS.Acting,
    register({ execution_id: '43', retry_of: '41' }),
    `SELECT (SELECT count(*)::int FROM oncall.incidents WHERE workflow_id = 'wfTest') AS incidents,
      (SELECT count(*)::int FROM oncall.occurrences WHERE incident_id = ${LAST}) AS occurrences,
      (SELECT count(*)::int FROM oncall.incident_events WHERE incident_id = ${LAST} AND step = 'retry_notice') AS notices`,
  ]);
  assert.deepEqual(row, { incidents: 1, occurrences: 1, notices: 1 });
});

test('reexecução que o plantonista não fez segue a regra comum', () => {
  assert.equal(one([register({ execution_id: '43', retry_of: '7' })]).decision, 'opened');
});

test('reexecução feita à mão que falha de novo não vira outra ocorrência do mesmo trabalho', () => {
  const setup = [register(), toApproval, register({ execution_id: '43', retry_of: '41', error_message: 'outro texto' })];
  const pending = sqlTx([...setup, `SELECT execution_id FROM oncall.start_action(${LAST})`]);
  assert.deepEqual(pending.map((r) => r.execution_id), ['41']);
  assert.equal(one([...setup, register({ execution_id: '44', retry_of: '43' })]).decision, 'retry_notice', 'segunda tentativa, feita a partir da primeira');
});

test('depois que o incidente fecha, uma reexecução à mão que falha segue a regra comum', () => {
  assert.equal(one([register(), ...PATHS.Resolved, register({ execution_id: '43', retry_of: '41' })]).decision, 'opened');
});

test('incidente de teste não se mistura com o real', () => {
  assert.equal(one([register(), register({ execution_id: '42', is_test: true })]).decision, 'opened');
});

test('a ação recebe as ocorrências pendentes uma única vez', () => {
  const setup = [register(), register({ execution_id: '42' }), toApproval];
  const first = sqlTx([...setup, `SELECT execution_id FROM oncall.start_action(${LAST})`]);
  assert.deepEqual(first.map((r) => r.execution_id), ['41', '42']);
  assert.equal(sqlTx([...setup, `SELECT * FROM oncall.start_action(${LAST})`, `SELECT * FROM oncall.start_action(${LAST})`]).length, 0);
});

test('aprovação com prazo vencido não executa nem registra aprovação', () => {
  const setup = [register(), toApproval, `UPDATE oncall.incidents SET active_until = now() - interval '1 second' WHERE id = ${LAST}`];
  assert.equal(sqlTx([...setup, `SELECT * FROM oncall.start_action(${LAST})`]).length, 0);
  const row = one([...setup, `SELECT * FROM oncall.start_action(${LAST})`, `SELECT
    (SELECT count(*)::int FROM oncall.incident_events WHERE incident_id = ${LAST} AND step = 'approved') AS approved,
    (SELECT count(*)::int FROM oncall.occurrences WHERE incident_id = ${LAST} AND retried_at IS NOT NULL) AS retried`]);
  assert.deepEqual(row, { approved: 0, retried: 0 });
});

test('aprovação com prazo vencido encerra o incidente, em vez de deixá-lo aberto', () => {
  const row = one([
    register(), toApproval, `UPDATE oncall.incidents SET active_until = now() - interval '1 second' WHERE id = ${LAST}`,
    `SELECT * FROM oncall.start_action(${LAST})`, incident('status, closed_at IS NOT NULL AS closed, decided_at IS NULL AS undecided'),
  ]);
  assert.deepEqual(row, { status: 'Expired', closed: true, undecided: true });
  // Um incidente que já saiu da espera por outro caminho não muda.
  assert.equal(one([register(), ...PATHS.Rejected, `SELECT * FROM oncall.start_action(${LAST})`, incident()]).status, 'Rejected');
});

const finish = (executionId, outcome) => `SELECT oncall.finish_occurrence((SELECT id FROM oncall.occurrences WHERE incident_id = ${LAST} AND execution_id = ${lit(executionId)}), ${lit(outcome)})`;

test('correção parcial fecha como Action_Failed e lista o que ficou', () => {
  const row = one([
    register(), register({ execution_id: '42' }), ...PATHS.Acting, finish('41', 'recovered'), finish('42', 'failed'),
    `SELECT * FROM oncall.finish_action(${LAST})`,
  ]);
  assert.deepEqual(row, { status: 'Action_Failed', recovered: 1, pending: [{ execution_id: '42', input_ref: null }] });
});

test('ocorrência que a ação não chegou a tratar também conta como pendente', () => {
  const row = one([register(), register({ execution_id: '42' }), ...PATHS.Acting, finish('41', 'recovered'), `SELECT * FROM oncall.finish_action(${LAST})`]);
  assert.equal(row.status, 'Action_Failed');
  assert.deepEqual(row.pending, [{ execution_id: '42', input_ref: null }]);
});

test('todas recuperadas fecha como Resolved', () => {
  const row = one([register(), ...PATHS.Acting, finish('41', 'recovered'), `SELECT * FROM oncall.finish_action(${LAST})`]);
  assert.deepEqual(row, { status: 'Resolved', recovered: 1, pending: [] });
});

test('"Já corrigi" resolve e marca as ocorrências como manuais', () => {
  const row = one([
    register(), ...PATHS.Resolved,
    `SELECT i.status, i.action_result, o.outcome, i.decided_at IS NOT NULL AS decided FROM oncall.incidents i JOIN oncall.occurrences o ON o.incident_id = i.id WHERE i.id = ${LAST}`,
  ]);
  assert.deepEqual(row, { status: 'Resolved', action_result: 'manual', outcome: 'manual', decided: true });
});

test('mudança a partir de um status inesperado é recusada', () => {
  assert.equal(one([register(), move(['Awaiting_Approval'], 'Rejected')]).moved, false);
  assert.equal(one([register(), move(['Awaiting_Approval'], 'Rejected'), incident()]).status, 'Open');
});

test('avaliação humana não altera o fechamento', () => {
  const row = one([
    register(), ...PATHS.Rejected,
    `UPDATE oncall.incidents SET closed_at = now() - interval '5 minutes' WHERE id = ${LAST}`,
    move(['Resolved', 'Rejected', 'Action_Failed'], 'Rejected', { feedback: 'correct' }),
    incident("status, feedback, closed_at = now() - interval '5 minutes' AS same_close"),
  ]);
  assert.deepEqual(row, { status: 'Rejected', feedback: 'correct', same_close: true });
});

test('o diagnóstico é gravado com o evento completo', () => {
  const data = {
    failure_class: 'upstream_unavailable', severity: 'high', probable_cause: 'A API caiu', recommendation: 'Reexecute', prerequisite: null,
    suggested_action: 'retry_execution', evidence: ['RB-04'], confidence: 0.86, tools_called: ['get_execution_error'],
  };
  const row = one([
    register(), move(['Open'], 'Awaiting_Approval', data),
    `SELECT i.failure_class, i.severity, i.probable_cause, i.recommendation, i.prerequisite, i.suggested_action, i.evidence, i.confidence,
      i.diagnosed_at IS NOT NULL AS diagnosed, i.active_until = now() + interval '30 minutes' AS deadline, e.detail->'tools_called' AS tools
     FROM oncall.incidents i JOIN oncall.incident_events e ON e.incident_id = i.id AND e.step = 'awaiting_approval' WHERE i.id = ${LAST}`,
  ]);
  const { tools_called, ...diagnosis } = data;
  assert.deepEqual(row, { ...diagnosis, diagnosed: true, deadline: true, tools: tools_called });
});

test('falha da investigação não conta como diagnóstico', () => {
  assert.equal(one([register(), move(['Open'], 'Investigation_Error'), incident('diagnosed_at')]).diagnosed_at, null);
});

for (const [from, to] of [
  ['Open', 'Investigation_Error'], ['Awaiting_Approval', 'Expired'], ['Manual_Action', 'Expired'], ['Acting', 'Action_Failed'], ['Resolved', 'Resolved'],
]) {
  test(`plantonista que falha em ${from} deixa o incidente em ${to}`, () => {
    const row = one([register({ response_execution_id: '901' }), ...PATHS[from], "SELECT previous_status, new_status FROM oncall.fail_incident('901', 'Slack fora')"]);
    assert.deepEqual(row, { previous_status: from, new_status: to });
  });
}

test('falha do plantonista sem incidente não devolve linha', () => {
  assert.equal(sqlTx(["SELECT * FROM oncall.fail_incident('execução desconhecida', 'x')"]).length, 0);
});

test('status fora da lista é recusado pelo banco', () => {
  assert.throws(() => sqlTx([register(), move(['Open'], 'Closed')]), /incidents_status_check/);
});

test('o usuário de leitura não acessa a tabela de incidentes', () => {
  assert.throws(() => sqlTx(['SET LOCAL ROLE oncall_reader', 'SELECT * FROM oncall.incidents']), /permission denied/);
});

test('o usuário do plantonista consegue registrar uma falha', () => {
  assert.equal(one(['SET LOCAL ROLE oncall_app', register()]).decision, 'opened');
});

// Segura a transação aberta por 1 segundo, para as duas chamadas se cruzarem sempre.
const held = (query) => query.replace('SELECT *', 'SELECT *, pg_sleep(1)::text');

test('duas falhas simultâneas geram um incidente', async () => {
  const workflow_id = `wfConcurrent${process.pid}`;
  try {
    const rows = await Promise.all(['exec-a', 'exec-b'].map((execution_id) => sqlAsync(held(register({ workflow_id, execution_id })))));
    assert.deepEqual(rows.map(([row]) => row.decision).sort(), ['joined', 'opened']);
  } finally {
    sql(`DELETE FROM oncall.incidents WHERE workflow_id = ${lit(workflow_id)} RETURNING id`);
  }
});
