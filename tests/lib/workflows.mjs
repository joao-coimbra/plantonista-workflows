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

/** Roda o jsCode real de um nó Code. `input` é a entrada dele; `nodes`, a saída dos nós que ele consulta por nome. */
export function runCode(workflowName, nodeName, { input = [], nodes = {}, executionId = '1' } = {}) {
  const { jsCode, mode = 'runOnceForAllItems' } = node(loadWorkflow(workflowName), nodeName).parameters;
  const access = (rows) => {
    const items = rows.map((json) => ({ json }));
    return { all: () => items, first: () => items[0], last: () => items.at(-1), item: items[0] };
  };
  const $ = (name) => {
    if (nodes[name]) return { ...access(nodes[name]), isExecuted: true };
    const missing = () => { throw new Error(`O nó "${name}" não foi executado`); };
    return { isExecuted: false, all: missing, first: missing, last: missing };
  };
  const code = new Function('$input', '$json', '$', '$execution', jsCode);
  const run = (rows) => [code(access(rows), rows[0], $, { id: executionId })].flat().map((item) => item.json);
  return mode === 'runOnceForEachItem' ? input.flatMap((row) => run([row])) : run(input);
}
