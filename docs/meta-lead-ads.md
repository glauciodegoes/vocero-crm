# Meta Lead Ads → CRM (formulário instantâneo)

Lead do formulário instantâneo do Facebook/Instagram entra sozinho no CRM:
contato + card no pipeline + conversa de formulário + submissão com
origem/campanha/formulário e consentimento registrados + alerta interno com
SLA de primeiro contato (o mesmo do formulário do site). **Nada é enviado ao
lead** por esta ingestão; o primeiro contato continua decisão humana.

## Como funciona

1. A Meta entrega o webhook da **Página** (`object: "page"`, campo
   `leadgen`) no mesmo callback do Messenger — a Meta tem um callback por
   objeto no app, então não existe URL separada para Lead Ads no mesmo app.
   (Existe o alias `/api/webhooks/lead-ads/<token>` para um app separado,
   com as mesmas proteções.)
2. Token na URL + assinatura HMAC (`x-hub-signature-256`, App Secret) são
   verificados antes de qualquer efeito; sem App Secret, fail-closed.
3. O evento é guardado antes do `200` e processado fora da rota, com retry
   do barrido (padrão 047). Falha de permissão/configuração não some: o
   evento retenta e, se esgotar, aparece em Ajustes → Webhook com o motivo.
4. O webhook traz só IDs. As respostas são buscadas em
   `GET /{leadgen_id}` na Graph API com o **token da Página** guardado em
   Ajustes → Messenger (fonte Meta, cifrado).
5. Idempotência por `leadgen_id`: reentrega/retry não duplicam contato,
   card, submissão nem alerta. O mesmo telefone/e-mail reaproveita o contato
   existente (sem fundir por nome, sem sobrescrever nome manual).
6. Origem gravada em `lead_submission.source` com UTM estruturado
   (`meta` / `lead_ads` / campanha) + IDs da Meta — aparece em Origens e no
   painel na mesma definição do formulário do site. Consentimento:
   contato solicitado no formulário, `campaigns`/`promotional` = `false`
   (submeter o formulário não é opt-in de campanhas).
7. Sem CAPI de volta: a Meta já sabe que o lead nasceu nela.
8. Kill switch: `META_LEAD_ADS=off` desliga a ingestão sem deploy.

## O que só o dono da conta destrava (passo final)

Sem estes passos o código fica pronto mas nenhum lead real chega — e, se
chegar um webhook sem permissão de leitura, ele fica pendente com o motivo
registrado em vez de se perder:

1. **Termos de Lead Ads da Página** aceitos (admin da Página, no
   Gerenciador de Anúncios / configurações da Página) e saldo da conta de
   anúncios regularizado para a campanha veicular.
2. **App da Meta** (o mesmo do webhook atual, com o App Secret já
   configurado no CRM): produto Webhooks → objeto **Página** → assinar o
   campo **`leadgen`** no callback que já existe
   (`/api/webhooks/messenger/<token>`; o token está em Ajustes → Messenger).
3. **Instalar o app na Página**: `POST /{page-id}/subscribed_apps` com
   `subscribed_fields=leadgen` usando o token da Página (quem tem permissão
   de anunciar na Página). Sem isso, assinar o campo no painel não entrega
   evento nenhum. Conferir com `GET /{page-id}/subscribed_apps`.
4. **Permissões do token da Página**: `leads_retrieval` (ler as respostas),
   `pages_manage_metadata` (webhooks), `pages_show_list`,
   `pages_read_engagement`, `pages_manage_ads`/`ads_management` conforme a
   documentação vigente; app em modo Live pode exigir App Review +
   verificação do negócio para essas permissões. Se a conta usa o
   Gerenciador de acesso a leads/CRM, liberar o app/CRM ali também.
5. **Conectar a Página no CRM**: Ajustes → Messenger → fonte **Meta** →
   ID da Página + token da Página (longa duração). Hoje não há credencial
   de Messenger/Página no CRM (Instagram está via Zernio), então este passo
   é obrigatório mesmo com o webhook assinado.
6. **Lead de teste**: ferramenta de teste de Lead Ads da Meta (formulário
   em modo teste) → conferir no CRM: contato, card na primeira etapa,
   conversa de formulário com o alerta/SLA, Origens mostrando
   `meta / lead_ads / <campanha>`. Reenviar o mesmo teste não pode duplicar.
7. Só depois ativar a campanha. A Meta guarda os leads por 90 dias; lead
   que falhar por permissão pode ser reprocessado (Ajustes → Webhook →
   reintentar) ou recuperado por CSV nesse prazo.

## Falhas conhecidas e o que significam

- `lead_ads_pagina_sem_credencial` — webhook chegou, Página não conectada
  no CRM (passo 5).
- `lead_ads_pagina_fonte_zernio` — Página conectada via Zernio; buscar o
  lead exige token da Página (fonte Meta).
- `lead_ads_graph_falhou ... código ...` — Graph recusou a leitura:
  permissão `leads_retrieval`, Termos de Lead Ads, acesso do app à Página
  ou token vencido (token inválido marca a conexão como reconectar).
- `lead_ads_sem_app_secret` — App Secret ausente; assinatura não
  verificável, ingestão recusada de propósito.
- `lead_ads_sem_etapa` — pipeline sem etapa aberta para o card.

## Callback curto da Página (14/12/2026)

O campo de URL de retorno da Meta truncou em 100 caracteres a URL antiga do
Messenger (110 caracteres, token legado de 64), e o handshake respondeu 404
porque o segmento chegou incompleto. A correção é
`META_PAGE_WEBHOOK_VERIFY_TOKEN` (32 hex em produção): Ajustes → Messenger
exibe URL e token curtos exclusivos do objeto Página. O token legado continua
aceito no mesmo callback para não quebrar Zernio, e WhatsApp/Instagram não
mudam. A assinatura HMAC dos POSTs continua obrigatória/fail-closed.
