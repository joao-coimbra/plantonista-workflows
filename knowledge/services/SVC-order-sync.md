---
doc_id: SVC-order-sync
kind: service
title: Ficha do fluxo order-sync
workflow: order-sync
---
# order-sync

Busca os pedidos na API de pedidos e grava em `demo.orders`.

- **Início:** `POST /webhook/order-sync`. Responde na hora e trabalha depois.
- **Passos:** `Fetch orders` chama a API; `Save orders` grava.
- **Depende de:** API de pedidos (`/webhook/mock-orders`) e Postgres.
- **Quando falha:** a execução para e aparece como erro no n8n. Nenhum pedido daquela rodada é gravado se a falha for em `Fetch orders`.
- **Pode repetir:** sim. A gravação usa o número do pedido como chave, então reexecutar atualiza e não duplica.
- **Impacto:** os pedidos novos não chegam ao banco até a próxima sincronização com sucesso.
