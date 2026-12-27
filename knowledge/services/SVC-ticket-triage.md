---
doc_id: SVC-ticket-triage
kind: service
title: Ficha do fluxo ticket-triage
workflow: ticket-triage
---
# ticket-triage

Recebe um chamado pelo formulário, classifica com IA e grava em `triage.tickets`.

- **Início:** formulário `/form/ticket`, ou reprocessamento pelo protocolo `SUP-n`.
- **Passos:** `Save ticket` grava o chamado; `Classify ticket` pede categoria, prioridade e resumo ao Gemini; `Save triage` grava o resultado.
- **Depende de:** Gemini, com credencial própria (`Gemini demo account`), e Postgres.
- **Quando falha na IA:** o fluxo trata o erro, grava `Error` no chamado e termina com sucesso. **O painel do n8n não mostra a falha.**
- **Pode repetir:** sim, reprocessando pelo protocolo. O texto do chamado já está gravado.
- **Impacto:** o chamado fica sem categoria e sem prioridade até ser reprocessado.
