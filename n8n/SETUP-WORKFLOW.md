# Configuração do ambiente

Todos os comandos rodam na raiz do repositório. As credenciais e os workflows são importados por comando, então nada precisa ser configurado nó a nó no editor.

## 1. Criar o `.env`

```powershell
npm run env:init
```

O comando gera as senhas internas. Quatro linhas ficam vazias para os próximos passos. Não troque os valores gerados depois de subir o ambiente, porque eles protegem o que já foi gravado.

## 2. Criar a chave do Gemini

1. Abra [aistudio.google.com/apikey](https://aistudio.google.com/apikey) e crie uma chave em um projeto sem cobrança ativada.
2. Cole em `GEMINI_API_KEY`.

A mesma chave atende o plantonista e o fluxo de demonstração. A cota gratuita é contada por modelo, e cada um usa o seu, então um não esgota a cota do outro.

## 3. Criar o app do Slack

1. Abra [api.slack.com/apps](https://api.slack.com/apps), escolha **Create New App** e **From a manifest**, e cole:

   ```json
   {
     "display_information": { "name": "Plantonista de Workflows" },
     "features": { "bot_user": { "display_name": "Plantonista" } },
     "oauth_config": { "scopes": { "bot": ["chat:write"] } }
   }
   ```

2. Clique em **Install to Workspace** e copie o **Bot User OAuth Token**, que começa com `xoxb-`, para `SLACK_BOT_TOKEN`.
3. Crie o canal privado `plantao-workflows` e convide o bot com `/invite @Plantonista`.

O nome do canal está nos nós do Slack. Se usar outro, troque `#plantao-workflows` em `n8n/incident-response.json` e `n8n/error-handler.json`.

## 4. Subir o ambiente

```powershell
docker compose up -d
```

O n8n usa a porta 5678, e o Grafana, a 3000. As duas só atendem esta máquina. Se outra instância do n8n estiver nessa porta, pare-a antes.

## 5. Criar a conta local e as chaves da API

1. Abra `http://localhost:5678` e crie a conta de proprietário. Logo depois da subida, a página pode abrir antes de o n8n terminar de iniciar. Se der erro, espere alguns segundos e recarregue.
2. Em **Settings > n8n API**, crie duas chaves. Em **Scopes**, escolha **Custom** e marque só os escopos da tabela, porque o padrão é acesso total. Em **Expiration**, escolha **Never**:

   | Nome | Escopos | Variável no `.env` |
   |---|---|---|
   | `oncall-read` | `execution:read` | `N8N_API_KEY_READ` |
   | `oncall-retry` | `execution:read` e `execution:retry` | `N8N_API_KEY_RETRY` |

O n8n sugere 30 dias de validade. Com a chave vencida, toda ação aprovada falha.

A chave de leitura atende o servidor MCP. A outra só é usada depois de uma aprovação.

## 6. Importar tudo

```powershell
npm run setup
```

O comando cria as tabelas, grava as credenciais no cofre do n8n, importa os workflows e só termina quando todos estão ativos. Pode ser repetido sem perder incidentes. Ele sobrescreve o que foi editado no n8n: para guardar uma edição feita no editor, rode antes `npm run n8n:export`.

## 7. Carregar a base de conhecimento

```powershell
npm run n8n:run -- knowledgeIngestion
```

Rode de novo sempre que mudar algum arquivo de `knowledge/`. Os incidentes confirmados por pessoas são preservados.

## 8. Avaliar o agente (opcional)

```powershell
npm run n8n:run -- evaluationRun
```

Leva cerca de 3 minutos, por causa das pausas que respeitam a cota gratuita. Também recalcula o limite de proximidade da busca. Sem este passo, os dois blocos de avaliação do painel ficam vazios.

O `npm run check` compara o README com a avaliação gravada nesta máquina. Se a sua rodada der outro resultado, ele aponta a diferença. Isso é esperado: a confiança que o modelo declara varia, e os números publicados são os da medição do autor.

## 9. Testar

```powershell
npm run fault -- orders_api_down on
npm run trigger -- order-sync
```

A mensagem chega ao Slack em cerca de 10 segundos. Desligue a falha e aprove em até 30 minutos:

```powershell
npm run fault -- orders_api_down off
```

Os outros cenários estão no [README](../README.md#cenários). Antes de repetir um deles, rode `npm run demo:reset`: a mesma falha, encerrada sem solução, só gera um novo alerta depois de 60 minutos.

## Problemas comuns

| Sintoma | O que fazer |
|---|---|
| `Preencha no .env: ...` | Falta uma das chaves dos passos 2, 3 ou 5 |
| `channel_not_found` ou `not_in_channel` | Convide o bot para o canal |
| Os botões do Slack não abrem | Eles apontam para `localhost`. Clique na máquina em que o n8n está rodando |
| Toda ação aprovada termina em "ação falhou" | Veja a execução do `incident-response`. Com HTTP 401, a chave `oncall-retry` venceu ou foi apagada: crie outra, atualize o `.env` e rode `npm run setup` |
| Nenhuma mensagem chega | Veja se a falha é repetida: ela entra no incidente aberto, sem novo alerta |
| `Investigation_Error` com HTTP 429 | A cota gratuita do minuto ou do dia acabou. Espere e repita |
| `Fluxos não ativados: ...` | A mensagem traz o motivo dado pelo n8n |
| O painel abre vazio | Ainda não houve incidente nos últimos 7 dias, ou só houve incidentes de teste |
| Erro ao decifrar credenciais | O `.env` foi recriado com o banco antigo. Restaure o `N8N_ENCRYPTION_KEY` anterior |
