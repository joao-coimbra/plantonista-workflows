import fs from 'node:fs';
import path from 'node:path';
import { ROOT, sql } from './lib/compose.mjs';
import { importCredentials, readEnv, renderCredentials } from './setup.mjs';

/** Falhas que os fluxos leem do banco. */
const DATABASE = ['orders_api_down', 'triage_output_limit'];
/** Falhas que trocam a chave de uma credencial no cofre do n8n. */
const CREDENTIALS = { gemini_account_invalid: 'geminiAccount', gemini_demo_account_invalid: 'geminiDemoAccount' };

export const FAULTS = [...DATABASE, ...Object.keys(CREDENTIALS)];

function setCredentials(ids, invalid) {
  const template = JSON.parse(fs.readFileSync(path.join(ROOT, 'configs/credentials.template.json'), 'utf8')).filter(({ id }) => ids.includes(id));
  if (invalid) for (const { data } of template) data.apiKey = 'invalid-key-for-test';
  importCredentials(renderCredentials(JSON.stringify(template), readEnv()));
}

export function setFault(name, enabled) {
  if (!FAULTS.includes(name)) throw new Error(`Falha desconhecida: ${name}. Use ${FAULTS.join(', ')}.`);
  if (CREDENTIALS[name]) setCredentials([CREDENTIALS[name]], enabled);
  else sql(`UPDATE demo.faults SET enabled = ${enabled === true} WHERE name = '${name}' RETURNING name`);
}

export function clearFaults() {
  sql('UPDATE demo.faults SET enabled = false RETURNING name');
  setCredentials(Object.values(CREDENTIALS), false);
}

if (import.meta.main) {
  const [name, state] = process.argv.slice(2);
  try {
    if (!['on', 'off'].includes(state)) throw new Error(`Uso: npm run fault -- <nome> on|off\nNomes: ${FAULTS.join(', ')}`);
    setFault(name, state === 'on');
    console.log(`${name}: ${state === 'on' ? 'ligada' : 'desligada'}`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
