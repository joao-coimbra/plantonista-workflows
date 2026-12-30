import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { sqlTx } from '../../scripts/lib/compose.mjs';
import { lit } from '../lib/sql.mjs';

const CLEAN = 'DELETE FROM oncall.incidents';
const KPIS = 'SELECT * FROM oncall.v_kpis_7d';
let sequence = 0;

/** Insere um incidente e suas ocorrências. `opened` é a idade em segundos; as outras datas são segundos depois dela. */
function incident({ status = 'Resolved', opened = 3600, diagnosed = null, closed = null, occurrences = [{}], approved = false, ...over } = {}) {
  const row = { fingerprint: `f${++sequence}`, status, source: 'crash', workflow_id: 'orderSync', workflow_name: 'order-sync', error_message: 'x', is_test: false, ...over };
  const at = (after) => (after === null ? 'NULL' : `now() - interval '${opened} seconds' + interval '${after} seconds'`);
  const link = (columns, values) => `(incident_id, ${columns}) VALUES ((SELECT max(id) FROM oncall.incidents), ${values})`;
  return [
    `INSERT INTO oncall.incidents (${Object.keys(row).join(', ')}, opened_at, diagnosed_at, closed_at)
     VALUES (${Object.values(row).map(lit).join(', ')}, ${at(0)}, ${at(diagnosed)}, ${at(closed)})`,
    ...occurrences.map(({ execution_id = null, outcome = null }) => `INSERT INTO oncall.occurrences ${link('seen_at, execution_id, outcome', `${at(0)}, ${lit(execution_id)}, ${lit(outcome)}`)}`),
    ...(approved ? [`INSERT INTO oncall.incident_events ${link('step', "'approved'")}`] : []),
  ];
}
const kpis = (...incidents) => sqlTx([CLEAN, ...incidents.flat(), KPIS]);

test('sem incidentes, uma linha com taxas vazias e sem divisão por zero', () => {
  assert.deepEqual(kpis(), [{
    total_incidents: 0, investigated_rate: null, silent_failures: 0, silent_rate: null, unresolved_occurrences: 0, diagnosis_p50_s: null,
    diagnosis_p95_s: null, resolution_avg_min: null, insufficient_rate: null, approval_rate: null, correct_rate: null,
  }]);
});

test('taxas contam cada incidente uma vez', () => {
  const [row] = kpis(
    incident({ status: 'Resolved', approved: true, feedback: 'correct', diagnosed: 10, closed: 600, occurrences: [{ outcome: 'recovered' }, { outcome: 'recovered' }] }),
    incident({ status: 'Rejected', feedback: 'incorrect', diagnosed: 20, closed: 100 }),
    incident({ status: 'Insufficient_Evidence' }),
    incident({ status: 'Investigation_Error' }),
  );
  assert.deepEqual([row.total_incidents, row.investigated_rate, row.insufficient_rate, row.approval_rate, row.correct_rate], [4, 0.75, 0.25, 0.5, 0.5]);
  assert.deepEqual([row.diagnosis_p50_s, row.diagnosis_p95_s, row.resolution_avg_min], [15, 19.5, 10]);
});

test('corrigir à mão não entra na taxa de aprovação', () => {
  const [row] = kpis(incident({ status: 'Resolved', action_result: 'manual' }), incident({ status: 'Action_Failed', approved: true }));
  assert.equal(row.approval_rate, 1);
});

test('silenciosa é a falha que o n8n não mostra como erro', () => {
  // As execuções entram na mesma transação, desfeita no fim.
  const execution = (id, status, deleted = 'NULL') => `INSERT INTO public.execution_entity (id, finished, mode, "startedAt", "workflowId", status, "deletedAt", "createdAt")
    VALUES (${id}, true, 'webhook', now(), 'orderSync', ${lit(status)}, ${deleted}, now())`;
  const [row] = sqlTx([
    CLEAN, execution(990001, 'success'), execution(990002, 'error'), execution(990003, 'crashed'), execution(990004, 'success', 'now()'),
    ...incident({ occurrences: ['990001', '990002', '990003', '990004', '990099', null].map((execution_id) => ({ execution_id })) }), KPIS,
  ]);
  // 990004 foi apagada e 990099 nunca existiu: não dá para afirmar nada sobre elas.
  assert.equal(row.silent_failures, 1);
  assert.equal(Number(row.silent_rate.toFixed(4)), 0.3333);
});

test('sem solução é o que não foi recuperado nem corrigido à mão', () => {
  const [row] = kpis(incident({ occurrences: [{ outcome: 'recovered' }, { outcome: 'manual' }, { outcome: 'failed' }, {}] }));
  assert.equal(row.unresolved_occurrences, 2);
});

test('incidentes de teste e com mais de 7 dias ficam fora', () => {
  const [row] = kpis(incident({ is_test: true }), incident({ opened: 8 * 86_400 }), incident());
  assert.deepEqual([row.total_incidents, row.unresolved_occurrences], [1, 1]);
});

test('falhas por dia, fluxo e classe contam ocorrências', () => {
  const rows = sqlTx([CLEAN,
    ...incident({ failure_class: 'model_output', workflow_name: 'ticket-triage', occurrences: [{}, {}], opened: 1 }), ...incident({ status: 'Insufficient_Evidence', opened: 1 }),
    ...incident({ is_test: true }), ...incident({ opened: 8 * 86_400 }),
    'SELECT workflow_name, failure_class, failures FROM oncall.v_failures_7d ORDER BY 1']);
  assert.deepEqual(rows, [{ workflow_name: 'order-sync', failure_class: 'undiagnosed', failures: 1 }, { workflow_name: 'ticket-triage', failure_class: 'model_output', failures: 2 }]);
});

const panels = () => JSON.parse(fs.readFileSync('grafana/dashboards/plantonista.json', 'utf8')).panels;

test('toda consulta do painel roda com o usuário de leitura', () => {
  const queries = panels().flatMap(({ targets = [] }) => targets.map(({ rawSql }) => rawSql));
  assert.ok(queries.length >= 10);
  for (const query of queries) assert.ok(sqlTx(['SET LOCAL ROLE oncall_reader', query]), query);
});

test('o painel mostra todos os indicadores, com falhas silenciosas primeiro', () => {
  const used = panels().flatMap(({ targets = [] }) => targets.map(({ rawSql }) => rawSql)).join('\n');
  for (const column of [...Object.keys(kpis()[0]), 'doc_hit_rate', 'class_hit_rate', 'v_failures_7d']) assert.match(used, new RegExp(`\\b${column}\\b`), column);
  const [first] = panels().filter(({ type }) => type !== 'row').sort((a, b) => a.gridPos.y - b.gridPos.y || a.gridPos.x - b.gridPos.x);
  assert.match(first.title, /^Falhas silenciosas/);
});

test('indicador sem dados não ganha cor de meta', () => {
  for (const { title, fieldConfig: { defaults } } of panels().filter(({ type }) => type === 'stat')) {
    const [empty] = defaults.mappings ?? [];
    assert.deepEqual([empty?.options.match, empty?.options.result.text, empty?.options.result.color], ['null', '–', '#191919'], title);
  }
});
