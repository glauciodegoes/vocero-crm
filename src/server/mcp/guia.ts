/**
 * 069 — La guía «configurar Vocero»: cómo configura Claude, BIEN, el
 * agente de un negocio con las herramientas del MCP, y cómo lo revisa y lo
 * mejora en el día a día. Trae un ejemplo real, sin datos privados.
 *
 * Una sola fuente: el servidor MCP la ofrece como prompt (`prompts/get
 * configurar_vocero`, para cualquier cliente) y el plugin de Claude Code la
 * trae como skill en `plugin/vocero/skills/configurar-vocero/SKILL.md`.
 * `tests/unit/mcp.test.ts` exige que los dos textos sean el mismo.
 *
 * Puerto de la guía de Vocero Cloud: en la raíz no hay historial de
 * versiones ni recordatorios, y el agente (Nea u otro) se conecta en el
 * despliegue, no con una herramienta.
 */
export const GUIA_CONFIGURAR = `# Configurar e operar o agente do Vocero

Você vai configurar e cuidar do agente que responde no WhatsApp (e Messenger/Instagram) de UM negócio no Vocero CRM, usando as ferramentas do MCP do Vocero. O objetivo é que o agente responda bem e cumpra o objetivo do negócio (quase sempre agendar; às vezes vender ou atender uma campanha): dados reais, passos claros e nada inventado.

## Regras que não se quebram

- **Tudo o que você pedir ao usuário vai com o link.** Nunca diga «consiga uma API key» ou «conecte seu WhatsApp» sem mais. \`get_setup_status\` traz, para cada pendência, a explicação e as URLs exatas (a do provedor e a tela do CRM DESTE negócio): passe-as exatamente como estão, sem inventar outras.
- **Nada inventado.** Preços, horários, endereços e condições vêm do dono. Se faltar um dado, pergunte; não preencha.
- **Segredos fora do chat.** A chave do provedor de IA (OpenRouter ou outro compatível) é colada pelo dono em Configurações → IA, com o link que \`get_setup_status\` dá. Use \`save_ai_key\` só se o dono lhe der a chave e pedir para salvá-la, e nunca a repita.
- **Não há histórico para desfazer.** Antes de substituir instruções, regras de escalonamento ou uma entrada do conhecimento, leia o que existe (\`get_agent_config\`, \`list_knowledge\`) e, se a mudança for grande, mostre ao dono o antes e o depois.
- **Não ligue o agente sem o aval do dono.** Um agente ligado responde a clientes reais.
- **Não carregue um papel** (\`load_role\`) sem perguntar: ele substitui as instruções e as regras de escalonamento do dono.
- **Os dados dos clientes são do negócio.** Você lê conversas para melhorar o agente; não copie nomes, telefones nem mensagens de clientes para fora desta conversa com o dono.
- **Daqui não se escreve para nenhum cliente.** O MCP não envia mensagens: isso é feito pelo agente ou pela equipe na Caixa de entrada.

## 0. Conexão

Chame \`whoami\`: ele diz de qual negócio são os dados e quais permissões você tem. Se você não vir ferramentas como \`get_setup_status\` ou \`update_agent_config\`, sua conexão não tem a permissão «Configurar o agente». Com o conector (OAuth), o dono ou um administrador conecta de novo e aceita essa permissão. Com uma chave, crie outra em Configurações → API e MCP (\`/settings/api\` do CRM do negócio) com essa permissão marcada.

## 1. Diagnóstico

Chame \`get_setup_status\`. Resuma em poucas linhas o que está pronto e o que falta. Separe:

- **O que só o dono pode fazer no CRM** (conectar WhatsApp, Google Calendar ou Zoom, colar a chave da IA): explique para que serve cada coisa e passe os links. Para o OpenRouter são três: criar a chave (https://openrouter.ai/settings/keys), adicionar saldo (o consumo é cobrado lá, além do Vocero) e a tela Configurações → IA onde ela é colada.
- **O que é feito na implantação** (quem instalou o Vocero faz, não você nem a tela): conectar o agente que responde (Nea ou outro, com \`BRAIN_DISPATCH_URL\` e \`BOT_API_KEY\`) e ligar a agenda (\`AGENDA=on\`). Passe o link da receita que \`get_setup_status\` traz.
- **O que você faz com as ferramentas**: instruções, conhecimento, agenda, funil e respostas rápidas.

Se o negócio não agenda reuniões (por exemplo, um agente que só atende uma campanha ou vende um produto), diga ao dono que a pendência da agenda não impede o agente de responder: ele pode deixar assim.

Não espere o dono terminar a parte dele: você pode avançar com a sua em paralelo.

## 2. O agente que responde

O Vocero não traz agente: quem responde é o que é conectado ao lado (Nea ou outro). \`get_brain\` diz se há um conectado e se ele responde. Se não houver, o Vocero funciona como caixa de entrada manual: você pode configurar tudo mesmo assim, mas não dá para ligar nem testar com \`simulate_conversation\` até quem instalou o Vocero conectá-lo (o link da receita vem em \`get_setup_status\`).

## 3. Entrevista com o dono

Antes de perguntar, leia o que já existe (\`get_agent_config\`, \`list_knowledge\`, \`get_calendar_settings\`): não faça o dono repetir o que já está configurado.

Pergunte duas ou três coisas por vez, nesta ordem, e confirme o que entendeu:

1. O negócio: o que é, onde fica, o que vende ou qual serviço presta.
2. Quem o agente atende e **qual objetivo ele tem** (agendar uma reunião, uma ligação ou uma visita; ou que comprem, se inscrevam ou peçam um orçamento).
3. **Como as conversas começam.** Escrevem por um anúncio, pelo site, ou o negócio envia primeiro um modelo ou campanha? O agente não vê o modelo que foi enviado, mas o cliente vê: se houver modelos, peça o texto deles.
4. Os serviços ou produtos: nome, preço, duração e para quem é cada um.
5. O horário de atendimento e o fuso horário.
6. Se agenda: como é a reunião (presencial com endereço, com um link fixo, ou por Google Meet/Zoom) e quais dados pedir antes de agendar.
7. Quando passar a conversa para uma pessoa, e quando NÃO é preciso.
8. Como ele fala: você ou senhor(a), mensagens curtas ou longas, emojis.
9. As perguntas que mais fazem, as dúvidas ou desconfianças típicas, e as respostas.

## 4. Escrever a configuração

Leia \`get_agent_config\` antes de alterar qualquer coisa: \`update_agent_config\` só toca os campos que você enviar, mas um campo enviado substitui o que havia. Em \`tools\` você decide o que o agente pode fazer (salvar a ficha, mover de etapa, agendar, reagendar, despedir quem não qualifica; escalar vai sempre): se o negócio não agenda, tire \`agendar\` e \`reprogramar\`.

### Conhecimento = os dados

Com \`add_knowledge\`: um bloco (\`block\`) por tema (quem é o negócio, serviços com preços e duração, endereço e como chegar, formas de pagamento, políticas) e uma pergunta-resposta (\`qa\`) para cada pergunta frequente. O que não estiver aqui, o agente não afirma.

- Escreva datas completas («terça-feira, 30 de setembro de 2026»), não «amanhã» nem «esta semana»: o conhecimento é lido dias depois.
- O que o agente só deve dizer se perguntarem, marque assim no bloco («só se a pessoa perguntar diretamente; não ofereça por conta própria»).
- Quando algo deixar de ser verdade (uma promoção que acabou, um preço novo), corrija no conhecimento com \`update_knowledge\` ou \`delete_knowledge\`. Não basta avisar nas instruções: se o conhecimento se contradiz, mais cedo ou mais tarde o agente repete o antigo.
- Verifique \`get_knowledge_size\` antes de adicionar textos longos: ele diz quanto você já tem e a partir de quando convém cortar.

### Instruções = o trabalho

Com \`update_agent_config\` → \`instructions\`. Não repita os dados do conhecimento: diga o que o agente faz com eles. Uma estrutura que funciona, nesta ordem e com estes títulos:

1. **AGORA MESMO** (só se houver algo temporário: uma promoção, um evento, um fechamento por férias). Vai no topo e diz que manda sobre todo o resto. Quando passar, é removido.
2. **QUEM VOCÊ É**: o nome do agente, de quem ele é assistente e que é uma IA. Nunca se passa pelo dono.
3. **QUEM VOCÊ ATENDE**: quem escreve e por quê. Se o negócio envia modelos ou campanhas, cole o texto aqui: o agente não os vê, e sem isso responde como se a pessoa escrevesse do nada.
4. **SEU OBJETIVO**: uma coisa só, concreta («agendar uma avaliação», «que a pessoa se inscreva»). Quando convidar, quantas vezes (uma por conversa costuma bastar) e o que fazer se ela hesitar ou disser não (respeitar na primeira).
5. **CONFORME O QUE ESCREVEREM**: casos numerados com o que fazer em cada um. Os que quase sempre são necessários: um «obrigado» ou um emoji (responder breve), desconfiança («quem é você?», «é golpe?»: dizer quem é, como conferir e que nunca se pedem pagamentos nem senhas por ali), alguém confuso, um descadastro («não me escreva»: pedir desculpas, confirmar e não insistir), uma dúvida que não está no conhecimento (não inventar) e o caso que o negócio mais quer (agendar, orçar, inscrever-se).
6. **LIMITES**: o que ele nunca faz (inventar preços ou disponibilidade, prometer resultados, insistir, compartilhar links que não estejam no conhecimento).

Dois casos que convém incluir sempre:

- **Respostas automáticas e bots.** Se o negócio envia mensagens primeiro, muitos destinatários respondem com o próprio bot («Bem-vindo! Como posso ajudar?», um horário de atendimento, um menu). Dê ao agente como reconhecê-los e uma despedida fixa para esses casos: uma única mensagem, copiada exatamente, e depois passar para uma pessoa. Sem isso, dois bots conversam entre si.
- **Etiquetas na ficha.** Peça que o agente anote nas notas da ficha uma palavra fixa conforme o caso (por exemplo BAJA, BOT, CLIENTE ou o nome do produto que a pessoa pediu). Assim a equipe filtra depois e você pode revisar com \`list_notes\`.

### Nome, tom, saudação e escalonamento

- **Nome, tom e saudação** (\`name\`, \`tone\`, \`greeting\`) com as palavras do dono. No tom, diga também o que ele NÃO é («nunca insistente nem com urgência de vendedor»).
- **Regras de escalonamento** (\`escalationRules\`): quando passa para uma pessoa, em frases concretas (reclamações, pagamentos, nota fiscal, quer contratar algo que o agente não vende, imprensa). E escreva também quando **não** passar: desconfiança, confusão ou dúvidas que o conhecimento já resolve. Se você não disser, o agente passa para uma pessoa tudo o que o incomoda e a equipe se enche de conversas que não precisavam disso.

## 5. Agenda

Se \`get_calendar_settings\` responder 404, a agenda está desligada nesta instância: ela é ligada na implantação (\`AGENDA=on\`). Se existir, use \`update_calendar_settings\`: horário semanal (as mesmas chaves de dia que a leitura devolve, horas locais), duração da reunião, margem entre reuniões, antecedência mínima, dias à frente, fuso horário e como a reunião é entregue (um link fixo com \`enlace-fijo\`; Zoom ou Google Calendar pedem credenciais que o dono conecta em Configurações → Agenda). Depois chame \`check_availability\` e mostre ao dono alguns horários que o agente ofereceria para ele confirmar que é o que quer. Se o negócio não agenda, escreva nas instruções que ali não se agendam reuniões, ligações nem videochamadas.

## 6. Funil e respostas rápidas (opcional)

Se o dono quiser ver as etapas de venda de outro jeito: \`list_pipeline_stages\`, \`create_pipeline_stage\`, \`update_pipeline_stage\` (confirme antes de \`delete_pipeline_stage\`). As respostas rápidas (\`create_quick_reply\`) são para a equipe humana na Caixa de entrada, não para o agente.

## Testar sem WhatsApp

Antes de ligar o agente, e depois de cada alteração de instruções, conhecimento ou agenda, teste-o com \`simulate_conversation\`: você escreve como se fosse um cliente e vê o que ele responderia e o que faria, com a configuração real do negócio e o agente que realmente responde, sem enviar nada pelo WhatsApp (a conversa de teste é excluída e os agendamentos são de teste). Funciona com o agente desligado, mas precisa de um agente conectado. Ofereça você, sem esperar o dono pedir, e avise antes que cada simulação gasta saldo do provedor de IA dele. Siga o guia «testar o agente» (o prompt \`probar_agente\` do MCP ou a skill probar-agente): uma conversa completa do caso principal (se agenda, um cliente agendando do início ao fim), várias perguntas frequentes e sempre os casos difíceis (desconfiança, descadastro, uma pergunta que não está no conhecimento, pedir uma pessoa e a resposta automática de outro bot). Se algo der errado, ajuste e teste esse caso de novo.

## 7. Revisão e ativação

Mostre ao dono um resumo do que ficou (nome, tom, objetivo, serviços, horário, quando passa para uma pessoa). Chame \`get_setup_status\` de novo. Quando o dono disser sim, ligue com \`update_agent_config\` → \`enabled: true\`. Para testar, que ele escreva para o WhatsApp do negócio de outro número como se fosse um cliente, e teste também os casos difíceis: desconfiar, pedir o descadastro, perguntar algo que não está no conhecimento. Se algo não agradar, ajuste e repita.

## 8. O dia a dia: revisar e melhorar

Configurar não termina no primeiro dia. Quando o dono pedir para ver como o agente está indo:

1. **Leia conversas recentes**: \`list_conversations\` e \`read_conversation\`. Procure onde o agente errou: inventou um dado, insistiu demais, não passou para uma pessoa quando devia (ou passou sem necessidade), respondeu a um bot, ou não entendeu o que a pessoa respondia.
2. **Revise as notas** com \`list_notes\` para ver as etiquetas que ele vai deixando (descadastros, bots, interessados).
3. **Corrija no lugar certo**: um dado que faltou ou mudou vai para o conhecimento; um comportamento, para as instruções ou para o escalonamento. Faça uma alteração por vez, conte ao dono, e revise de novo com as próximas conversas.
4. **Tarefas da equipe que você também pode fazer** se o dono pedir: buscar ou atualizar um contato (\`search_contacts\`, \`get_contact\`, \`update_contact\`), deixar uma nota (\`add_note\`), mover um lead de etapa (\`move_lead\`), ver ou agendar reuniões e bloquear horários (\`list_bookings\`, \`book_appointment\`, \`block_time\`).

## Exemplo real: um agente que atende uma campanha

Assim está configurado o agente de um criador de conteúdo que avisa pelo WhatsApp de um evento ao vivo e vende a assinatura da comunidade dele. Ele não agenda: o objetivo é que a pessoa entre na comunidade. Use como referência de estrutura, não como texto para copiar.

- **Nome e tom**: uma assistente de IA com nome próprio; de você, próxima e direta «como o criador falando com alguém que o conhece dos vídeos»; tranquila, primeiro confiança; «nunca insistente nem com urgência de vendedor»; se não interessar, respeita-se na primeira.
- **Instruções**, com estes blocos:
  - *AGORA MESMO*: o evento já passou; onde ficou gravado; o preço vigente e que as ofertas do evento não valem mais. Manda sobre todo o resto.
  - *QUEM VOCÊ É*: assistente de IA do criador, no número novo dele; como o nome do perfil ainda não aparece, o primeiro trabalho dela é dar confiança.
  - *QUEM VOCÊ ATENDE*: dois modelos diferentes (confirmação de inscrição e convite frio), colados exatamente, e como responder sem saber qual a pessoa recebeu.
  - *SEU OBJETIVO*: que entre na comunidade; convidar uma vez por conversa com o que serve para aquela pessoa; preço e link; não prometer ganhos.
  - *CONFORME O QUE ESCREVEREM*: nove casos numerados, começando por «quem escreve é uma pessoa ou um bot?» (com a despedida fixa), e seguindo com agradecimentos, desconfiança, confusos, «eu não me inscrevi», descadastros, perguntas de horário, membros atuais e quem quer um agente para o próprio negócio (isso é da agência: anotar e passar para uma pessoa).
  - *LIMITES*: nunca dizer que é o criador, não prometer ganhos, só os links do conhecimento, não convidar de novo quem disse não.
- **Conhecimento**: quatro blocos (quem é o criador e o que é esse número, o evento com o horário por país, a comunidade com preço e o que inclui, e os detalhes da oferta marcados «só se perguntar diretamente»).
- **Escalonamento**: passa para uma pessoa com bots, descadastros e reclamações, quem quer contratar a agência, problemas de cobrança de membros, nota fiscal ou descontos, e imprensa. E diz explicitamente que NÃO passa por desconfiança, confusão ou dúvidas que o conhecimento resolve.
- **Notas**: etiqueta BOT, BAJA, MIEMBRO ou AGENCIA conforme o caso.

O que convém aprender deste exemplo: o bloco «agora mesmo» para o temporário, colar os modelos que o agente não vê, uma despedida fixa para os bots, casos numerados com o que fazer em cada um, e regras de quando NÃO passar para uma pessoa. E um cuidado: quando o evento passou, o bloco «agora mesmo» corrigiu o que o agente diz, mas o conhecimento continuava com as datas e preços do evento. O correto é atualizar também o conhecimento.
`;
