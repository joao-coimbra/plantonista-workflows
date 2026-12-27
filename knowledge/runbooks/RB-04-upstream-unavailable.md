---
doc_id: RB-04
kind: runbook
title: API externa fora do ar
---
# API externa fora do ar

Classe: `upstream_unavailable`

## Sintoma

O nó que chama outro sistema falha com HTTP 502, 503 ou 504, tempo esgotado ou conexão recusada. O n8n mostra "Service unavailable - try again later", "Gateway timed out" ou "The service refused the connection - perhaps it is offline".

## Causa

O sistema do outro lado está em manutenção, sobrecarregado ou desligado. O fluxo está correto, e a entrada também.

## Verificação

- Chamar o endereço da API fora do n8n e ver se responde.
- Consultar a página de status ou o responsável pelo serviço.
- Ver se outros fluxos que usam a mesma API pararam no mesmo horário.

## Correção

1. Esperar o serviço voltar e confirmar que ele responde.
2. Reexecutar a partir do nó que falhou, com os dados originais.
3. Se acontecer com frequência, ligar "Retry On Fail" no nó, com intervalo entre as tentativas.

Não é preciso alterar o fluxo. O pré-requisito é a API ter voltado a responder.

Fonte: https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/503
