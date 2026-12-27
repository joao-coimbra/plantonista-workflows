---
doc_id: RB-05
kind: runbook
title: Dado de entrada inválido
---
# Dado de entrada inválido

Classe: `invalid_input`

## Sintoma

Só alguns itens falham, sempre os mesmos. O banco recusa a gravação, com "null value in column", "invalid input syntax for type" ou "violates check constraint". Também aparece como campo obrigatório ausente ou data em formato errado.

## Causa

A origem enviou um campo vazio, com outro tipo ou fora da lista aceita. As credenciais e o serviço funcionam.

## Verificação

- Comparar um item que passou com um que falhou.
- Ler qual coluna ou campo o erro cita.
- Descobrir se a origem mudou o formato há pouco tempo.

## Correção

1. Corrigir o registro na origem, ou pedir o dado que falta a quem enviou.
2. Validar os campos obrigatórios logo no início do fluxo, com um nó IF, e desviar o item incompleto.
3. Enviar de novo só o que foi corrigido.

Reexecutar com o mesmo dado repete a recusa. A correção é manual.

Fonte: https://www.postgresql.org/docs/17/errcodes-appendix.html
