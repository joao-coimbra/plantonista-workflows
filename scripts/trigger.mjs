const TARGETS = {
  'order-sync': ['order-sync', {}],
  'no-evidence': ['manual-incident', { case: 'no-evidence' }],
  injection: ['manual-incident', { case: 'injection' }],
};

export async function trigger(name) {
  if (!Object.hasOwn(TARGETS, name)) throw new Error(`Uso: npm run trigger -- ${Object.keys(TARGETS).join('|')}`);
  const [path, body] = TARGETS[name];
  const response = await fetch(`http://localhost:5678/webhook/${path}`, {
    // Uma conexão por disparo: a anterior pode ter sido fechada pelo n8n nesse meio-tempo.
    method: 'POST', headers: { 'content-type': 'application/json', connection: 'close' }, body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`O n8n respondeu ${response.status}: ${await response.text()}`);
}

if (import.meta.main) {
  try {
    await trigger(process.argv[2]);
    console.log('Disparado. Acompanhe no Slack e em http://localhost:5678.');
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
