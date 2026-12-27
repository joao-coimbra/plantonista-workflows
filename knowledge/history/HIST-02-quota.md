---
doc_id: HIST-02
kind: history
title: Chamado SUP-13 recusado por excesso de requisições
---
# Chamado SUP-13: excesso de requisições

Caso real do módulo anterior, no fluxo de triagem de chamados. Classe: `model_quota`.

**O que aconteceu.** Depois de vários testes seguidos, o Gemini recusou a chamada de SUP-13 por excesso de requisições. O chamado ficou com status `Error`.

**Causa.** A chave gratuita atingiu o limite. Cada chamado fazia três chamadas ao mesmo modelo, então poucos envios já consumiam a janela.

**O que resolveu.** Parar os testes e esperar a cota voltar. O chamado seguinte, SUP-14, completou normalmente, sem nenhuma mudança no fluxo.

**Lição.** Repetir logo em seguida só gasta mais cota. Quem monitora não deve dividir a cota com quem é monitorado. Usar outro modelo já separa as duas, porque o limite é por projeto e por modelo.
