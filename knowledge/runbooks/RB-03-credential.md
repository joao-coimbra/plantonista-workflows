---
doc_id: RB-03
kind: runbook
title: Credencial inválida, expirada ou sem permissão
---
# Credencial inválida, expirada ou sem permissão

Classe: `credential`

## Sintoma

O serviço responde e recusa a identidade de quem chamou:

- HTTP 401, "Authorization failed - please check your credentials";
- HTTP 403, acesso negado por falta de escopo;
- no Gemini, HTTP 400. O nó mostra só "Bad request - please check your parameters", e o motivo real, "API key not valid", fica no detalhe do subnó do modelo.

## Causa

Chave trocada, revogada, copiada com erro ou sem o escopo necessário. O fluxo e os dados estão corretos.

## Verificação

- Ler o erro completo do subnó dentro da execução. `API_KEY_INVALID` confirma a causa.
- Testar a credencial na tela de credenciais do n8n.
- Conferir se outros fluxos com a mesma credencial também falham.

## Correção

1. Gerar ou copiar a chave correta no serviço de origem.
2. Atualizar a credencial no n8n, sem criar outra.
3. Reprocessar as entradas que falharam.

Repetir com a mesma chave falha sempre. O pré-requisito é trocar a chave.

Fonte: https://docs.n8n.io/integrations/builtin/credentials/googleai
