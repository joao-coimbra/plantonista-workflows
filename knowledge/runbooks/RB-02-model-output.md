---
doc_id: RB-02
kind: runbook
title: Resposta da IA cortada ou fora do formato
---
# Resposta da IA cortada ou fora do formato

Classe: `model_output`

## Sintoma

A chamada ao modelo funciona, mas o Structured Output Parser rejeita o texto. O n8n mostra "Model output doesn't fit required format". A resposta termina no meio de um JSON ou vem vazia.

## Causa

- Mais comum: `maxOutputTokens` baixo. O modelo para no teto, com `finishReason` igual a `MAX_TOKENS`, e o JSON fica sem fechar.
- Menos comum: o prompt pede um campo que o schema não tem, ou o contrário.

## Verificação

- Abrir a execução e ler a saída do subnó do modelo. JSON sem a chave final indica corte.
- Comparar o valor de `maxOutputTokens` com o tamanho da resposta esperada.

## Correção

1. Aumentar `maxOutputTokens` do modelo. Para um JSON curto, 2048 dá folga.
2. Se o texto veio completo, alinhar prompt e schema.
3. Reprocessar as entradas que falharam.

Repetir sem aumentar o limite corta a resposta no mesmo ponto. O pré-requisito é corrigir o limite.

Fonte: https://docs.n8n.io/integrations/builtin/cluster-nodes/sub-nodes/n8n-nodes-langchain.outputparserstructured/common-issues
