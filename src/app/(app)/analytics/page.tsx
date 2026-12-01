import { redirect } from "next/navigation";

/** Atalho: a análise do CRM fica em Resultados. */
export default function AnalyticsPage() {
  redirect("/results");
}
