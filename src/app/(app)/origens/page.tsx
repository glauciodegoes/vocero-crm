import { redirect } from "next/navigation";
import { getSessionOrNull } from "@/lib/auth/session";
import {
  UNIVERSO_TEXTO,
  rotuloCanal,
  rotuloFluxoPeriodo,
  rotuloOrigem,
} from "@/lib/metricas-definicoes";
import { dadosOrigens } from "@/server/origens";

export const dynamic = "force-dynamic";

/**
 * Origem dos leads — mesma definição da API do painel
 * (src/lib/metricas-definicoes.ts): fluxo dos últimos 30 dias civis no fuso
 * da agenda, sem arquivado/Laboratório, UTM estruturado de
 * `lead_submission.source` (nota em texto livre nunca é parseada).
 */
export default async function OrigensPage() {
  const session = await getSessionOrNull();
  if (!session) redirect("/login");
  const d = await dadosOrigens(session.organizationId);

  return (
    <div className="mx-auto max-w-5xl space-y-8 p-6">
      <header>
        <h1 className="text-xl font-semibold">Origem dos leads</h1>
        <p className="text-sm text-muted-foreground">
          Últimos {d.dias} dias civis · {rotuloFluxoPeriodo(d.timezone)} ·{" "}
          {d.totalContatos} contatos novos
        </p>
        <p className="text-xs text-muted-foreground">{UNIVERSO_TEXTO}</p>
      </header>

      <section>
        <h2 className="mb-1 font-medium">Contatos novos por canal e origem</h2>
        <p className="mb-2 text-xs text-muted-foreground">
          Fluxo: contatos criados no período (retorno de contato antigo não
          conta). Origem efetiva: a registrada no contato ou, sem registro,
          «Anúncio» quando a Meta informou o anúncio — igual à ficha e a
          Resultados. Canal é o canal do contato.
        </p>
        {d.porCanalOrigem.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhum contato novo no período.</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left">
                <th className="py-2">Canal</th>
                <th className="py-2">Origem</th>
                <th className="py-2 text-right">Contatos</th>
              </tr>
            </thead>
            <tbody>
              {d.porCanalOrigem.map((l) => (
                <tr key={`${l.canal}-${l.origem}`} className="border-b">
                  <td className="py-2">{rotuloCanal(l.canal)}</td>
                  <td className="py-2">{rotuloOrigem(l.origem)}</td>
                  <td className="py-2 text-right tabular-nums">{l.total}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section>
        <h2 className="mb-1 font-medium">
          Formulário do site por UTM ({d.totalSubmissoes} submissões)
        </h2>
        <p className="mb-2 text-xs text-muted-foreground">
          Fluxo: submissões recebidas no período, agrupadas pelo UTM
          estruturado gravado na captação (utm_source / utm_medium /
          utm_campaign e página). Submissão sem UTM aparece como «sem UTM
          registrado» — a nota do contato não é parseada para inventar
          campanha.
        </p>
        {d.formulario.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nenhuma submissão do formulário no período.
          </p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left">
                <th className="py-2">utm_source</th>
                <th className="py-2">utm_medium</th>
                <th className="py-2">Campanha (utm_campaign)</th>
                <th className="py-2">Página</th>
                <th className="py-2 text-right">Submissões</th>
              </tr>
            </thead>
            <tbody>
              {d.formulario.map((l) => (
                <tr
                  key={`${l.utmSource}|${l.utmMedium}|${l.utmCampaign}|${l.pagePath}`}
                  className="border-b"
                >
                  <td className="py-2">{l.utmSource}</td>
                  <td className="py-2">{l.utmMedium}</td>
                  <td className="py-2">{l.utmCampaign}</td>
                  <td className="py-2">{l.pagePath}</td>
                  <td className="py-2 text-right tabular-nums">{l.total}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {(d.antigosSemRegistro > 0 || d.submissoesSemContato > 0) && (
          <div className="mt-3 space-y-1 text-xs text-muted-foreground">
            {d.antigosSemRegistro > 0 && (
              <p>
                {d.antigosSemRegistro}{" "}
                {d.antigosSemRegistro === 1 ? "contato antigo" : "contatos antigos"} do
                formulário sem registro estruturado de UTM no período: ficam
                fora da tabela de campanhas em vez de terem a campanha lida
                da nota em texto livre.
              </p>
            )}
            {d.submissoesSemContato > 0 && (
              <p>
                {d.submissoesSemContato}{" "}
                {d.submissoesSemContato === 1 ? "submissão" : "submissões"} sem
                contato vinculado no período (ex.: anonimização) fora das
                tabelas.
              </p>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
