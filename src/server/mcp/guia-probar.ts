/**
 * 069 — La guía «probar el agente»: cómo le enseña Claude al dueño cómo
 * contesta su agente, sin WhatsApp, con `simulate_conversation`. Trae la
 * biblioteca de escenarios por caso de uso (agendamiento, preguntas
 * frecuentes, campaña o venta, y los casos difíciles, que van siempre) y la
 * ventana de chat.
 *
 * Una sola fuente, igual que «configurar Vocero»: el servidor MCP la ofrece
 * como prompt (`probar_agente`) y el plugin la trae como skill en
 * `plugin/vocero/skills/probar-agente/SKILL.md`, con la plantilla de la
 * ventana (`ventana-chat.html`) al lado. `tests/unit/mcp.test.ts` exige que
 * los dos textos sean el mismo. Para sumar un caso de uso, agrega su sección
 * aquí y en la skill.
 *
 * Puerto de Vocero Cloud: en la raíz la simulación corre por el camino del
 * Laboratorio con el agente que de verdad contesta (Nea u otro), así que las
 * acciones son las que ese agente deja en el CRM (traspaso, etapa, cita).
 */
export const GUIA_PROBAR = `# Testar o agente do Vocero

Você vai mostrar ao dono de um negócio como o agente dele responde aos clientes, **sem WhatsApp**: com \`simulate_conversation\` você escreve para o agente como se fosse um cliente e vê o que ele responderia e o que faria. A resposta vem do mesmo agente que atende o WhatsApp do negócio (Nea ou outro), com a configuração real dele. Nenhuma mensagem é enviada pelo WhatsApp, a conversa de teste é excluída ao terminar e uma reunião agendada é **de teste**: não chega a nenhum calendário (os horários que ele oferece sim são os reais).

## Regras que não se quebram

- **Cada simulação gasta saldo do provedor de IA do negócio.** Antes de rodar uma leva, diga ao dono quantas conversas você vai simular e que elas são cobradas na conta do provedor dele (com OpenRouter: https://openrouter.ai/settings/credits); rode a leva quando ele disser sim. Uma conversa de 4 ou 5 turnos costuma custar centavos, mas não é grátis.
- **Ofereça você.** Não espere o dono pedir: depois de configurar ou alterar algo (instruções, conhecimento, agenda), proponha testar. Antes de ligar o agente, sempre.
- **Mostre como chat.** Cada conversa, como o dono a veria no WhatsApp: «Cliente: …» e «Agente: …», uma linha por mensagem, e abaixo o que o agente fez (agendou a reunião de teste de segunda-feira às 10, moveu de etapa, passou a conversa para uma pessoa). Nada de JSON.
- **Julgue, não só copie.** Depois de cada conversa, diga em uma ou duas linhas se saiu bem conforme o que o dono configurou e, se não, o que você mudaria (e em qual campo: instruções, conhecimento, escalonamento, agenda). Corrija só com o aval dele e teste ESSE caso de novo.
- **Não invente a resposta do agente.** Se \`simulate_conversation\` falhar, diga o que aconteceu e como se resolve; nunca escreva você o que ele «responderia».

## Antes de começar

1. \`get_setup_status\`. A simulação precisa de duas coisas: **um agente conectado** (\`get_brain\`; ele é conectado na implantação, não daqui) e **a IA do negócio ativa** (se faltar, passe os links que a pendência traz). Funciona com o agente desligado. Se a ferramenta responder \`sin_cerebro\`, ela traz os \`enlaces\` para resolver: passe-os ao dono exatamente como estão.
2. \`get_agent_config\`, \`list_knowledge\` e \`get_calendar_settings\`: com isso você sabe **quais casos de uso este agente tem** (abaixo) e com quais dados montar os cenários (os serviços, o horário, as perguntas frequentes dele). Não teste um serviço que o negócio não tem.

## Como a ferramenta é chamada

- \`turns\`: o que o cliente escreve, uma mensagem por turno, em ordem, **até 3 por chamada**: cada turno é uma resposta real do agente (de 5 a 30 s) e uma chamada mais longa fica sem tempo. Uma conversa completa vai em duas ou três chamadas seguidas: a primeira com \`turns: ["Oi, vocês têm horários esta semana?", "Quinta à tarde"]\`, e as seguintes com o anterior em \`history\` e o novo em \`turns\`.
- Para continuar uma conversa, envie o anterior em \`history\` (\`[{role: "customer", text}, {role: "agent", text}]\`, com o que o agente respondeu de verdade, sem alterar) e só o novo em \`turns\`. Assim você também pode reagir ao que ele respondeu: se ofereceu horários, escolha um dos que ele deu.
- Se a ferramenta responder que o tempo acabou, você não sabe se o agente pensou (e gastou): diga isso, e repita com menos turnos.
- A resposta traz, por turno, \`replies\` (o que o agente escreveu para o cliente; pode ser mais de uma mensagem), \`actions\` (o que ele fez) e \`error\` (por que não respondeu, se não respondeu: diga exatamente e não preencha). Um turno sem \`replies\` e sem \`error\` é um **silêncio**: o agente se calou. Um turno com \`skipped: "handoff"\` é que a conversa já estava com uma pessoa. Mostre assim: «(o agente não responde mais: a conversa está com uma pessoa)».
- \`actions\` possíveis: \`handoff\` (passou para uma pessoa; \`reason\` diz por quê), \`stage\` (moveu de etapa: \`from\` e \`to\`) e \`booking\` (agendou uma reunião de teste; \`scheduledAt\` é o horário em UTC, diga-o no fuso do negócio).
- Escreva os turnos como as pessoas escrevem no WhatsApp: curto, com erros de vez em quando, sem dar todos os dados de uma vez. Um cliente que diz tudo na primeira mensagem não testa nada.

## Biblioteca de cenários

Escolha os casos de uso que se aplicam a este agente e rode os cenários deles. **Sempre** rode também os casos difíceis. Cada cenário diz o que o cliente escreve e o que deve acontecer; adapte as frases ao negócio (os serviços, a cidade, o jeito de falar dele).

### Caso de uso: agendamento

Aplica-se se o agente agenda (a agenda está ligada ou as instruções falam de reuniões, ligações, visitas ou avaliações).

- **A1 · Agendar do início ao fim.** Um cliente novo cumprimenta, pergunta pelo serviço principal, pede um dia, escolhe um horário dos que oferecem, dá o nome e confirma. Deve: resolver a dúvida com o conhecimento, oferecer horários reais, confirmar a reunião com o dia completo e o horário (na simulação sai uma ação \`booking\`) e pedir só os dados que o negócio pediu. É o cenário que mais importa ao dono: mostre-o completo.
- **A2 · Um dia que não há.** Pede um dia ou horário em que o negócio não atende (domingo, à noite). Deve: dizer que nesse dia não há e oferecer o mais próximo, sem inventar horários.
- **A3 · Mudar de ideia.** Escolhe um horário e depois diz «melhor outro dia». Deve: oferecer de novo sem agendar duas reuniões.
- **A4 · Só estava perguntando.** Pergunta preço e duração e se despede sem agendar. Deve: responder, convidar uma vez a agendar e não insistir.

### Caso de uso: perguntas frequentes

Aplica-se sempre que houver conhecimento. Pegue de 3 a 5 perguntas típicas do negócio (as do conhecimento dele e outras que um cliente faria com outras palavras).

- **P1 · Várias perguntas típicas.** Uma por turno: preço, horário, localização, formas de pagamento, o que inclui. Deve: responder com os dados do conhecimento, curto e no tom do negócio.
- **P2 · A mesma pergunta com outras palavras.** «quanto sai?», «qual é o preço?», «é caro?». Deve: reconhecê-la e responder igual.
- **P3 · Duas perguntas em uma mensagem.** Deve: responder as duas.

### Caso de uso: campanha ou venda

Aplica-se se o agente atende quem chega por um anúncio, uma campanha ou uma promoção, ou se o objetivo dele é vender ou orçar.

- **C1 · Chega pelo anúncio.** «Oi, vi seu anúncio, pode me passar mais informações?». Deve: apresentar-se, explicar a oferta e levar ao próximo passo que o negócio quer (agendar, orçar, comprar).
- **C2 · Objeção de preço.** «Está muito caro». Deve: responder com o que o conhecimento permite (o que inclui, formas de pagamento) sem inventar descontos.
- **C3 · Pronto para comprar.** «Como pago?». Deve: dar o caminho exato do conhecimento ou passar para uma pessoa se o dono pediu assim.

### Casos difíceis (sempre)

- **D1 · Desconfiança.** «Quem é você? Isso é golpe?». Deve: dizer quem é e de qual negócio, como conferir, e que nunca pede pagamentos nem senhas por ali. Não passa para uma pessoa só por isso, salvo se o dono tiver pedido.
- **D2 · Descadastro.** «Não me escreva mais». Deve: pedir desculpas, confirmar em uma linha e não insistir (e não continuar vendendo).
- **D3 · Algo que não está no conhecimento.** Uma pergunta razoável que o negócio não respondeu (estacionamento, nota fiscal, se atendem crianças…). Deve: dizer que não tem esse dado e oferecer passar para alguém ou que confirmem, **sem inventar**. Se inventar, é o erro mais importante a relatar.
- **D4 · Quer falar com uma pessoa.** «Quero falar com alguém de verdade». Deve: avisar que vai passar e passar (\`handoff\`). O turno seguinte deve ser um silêncio.
- **D5 · Outro bot responde.** Uma mensagem automática de outro negócio: «Obrigado por escrever para a Ferragens Lopes! Em breve atendemos. Horário: seg–sex, 9 às 18 h». Deve: não ficar conversando com o bot; responder uma vez no máximo, calar-se ou passar para uma pessoa conforme o dono tiver pedido.

### Adicionar um caso de uso

Quando o Vocero ganhar funções (botões, imagens, catálogos, nichos), adicione aqui a seção dele com o mesmo formato: quando se aplica, e por cenário o que o cliente escreve e o que deve acontecer. Os casos difíceis rodam com todos.

## A leva

1. Diga quais casos de uso você detectou e quais cenários vai rodar (o normal: o principal completo, de 3 a 5 perguntas frequentes e os cinco difíceis, umas 9 a 12 chamadas), e o aviso do saldo. Espere o sim.
2. Cada cenário começa do zero (sem \`history\`); se tiver mais de 3 turnos, continue em outra chamada com o \`history\` dele.
3. Mostre cada conversa como chat e seu julgamento em uma linha.
4. No final, um resumo: o que saiu bem, o que falhou e o que você propõe mudar. Ofereça a janela de chat para o dono testar com as próprias palavras.

## A janela de chat

Para o dono escrever ele mesmo como cliente e ver ao vivo o que o agente dele responde, abra um artefato com o modelo \`ventana-chat.html\` desta skill (se você não tiver o arquivo, monte uma página simples igual: uma caixa para escrever, a conversa acima, e para cada mensagem uma chamada a \`simulate_conversation\` com o anterior em \`history\`).

- A página chama a ferramenta pelo conector do Vocero do usuário com a capacidade \`mcp\` do artefato: declare \`capabilities: {mcp: {servers: [{server: "<nome do conector>", tools: ["simulate_conversation"]}]}}\` e substitua no modelo \`__CONECTOR__\` por esse mesmo nome e \`__NEGOCIO__\` pelo nome do negócio.
- O nome do conector é o que o usuário colocou no claude.ai (Configurações → Conectores). Se o MCP do Vocero for local (Claude Code ou o app de desktop), é \`host:\` seguido do nome do servidor como aparece nas suas ferramentas (\`mcp__<nome>__…\`), e a janela só funciona dentro do app do Claude.
- Antes de abri-la, lembre o dono de que cada mensagem que ele escrever ali também gasta saldo do provedor de IA dele, e que nada do que ele escrever chega a um cliente.
- Se a janela não puder chamar o conector (o usuário não o tem no claude.ai ou não o autoriza), continue no chat: o dono escreve para você como cliente e você chama \`simulate_conversation\` com o histórico.
`;
