import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { setFault } from '../../scripts/fault.mjs';
import { sql } from '../../scripts/lib/compose.mjs';
import { trigger } from '../../scripts/trigger.mjs';
import { expectOrdersFailure } from '../lib/quiet.mjs';

/** Dispara order-sync e espera a execução terminar. */
async function syncOrders() {
  const [{ last }] = sql("SELECT coalesce(max(id), 0)::int AS last FROM execution_entity WHERE \"workflowId\" = 'orderSync'");
  await trigger('order-sync');
  for (let attempt = 0; attempt < 30; attempt++) {
    const [execution] = sql(`SELECT id, status FROM execution_entity WHERE "workflowId" = 'orderSync' AND id > ${last} AND "stoppedAt" IS NOT NULL ORDER BY id LIMIT 1`);
    if (execution) return execution;
    await sleep(1000);
  }
  throw new Error('order-sync não terminou em 30 segundos');
}
const orders = () => sql('SELECT order_id FROM demo.orders ORDER BY order_id').length;

before(() => {
  setFault('orders_api_down', false);
  sql('DELETE FROM demo.orders RETURNING order_id');
});
after(() => setFault('orders_api_down', false));

test('sem falha, os 5 pedidos são gravados uma única vez', async () => {
  assert.equal((await syncOrders()).status, 'success');
  assert.equal(orders(), 5);
  await syncOrders();
  assert.equal(orders(), 5);
});

test('com a API fora, a execução aparece como erro no n8n e chega ao plantonista', async () => {
  setFault('orders_api_down', true);
  const incident = expectOrdersFailure();
  try {
    const { id, status } = await syncOrders();
    assert.equal(status, 'error');
    assert.deepEqual(await incident.arrived(), { step: 'joined', execution_id: String(id) });
  } finally {
    incident.remove();
  }
});

test('falha desconhecida é recusada', () => {
  assert.throws(() => setFault('nao_existe', true), /nao_existe/);
});
