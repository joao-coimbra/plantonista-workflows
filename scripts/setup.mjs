import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseEnv } from 'node:util';
import { compose, ROOT, sql, sqlScript, waitForN8n } from './lib/compose.mjs';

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
  sqlScript(fs.readFileSync(path.join(ROOT, 'configs/postgres-schema.sql'), 'utf8'));
}

/** Fluxos ativos que atendem por URL: webhook, formulário e servidor MCP. */
export function webhookWorkflowIds(workflows) {
  return workflows
    .filter(({ active, nodes }) => active && nodes.some(({ type }) => /\.(webhook|formTrigger|mcpTrigger)$/.test(type)))
    .map(({ id }) => id);
}

/** Fluxos que o repositório declara ativos e a instância não ativou. */
export function inactiveWorkflowIds(workflows, activeIds) {
  return workflows.filter(({ id, active }) => active && !activeIds.includes(id)).map(({ id }) => id);
}

/** O n8n se declara pronto antes de ativar os fluxos. Até lá, um webhook novo responde 404. */
async function waitForWebhooks(ids, { timeoutMs = 60_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let missing = ids;
  while (missing.length) {
    const registered = new Set(sql('SELECT DISTINCT "workflowId" AS id FROM webhook_entity').map(({ id }) => id));
    missing = ids.filter((id) => !registered.has(id));
    if (!missing.length) return;
    if (Date.now() > deadline) throw new Error(`Webhook não registrado: ${missing.join(', ')}. Veja \`docker compose logs n8n\`.`);
    await sleep(1000);
  }
}

export async function importWorkflows(workflows) {
  if (!workflows.length) return;
  const output = importInto('import:workflow', workflows, '--activeState=fromJson');
  assertImported(output, workflows.length, 'workflow');
  // A importação termina bem mesmo quando o n8n se recusa a publicar um fluxo.
  const inactive = inactiveWorkflowIds(workflows, sql('SELECT id FROM workflow_entity WHERE active').map(({ id }) => id));
  if (inactive.length) throw new Error(`Fluxos não ativados: ${inactive.join(', ')}.\n${output}`);
  compose(['restart', 'n8n', 'n8n-worker']);
  await waitForN8n();
  await waitForWebhooks(webhookWorkflowIds(workflows));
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
