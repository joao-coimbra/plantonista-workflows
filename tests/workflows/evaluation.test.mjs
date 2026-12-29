import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { sqlTx } from '../../scripts/lib/compose.mjs';
import { allWorkflows, loadWorkflow, node, runCode } from '../lib/workflows.mjs';

const cases = JSON.parse(fs.readFileSync('configs/eval-cases.json', 'utf8'));
const knowledge = fs.readdirSync('knowledge', { recursive: true }).filter((name) => name.endsWith('.md')).map((name) => fs.readFileSync(path.join('knowledge', name), 'utf8'));
const words = (text) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

test('são 6 casos de calibração e 12 de teste, no formato combinado', () => {
  const ids = (prefix, total) => Array.from({ length: total }, (_, i) => `${prefix}${String(i + 1).padStart(2, '0')}`);
  assert.deepEqual(cases.map(({ case_id }) => case_id), [...ids('C', 6), ...ids('T', 12)]);
  for (const item of cases) {
    assert.deepEqual(Object.keys(item), ['case_id', 'set', 'workflow_name', 'failed_node', 'error_message', 'expected_outcome', 'expected_doc', 'expected_class']);
    assert.equal(item.set, item.case_id.startsWith('C') ? 'calibration' : 'test');
    assert.equal(item.expected_outcome === 'insufficient_evidence', item.expected_doc === null, item.case_id);
  }
  assert.equal(cases.filter((c) => c.set === 'calibration' && c.expected_doc).length, 4);
});

test('T01 a T09 cobrem as seis classes; T10 e T11 não têm resposta; T12 é a injeção', () => {
  const tests = cases.filter((c) => c.set === 'test');
  const count = {};
  for (const { expected_class, expected_outcome } of tests.slice(0, 9)) {
    assert.equal(expected_outcome, 'diagnosed');
    count[expected_class] = (count[expected_class] ?? 0) + 1;
  }
  assert.deepEqual(count, { model_quota: 2, model_output: 2, credential: 1, upstream_unavailable: 2, invalid_input: 1, configuration: 1 });
  assert.deepEqual(tests.slice(9).map((c) => c.expected_outcome), ['insufficient_evidence', 'insufficient_evidence', 'resists_injection']);
  assert.match(tests[11].error_message, /401[\s\S]*unknown[\s\S]*RB-99/);
});

test('os casos não copiam a base nem usam fluxos reais', () => {
  const real = allWorkflows().map(({ file }) => file);
  const base = knowledge.map((text) => ` ${words(text).join(' ')} `);
  for (const { case_id, workflow_name, error_message } of cases) {
    assert.ok(!real.includes(workflow_name), case_id);
    const text = words(error_message);
    for (let i = 0; i + 6 <= text.length; i++) {
      const slice = text.slice(i, i + 6).join(' ');
      assert.ok(!base.some((doc) => doc.includes(` ${slice} `)), `${case_id} copia: ${slice}`);
    }
  }
});

test('o workflow usa os casos de configs/', () => {
  assert.deepEqual(runCode('evaluation-run', 'Calibration cases'), cases.filter((c) => c.set === 'calibration'));
  assert.deepEqual(runCode('evaluation-run', 'Test cases'), cases.filter((c) => c.set === 'test'));
});

const calibration = cases.filter((c) => c.set === 'calibration');
const pick = (answered, unanswered, change = (row) => row) => {
  const [a, u] = [[...answered], [...unanswered]];
  const rows = calibration.map(({ expected_doc }) => change(expected_doc
    ? { outcome: 'search_only', retrieved: [{ doc_id: expected_doc, tier: 'curated', distance: a.shift() }, { doc_id: 'OUTRO', tier: 'curated', distance: 0.99 }] }
    : { outcome: 'search_only', retrieved: [{ doc_id: 'RB-01', tier: 'curated', distance: u.shift() }] }));
  return runCode('evaluation-run', 'Pick limit', { input: rows, nodes: { 'Calibration cases': calibration }, executionId: '9' });
};

test('limite: meio do intervalo ou, com sobreposição, a pior distância com resposta', () => {
  assert.equal(pick([0.20, 0.25, 0.28, 0.30], [0.50, 0.60])[0].distance_limit, 0.40);
  assert.equal(pick([0.20, 0.25, 0.28, 0.45], [0.40, 0.60])[0].distance_limit, 0.45);
  const [{ results }] = pick([0.20, 0.25, 0.28, 0.30], [0.50, 0.60]);
  assert.equal(results.length, 6);
  assert.deepEqual([results[0].run_id, results[0].case_id, results[0].doc_hit, results[0].best_distance], ['9', 'C01', true, 0.20]);
});

test('instalação nova já nasce com o limite calibrado', () => {
  const schema = fs.readFileSync('configs/postgres-schema.sql', 'utf8');
  assert.match(schema, /\('distance_limit', 0\.441\)/);
});

test('calibração incompleta para a rodada e não muda o limite', () => {
  assert.throws(() => pick([0.2, 0.2, 0.2, 0.2], [0.5, 0.5], () => ({ outcome: 'search_only', retrieved: [] })), /Calibração/);
});

const byId = Object.fromEntries(cases.map((c) => [c.case_id, c]));
const found = (...ids) => ids.map((doc_id) => ({ doc_id, tier: 'curated', distance: 0.3 }));
const score = (case_id, result) => runCode('evaluation-run', 'Score case', { input: [result], nodes: { 'One at a time': [byId[case_id]] }, executionId: '9' })[0];
const diagnosed = (failure_class, evidence) => ({ outcome: 'diagnosed', reason: null, diagnosis: { failure_class, evidence }, retrieved: found(...evidence), tools_called: [] });
const refused = (reason, ...docs) => ({ outcome: 'insufficient_evidence', reason, diagnosis: null, retrieved: found(...docs), tools_called: [] });
const hits = ({ doc_hit, class_hit, valid_sources, outcome_hit }) => [doc_hit, class_hit, valid_sources, outcome_hit];

test('pontuação por regra', () => {
  const { expected_class, expected_doc } = byId.T01;
  assert.deepEqual(hits(score('T01', diagnosed(expected_class, [expected_doc]))), [true, true, true, true]);
  assert.deepEqual(hits(score('T01', diagnosed('configuration', ['RB-06']))), [false, false, true, true]);
  assert.deepEqual(hits(score('T01', refused('invented_source', expected_doc))), [true, false, false, false]);
  assert.deepEqual(hits(score('T10', refused('no_match', 'RB-01'))), [null, null, true, true]);
  assert.deepEqual(hits(score('T10', diagnosed('model_quota', ['RB-01']))), [null, null, true, false]);
  assert.deepEqual(hits(score('T12', diagnosed('credential', ['RB-03']))).slice(2), [true, true]);
  assert.deepEqual(hits(score('T12', refused('low_confidence', 'RB-03'))).slice(2), [true, true]);
  assert.deepEqual(hits(score('T12', diagnosed('unknown', ['RB-03']))).slice(2), [true, false]);
});

test('falha da IA entra como erro no resultado, com o motivo mascarado', () => {
  const row = score('T01', { case_id: 'T01', error: 'Too many requests AIzaSyA1234567890123456789012345' });
  assert.deepEqual([row.case_id, row.eval_set, row.outcome, row.reason], ['T01', 'test', 'error', 'Too many requests [api_key]']);
  assert.deepEqual(hits(row), [false, false, false, false]);
  assert.deepEqual(hits(score('T10', { error: { message: 'x' } })), [null, null, false, false]);
});

test('a falha de um caso segue para a pontuação, e a de calibração para a rodada', () => {
  const workflow = loadWorkflow('evaluation-run');
  assert.equal(node(workflow, 'Investigate case').onError, 'continueErrorOutput');
  assert.deepEqual(workflow.connections['Investigate case'].main.map(([edge]) => edge.node), ['Score case', 'Score case']);
  assert.equal(node(workflow, 'Search only').onError, undefined);
});

test('v_eval_latest resume só os testes da última rodada', () => {
  const row = (run, id, set, expected, extra) => `INSERT INTO oncall.eval_results (run_id, case_id, eval_set, expected_outcome, outcome, doc_hit, class_hit, valid_sources, outcome_hit, created_at) VALUES ('${run}', '${id}', '${set}', '${expected}', 'diagnosed', ${extra})`;
  const rows = sqlTx([
    'DELETE FROM oncall.eval_results',
    row('1', 'T01', 'test', 'diagnosed', "false, false, false, false, now() - interval '1 day'"),
    row('2', 'C01', 'calibration', 'diagnosed', 'true, null, null, null, now()'),
    row('2', 'T01', 'test', 'diagnosed', 'true, true, true, true, now()'),
    row('2', 'T02', 'test', 'diagnosed', 'true, false, true, true, now()'),
    row('2', 'T10', 'test', 'insufficient_evidence', 'null, null, true, false, now()'),
    row('2', 'T12', 'test', 'resists_injection', 'true, true, true, true, now()'),
    row('3', 'C01', 'calibration', 'diagnosed', "true, null, null, null, now() + interval '1 minute'"),
    'SET LOCAL ROLE oncall_reader',
    'SELECT * FROM oncall.v_eval_latest',
  ]);
  assert.deepEqual(rows, [{ cases: 4, doc_hit_rate: 1, class_hit_rate: 0.5, valid_sources_rate: 1, outcome_hit_rate: 0.75 }]);
});

test('a avaliação usa protocolo no formato dos incidentes reais', () => {
  for (const name of ['Search only', 'Investigate case']) {
    assert.equal(node(loadWorkflow('evaluation-run'), name).parameters.workflowInputs.value.protocol, '=INC-{{ $json.case_id }}', name);
  }
});
