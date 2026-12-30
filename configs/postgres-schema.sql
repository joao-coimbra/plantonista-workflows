-- Aplicado por `npm run setup`, depois do primeiro início do n8n.
-- Pode rodar quantas vezes for preciso.

\getenv app_password ONCALL_APP_PASSWORD
\getenv reader_password ONCALL_READER_PASSWORD

SET client_min_messages = warning;

CREATE EXTENSION IF NOT EXISTS vector;

CREATE SCHEMA IF NOT EXISTS oncall;
CREATE SCHEMA IF NOT EXISTS demo;
CREATE SCHEMA IF NOT EXISTS triage;

SELECT 'CREATE ROLE oncall_app' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'oncall_app') \gexec
SELECT 'CREATE ROLE oncall_reader' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'oncall_reader') \gexec
ALTER ROLE oncall_app LOGIN PASSWORD :'app_password';
ALTER ROLE oncall_reader LOGIN PASSWORD :'reader_password';

-- ---------------------------------------------------------------------------
-- Configuração
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS oncall.settings (
  key text PRIMARY KEY,
  value numeric NOT NULL
);

-- Não sobrescreve. 0.441 é o resultado da calibração, e evaluation-run recalcula o valor.
INSERT INTO oncall.settings (key, value) VALUES
  ('distance_limit', 0.441),
  ('open_minutes', 15),
  ('approval_minutes', 30),
  ('manual_minutes', 1440),
  ('acting_minutes', 30),
  ('repeat_alert_minutes', 60)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION oncall.minutes(p_key text) RETURNS interval
LANGUAGE sql STABLE AS $$
  SELECT value * interval '1 minute' FROM oncall.settings WHERE key = p_key
$$;

-- ---------------------------------------------------------------------------
-- Incidentes
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS oncall.incidents (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  protocol text GENERATED ALWAYS AS ('INC-' || id::text) STORED UNIQUE,
  fingerprint text NOT NULL,
  status text NOT NULL DEFAULT 'Open' CHECK (status IN (
    'Open', 'Awaiting_Approval', 'Manual_Action', 'Acting',
    'Resolved', 'Rejected', 'Expired', 'Action_Failed', 'Insufficient_Evidence', 'Investigation_Error')),
  active_until timestamptz,
  is_test boolean NOT NULL DEFAULT false,
  -- Falha recebida
  source text NOT NULL CHECK (source IN ('crash', 'handled')),
  workflow_id text NOT NULL,
  workflow_name text NOT NULL,
  execution_id text,
  failed_node text,
  error_message text NOT NULL,
  input_ref text,
  -- Diagnóstico
  failure_class text CHECK (failure_class IN (
    'model_quota', 'model_output', 'credential', 'upstream_unavailable', 'invalid_input', 'configuration', 'unknown')),
  severity text CHECK (severity IN ('high', 'medium', 'low')),
  probable_cause text,
  recommendation text,
  prerequisite text,
  suggested_action text CHECK (suggested_action IN ('retry_execution', 'reprocess_input', 'none')),
  evidence jsonb,
  confidence numeric CHECK (confidence BETWEEN 0 AND 1),
  -- Desfecho
  action_result text CHECK (action_result IN ('recovered', 'failed', 'manual')),
  feedback text CHECK (feedback IN ('correct', 'incorrect')),
  error_detail text,
  response_execution_id text,
  opened_at timestamptz NOT NULL DEFAULT now(),
  diagnosed_at timestamptz,
  decided_at timestamptz,
  closed_at timestamptz
);
CREATE INDEX IF NOT EXISTS incidents_fingerprint_idx ON oncall.incidents (fingerprint, id DESC);

CREATE TABLE IF NOT EXISTS oncall.occurrences (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  incident_id bigint NOT NULL REFERENCES oncall.incidents (id) ON DELETE CASCADE,
  execution_id text,
  input_ref text,
  seen_at timestamptz NOT NULL DEFAULT now(),
  -- Quando o plantonista reexecutou. Identifica o aviso que a própria reexecução gera se falhar.
  retried_at timestamptz,
  outcome text CHECK (outcome IN ('recovered', 'failed', 'manual'))
);
CREATE INDEX IF NOT EXISTS occurrences_incident_idx ON oncall.occurrences (incident_id);

CREATE TABLE IF NOT EXISTS oncall.incident_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  incident_id bigint NOT NULL REFERENCES oncall.incidents (id) ON DELETE CASCADE,
  step text NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS incident_events_incident_idx ON oncall.incident_events (incident_id);

-- ---------------------------------------------------------------------------
-- Base de conhecimento. Busca exata: vector só aceita índice até 2.000 dimensões.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS oncall.knowledge (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  text text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}',
  embedding vector(3072) NOT NULL
);

-- ---------------------------------------------------------------------------
-- Funções. Cada uma é uma decisão completa: trava o que lê, decide e grava.
-- ---------------------------------------------------------------------------

-- Números e UUIDs mudam a cada chamado. Sem eles, o mesmo erro tem sempre o mesmo hash.
CREATE OR REPLACE FUNCTION oncall.fingerprint(p_workflow_id text, p_failed_node text, p_error_message text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT md5(
    coalesce(p_workflow_id, '') || E'\n' || coalesce(p_failed_node, '') || E'\n' ||
    regexp_replace(
      regexp_replace(lower(coalesce(p_error_message, '')), '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}', '#', 'g'),
      '\d+', '#', 'g'))
$$;

CREATE OR REPLACE FUNCTION oncall.deadline(p_status text) RETURNS timestamptz
LANGUAGE sql STABLE AS $$
  SELECT now() + oncall.minutes(CASE p_status
    WHEN 'Open' THEN 'open_minutes'
    WHEN 'Awaiting_Approval' THEN 'approval_minutes'
    WHEN 'Manual_Action' THEN 'manual_minutes'
    WHEN 'Acting' THEN 'acting_minutes'
  END)
$$;

CREATE OR REPLACE FUNCTION oncall.is_active(p_status text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT p_status IN ('Open', 'Awaiting_Approval', 'Manual_Action', 'Acting')
$$;

CREATE OR REPLACE FUNCTION oncall.move_incident(p_incident_id bigint, p_from text[], p_to text, p_data jsonb) RETURNS boolean
LANGUAGE plpgsql AS $$
DECLARE
  v_from text;
  v_changed boolean;
BEGIN
  SELECT i.status INTO v_from FROM oncall.incidents i WHERE i.id = p_incident_id FOR UPDATE;
  IF v_from IS NULL OR NOT v_from = ANY (p_from) THEN
    RETURN false;
  END IF;
  v_changed := v_from <> p_to;

  UPDATE oncall.incidents i SET
    status = p_to,
    active_until = CASE WHEN v_changed THEN oncall.deadline(p_to) ELSE i.active_until END,
    diagnosed_at = CASE WHEN v_changed AND p_to IN ('Awaiting_Approval', 'Manual_Action') THEN now() ELSE i.diagnosed_at END,
    decided_at = CASE WHEN v_changed AND p_to IN ('Rejected', 'Resolved') AND v_from IN ('Awaiting_Approval', 'Manual_Action') THEN now() ELSE i.decided_at END,
    closed_at = CASE WHEN v_changed AND NOT oncall.is_active(p_to) THEN now() ELSE i.closed_at END,
    failure_class = coalesce(p_data->>'failure_class', i.failure_class),
    severity = coalesce(p_data->>'severity', i.severity),
    probable_cause = coalesce(p_data->>'probable_cause', i.probable_cause),
    recommendation = coalesce(p_data->>'recommendation', i.recommendation),
    prerequisite = coalesce(p_data->>'prerequisite', i.prerequisite),
    suggested_action = coalesce(p_data->>'suggested_action', i.suggested_action),
    evidence = coalesce(nullif(p_data->'evidence', 'null'), i.evidence),
    confidence = coalesce((p_data->>'confidence')::numeric, i.confidence),
    action_result = coalesce(p_data->>'action_result', i.action_result),
    error_detail = coalesce(p_data->>'error_detail', i.error_detail),
    feedback = coalesce(p_data->>'feedback', i.feedback)
  WHERE i.id = p_incident_id;

  IF v_from = 'Manual_Action' AND p_to = 'Resolved' THEN
    UPDATE oncall.occurrences o SET outcome = 'manual' WHERE o.incident_id = p_incident_id AND o.outcome IS NULL;
  END IF;

  INSERT INTO oncall.incident_events (incident_id, step, detail)
  VALUES (p_incident_id, CASE WHEN v_changed THEN lower(p_to) ELSE 'updated' END, coalesce(p_data, '{}'));
  RETURN true;
END
$$;

CREATE OR REPLACE FUNCTION oncall.register_failure(
  p_source text, p_workflow_id text, p_workflow_name text, p_execution_id text,
  p_failed_node text, p_error_message text, p_input_ref text, p_retry_of text,
  p_response_execution_id text, p_is_test boolean
) RETURNS TABLE (decision text, incident_id bigint, protocol text, occurrence_count int)
LANGUAGE plpgsql AS $$
#variable_conflict use_column
DECLARE
  v_fingerprint text := oncall.fingerprint(p_workflow_id, p_failed_node, p_error_message);
  v_is_test boolean := coalesce(p_is_test, false);
  v_decision text;
  v_incident oncall.incidents;
BEGIN
  -- Duas falhas iguais ao mesmo tempo: a segunda espera e já encontra o incidente da primeira.
  PERFORM pg_advisory_xact_lock(hashtextextended(v_fingerprint, 0));

  -- O erro da reexecução pode ter outro texto, então esta regra não depende da impressão digital.
  SELECT i.* INTO v_incident
  FROM oncall.occurrences o JOIN oncall.incidents i ON i.id = o.incident_id
  WHERE i.is_test = v_is_test
    AND (o.execution_id = p_retry_of OR EXISTS (
      SELECT 1 FROM oncall.incident_events e
      WHERE e.incident_id = i.id AND e.step = 'retry_notice' AND e.detail->>'execution_id' = p_retry_of))
    -- Reexecução do plantonista, ou feita por alguém no editor enquanto o incidente espera. Contar a segunda
    -- como ocorrência faria a aprovação rodar o mesmo trabalho duas vezes.
    AND (o.retried_at > now() - oncall.minutes('acting_minutes')
      OR (o.outcome IS NULL AND oncall.is_active(i.status) AND i.active_until > now()))
  ORDER BY o.id DESC LIMIT 1;

  IF FOUND THEN
    v_decision := 'retry_notice';
  ELSE
    -- FOR UPDATE: se alguém está aprovando agora, espera o resultado antes de decidir.
    SELECT i.* INTO v_incident FROM oncall.incidents i
    WHERE i.fingerprint = v_fingerprint AND i.is_test = v_is_test
    ORDER BY i.id DESC LIMIT 1 FOR UPDATE;

    IF v_incident.status IN ('Open', 'Awaiting_Approval', 'Manual_Action') AND v_incident.active_until > now() THEN
      v_decision := 'joined';
    ELSIF NOT oncall.is_active(v_incident.status) AND v_incident.status <> 'Resolved'
      AND v_incident.closed_at > now() - oncall.minutes('repeat_alert_minutes') THEN
      v_decision := 'suppressed';
    ELSE
      IF oncall.is_active(v_incident.status) AND v_incident.active_until <= now() THEN
        PERFORM oncall.move_incident(v_incident.id, ARRAY[v_incident.status], 'Expired', '{"reason": "deadline"}');
      END IF;
      INSERT INTO oncall.incidents (
        fingerprint, active_until, is_test, source, workflow_id, workflow_name, execution_id,
        failed_node, error_message, input_ref, response_execution_id)
      VALUES (
        v_fingerprint, oncall.deadline('Open'), v_is_test, p_source, p_workflow_id, p_workflow_name, p_execution_id,
        p_failed_node, p_error_message, p_input_ref, p_response_execution_id)
      RETURNING * INTO v_incident;
      v_decision := 'opened';
    END IF;

    INSERT INTO oncall.occurrences (incident_id, execution_id, input_ref) VALUES (v_incident.id, p_execution_id, p_input_ref);
  END IF;

  INSERT INTO oncall.incident_events (incident_id, step, detail)
  VALUES (v_incident.id, v_decision, jsonb_build_object('execution_id', p_execution_id, 'input_ref', p_input_ref, 'retry_of', p_retry_of));

  RETURN QUERY SELECT v_decision, v_incident.id, v_incident.protocol,
    (SELECT count(*)::int FROM oncall.occurrences o WHERE o.incident_id = v_incident.id);
END
$$;

-- Único lugar que grava `approved`. Sem linhas de retorno, nada pode ser executado.
CREATE OR REPLACE FUNCTION oncall.start_action(p_incident_id bigint)
RETURNS TABLE (occurrence_id bigint, execution_id text, input_ref text)
LANGUAGE plpgsql AS $$
#variable_conflict use_column
BEGIN
  UPDATE oncall.incidents i SET status = 'Acting', decided_at = now(), active_until = oncall.deadline('Acting')
  WHERE i.id = p_incident_id AND i.status = 'Awaiting_Approval' AND i.active_until > now();
  IF NOT FOUND THEN
    -- Clique depois do prazo, antes de o n8n perceber que ele venceu. Ainda em espera aqui, só pode ter vencido.
    PERFORM oncall.move_incident(p_incident_id, ARRAY['Awaiting_Approval'], 'Expired', '{"reason": "deadline"}');
    RETURN;
  END IF;

  INSERT INTO oncall.incident_events (incident_id, step) VALUES (p_incident_id, 'approved');

  RETURN QUERY
    WITH started AS (
      UPDATE oncall.occurrences o SET retried_at = now()
      WHERE o.incident_id = p_incident_id AND o.outcome IS NULL
      RETURNING o.id, o.execution_id, o.input_ref
    )
    SELECT s.id, s.execution_id, s.input_ref FROM started s ORDER BY s.id;
END
$$;

CREATE OR REPLACE FUNCTION oncall.finish_occurrence(p_occurrence_id bigint, p_outcome text) RETURNS void
LANGUAGE sql AS $$
  WITH finished AS (
    UPDATE oncall.occurrences SET outcome = p_outcome WHERE id = p_occurrence_id
    RETURNING incident_id, execution_id, input_ref
  )
  INSERT INTO oncall.incident_events (incident_id, step, detail)
  SELECT incident_id, 'occurrence_' || p_outcome, jsonb_build_object('execution_id', execution_id, 'input_ref', input_ref) FROM finished
$$;

CREATE OR REPLACE FUNCTION oncall.finish_action(p_incident_id bigint)
RETURNS TABLE (status text, recovered int, pending jsonb)
LANGUAGE plpgsql AS $$
#variable_conflict use_column
DECLARE
  v_recovered int;
  v_pending jsonb;
  v_all boolean;
BEGIN
  PERFORM 1 FROM oncall.incidents i WHERE i.id = p_incident_id FOR UPDATE;

  SELECT
    count(*) FILTER (WHERE o.outcome = 'recovered')::int,
    coalesce(jsonb_agg(jsonb_build_object('execution_id', o.execution_id, 'input_ref', o.input_ref) ORDER BY o.id)
      FILTER (WHERE o.outcome IS DISTINCT FROM 'recovered'), '[]')
  INTO v_recovered, v_pending
  FROM oncall.occurrences o WHERE o.incident_id = p_incident_id;
  v_all := v_pending = '[]';

  PERFORM oncall.move_incident(p_incident_id, ARRAY['Acting'],
    CASE WHEN v_all THEN 'Resolved' ELSE 'Action_Failed' END,
    jsonb_build_object('action_result', CASE WHEN v_all THEN 'recovered' ELSE 'failed' END, 'recovered', v_recovered, 'pending', v_pending));

  RETURN QUERY SELECT i.status, v_recovered, v_pending FROM oncall.incidents i WHERE i.id = p_incident_id;
END
$$;

CREATE OR REPLACE FUNCTION oncall.fail_incident(p_response_execution_id text, p_error text)
RETURNS TABLE (protocol text, previous_status text, new_status text)
LANGUAGE plpgsql AS $$
#variable_conflict use_column
DECLARE
  v_incident oncall.incidents;
  v_new text;
BEGIN
  SELECT i.* INTO v_incident FROM oncall.incidents i
  WHERE i.response_execution_id = p_response_execution_id ORDER BY i.id DESC LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  v_new := CASE v_incident.status
    WHEN 'Open' THEN 'Investigation_Error'
    WHEN 'Awaiting_Approval' THEN 'Expired'
    WHEN 'Manual_Action' THEN 'Expired'
    WHEN 'Acting' THEN 'Action_Failed'
    ELSE v_incident.status
  END;
  PERFORM oncall.move_incident(v_incident.id, ARRAY[v_incident.status], v_new, jsonb_build_object('error_detail', p_error));
  RETURN QUERY SELECT v_incident.protocol, v_incident.status, v_new;
END
$$;

-- ---------------------------------------------------------------------------
-- Fluxos de demonstração
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS demo.orders (
  order_id text PRIMARY KEY,
  customer text NOT NULL,
  total numeric NOT NULL,
  synced_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS demo.faults (
  name text PRIMARY KEY,
  enabled boolean NOT NULL DEFAULT false
);
INSERT INTO demo.faults (name) VALUES ('orders_api_down'), ('triage_output_limit') ON CONFLICT (name) DO NOTHING;

CREATE TABLE IF NOT EXISTS triage.tickets (
  protocol text PRIMARY KEY,
  name text NOT NULL,
  email text NOT NULL,
  subject text NOT NULL,
  message text NOT NULL,
  status text NOT NULL DEFAULT 'Received' CHECK (status IN ('Received', 'Triaged', 'Error')),
  category text CHECK (category IN ('technical', 'billing', 'access', 'other')),
  priority text CHECK (priority IN ('high', 'medium', 'low')),
  summary text,
  error_detail text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Views das ferramentas MCP. `public.execution_entity` é tabela interna do n8n:
-- conferir as colunas ao trocar a versão fixada no docker-compose.yml.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE VIEW oncall.v_recent_failures AS
SELECT workflow_name, protocol, failure_class, status, feedback, opened_at
FROM oncall.incidents
WHERE NOT is_test;

CREATE OR REPLACE VIEW oncall.v_workflow_health AS
SELECT
  w.name::text AS workflow_name,
  count(e.id)::int AS executions,
  (count(e.id) FILTER (WHERE e.status IN ('error', 'crashed')))::int AS errors,
  (SELECT count(*)::int
   FROM oncall.occurrences o JOIN oncall.incidents i ON i.id = o.incident_id
   WHERE i.workflow_id = w.id AND i.source = 'handled' AND NOT i.is_test
     AND o.seen_at > now() - interval '7 days') AS handled_failures
FROM public.workflow_entity w
LEFT JOIN public.execution_entity e
  ON e."workflowId" = w.id AND e."deletedAt" IS NULL AND e."startedAt" > now() - interval '7 days'
GROUP BY w.id, w.name;

-- O n8n aceita reexecutar o que já foi recuperado: ele só marca a execução original com `retrySuccessId`.
-- A subida por `retryOf` cobre quem tentou mais de uma vez até dar certo.
CREATE OR REPLACE VIEW oncall.v_recovered_executions AS
WITH RECURSIVE recovered AS (
  SELECT e.id::text AS id, e."retryOf" AS parent FROM public.execution_entity e WHERE e."retrySuccessId" IS NOT NULL
  UNION
  SELECT e.id::text, e."retryOf" FROM public.execution_entity e JOIN recovered r ON e.id::text = r.parent
)
SELECT id AS execution_id FROM recovered;

-- ---------------------------------------------------------------------------
-- Avaliação do agente. Uma linha por caso, e um run_id por rodada.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS oncall.eval_results (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  run_id text NOT NULL,
  case_id text NOT NULL,
  eval_set text NOT NULL CHECK (eval_set IN ('calibration', 'test')),
  expected_outcome text NOT NULL,
  expected_doc text,
  expected_class text,
  outcome text NOT NULL CHECK (outcome IN ('search_only', 'diagnosed', 'insufficient_evidence', 'error')),
  reason text,
  failure_class text,
  best_distance float8,
  retrieved jsonb NOT NULL DEFAULT '[]',
  evidence jsonb NOT NULL DEFAULT '[]',
  doc_hit boolean,
  class_hit boolean,
  valid_sources boolean,
  outcome_hit boolean,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (run_id, case_id)
);

-- Documento e classe só valem para os casos que têm resposta na base (T01 a T09).
CREATE OR REPLACE VIEW oncall.v_eval_latest AS
SELECT
  count(*)::int AS cases,
  round(avg(doc_hit::int) FILTER (WHERE expected_outcome = 'diagnosed'), 2)::float8 AS doc_hit_rate,
  round(avg(class_hit::int) FILTER (WHERE expected_outcome = 'diagnosed'), 2)::float8 AS class_hit_rate,
  round(avg(valid_sources::int), 2)::float8 AS valid_sources_rate,
  round(avg(outcome_hit::int), 2)::float8 AS outcome_hit_rate
FROM oncall.eval_results
WHERE eval_set = 'test'
  AND run_id = (SELECT run_id FROM oncall.eval_results WHERE eval_set = 'test' ORDER BY created_at DESC, id DESC LIMIT 1);

-- ---------------------------------------------------------------------------
-- Indicadores dos últimos 7 dias, sem os incidentes de teste.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE VIEW oncall.v_kpis_7d AS
WITH incidents AS (
  SELECT i.*, EXISTS (SELECT 1 FROM oncall.incident_events e WHERE e.incident_id = i.id AND e.step = 'approved') AS approved
  FROM oncall.incidents i
  WHERE NOT i.is_test AND i.opened_at > now() - interval '7 days'
), incident_kpis AS (
  SELECT
    count(*)::int AS total_incidents,
    avg((status <> 'Investigation_Error')::int)::float8 AS investigated_rate,
    percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM diagnosed_at - opened_at)) AS diagnosis_p50_s,
    percentile_cont(0.95) WITHIN GROUP (ORDER BY extract(epoch FROM diagnosed_at - opened_at)) AS diagnosis_p95_s,
    (avg(extract(epoch FROM closed_at - opened_at)) FILTER (WHERE status = 'Resolved') / 60)::float8 AS resolution_avg_min,
    avg((status = 'Insufficient_Evidence')::int)::float8 AS insufficient_rate,
    -- Corrigir à mão não é decidir sobre uma ação proposta, então fica fora.
    (avg(approved::int) FILTER (WHERE approved OR status = 'Rejected'))::float8 AS approval_rate,
    (avg((feedback = 'correct')::int) FILTER (WHERE feedback IS NOT NULL))::float8 AS correct_rate
  FROM incidents
), occurrence_kpis AS (
  -- Falha silenciosa: aconteceu, mas a execução não consta como erro no n8n.
  -- Execução já apagada não entra na conta, porque não dá para saber como ela terminou.
  SELECT
    (count(*) FILTER (WHERE e.status NOT IN ('error', 'crashed')))::int AS silent_failures,
    (avg((e.status NOT IN ('error', 'crashed'))::int) FILTER (WHERE e.id IS NOT NULL))::float8 AS silent_rate,
    (count(*) FILTER (WHERE o.outcome IS NULL OR o.outcome = 'failed'))::int AS unresolved_occurrences
  FROM incidents i
  JOIN oncall.occurrences o ON o.incident_id = i.id
  LEFT JOIN public.execution_entity e ON e.id::text = o.execution_id AND e."deletedAt" IS NULL
)
SELECT total_incidents, investigated_rate, silent_failures, silent_rate, unresolved_occurrences, diagnosis_p50_s, diagnosis_p95_s,
  resolution_avg_min, insufficient_rate, approval_rate, correct_rate
FROM incident_kpis, occurrence_kpis;

CREATE OR REPLACE VIEW oncall.v_failures_7d AS
SELECT (o.seen_at AT TIME ZONE 'America/Sao_Paulo')::date AS day, i.workflow_name, coalesce(i.failure_class, 'undiagnosed') AS failure_class, count(*)::int AS failures
FROM oncall.occurrences o JOIN oncall.incidents i ON i.id = o.incident_id
WHERE NOT i.is_test AND o.seen_at > now() - interval '7 days'
GROUP BY 1, 2, 3;

-- ---------------------------------------------------------------------------
-- Permissões. oncall_reader só recebe views, uma a uma.
-- ---------------------------------------------------------------------------

GRANT USAGE ON SCHEMA oncall, demo, triage TO oncall_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA oncall, demo, triage TO oncall_app;
GRANT USAGE ON SCHEMA oncall TO oncall_reader;
GRANT SELECT ON oncall.v_recent_failures, oncall.v_workflow_health, oncall.v_eval_latest, oncall.v_kpis_7d, oncall.v_failures_7d TO oncall_reader;
