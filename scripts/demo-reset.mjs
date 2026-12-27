import { clearFaults } from './fault.mjs';
import { sql, sqlScript } from './lib/compose.mjs';

try {
  // A numeração continua de onde parou: um botão antigo do Slack nunca aponta para um incidente novo.
  sqlScript('TRUNCATE oncall.incidents, oncall.occurrences, oncall.incident_events, demo.orders, triage.tickets');
  const removed = sql("DELETE FROM oncall.knowledge WHERE metadata->>'tier' = 'incident' RETURNING id");
  clearFaults();
  console.log(`Demonstração limpa. Incidentes retirados da base de conhecimento: ${removed.length}.`);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
