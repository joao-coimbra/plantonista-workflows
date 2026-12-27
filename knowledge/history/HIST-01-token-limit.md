---
doc_id: HIST-01
kind: history
title: Chamados SUP-10, SUP-11 e SUP-12 com resposta da IA cortada
---
# Chamados SUP-10, SUP-11 e SUP-12: resposta da IA cortada

Caso real do módulo anterior, no fluxo de triagem de chamados. Classe: `model_output`.

**O que aconteceu.** Três chamados ficaram com status `Error`. Em SUP-10 e SUP-12, a análise de sentimento parou no limite de tokens e o parser recusou o JSON incompleto. Em SUP-11, o mesmo ocorreu na classificação por categoria.

**Causa.** Os dois subnós do Gemini tinham `maxOutputTokens` igual a 256. O modelo encerrou com `MAX_TOKENS` antes de fechar a resposta.

**Como foi percebido.** Só pela tabela de chamados. O fluxo tratou o erro, e o n8n não registrou nenhuma execução como falha.

**O que resolve.** Aumentar o limite de tokens de saída e reprocessar os três chamados. Repetir com o limite antigo daria o mesmo corte.
