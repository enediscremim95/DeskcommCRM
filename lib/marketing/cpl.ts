import { rotuloDoMotivo } from "@/lib/leads/motivo-da-perda";

/**
 * Custo por lead a partir dos leads do CRM e do gasto já gravado.
 *
 * Leitura pura: a rota só entrega as linhas da organização autenticada. O
 * cruzamento mora aqui para o teste poder provar a conta sem banco.
 *
 * Atribuição do lead (medida no CRM): `source_metadata.utm_source` é o canal,
 * `utm_campaign` a campanha, `utm_term` o conjunto e `utm_content` o criativo.
 * O mês do lead é o dia civil em America/Sao_Paulo.
 *
 * Gasto: `traffic_dashboard_facts`. Desde 09/11/2026 a Meta grava o mesmo
 * período em dois níveis (conjunto e anúncio). Somar os dois dobra o gasto.
 * Totais, campanha, conjunto, mês e origem usam SOMENTE a linha sem anúncio.
 * O criativo usa somente a linha de anúncio — é o único lugar em que esse
 * nível entra, e some quando ele não existe.
 */

export const FUSO_DO_RELATORIO = "America/Sao_Paulo";
export const MOTIVO_DE_TESTE = "teste";

export type PlataformaCpl = "meta_ads" | "google_ads" | "outra";

export interface LeadParaCpl {
  created_at: string;
  status: string;
  source?: string | null;
  source_metadata?: unknown;
  lost_reason?: string | null;
  tags?: string[] | null;
}

export interface GastoParaCpl {
  occurred_on: string;
  platform: string;
  campaign_name?: string | null;
  adset_name?: string | null;
  ad_id?: string | null;
  ad_name?: string | null;
  spend?: number | string | null;
}

export interface LinhaDeCpl {
  nome: string;
  plataforma: PlataformaCpl;
  leads: number;
  /** `null` quando nenhuma linha de gasto entrou na conta. */
  gasto: number | null;
  /** Gasto positivo dividido pelos leads. Sem gasto ou sem lead, fica nulo. */
  cpl: number | null;
}

export interface MesDeCpl {
  mes: string;
  leads: number;
  leads_meta: number;
  leads_google: number;
  leads_sem_origem: number;
  gasto: number | null;
  gasto_meta: number | null;
  gasto_google: number | null;
  cpl: number | null;
  cpl_meta: number | null;
  cpl_google: number | null;
  perdidos: number;
}

export interface MotivoDeCpl {
  motivo: string;
  perdidos: number;
}

export interface RelatorioCpl {
  from: string;
  to: string;
  currency: string | null;
  incluir_importados: boolean;
  excluidos: {
    teste: number;
    duplicado_arquivado: number;
    importado: number;
  };
  por_origem: LinhaDeCpl[];
  por_mes: MesDeCpl[];
  por_campanha: LinhaDeCpl[];
  por_conjunto: LinhaDeCpl[];
  por_criativo: LinhaDeCpl[];
  por_motivo: MotivoDeCpl[];
}

interface Atribuicao {
  plataforma: PlataformaCpl;
  campanha: string | null;
  conjunto: string | null;
  criativo: string | null;
}

interface Acumulado {
  nome: string;
  plataforma: PlataformaCpl;
  leads: number;
  gasto: number;
  temGasto: boolean;
}

function bolsa(valor: unknown): Record<string, unknown> {
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) return {};
  return valor as Record<string, unknown>;
}

function texto(bolsaDeCampos: Record<string, unknown>, chaves: string[]): string | null {
  const porChave = new Map(
    Object.entries(bolsaDeCampos).map(([chave, valor]) => [chave.toLowerCase(), valor]),
  );
  for (const chave of chaves) {
    const valor = porChave.get(chave.toLowerCase());
    if (typeof valor === "string" && valor.trim()) return valor.trim();
    if (typeof valor === "number" && Number.isFinite(valor)) return String(valor);
  }
  return null;
}

/** Casa UTM e nome de anúncio ignorando acento, caixa e pontuação. */
export function chaveDeNome(nome: string): string {
  return nome
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase("pt-BR")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Campanha: além da pontuação, some VIDEOS/IMAGENS. Três grafias do mesmo
 * "17-11" deixam de parecer campanhas diferentes. CP1 e CP2 continuam distintas.
 */
export function chaveDeCampanha(nome: string): string {
  return chaveDeNome(nome)
    .replace(/\b(videos|imagens|imagem|video)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function diaEmSaoPaulo(iso: string): string | null {
  const data = new Date(iso);
  if (Number.isNaN(data.getTime())) return null;
  const dia = new Intl.DateTimeFormat("en-CA", {
    timeZone: FUSO_DO_RELATORIO,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(data);
  return /^\d{4}-\d{2}-\d{2}$/.test(dia) ? dia : null;
}

export function plataformaDoUtm(origem: string | null): PlataformaCpl {
  const token = (origem ?? "").trim().toLocaleLowerCase("pt-BR");
  if (!token) return "outra";
  if (["fb", "ig", "an", "wa", "facebook", "instagram", "meta", "meta_ads"].includes(token)) {
    return "meta_ads";
  }
  if (token.includes("facebook") || token.includes("instagram") || token.includes("meta")) {
    return "meta_ads";
  }
  if (["google", "adwords", "google_ads"].includes(token) || token.includes("google") || token.includes("adwords")) {
    return "google_ads";
  }
  return "outra";
}

export function plataformaDoGasto(plataforma: string): PlataformaCpl {
  if (plataforma === "meta_ads" || plataforma === "google_ads") return plataforma;
  return "outra";
}

export function ehLeadDeTeste(lead: { lost_reason?: string | null }): boolean {
  return (lead.lost_reason ?? "").trim().toLocaleLowerCase("pt-BR") === MOTIVO_DE_TESTE;
}

export function ehDuplicadoArquivado(lead: LeadParaCpl): boolean {
  if (lead.status === "archived") return true;
  if ((lead.source ?? "").trim().toLocaleLowerCase("pt-BR") === "dedup_archive") return true;
  if ((lead.tags ?? []).some((tag) => tag.trim().toLocaleLowerCase("pt-BR") === "dedup_archive")) {
    return true;
  }
  const marca = bolsa(lead.source_metadata).dedup_archive;
  return marca === true || marca === "true" || marca === 1;
}

export function ehImportado(lead: LeadParaCpl): boolean {
  return (lead.source ?? "").trim().toLocaleLowerCase("pt-BR") === "import";
}

function atribuicaoDoLead(lead: LeadParaCpl): Atribuicao {
  const meta = bolsa(lead.source_metadata);
  return {
    plataforma: plataformaDoUtm(texto(meta, ["utm_source"])),
    campanha: texto(meta, ["utm_campaign"]),
    conjunto: texto(meta, ["utm_term"]),
    criativo: texto(meta, ["utm_content"]),
  };
}

function numero(valor: number | string | null | undefined): number {
  const n = typeof valor === "number" ? valor : Number(valor);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Linha de anúncio. Totais não entram aqui: somar com o conjunto dobra o gasto. */
export function ehGastoDeAnuncio(gasto: GastoParaCpl): boolean {
  return Boolean((gasto.ad_id ?? "").trim() || (gasto.ad_name ?? "").trim());
}

function cplDe(gasto: number | null, leads: number): number | null {
  if (gasto == null || gasto <= 0 || leads <= 0) return null;
  return gasto / leads;
}

function linhaDe(acumulado: Acumulado): LinhaDeCpl {
  const gasto = acumulado.temGasto ? acumulado.gasto : null;
  return {
    nome: acumulado.nome,
    plataforma: acumulado.plataforma,
    leads: acumulado.leads,
    gasto,
    cpl: cplDe(gasto, acumulado.leads),
  };
}

function ordenarCpl(linhas: LinhaDeCpl[]): LinhaDeCpl[] {
  return [...linhas].sort((a, b) => {
    if (a.cpl != null && b.cpl != null) {
      return a.cpl - b.cpl || b.leads - a.leads || a.nome.localeCompare(b.nome, "pt-BR");
    }
    if (a.cpl != null) return -1;
    if (b.cpl != null) return 1;
    const gastoA = a.gasto ?? 0;
    const gastoB = b.gasto ?? 0;
    if (gastoA > 0 && gastoB <= 0) return -1;
    if (gastoB > 0 && gastoA <= 0) return 1;
    return b.leads - a.leads || a.nome.localeCompare(b.nome, "pt-BR");
  });
}

function mesesDoPeriodo(from: string, to: string): string[] {
  const meses: string[] = [];
  const cursor = new Date(`${from.slice(0, 7)}-01T12:00:00Z`);
  const fim = new Date(`${to.slice(0, 7)}-01T12:00:00Z`);
  while (cursor.getTime() <= fim.getTime() && meses.length < 36) {
    meses.push(cursor.toISOString().slice(0, 7));
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  return meses;
}

function garantir(
  mapa: Map<string, Acumulado>,
  chave: string,
  nome: string,
  plataforma: PlataformaCpl,
): Acumulado {
  const atual = mapa.get(chave);
  if (atual) {
    if (nome.length > atual.nome.length) atual.nome = nome;
    return atual;
  }
  const criado = { nome, plataforma, leads: 0, gasto: 0, temGasto: false };
  mapa.set(chave, criado);
  return criado;
}

export function montarRelatorioCpl(input: {
  from: string;
  to: string;
  currency: string | null;
  incluirImportados: boolean;
  leads: LeadParaCpl[];
  gastos: GastoParaCpl[];
}): RelatorioCpl {
  const excluidos = { teste: 0, duplicado_arquivado: 0, importado: 0 };
  const validos: Array<{ lead: LeadParaCpl; dia: string; atribuicao: Atribuicao }> = [];

  for (const lead of input.leads) {
    const dia = diaEmSaoPaulo(lead.created_at);
    if (!dia || dia < input.from || dia > input.to) continue;
    if (ehLeadDeTeste(lead)) {
      excluidos.teste += 1;
      continue;
    }
    if (ehDuplicadoArquivado(lead)) {
      excluidos.duplicado_arquivado += 1;
      continue;
    }
    if (ehImportado(lead) && !input.incluirImportados) {
      excluidos.importado += 1;
      continue;
    }
    validos.push({ lead, dia, atribuicao: atribuicaoDoLead(lead) });
  }

  const campanhas = new Map<string, Acumulado>();
  const conjuntos = new Map<string, Acumulado>();
  const criativos = new Map<string, Acumulado>();
  const meses = new Map<string, MesDeCpl>();
  for (const mes of mesesDoPeriodo(input.from, input.to)) {
    meses.set(mes, {
      mes,
      leads: 0,
      leads_meta: 0,
      leads_google: 0,
      leads_sem_origem: 0,
      gasto: null,
      gasto_meta: null,
      gasto_google: null,
      cpl: null,
      cpl_meta: null,
      cpl_google: null,
      perdidos: 0,
    });
  }
  const motivos = new Map<string, number>();
  const origemLeads = { meta_ads: 0, google_ads: 0, outra: 0 };

  for (const item of validos) {
    const { lead, dia, atribuicao } = item;
    const mes = meses.get(dia.slice(0, 7));
    if (mes) {
      mes.leads += 1;
      if (atribuicao.plataforma === "meta_ads") mes.leads_meta += 1;
      else if (atribuicao.plataforma === "google_ads") mes.leads_google += 1;
      else mes.leads_sem_origem += 1;
      if (lead.status === "lost") mes.perdidos += 1;
    }
    origemLeads[atribuicao.plataforma] += 1;

    if (atribuicao.campanha) {
      const chave = `${atribuicao.plataforma}\0${chaveDeCampanha(atribuicao.campanha)}`;
      garantir(campanhas, chave, atribuicao.campanha, atribuicao.plataforma).leads += 1;
    }
    if (atribuicao.conjunto) {
      const chave = `${atribuicao.plataforma}\0${chaveDeNome(atribuicao.conjunto)}`;
      garantir(conjuntos, chave, atribuicao.conjunto, atribuicao.plataforma).leads += 1;
    }
    if (atribuicao.criativo) {
      const chave = chaveDeNome(atribuicao.criativo);
      garantir(criativos, chave, atribuicao.criativo, atribuicao.plataforma).leads += 1;
    }
    if (lead.status === "lost") {
      const motivo = lead.lost_reason?.trim();
      if (motivo) {
        const rotulo = rotuloDoMotivo(motivo);
        motivos.set(rotulo, (motivos.get(rotulo) ?? 0) + 1);
      }
    }
  }

  const gastoOrigem = { meta_ads: 0, google_ads: 0, outra: 0 };
  const gastoOrigemTem = { meta_ads: false, google_ads: false, outra: false };

  for (const gasto of input.gastos) {
    const dia = gasto.occurred_on.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dia) || dia < input.from || dia > input.to) continue;
    const valor = numero(gasto.spend);
    const plataforma = plataformaDoGasto(gasto.platform);
    const anuncio = ehGastoDeAnuncio(gasto);

    if (!anuncio) {
      const mes = meses.get(dia.slice(0, 7));
      if (mes) {
        mes.gasto = (mes.gasto ?? 0) + valor;
        if (plataforma === "meta_ads") mes.gasto_meta = (mes.gasto_meta ?? 0) + valor;
        if (plataforma === "google_ads") mes.gasto_google = (mes.gasto_google ?? 0) + valor;
      }
      gastoOrigem[plataforma] += valor;
      gastoOrigemTem[plataforma] = true;

      const campanha = (gasto.campaign_name ?? "").trim();
      if (campanha) {
        const chave = `${plataforma}\0${chaveDeCampanha(campanha)}`;
        const linha = garantir(campanhas, chave, campanha, plataforma);
        linha.gasto += valor;
        linha.temGasto = true;
      }
      const conjunto = (gasto.adset_name ?? "").trim();
      if (conjunto) {
        const chave = `${plataforma}\0${chaveDeNome(conjunto)}`;
        const linha = garantir(conjuntos, chave, conjunto, plataforma);
        linha.gasto += valor;
        linha.temGasto = true;
      }
    } else {
      const nome = (gasto.ad_name ?? "").trim() || (gasto.ad_id ?? "").trim();
      if (nome) {
        const linha = garantir(criativos, chaveDeNome(nome), nome, plataforma);
        linha.gasto += valor;
        linha.temGasto = true;
      }
    }
  }

  for (const mes of meses.values()) {
    mes.cpl = cplDe(mes.gasto, mes.leads);
    mes.cpl_meta = cplDe(mes.gasto_meta, mes.leads_meta);
    mes.cpl_google = cplDe(mes.gasto_google, mes.leads_google);
  }

  const porOrigem: LinhaDeCpl[] = (["meta_ads", "google_ads", "outra"] as const).map((plataforma) => {
    const gasto = gastoOrigemTem[plataforma] ? gastoOrigem[plataforma] : null;
    const leads = origemLeads[plataforma];
    return {
      nome: plataforma,
      plataforma,
      leads,
      gasto,
      cpl: cplDe(gasto, leads),
    };
  });

  return {
    from: input.from,
    to: input.to,
    currency: input.currency,
    incluir_importados: input.incluirImportados,
    excluidos,
    por_origem: porOrigem,
    por_mes: [...meses.values()],
    por_campanha: ordenarCpl([...campanhas.values()].map(linhaDe)),
    por_conjunto: ordenarCpl([...conjuntos.values()].map(linhaDe)),
    por_criativo: [...criativos.values()]
      .map(linhaDe)
      .sort((a, b) => b.leads - a.leads || (b.gasto ?? 0) - (a.gasto ?? 0) || a.nome.localeCompare(b.nome, "pt-BR")),
    por_motivo: [...motivos.entries()]
      .map(([motivo, perdidos]) => ({ motivo, perdidos }))
      .sort((a, b) => b.perdidos - a.perdidos || a.motivo.localeCompare(b.motivo, "pt-BR")),
  };
}
