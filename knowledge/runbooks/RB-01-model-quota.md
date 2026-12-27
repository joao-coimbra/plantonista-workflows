---
doc_id: RB-01
kind: runbook
title: Cota do modelo de IA esgotada
---
# Cota do modelo de IA esgotada

Classe: `model_quota`

## Sintoma

O nó de IA recusa a chamada com HTTP 429. O n8n mostra "The service is receiving too many requests from you". No detalhe do Gemini aparece `RESOURCE_EXHAUSTED` ou "You exceeded your current quota". Costuma surgir depois de vários envios seguidos.

## Causa

O projeto do Google passou do limite de requisições por minuto, de tokens por minuto ou de requisições por dia. A cota é contada por projeto e por modelo, não por chave: outra chave do mesmo projeto não resolve.

## Verificação

- Ver no Google AI Studio qual limite foi atingido: por minuto ou por dia.
- Conferir se outro fluxo usa o mesmo projeto e o mesmo modelo.

## Correção

1. Limite por minuto: esperar pelo menos um minuto e repetir o que ficou pendente, um item por vez.
2. Limite diário: aguardar a renovação da cota, usar outro projeto ou outro modelo.
3. Não repetir em sequência. Cada tentativa consome a mesma cota.

Repetir antes da liberação falha de novo. O pré-requisito é a cota ter voltado.

Fonte: https://aistudio.google.com/docs/rate-limits
