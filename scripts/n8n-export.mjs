import fs from 'node:fs';
import path from 'node:path';
import { compose, ROOT } from './lib/compose.mjs';
import { workflowFiles } from './setup.mjs';

const KEEP = ['id', 'name', 'active', 'nodes', 'connections', 'settings'];

/** Mantém só o que descreve o workflow. Datas, versões e donos mudam a cada instância. */
export function cleanWorkflow(workflow) {
  return Object.fromEntries(KEEP.filter((key) => key in workflow).map((key) => [key, workflow[key]]));
}

if (import.meta.main) {
  const exported = JSON.parse(compose(['exec', '-T', 'n8n', 'sh', '-c',
    'f=$(mktemp); n8n export:workflow --all --output="$f" >/dev/null 2>&1; cat "$f"; rm -f "$f"',
  ]));
  const byId = new Map(exported.map((workflow) => [workflow.id, workflow]));
  for (const file of workflowFiles()) {
    const { id } = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!byId.has(id)) {
      console.warn(`${id} não está na instância, arquivo mantido`);
      continue;
    }
    fs.writeFileSync(file, `${JSON.stringify(cleanWorkflow(byId.get(id)), null, 2)}\n`);
    console.log(path.relative(ROOT, file));
  }
}
