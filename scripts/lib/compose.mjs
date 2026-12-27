import { execFile, execFileSync } from 'node:child_process';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';

export const ROOT = path.resolve(import.meta.dirname, '../..');
const OPTIONS = { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 };
const PSQL = ['exec', '-T', 'postgres', 'psql', '-U', 'n8n', '-d', 'n8n', '-v', 'ON_ERROR_STOP=1', '-qAt', '-f', '-'];

/** Roda `docker compose <args>` e devolve o stdout. O erro traz o que o container escreveu. */
export function compose(args, { input } = {}) {
  try {
    return execFileSync('docker', ['compose', ...args], { ...OPTIONS, input, stdio: ['pipe', 'pipe', 'pipe'] });
  } catch (error) {
    throw new Error([error.stdout, error.stderr].filter(Boolean).join('\n').trim() || error.message);
  }
}

const asJson = (query) => `WITH t AS (${query.trim().replace(/;$/, '')}) SELECT coalesce(json_agg(t), '[]') FROM t;`;

/** Roda um script SQL, sem devolver linhas. */
export function sqlScript(script) {
  compose(PSQL, { input: script });
}

/** Uma consulta, com as linhas em objetos. INSERT, UPDATE e DELETE precisam de RETURNING. */
export function sql(query) {
  return JSON.parse(compose(PSQL, { input: asJson(query) }));
}

/** Como `sql`, sem bloquear, para testar chamadas simultâneas. */
export async function sqlAsync(query) {
  const child = promisify(execFile)('docker', ['compose', ...PSQL], OPTIONS);
  child.child.stdin.end(asJson(query));
  return JSON.parse((await child).stdout);
}

/** Roda tudo em uma transação desfeita no fim e devolve as linhas do último comando. */
export function sqlTx(statements) {
  const setup = statements.slice(0, -1).map((statement) => `${statement.trim().replace(/;$/, '')};`);
  return JSON.parse(compose(PSQL, {
    input: ['BEGIN;', '\\o /dev/null', ...setup, '\\o', asJson(statements.at(-1)), 'ROLLBACK;'].join('\n'),
  }));
}

export async function waitForN8n({ timeoutMs = 180_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const ready = await fetch('http://localhost:5678/healthz/readiness').then((r) => r.ok, () => false);
    if (ready) return;
    await sleep(1000);
  }
  throw new Error('O n8n não respondeu em http://localhost:5678. Confira `docker compose ps`.');
}
