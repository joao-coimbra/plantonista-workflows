import { compose } from './lib/compose.mjs';

const id = process.argv[2];
if (!/^\w+$/.test(id ?? '')) {
  console.error('Uso: npm run n8n:run -- <id do workflow>');
  process.exit(1);
}

try {
  // Outra porta para o broker: a 5679 já é da instância em execução neste container.
  console.log(compose(['exec', '-T', '-e', 'N8N_RUNNERS_BROKER_PORT=5690', 'n8n', 'n8n', 'execute', `--id=${id}`]));
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
