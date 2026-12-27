---
doc_id: HIST-03
kind: history
title: Chamado SUP-15 com chave do Gemini inválida
---
# Chamado SUP-15: chave do Gemini inválida

Caso real do módulo anterior, no fluxo de triagem de chamados. Classe: `credential`.

**O que aconteceu.** O chamado ficou com status `Error` e o detalhe "Bad request - please check your parameters". A mensagem parece apontar para os parâmetros do nó, mas eles estavam certos.

**Causa.** A chave do Gemini na credencial era inválida. O Google responde HTTP 400 nesse caso, e o n8n troca o texto original por uma mensagem genérica.

**O que resolveu.** Restaurar a chave correta na credencial. A chamada seguinte respondeu HTTP 200.

**Lição.** Diante de "Bad request" em um nó do Gemini, ler o erro do subnó do modelo antes de mexer nos parâmetros.
