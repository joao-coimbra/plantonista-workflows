import { setTimeout as sleep } from 'node:timers/promises';
import { sql } from '../../scripts/lib/compose.mjs';
import { lit } from './sql.mjs';

const MESSAGE = 'Service unavailable - try again later or consider setting this node to retry automatically (in the node settings)';

/**
 * Abre um incidente igual ao que a queda da API de pedidos abriria.
 * A falha real do teste entra nele como repetida: passa pelo plantonista de verdade, sem gastar cota da IA nem postar no Slack.
 */
export function expectOrdersFailure() {
  const [{ id }] = sql(`INSERT INTO oncall.incidents (fingerprint, active_until, source, workflow_id, workflow_name, failed_node, error_message)
    VALUES (oncall.fingerprint('orderSync', 'Fetch orders', ${lit(MESSAGE)}), now() + interval '15 minutes', 'crash', 'orderSync', 'order-sync', 'Fetch orders', ${lit(MESSAGE)})
    RETURNING id`);
  return {
    /** Espera a falha chegar e devolve o que o plantonista registrou. */
    async arrived() {
      for (let attempt = 0; attempt < 40; attempt++) {
        const [event] = sql(`SELECT step, detail->>'execution_id' AS execution_id FROM oncall.incident_events WHERE incident_id = ${id}`);
        if (event) return event;
        await sleep(500);
      }
      throw new Error('A falha do order-sync não chegou ao incident-response em 20 segundos.');
    },
    remove: () => sql(`DELETE FROM oncall.incidents WHERE id = ${id} RETURNING id`),
  };
}
