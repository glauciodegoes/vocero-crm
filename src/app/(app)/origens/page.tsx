import { redirect } from "next/navigation";
import { and, gte } from "drizzle-orm";
import { getSessionOrNull } from "@/lib/auth/session";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";

export const dynamic = "force-dynamic";

/** Dias da janela do relatório. */
const DIAS = 30;

/** Lê uma linha "Rótulo: valor" das anotações do lead do formulário. */
function linha(notas: string | null, rotulo: string): string | null {
  if (!notas) return null;
  const m = notas.match(new RegExp(`${rotulo}: ([^\\n]*)`));
  return m?.[1] ? m[1].trim() : null;
}

function contagem(mapa: Map<string, number>) {
  return [...mapa.entries()].sort((a, b) => b[1] - a[1]);
}

/**
 * Origens dos leads (últimos 30 dias): canal e origem de todos os contatos,
 * e, nos leads do formulário do site, campanha, página e origem declarada.
 * Contatos de teste ficam de fora.
 */
export default async function OrigensPage() {
  const session = await getSessionOrNull();
  if (!session) redirect("/login");
  const desde = new Date(Date.now() - DIAS * 24 * 60 * 60 * 1000);
  const db = getDb();
  const contatos = await db
    .select({
      name: schema.contact.name,
      channel: schema.contact.channel,
      source: schema.contact.source,
      notes: schema.contact.notes,
    })
    .from(schema.contact)
    .where(
      scoped(
        schema.contact.organizationId,
        session.organizationId,
        and(gte(schema.contact.createdAt, desde))
      )
    );
  const reais = contatos.filter((c) => !/teste/i.test(c.name ?? ""));

  const porCanal = new Map<string, number>();
  for (const c of reais) {
    const chave = `${c.channel ?? "sem canal"} · ${c.source ?? "sem origem"}`;
    porCanal.set(chave, (porCanal.get(chave) ?? 0) + 1);
  }

  const formularios = new Map<string, number>();
  for (const c of reais) {
    if (!c.notes?.includes("ETAPA 1")) continue;
    const campanha = linha(c.notes, "Campanha \\(UTM\\)") ?? "sem campanha";
    const pagina = linha(c.notes, "Página") ?? "sem página";
    const origem = linha(c.notes, "Onde nos encontrou \\(declarado\\)") ?? "não informado";
    const chave = `${campanha} | ${pagina} | ${origem}`;
    formularios.set(chave, (formularios.get(chave) ?? 0) + 1);
  }

  const linhasCanal = contagem(porCanal);
  const linhasForm = contagem(formularios);
  const totalForm = linhasForm.reduce((s, [, n]) => s + n, 0);

  return (
    <div className="mx-auto max-w-5xl space-y-8 p-6">
      <header>
        <h1 className="text-xl font-semibold">Origem dos leads</h1>
        <p className="text-sm text-muted-foreground">
          Últimos {DIAS} dias · {reais.length} contatos · sem contatos de teste
        </p>
      </header>

      <section>
        <h2 className="mb-2 font-medium">Por canal e origem</h2>
        {linhasCanal.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhum contato no período.</p>
        ) : (
          <table className="w-full text-sm">
            <thead><tr className="border-b text-left"><th className="py-2">Canal · origem</th><th className="py-2 text-right">Contatos</th></tr></thead>
            <tbody>
              {linhasCanal.map(([chave, n]) => (
                <tr key={chave} className="border-b"><td className="py-2">{chave}</td><td className="py-2 text-right">{n}</td></tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section>
        <h2 className="mb-2 font-medium">Leads do formulário do site ({totalForm})</h2>
        {linhasForm.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhum lead do formulário no período.</p>
        ) : (
          <table className="w-full text-sm">
            <thead><tr className="border-b text-left"><th className="py-2">Campanha</th><th className="py-2">Página</th><th className="py-2">Origem declarada</th><th className="py-2 text-right">Leads</th></tr></thead>
            <tbody>
              {linhasForm.map(([chave, n]) => {
                const [campanha, pagina, origem] = chave.split(" | ");
                return (
                  <tr key={chave} className="border-b">
                    <td className="py-2">{campanha}</td><td className="py-2">{pagina}</td><td className="py-2">{origem}</td><td className="py-2 text-right">{n}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
