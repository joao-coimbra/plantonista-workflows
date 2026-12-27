/** Literal SQL a partir de um valor JavaScript. */
export function lit(value) {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'boolean' || typeof value === 'number') return String(value);
  if (Array.isArray(value)) return `ARRAY[${value.map(lit).join(', ')}]::text[]`;
  if (typeof value === 'object') return `${lit(JSON.stringify(value))}::jsonb`;
  return `'${value.replaceAll("'", "''")}'`;
}

/** Chamada a oncall.register_failure com uma falha padrão, alterada por `over`. */
export function register(over = {}) {
  const f = {
    source: 'crash', workflow_id: 'wfTest', workflow_name: 'test-flow', execution_id: '41', failed_node: 'Fetch',
    error_message: 'Request failed with status 503', input_ref: null, retry_of: null, response_execution_id: '900', is_test: false, ...over,
  };
  return `SELECT * FROM oncall.register_failure(${[
    f.source, f.workflow_id, f.workflow_name, f.execution_id, f.failed_node, f.error_message, f.input_ref, f.retry_of, f.response_execution_id, f.is_test,
  ].map(lit).join(', ')})`;
}
