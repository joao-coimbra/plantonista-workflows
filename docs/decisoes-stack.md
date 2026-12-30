# Decisões de stack

## Desenho

### Por evento, com a ação em nó fixo

**Contexto.** O plantonista precisa saber da falha, investigar e, com autorização, corrigir.

**Alternativas descartadas.** Uma varredura periódica das execuções não exigiria mudança nos fluxos monitorados, mas atrasa o diagnóstico e pede controle de duplicatas. Um agente com ferramentas de ação teria menos nós, mas a segurança dependeria de o modelo obedecer à instrução.

**Por que ficou assim.** O diagnóstico sai segundos depois da falha, e o agente não tem como agir, mesmo enganado. O custo é um nó de aviso em cada fluxo que trata o próprio erro.

### Uma chave gratuita e dois modelos

**Contexto.** O fluxo monitorado e quem o monitora usam IA. Se dividissem a cota, a falha por falta de cota calaria também quem deveria explicá-la.

**Alternativa descartada.** Um modelo gratuito para construir e um pago para gravar, como no módulo anterior.

**Por que ficou assim.** A cota gratuita do Gemini é contada por projeto e por modelo. O agente usa `gemini-3.5-flash-lite`, e o `ticket-triage` usa `gemini-3.1-flash-lite`, com a mesma chave em duas credenciais. O `gemini-2.5-flash` do módulo anterior foi descontinuado em 1º de dezembro de 2026.

### Um servidor MCP próprio, só de leitura

**Contexto.** O agente precisa consultar a execução que falhou e o histórico do fluxo.

**Alternativa descartada.** Ligar as ferramentas direto no agente. Funcionaria, mas só serviria a ele.

**Por que ficou assim.** O mesmo servidor atende o agente e qualquer outro cliente MCP com o token. As três ferramentas devolvem um resumo mascarado, e nenhuma escreve.

### Duas conferências de evidência

**Contexto.** Um diagnóstico errado com aparência de certo é pior que nenhum, porque a pessoa aprova confiando nele.

**Alternativa descartada.** Pedir na instrução que o agente não invente. Ajuda, mas não garante.

**Por que ficou assim.** Antes do agente, uma regra compara a distância dos documentos com um limite e encerra se nenhum servir. Depois dele, outra confere se cada fonte citada foi mesmo recuperada ou consultada. As duas são código, não IA.

### Base vetorial no mesmo Postgres, sem índice

**Contexto.** A base tem menos de 200 trechos, com vetores de 3072 dimensões.

**Alternativa descartada.** Um banco vetorial separado, ou vetores menores para caber no índice do pgvector, que aceita até 2.000 dimensões no tipo `vector`.

**Por que ficou assim.** Nesse tamanho, a busca exata é imediata e não perde resultado. Fica um serviço a menos para instalar. A imagem é a oficial do pgvector, porque a `ankane/pgvector`, usada na aula, parou na versão 0.5.1.

### Avaliação própria em vez da nativa do n8n

**Contexto.** O trabalho precisa mostrar quanto o agente acerta.

**Alternativa descartada.** A avaliação do n8n, que na versão gratuita vale para um único workflow e exige registrar a instância.

**Por que ficou assim.** Um workflow roda os casos e grava cada resultado no banco. O painel lê esses números, e qualquer pessoa repete a medição com um comando.

## Verificações iniciais

Cinco partes do desenho dependiam de comportamento do n8n que a documentação não garante. Cada uma foi testada na instância local, em n8n 3.7.6, antes de virar workflow. Os fluxos de teste foram descartados, e o que ficou é o resultado.

| Ponto testado | Resultado | Efeito no projeto |
|---|---|---|
| Servidor MCP em queue mode | 5 de 5 chamadas atendidas, com o worker ligado | Editor e worker continuam separados |
| Agente com ferramenta MCP e resposta estruturada | 5 de 5 execuções chamaram `ops_get_execution_error` e devolveram os campos do schema, em 3 a 9 segundos | Um nó AI Agent investiga e formata |
| Reexecução pela API pública | `success` com a causa corrigida, `error` sem a correção | A ação aprovada reexecuta a execução original |
| Aprovação no Slack dentro do Error Trigger | Aprovar devolveu `data.approved = true`, Rejeitar devolveu `false`, e o prazo vencido seguiu sem `data` | O pedido de aprovação fica no próprio `incident-response` |
| Workflow manual pela linha de comando | `npm run n8n:run` executa com a instância no ar | A base de conhecimento é carregada por comando |

### Um agente que investiga e já responde no formato

**Contexto.** O diagnóstico precisa sair em campos fixos, porque o banco, o Slack e a regra de evidência leem cada um deles. O agente também precisa consultar as ferramentas MCP antes de responder, e modelos leves às vezes pulam uma das duas partes.

**Alternativa descartada.** Separar em duas etapas: o agente investiga em texto livre e uma Basic LLM Chain formata. São duas idas ao modelo a mais para manter, e a cota gratuita é contada por requisição.

**Por que ficou assim.** Com `gemini-3.5-flash-lite` e Structured Output Parser, as cinco execuções seguidas chamaram a ferramenta e preencheram todos os campos. `returnIntermediateSteps` lista as ferramentas usadas de fato, e é essa lista que a regra de evidência confere.

A instrução pede a consulta, mas não a garante. O agente consultou a execução nos sete incidentes guardados que tinham diagnóstico. Em três repetições diretas de uma falha já confirmada na base, pulou a consulta em duas e respondeu só com os documentos. O diagnóstico foi o mesmo, e as fontes listadas continuaram verdadeiras.

### Reexecutar a execução original

**Contexto.** Depois da aprovação, o sistema precisa repetir o trabalho que falhou e saber se deu certo.

**Alternativa descartada.** Disparar o fluxo de novo pelo webhook. Funciona para `order-sync`, mas cria uma execução sem ligação com a que falhou.

**Por que ficou assim.** `POST /api/v1/executions/{id}/retry` responde só quando a execução termina e já traz o `status`. Se a reexecução falha, o Error Trigger recebe `execution.retryOf` com o número da original, o que permite reconhecer a repetição e não abrir outro incidente.

O n8n aceita repetir uma execução que alguém já recuperou no editor: ele só anota o sucesso na original. Repetir ali poderia duplicar um envio ou uma cobrança. Por isso a ação confere essa marca antes e conta a execução como recuperada, sem rodar de novo.

### Aprovação no Slack dentro do Error Trigger

**Contexto.** O pedido de aprovação sai de uma execução iniciada por erro e pode ficar horas esperando uma pessoa.

**Alternativa descartada.** Um segundo workflow só para esperar a resposta, chamado pelo Error Trigger.

**Por que ficou assim.** O nó do Slack em modo "enviar e esperar" funciona direto nessa execução, e o pedido continua válido depois de reiniciar o n8n: nos testes, a resposta chegou mais de uma hora e vários reinícios depois. Quando o prazo vence, o fluxo segue sem o campo `data`, e o nó repete na saída o item que recebeu. Por isso o ramo de prazo vencido testa a existência de `data`, e não a quantidade de itens. Os botões continuam na mensagem vencida, então o fluxo precisa avisar no canal que o prazo acabou.

### Esperar os webhooks na instalação

**Contexto.** Em um dos testes, a primeira chamada depois da importação devolveu 404. O n8n responde "pronto" em `/healthz/readiness` antes de ativar os workflows.

**Alternativa descartada.** Uma pausa fixa no fim do `npm run setup`, que seria longa demais em uma máquina rápida e curta demais em uma lenta.

**Por que ficou assim.** O comando só termina quando todos os fluxos com webhook, formulário ou servidor MCP aparecem registrados no banco do n8n. Nos dois testes seguintes, um fluxo novo respondeu 200 logo após a importação.

## Avaliação do agente

`evaluation-run` roda 6 casos de calibração e 12 de teste pelo mesmo fluxo de investigação usado nos incidentes. A comparação é por regra, sem IA julgando IA.

| Medida | Resultado | Meta |
|---|---|---|
| Documento certo entre os trechos encontrados | 9 de 9 | 90% |
| Classe da falha certa | 9 de 9 | 80% |
| Só fontes consultadas de verdade | 12 de 12 | Sem meta |
| Resultado esperado, incluindo recusar quando não há resposta | 12 de 12 | Sem meta |

Estes números são da rodada de 30/12/2026. Com a versão final da instrução do agente foram três: 11 de 12 em 29/12, 12 de 12 em uma instalação do zero e 12 de 12 em 30/12. O caso que faltou, T03, teve o diagnóstico certo com confiança 0,5, abaixo do corte de 0,6, e virou recusa. Repetido 6 vezes, passou nas 6, com confiança entre 0,6 e 0,85. A confiança que o modelo declara oscila, e o corte transforma essa oscilação em recusa, que é o lado seguro do erro.

O número é bom, mas a amostra é pequena e tem um viés conhecido: os casos e a base foram escritos para o mesmo projeto. Ele mostra que o mecanismo funciona, não a taxa de acerto em produção. Essa medida vem da avaliação humana de cada incidente.

### Limite de proximidade em 0,441

**Contexto.** A busca vetorial sempre devolve os documentos mais próximos, mesmo quando nenhum serve. O limite separa "achei" de "não tenho resposta".

**Alternativa descartada.** Um valor escolhido à mão. O provisório, 0,35, recusava até um erro 503 com mensagem curta, que ficou a 0,379 do runbook certo.

**Por que ficou assim.** Na calibração, os casos com resposta chegaram a 0,441, e o mais próximo sem resposta ficou em 0,439. As faixas se encostam, então nenhum limite separa tudo sozinho. A regra escolhida aceita a pior busca com resposta e deixa o resto para a segunda conferência. O teste T10 mostra isso: o documento passou no limite, o agente respondeu com confiança 0,3, e o resultado foi evidência insuficiente.

### Ferramenta que não trouxe dado não é fonte

**Contexto.** Na primeira rodada, a nota já era 12 de 12, mas em três casos sem número de execução o agente consultou uma execução com o protocolo do caso. A ferramenta respondeu `unavailable`, e mesmo assim apareceu entre as fontes.

**Alternativa descartada.** Deixar como estava, porque a nota não mudaria.

**Por que ficou assim.** A fonte existe para a pessoa conferir antes de aprovar. Agora a consulta sem retorno sai da lista, e o incidente diz ao agente quando não há número de execução. A segunda rodada repetiu a nota, sem nenhuma consulta desse tipo.

### O protocolo do próprio incidente não é fonte

**Contexto.** Para o agente citar casos anteriores já confirmados, a instrução passou a falar dos documentos `INC-`. Em um teste com falha real, ele citou o número do incidente que estava investigando, e a conferência de fontes recusou um diagnóstico certo.

**Alternativa descartada.** Só reescrever a instrução. Ela reduz o erro, mas não garante.

**Por que ficou assim.** A instrução proíbe a citação, e a conferência retira o próprio protocolo da lista antes de avaliar as fontes. A avaliação não tinha visto o problema porque usava números `T01`, e agora usa o formato dos incidentes reais.

## Mensagens no Slack

### O `&` vai escapado duas vezes no pedido de aprovação

**Contexto.** O texto do erro vem de fora e pode conter `<!channel>`, que notificaria o canal inteiro. O escape recomendado pelo Slack troca `<` por `&lt;`. No n8n 3.7.6, a operação "enviar e esperar" passa o texto por uma função chamada `escapeHtml` que faz o contrário: ela desfaz o escape.

**Alternativa descartada.** Escapar uma vez, como nas mensagens comuns. O tratamento pareceria correto no fluxo e seria anulado na saída.

**Por que ficou assim.** Os nós de aprovação escapam o `&` mais uma vez, e o n8n desfaz só essa camada. Um teste reproduz esse comportamento, e o envio real de um link de exemplo confirmou que ele chega como texto puro.

### Os testes não gastam cota nem postam no canal

**Contexto.** Os testes derrubam a API de pedidos de verdade, e cada queda agora abriria um incidente, com chamada à IA e mensagem no Slack.

**Alternativa descartada.** Desligar o plantonista durante os testes, que deixaria o caminho real sem conferência.

**Por que ficou assim.** O teste abre antes um incidente igual, e a falha real entra nele como repetida. O caminho do erro até o banco é o verdadeiro, e a regra de agrupamento impede o resto.

## Ação e aprendizado

### O reprocessamento chama o fluxo que relatou a falha

**Contexto.** `ticket-triage` avisa o plantonista, e o plantonista reprocessa o chamado em `ticket-triage`. O n8n 3.7.6 só publica um fluxo depois dos que ele chama, então a referência cruzada impedia a publicação dos dois. A importação terminava com sucesso mesmo assim.

**Alternativa descartada.** Publicar em duas etapas, com um fluxo provisório. A instalação ficaria mais longa, e qualquer edição no editor travaria de novo.

**Por que ficou assim.** O destino vem do próprio incidente. O ciclo some, e outro fluxo monitorado pode usar o mesmo caminho se aceitar um protocolo e devolver o status. O `npm run setup` agora confere se todos os fluxos ficaram ativos e mostra o motivo quando algum não fica.

### Só entra na base o que uma pessoa confirmou

**Contexto.** Um diagnóstico errado guardado como referência seria repetido com mais confiança na falha seguinte.

**Alternativa descartada.** Guardar todo incidente resolvido. Resolver não prova que a causa apontada estava certa.

**Por que ficou assim.** O "Sim" grava o incidente e, só depois, remove a versão anterior do mesmo erro. Se a gravação falhar, a anterior continua valendo. No teste, a falha repetida encontrou o caso aprendido a 0,163 de distância, contra 0,325 do runbook, e o diagnóstico citou os dois. Incidentes de teste nunca entram.

## Painel

### Falha silenciosa se mede contra o próprio n8n

**Contexto.** Um fluxo que trata o erro termina como sucesso na tela do n8n. É a falha que ninguém vê.

**Alternativa descartada.** Contar as falhas que chegaram pelo aviso dos fluxos. Isso mede o caminho da mensagem, e não o que o n8n mostrou.

**Por que ficou assim.** A conta cruza cada ocorrência com a execução registrada pelo n8n. Se ela não consta como erro, a falha foi silenciosa. Execuções já apagadas ficam fora, porque não dá para saber como terminaram.

### O painel abre sem login, só para leitura

**Contexto.** Quem avalia o projeto precisa abrir o painel sem receber uma senha.

**Alternativa descartada.** Publicar a senha de administrador no README.

**Por que ficou assim.** O visitante só visualiza, a porta atende apenas esta máquina, e a conexão usa um usuário do banco que lê só as views de indicadores. Em uma rede compartilhada, o acesso sem login precisaria sair.
