# Decisões de stack

## Verificações iniciais

Cinco partes do desenho dependiam de comportamento do n8n que a documentação não garante. Cada uma foi testada na instância local, em n8n 3.7.6, antes de virar workflow. Os fluxos de teste foram descartados, e o que ficou é o resultado.

| Ponto testado | Resultado | Efeito no projeto |
|---|---|---|
| Servidor MCP em queue mode | 5 de 5 chamadas atendidas, com o worker ligado | Editor e worker continuam separados |
| Agente com ferramenta MCP e resposta estruturada | 5 de 5 execuções chamaram `ops_get_execution_error` e devolveram os campos do schema, em 3 a 9 segundos | Um nó AI Agent investiga e formata |
| Reexecução pela API pública | `success` com a causa corrigida, `error` sem a correção | A ação aprovada reexecuta a execução original |
| Aprovação no Slack dentro do Error Trigger | Aprovar devolveu `data.approved = true`, Rejeitar devolveu `false`, e o prazo vencido seguiu sem `data` | O pedido de aprovação fica no próprio `incident-response` |
| Workflow manual pela linha de comando | `npm run n8n:run` executa com a instância no ar | A base de conhecimento é carregada por comando |

### Um agente que investiga e já responde no formato

**Contexto.** O diagnóstico precisa sair em campos fixos, porque o banco, o Slack e a regra de evidência leem cada um deles. O agente também precisa consultar as ferramentas MCP antes de responder, e modelos leves às vezes pulam uma das duas partes.

**Alternativa descartada.** Separar em duas etapas: o agente investiga em texto livre e uma Basic LLM Chain formata. São duas idas ao modelo a mais para manter, e a cota gratuita é contada por requisição.

**Por que ficou assim.** Com `gemini-3.5-flash-lite` e Structured Output Parser, as cinco execuções seguidas chamaram a ferramenta e preencheram todos os campos. `returnIntermediateSteps` lista as ferramentas usadas de fato, e é essa lista que a regra de evidência confere.

### Reexecutar a execução original

**Contexto.** Depois da aprovação, o sistema precisa repetir o trabalho que falhou e saber se deu certo.

**Alternativa descartada.** Disparar o fluxo de novo pelo webhook. Funciona para `order-sync`, mas cria uma execução sem ligação com a que falhou.

**Por que ficou assim.** `POST /api/v1/executions/{id}/retry` responde só quando a execução termina e já traz o `status`. Se a reexecução falha, o Error Trigger recebe `execution.retryOf` com o número da original, o que permite reconhecer a repetição e não abrir outro incidente.

### Aprovação no Slack dentro do Error Trigger

**Contexto.** O pedido de aprovação sai de uma execução iniciada por erro e pode ficar horas esperando uma pessoa.

**Alternativa descartada.** Um segundo workflow só para esperar a resposta, chamado pelo Error Trigger.

**Por que ficou assim.** O nó do Slack em modo "enviar e esperar" funciona direto nessa execução, e o pedido continua válido depois de reiniciar o n8n: nos testes, a resposta chegou mais de uma hora e vários reinícios depois. Quando o prazo vence, o fluxo segue sem o campo `data`, e o nó repete na saída o item que recebeu. Por isso o ramo de prazo vencido testa a existência de `data`, e não a quantidade de itens. Os botões continuam na mensagem vencida, então o fluxo precisa avisar no canal que o prazo acabou.

### Esperar os webhooks na instalação

**Contexto.** Em um dos testes, a primeira chamada depois da importação devolveu 404. O n8n responde "pronto" em `/healthz/readiness` antes de ativar os workflows.

**Alternativa descartada.** Uma pausa fixa no fim do `npm run setup`, que seria longa demais em uma máquina rápida e curta demais em uma lenta.

**Por que ficou assim.** O comando só termina quando todos os fluxos com webhook, formulário ou servidor MCP aparecem registrados no banco do n8n. Nos dois testes seguintes, um fluxo novo respondeu 200 logo após a importação.
