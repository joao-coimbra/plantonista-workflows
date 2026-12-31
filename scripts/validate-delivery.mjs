import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, sql } from './lib/compose.mjs';
import { readEnv } from './setup.mjs';

const REQUIRED = [
  'README.md', 'AGENTS.md', 'docker-compose.yml', '.env.example', 'n8n/SETUP-WORKFLOW.md',
  ...['incident-response', 'incident-investigation', 'mcp-ops-server', 'mcp-get-execution-error', 'knowledge-ingestion', 'error-handler', 'evaluation-run'].map((name) => `n8n/${name}.json`),
  ...['order-sync', 'mock-orders-api', 'ticket-triage', 'manual-incident'].map((name) => `n8n/demo/${name}.json`),
  ...['postgres-schema.sql', 'oncall-prompt.md', 'diagnosis.schema.json', 'eval-cases.json', 'mask-sensitive.js', 'credentials.template.json'].map((name) => `configs/${name}`),
  'grafana/dashboards/plantonista.json', 'docs/decisoes-stack.md', 'docs/parte-teorica.html', 'docs/Observabilidade-Plantonista-Workflows.pdf',
  ...['incident-response-1', 'incident-response-2', 'incident-response-3', 'investigation', 'mcp-server', 'slack-aprovacao', 'slack-resolvido', 'sem-evidencia', 'falha-silenciosa', 'painel', 'avaliacao'].map((name) => `docs/images/print-${name}.png`),
];

const SECRETS = {
  'chave do Gemini': /AIza[\w-]{35}|\bAQ\.[\w-]{40,}/,
  'token do Slack': /\bxox[a-z]-\d{6,}-[\w-]{10,}/,
  'chave da API do n8n': /\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{20,}/,
};

/** Diz arquivo, linha e tipo. O valor nunca aparece na saída. */
export function findSecrets(file, text, env = {}) {
  const values = Object.entries(env).filter(([, value]) => value?.length >= 12);
  return text.split('\n').flatMap((line, index) => [
    ...Object.entries(SECRETS).filter(([, pattern]) => pattern.test(line)).map(([name]) => name),
    ...values.filter(([, value]) => line.includes(value)).map(([key]) => `valor de ${key}`),
  ].map((what) => `${file}:${index + 1} contém ${what}`));
}

export const isPng = (bytes) => bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
export const missingFiles = (files, exists) => files.filter((file) => !exists(file)).map((file) => `Falta ${file}`);
export const orphanImages = (readme, images) => images.filter((name) => !readme.includes(`docs/images/${name}`)).map((name) => `docs/images/${name} não aparece no README`);
export const pendingMarks = (file, text) => text.split('\n').flatMap((line, index) => (line.includes('PENDENTE') ? [`${file}:${index + 1} ainda está PENDENTE`] : []));

export function brokenLinks(file, markdown, exists) {
  return [...markdown.matchAll(/\]\(([^)\s]+)\)/g)].map(([, link]) => decodeURI(link.split('#')[0]))
    .filter((link) => link && !/^[a-z]+:/i.test(link))
    .map((link) => path.posix.join(path.posix.dirname(file), link))
    .filter((target) => !exists(target))
    .map((target) => `${file} aponta para ${target}, que não existe`);
}

const MEASURES = { doc_hit_rate: 'Documento certo', class_hit_rate: 'Classe da falha certa', valid_sources_rate: 'Só fontes consultadas', outcome_hit_rate: 'Resultado esperado' };

export function evaluationMismatches(readme, row) {
  return Object.entries(MEASURES).flatMap(([column, label]) => {
    const written = readme.match(new RegExp(`^\\| ${label}[^|]*\\| (\\d+)%`, 'm'))?.[1];
    const measured = Math.round(row[column] * 100);
    return Number(written) === measured ? [] : [`${label}: o README diz ${written ?? 'nada'}${written ? '%' : ''}, o banco diz ${measured}%`];
  });
}

const git = (...args) => execFileSync('git', ['-c', 'core.quotepath=off', ...args], { cwd: ROOT, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });

function validate() {
  const exists = (file) => fs.existsSync(path.join(ROOT, file));
  const read = (file) => (exists(file) ? fs.readFileSync(path.join(ROOT, file), 'utf8') : '');
  const env = readEnv();
  const readme = read('README.md');
  const images = exists('docs/images') ? fs.readdirSync(path.join(ROOT, 'docs/images')) : [];
  const documents = ['README.md', 'AGENTS.md', 'n8n/SETUP-WORKFLOW.md', 'docs/decisoes-stack.md'];
  const tracked = git('ls-files', '--cached', '--others', '--exclude-standard').split('\n').filter(Boolean).filter(exists);
  const [evaluation] = sql('SELECT * FROM oncall.v_eval_latest');

  return [
    ...missingFiles(REQUIRED, exists),
    ...images.filter((name) => !isPng(fs.readFileSync(path.join(ROOT, 'docs/images', name)))).map((name) => `docs/images/${name} não é um PNG`),
    ...orphanImages(readme, images),
    ...documents.flatMap((file) => brokenLinks(file, read(file), exists)),
    ...[...documents, 'docs/parte-teorica.html'].flatMap((file) => pendingMarks(file, read(file))),
    ...tracked.flatMap((file) => findSecrets(file, read(file), env)),
    ...new Set(findSecrets('histórico do Git', git('log', '-p', '--all'), env).map((found) => found.replace(/:\d+/, ''))),
    ...(evaluation.cases ? evaluationMismatches(readme, evaluation) : ['Sem avaliação gravada. Rode `npm run n8n:run -- evaluationRun`.']),
  ];
}

if (import.meta.main) {
  const problems = validate();
  for (const problem of problems) console.error(`✖ ${problem}`);
  console.log(problems.length ? `${problems.length} pendência(s)` : 'Entrega completa.');
  process.exitCode = problems.length ? 1 : 0;
}
