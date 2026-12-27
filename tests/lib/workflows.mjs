import fs from 'node:fs';
import path from 'node:path';
import { workflowFiles } from '../../scripts/setup.mjs';

/** Todos os workflows do repositório, com o nome do arquivo de cada um. */
export const allWorkflows = () => workflowFiles().map((file) => ({ file: path.basename(file, '.json'), workflow: JSON.parse(fs.readFileSync(file, 'utf8')) }));

export function loadWorkflow(name) {
  const found = allWorkflows().find(({ file }) => file === name);
  if (!found) throw new Error(`Workflow ${name} não existe em n8n/`);
  return found.workflow;
}

export function node(workflow, nodeName) {
  const found = workflow.nodes.find(({ name }) => name === nodeName);
  if (!found) throw new Error(`Nó "${nodeName}" não existe em ${workflow.name}`);
  return found;
}
