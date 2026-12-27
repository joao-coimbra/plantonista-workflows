---
doc_id: RB-06
kind: runbook
title: Configuração errada no fluxo
---
# Configuração errada no fluxo

Classe: `configuration`

## Sintoma

Todos os itens falham, logo depois de alguém editar ou importar o fluxo. Mensagens comuns: "Referenced node doesn't exist", "relation does not exist", "Workflow is not active and cannot be executed", HTTP 404 em um endereço que mudou ou canal do Slack não encontrado.

## Causa

Um parâmetro aponta para algo que não existe: nó renomeado, tabela não criada, sub-workflow sem publicação, URL antiga ou canal trocado.

## Verificação

- Comparar a data da falha com a última edição do fluxo.
- Abrir o nó citado no erro e conferir o parâmetro no editor.
- Conferir se o sub-workflow chamado está publicado.

## Correção

1. Corrigir o parâmetro, ou voltar para a versão anterior no histórico do fluxo.
2. Publicar o fluxo de novo.
3. Testar com um item antes de liberar o resto.

Exige alteração no fluxo, feita por uma pessoa. Reexecutar sem isso repete o erro.

Fonte: https://docs.n8n.io/build/flow-logic/handle-errors-gracefully
