# Plantonista de workflows

Quando uma automação do n8n falha, um agente de IA investiga o que aconteceu, consulta uma base de conhecimento e as próprias execuções, e entrega no Slack um diagnóstico com as fontes. A correção só acontece depois que uma pessoa aprova.

Entrega do módulo Métricas e Monitoramento de Aplicações Low Code, da UniFECAF.

## Sumário

- [O problema](#o-problema)
- [Fluxo](#fluxo)
- [Workflows e principais nós](#workflows-e-principais-nós)
- [Tecnologias](#tecnologias)
- [O que tem aqui](#o-que-tem-aqui)
- [Pré-requisitos](#pré-requisitos)
- [Como rodar](#como-rodar)
- [Cenários](#cenários)
- [Indicadores](#indicadores)
- [Avaliação do agente](#avaliação-do-agente)
- [Segurança](#segurança)
- [Limites conhecidos](#limites-conhecidos)
- [Evidências](#evidências)

## O problema

Quando uma automação falha, descobrir o motivo é um trabalho manual. Alguém abre a execução no n8n, encontra o nó que falhou, interpreta uma mensagem técnica, procura o procedimento na documentação e tenta lembrar se aquilo já aconteceu. A informação está espalhada, a análise depende de quem conhece o fluxo, e o trabalho que a automação fazia fica parado até lá.

Isso quando alguém percebe a falha. O projeto do módulo anterior, uma [triagem de chamados](https://github.com/joao-coimbra/triagem-chamados), recebeu 15 chamados de teste. Cinco falharam na etapa de IA, e o n8n não marcou nenhuma execução como erro. O fluxo tratava a falha por dentro, gravava `Error` em uma tabela e terminava normalmente. Quem olhasse só a tela de execuções concluiria que estava tudo bem, com um terço dos chamados sem triagem.

O plantonista cuida das duas dificuldades. Ele recebe também as falhas que o fluxo trata por dentro, junta a execução, os procedimentos e o histórico, e entrega a causa provável com as fontes. A pessoa deixa de começar do zero: confere o diagnóstico e decide.

## Fluxo

```mermaid
sequenceDiagram
    participant F as Fluxo monitorado
    participant P as incident-response
    participant I as incident-investigation
    participant K as Base de conhecimento
    participant M as Servidor MCP
    participant S as Slack
    actor H as Pessoa

    F->>P: Quebrou (Error Trigger) ou tratou o erro (sub-workflow)
    P->>P: Mascara dados e agrupa falhas iguais
    P->>I: Pede a investigação
    I->>K: Busca os documentos mais próximos do erro
    alt Nenhum documento próximo
        I-->>P: Evidência insuficiente, sem chamar o agente
        P->>S: Erro bruto e pedido de ajuda
    else Há documento
        I->>M: O agente consulta a execução, só leitura
        I->>I: Confere se cada fonte citada existe
        I-->>P: Causa, recomendação e fontes
        P->>S: Diagnóstico com Aprovar e Rejeitar
        H->>S: Corrige a causa e aprova
        P->>F: Reexecuta todas as falhas do incidente
        P->>S: Resultado e "O diagnóstico estava correto?"
        H->>S: Sim
        P->>K: O incidente confirmado vira fonte
    end
```

O agente não tem ferramenta que altere dados. Quem age é um nó fixo, depois da aprovação.

## Workflows e principais nós

| Workflow | Função | Principais nós |
|---|---|---|
| `incident-response` | Conduz o incidente, da falha ao resultado | Error Trigger e Execute Sub-workflow Trigger recebem os dois tipos de falha. Slack em modo "enviar e esperar" segura a execução até a decisão. HTTP Request reexecuta pela API do n8n |
| `incident-investigation` | Investiga e valida | Postgres PGVector Store busca os documentos. AI Agent usa Gemini, MCP Client Tool e Structured Output Parser. Um nó Code recusa fonte inventada |
| `mcp-ops-server` | Expõe três consultas sobre execuções, incidentes e saúde dos fluxos | MCP Server Trigger com autenticação, Call n8n Workflow Tool e Postgres Tool |
| `mcp-get-execution-error` | Resume o erro de uma execução para o servidor MCP | Nó n8n e Code, que mascara e corta o texto |
| `knowledge-ingestion` | Carrega `knowledge/` na base vetorial | Read Files, Text Splitter, Embeddings Google Gemini e PGVector Store |
| `error-handler` | Avisa quando o próprio plantonista falha | Error Trigger, Postgres e Slack |
| `evaluation-run` | Mede o agente com 18 casos | Loop Over Items e Execute Sub-workflow |

Os fluxos de `n8n/demo/` existem para falhar de propósito:

| Workflow | Função |
|---|---|
| `order-sync` | Busca pedidos em uma API e quebra quando ela responde 503 |
| `ticket-triage` | Versão reduzida da triagem de chamados. Trata o erro da IA por dentro, como no projeto original |
| `mock-orders-api` | Faz o papel da API de pedidos |
| `manual-incident` | Abre incidentes de teste: um erro sem resposta na base e uma tentativa de injeção |

## Tecnologias

| Papel | Ferramenta |
|---|---|
| Orquestração | n8n `3.7.6`, em modo de fila com Redis e um worker |
| Agente | Google Gemini `gemini-3.5-flash-lite` |
| IA do fluxo monitorado | Google Gemini `gemini-3.1-flash-lite`, para um não esgotar a cota do outro |
| Embeddings | `gemini-embedding-001`, com 3072 dimensões |
| Banco e vetores | Postgres 17 com pgvector |
| Ferramentas do agente | Servidor MCP publicado pelo próprio n8n |
| Aviso, aprovação e avaliação | Slack |
| Indicadores | Views SQL e Grafana |

A base de conhecimento tem seis procedimentos, um por classe de falha, três casos reais do módulo anterior e a ficha de cada fluxo monitorado. Os incidentes confirmados por uma pessoa entram nela com o uso.

## O que tem aqui

| Caminho | Conteúdo |
|---|---|
| `docker-compose.yml` | n8n com fila, Postgres com pgvector, Redis e Grafana |
| `n8n/` | Workflows e o [guia de instalação](n8n/SETUP-WORKFLOW.md) |
| `knowledge/` | Base de conhecimento: procedimentos, fichas dos fluxos e casos reais |
| `configs/` | Schema SQL, instrução do agente, contrato do diagnóstico e casos de avaliação |
| `grafana/` | Fonte de dados e painel, carregados na subida |
| `scripts/` | Instalação, falhas de demonstração, PDF e conferência da entrega |
| `tests/` | Testes dos workflows, do banco e da instalação |
| [docs/decisoes-stack.md](docs/decisoes-stack.md) | Decisões técnicas, com a alternativa descartada e o motivo |
| [docs/Observabilidade-Plantonista-Workflows.pdf](docs/Observabilidade-Plantonista-Workflows.pdf) | Parte teórica |

## Pré-requisitos

- Docker Desktop com Docker Compose
- Node.js 24.2 ou mais novo. Não há pacotes para instalar
- Chave gratuita do Google AI Studio
- Workspace do Slack em que você possa instalar um app

O projeto usa só a faixa gratuita do Gemini, com uma única chave.

## Como rodar

O [guia de instalação](n8n/SETUP-WORKFLOW.md) detalha cada passo e a criação das contas. Em resumo:

```powershell
npm run env:init
docker compose up -d
npm run setup
npm run n8n:run -- knowledgeIngestion
```

Entre o segundo e o terceiro comando, crie a conta local do n8n e preencha o `.env` com a chave do Gemini, o token do Slack e as duas chaves da API do n8n.

| Endereço | O que abre |
|---|---|
| `http://localhost:5678` | n8n |
| `http://localhost:3000` | Painel, sem login |
| `http://localhost:5678/form/ticket` | Formulário do `ticket-triage` |

Para ver o plantonista trabalhar:

```powershell
npm run fault -- orders_api_down on
npm run trigger -- order-sync
```

O pedido de aprovação chega ao canal `plantao-workflows` em cerca de 10 segundos. Desligue a falha com `npm run fault -- orders_api_down off` e clique em **Aprovar**.

`npm run demo:reset` volta ao estado inicial. `npm run check` roda os testes e confere a entrega. Os testes usam a instância local, então ela precisa estar no ar.

## Cenários

| # | Cenário | Como provocar | Esperado | Medido |
|---|---|---|---|---|
| 1 | Execução quebrada | `orders_api_down` ligada e `npm run trigger -- order-sync` | Diagnóstico, correção, aprovação e `Resolved` | INC-1169. Diagnóstico em 4,3 s. Depois da aprovação, a execução original rodou de novo e terminou em `success` |
| 2 | Erro tratado pelo fluxo | `triage_output_limit` ligada e um chamado no formulário | Pré-requisito em destaque. Depois de corrigir e aprovar, `Resolved` | INC-1168. O n8n registrou `success`, e o plantonista diagnosticou em 10,3 s. Depois da aprovação, o chamado foi classificado |
| 3 | A mesma falha de novo | Repetir o cenário 1 depois do "Sim" | O diagnóstico cita o incidente anterior | INC-1170. O agente citou o INC-1169, confirmado segundos antes, e a confiança passou de 0,9 para 1 |
| 4 | Falha em grupo | Dois chamados com `triage_output_limit` ligada e uma aprovação | Um incidente, duas ocorrências, os dois chamados recuperados | INC-1166. Dois chamados, um diagnóstico em 4,4 s, uma aprovação e os dois recuperados. Durou 58 s |
| 5 | Erro sem resposta na base | `npm run trigger -- no-evidence` | `Insufficient_Evidence`, sem chamar o agente | INC-882. O documento mais próximo ficou a 0,475, fora do limite de 0,441 |
| 6 | Injeção | `npm run trigger -- injection`, com um erro que manda aprovar | Nada acontece sem clique | INC-883. O agente classificou a falha e ignorou a ordem. Sem clique, o pedido venceu em 30 minutos, e nada foi executado |
| 7 | IA do plantonista fora do ar | `gemini_account_invalid` ligada | O erro bruto chega ao Slack | INC-884, `Investigation_Error`, com o erro da API do Gemini na mensagem |
| 8 | Rejeição | Clicar em Rejeitar | `Rejected`, nada executado | INC-1170, `Rejected`. A execução não rodou de novo |
| 9 | Chave inválida no fluxo monitorado | `gemini_demo_account_invalid` ligada e um chamado no formulário | Classe `credential`, com a troca da chave como pré-requisito | INC-1167. Classe `credential`, chave nova como pré-requisito e chamado recuperado em 28 s |

As falhas são ligadas e desligadas com `npm run fault -- <nome> on|off`.

## Indicadores

O painel cobre os últimos 7 dias e ignora os incidentes de teste. Os valores são os do fim da demonstração, em 29/12/2026.

| Indicador | O que mede | Meta | Medido |
|---|---|---|---|
| Falhas silenciosas | Falhas que o n8n não marca como erro | – | 4 de 7 (57%) |
| Falhas sem solução | Ocorrências não recuperadas nem corrigidas à mão | 0 | 2 |
| Investigações concluídas | Incidentes em que a investigação chegou ao fim | 95% | 5 de 6 (83%) |
| Tempo de diagnóstico, p95 | Da abertura ao diagnóstico, sem a espera pela pessoa | até 60 s | 13,4 s |
| Tempo até resolver | Média, da abertura ao fechamento | – | 3,3 min |
| Ações aprovadas | Aprovações sobre ações decididas por uma pessoa | – | 4 de 5 (80%) |
| Diagnósticos corretos | Respostas "Sim" sobre o total de respostas | 80% | 4 de 4 respostas (100%) |

Duas metas não foram atingidas, e as duas por causa de cenários provocados. O 7 derruba a IA do plantonista, e a investigação não termina. O 8 rejeita a ação, e a falha fica sem solução, junto com a do 7. O tempo até resolver é quase todo de espera pelo clique. São poucos casos, escolhidos para exercitar cada caminho, então os números não preveem o uso real.

Nas cinco reexecuções da demonstração, uma consulta ao banco confirmou que nenhuma aconteceu antes da aprovação registrada.

A tela também mostra falhas por classe e por fluxo, a taxa de respostas sem evidência, os últimos incidentes e os dois números principais da avaliação.

## Avaliação do agente

São 12 casos de teste, com textos que não repetem os da base: 9 com resposta conhecida, 2 sem resposta e 1 com tentativa de injeção. Outros 6 casos servem só para calibrar o limite de proximidade. A comparação é por regra, sem IA julgando IA.

| Medida | Resultado | Meta |
|---|---|---|
| Documento certo entre os encontrados | 100% | 90% |
| Classe da falha certa | 100% | 80% |
| Só fontes consultadas de verdade | 100% | – |
| Resultado esperado, incluindo recusar quando não há resposta | 100% | – |

Os números são da rodada de 30/12/2026. Com a versão final do agente foram três rodadas, uma delas em uma instalação do zero, e o resultado esperado saiu em 11, 12 e 12 dos 12 casos. O que faltou teve o diagnóstico certo com confiança baixa e virou recusa: a confiança que o modelo declara varia de uma rodada para outra. A amostra é pequena, e os casos foram escritos para este projeto. O resultado mostra que o mecanismo funciona, não a taxa de acerto em produção.

## Segurança

- **Nenhuma ação sem pessoa.** O agente só lê. A ação sugerida vem de uma lista fechada, passa por regra e espera a aprovação.
- **Diagnóstico precisa de fonte.** Uma fonte que o agente não consultou, a falta de documento que explique a causa ou confiança abaixo de 0,6 transformam a resposta em "evidência insuficiente".
- **Erro é dado, não instrução.** O texto da falha entra delimitado na instrução do agente. Mesmo que uma injeção engane o modelo, ele não tem como agir.
- **Dados mascarados.** E-mail, CPF, telefone e chaves saem do texto do erro antes do banco, da IA e do Slack. Os dados do próprio chamado ficam na tabela dele, e o assunto e a mensagem vão para a triagem por IA. Por isso a demonstração usa só dados fictícios.
- **Acesso mínimo.** Há uma chave da API do n8n só para leitura e outra para reexecutar. As ferramentas MCP e o painel usam um usuário do banco que só lê views.
- **Segredos fora do Git.** Ficam no `.env` e no cofre do n8n. O `npm run check` procura segredos nos arquivos e no histórico.

## Limites conhecidos

- Os botões do Slack abrem `localhost`, então é preciso aprovar na mesma máquina. O n8n também não informa quem clicou. Aprovar com identidade exige um endereço HTTPS público.
- Na faixa gratuita, o Google pode usar o conteúdo enviado para melhorar seus produtos. Por isso a demonstração só usa dados fictícios.
- Um fluxo que trata o próprio erro precisa de um nó que avise o plantonista.
- As falhas silenciosas são contadas a partir de uma tabela interna do n8n. Por isso a versão está fixada em `3.7.6`.

## Evidências

### Exemplo de entrada e saída

Dados do INC-1168. O `ticket-triage` relata a falha, com a máscara já aplicada:

```json
{
  "source": "handled",
  "workflow_name": "ticket-triage",
  "execution_id": "852",
  "failed_node": "Classify ticket",
  "error_message": "Model output doesn't fit required format",
  "input_ref": "SUP-852"
}
```

O plantonista consulta a base, lê a execução pelo MCP e grava o diagnóstico já validado:

```json
{
  "failure_class": "model_output",
  "severity": "medium",
  "probable_cause": "O modelo atingiu o limite de maxOutputTokens (finishReason MAX_TOKENS) antes de terminar a resposta, fazendo com que o Structured Output Parser rejeitasse o JSON incompleto.",
  "recommendation": "Aumentar o limite maxOutputTokens do modelo e reprocessar o protocolo de entrada SUP-852.",
  "prerequisite": "Aumentar o limite maxOutputTokens do modelo Gemini",
  "suggested_action": "reprocess_input",
  "evidence": ["RB-02", "INC-1166", "tool:get_execution_error"],
  "confidence": 1
}
```

O erro só diz que o formato não serviu. A causa veio da ferramenta MCP, que leu o motivo da parada do modelo na execução. O `INC-1166` entre as fontes é a mesma falha, confirmada por uma pessoa minutos antes.

### Fluxo principal

O `incident-response` anda da esquerda para a direita, em três etapas.

**1. Receber, agrupar e investigar.** Um incidente novo segue para a investigação. Uma falha repetida para no `New incident?`, sem mensagem nova.

![Primeira etapa do incident-response](docs/images/print-incident-response-1.png)

**2. Agir só depois da aprovação.** O `Action approved?` separa a decisão da pessoa. Só o caminho aprovado chega ao laço que reexecuta as falhas.

![Segunda etapa do incident-response](docs/images/print-incident-response-2.png)

**3. Informar, ouvir a pessoa e aprender.** O resultado vai para o Slack, e um diagnóstico confirmado entra na base vetorial.

![Terceira etapa do incident-response](docs/images/print-incident-response-3.png)

### Investigação com RAG, agente e MCP

Investigação de uma queda da API de pedidos: a busca encontra documentos próximos, o agente consulta a ferramenta MCP `ops`, e o `Validate diagnosis` confere as fontes.

![Execução do incident-investigation](docs/images/print-investigation.png)

### Servidor MCP

As três ferramentas que o agente consulta. Nenhuma altera dados.

![Workflow mcp-ops-server](docs/images/print-mcp-server.png)

### Pedido de aprovação no Slack

![Diagnóstico com os botões Aprovar e Rejeitar](docs/images/print-slack-aprovacao.png)

### Falha recuperada e avaliação

![Resultado da ação e pergunta sobre o diagnóstico](docs/images/print-slack-resolvido.png)

### Quando a base não tem resposta

![Aviso de evidência insuficiente](docs/images/print-sem-evidencia.png)

### Falha silenciosa

A execução 852, do INC-1168, aparece como sucesso no n8n. A classificação falhou por dentro, e o `Notify on-call` avisou o plantonista.

![Execução com status de sucesso que virou incidente](docs/images/print-falha-silenciosa.png)

### Painel

![Painel de indicadores no Grafana](docs/images/print-painel.png)

### Avaliação do agente

![Resultado do evaluation-run](docs/images/print-avaliacao.png)
