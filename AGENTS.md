# Convenções do projeto

Entrega acadêmica da UniFECAF, módulo Métricas e Monitoramento de Aplicações Low Code. O desenho aprovado está em [docs/superpowers/specs/2026-12-27-plantonista-workflows-design.md](docs/superpowers/specs/2026-12-27-plantonista-workflows-design.md).

## Regras que não mudam

- Nenhuma ação sobre um fluxo acontece sem um clique de aprovação registrado em `oncall.incident_events`.
- O agente e as ferramentas MCP só leem. Ação é nó fixo, depois da aprovação.
- Todo texto de erro passa por `maskSensitive` antes do banco, da IA e do Slack. A função está em `configs/mask-sensitive.js`, e um teste confere as cópias nos nós Code.
- Nenhum workflow do plantonista usa `incident-response` como error workflow. Assim ele não abre incidente de si mesmo.
- Segredos só no `.env` e no cofre do n8n. Nunca em JSON, log, print ou argumento de comando.
- Só modelos com faixa gratuita, com uma única chave do Gemini.

## Linguagem

- Nomes de workflows, nós, campos, enums e colunas em inglês.
- Textos para pessoas em português simples: Slack, formulário, base de conhecimento e documentação.
- Commits no padrão Conventional Commits.

## Workflows

- Os JSONs de `n8n/` são a fonte. `npm run setup` sobrescreve a instância com eles. Uma edição feita no editor só fica depois de `npm run n8n:export`.
- O contrato de cada um está em `tests/workflows/contract.test.mjs`: nome igual ao arquivo, credencial só por nome, nenhum segredo e nenhum ciclo de referências fixas.
- Lógica vai em nó Code curto, testado com `runCode()`, de `tests/lib/workflows.mjs`.
- Decisão que depende de concorrência vai em função SQL, em `configs/postgres-schema.sql`. O arquivo pode ser aplicado várias vezes.
- Prefira o nó nativo ao HTTP Request. A exceção é a reexecução, em que é preciso esperar a resposta e ler o status.

## Testes

- `npm test` usa a instância local e roda um arquivo por vez. Os testes de banco rodam em transação desfeita no fim.
- Teste que derruba um fluxo de verdade começa com `expectOrdersFailure()`, para não gastar cota nem mandar mensagem no Slack.
- Mudou `configs/oncall-prompt.md` ou o `incident-investigation`? Rode `npm run n8n:run -- evaluationRun` e atualize os números do README. O `npm run check` compara os dois.

## Documentação

- O README explica o que é, como rodar e o que foi medido. Decisões, com a alternativa descartada, ficam em `docs/decisoes-stack.md`. A argumentação acadêmica fica em `docs/parte-teorica.html`, em ABNT e Arial.
- Publique o resultado medido, mesmo abaixo da meta.
- Prints só em `docs/images/`. Roteiro e vídeo ficam fora do repositório.
