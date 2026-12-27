import { randomBytes } from 'node:crypto';
import fs from 'node:fs';

const GENERATED = [
  'N8N_ENCRYPTION_KEY',
  'POSTGRES_PASSWORD',
  'ONCALL_APP_PASSWORD',
  'ONCALL_READER_PASSWORD',
  'MCP_OPS_TOKEN',
  'GRAFANA_ADMIN_PASSWORD',
];

export function createEnv(examplePath, targetPath) {
  if (fs.existsSync(targetPath)) throw new Error(`${targetPath} já existe. Apague-o antes, se quiser recomeçar.`);
  let content = fs.readFileSync(examplePath, 'utf8');
  for (const key of GENERATED) {
    content = content.replace(new RegExp(`^${key}=$`, 'm'), `${key}=${randomBytes(24).toString('hex')}`);
  }
  fs.writeFileSync(targetPath, content, { mode: 0o600, flag: 'wx' });
}

if (import.meta.main) {
  try {
    createEnv('.env.example', '.env');
    console.log('.env criado. Preencha a chave do Gemini, o token do Slack e as chaves da API do n8n.');
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
