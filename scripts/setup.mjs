import fs from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';
import { compose, ROOT, waitForN8n } from './lib/compose.mjs';

/** Troca `${VARIAVEL}` pelo valor, depois de interpretar o JSON, para aspas no segredo não o quebrarem. */
export function renderCredentials(template, env) {
  const missing = new Set();
  const fill = (value) => {
    if (typeof value === 'string') {
      return value.replace(/\$\{(\w+)\}/g, (_, key) => {
        if (!env[key]) missing.add(key);
        return env[key];
      });
    }
    if (Array.isArray(value)) return value.map(fill);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v)]));
    return value;
  };
  const credentials = fill(JSON.parse(template));
  if (missing.size) throw new Error(`Preencha no .env: ${[...missing].join(', ')}`);
  return credentials;
}

/** Todos os workflows do repositório, com o caminho de cada um em `workflowFiles`. */
export function workflowFiles() {
  return ['n8n', 'n8n/demo'].flatMap((dir) =>
    fs.readdirSync(path.join(ROOT, dir)).filter((name) => name.endsWith('.json')).map((name) => path.join(ROOT, dir, name)));
}

export function loadWorkflows() {
  return workflowFiles().map((file) => JSON.parse(fs.readFileSync(file, 'utf8')));
}

/** O CLI do n8n pode registrar um erro e sair com código 0, então a contagem é a prova. */
export function assertImported(output, expected, noun) {
  const found = output.match(new RegExp(`Successfully imported (\\d+) ${noun}s?\\.`));
  if (Number(found?.[1]) !== expected) {
    throw new Error(`Esperava importar ${expected} ${noun}(s). Resposta do n8n:\n${output.trim()}`);
  }
}

/** Entrega o JSON por stdin a um arquivo temporário do container, apagado mesmo se a importação falhar. */
function importInto(command, items, flags = '') {
  return compose(['exec', '-T', 'n8n', 'sh', '-c',
    `umask 077; f=$(mktemp); trap 'rm -f "$f"' EXIT; cat > "$f"; n8n ${command} --input="$f" ${flags} 2>&1`,
  ], { input: JSON.stringify(items) });
}

export function readEnv() {
  const file = path.join(ROOT, '.env');
  if (!fs.existsSync(file)) throw new Error('Falta o .env. Rode `npm run env:init`.');
  return parseEnv(fs.readFileSync(file, 'utf8'));
}

export function importCredentials(credentials) {
  assertImported(importInto('import:credentials', credentials), credentials.length, 'credential');
}

export function applySchema() {
  compose(['exec', '-T', 'postgres', 'psql', '-U', 'n8n', '-d', 'n8n', '-v', 'ON_ERROR_STOP=1', '-q', '-f', '-'], {
    input: fs.readFileSync(path.join(ROOT, 'configs/postgres-schema.sql'), 'utf8'),
  });
}

export async function importWorkflows(workflows) {
  if (!workflows.length) return;
  assertImported(importInto('import:workflow', workflows, '--activeState=fromJson'), workflows.length, 'workflow');
  compose(['restart', 'n8n', 'n8n-worker']);
  await waitForN8n();
}

if (import.meta.main) {
  try {
    const template = fs.readFileSync(path.join(ROOT, 'configs/credentials.template.json'), 'utf8');
    const credentials = renderCredentials(template, readEnv());
    const workflows = loadWorkflows();
    await waitForN8n();
    applySchema();
    console.log('schema aplicado');
    importCredentials(credentials);
    console.log(`${credentials.length} credentials`);
    await importWorkflows(workflows);
    console.log(`${workflows.length} workflows`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
