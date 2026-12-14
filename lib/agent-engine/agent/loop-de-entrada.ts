import type { Queryable } from '../queue/queue';

const CARACTERES_MINIMOS = 24;
const PALAVRAS_MINIMAS = 5;
const SIMILARIDADE_MINIMA = 0.8;

function normalizar(texto: string): string[] {
  const limpo = texto
    .toLocaleLowerCase('pt-BR')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/gu, '')
    .replace(/https?:\/\/\S+/gu, ' link ')
    .replace(/\b\d+(?:[.,:/-]\d+)*\b/gu, ' numero ')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();

  if (limpo.length < CARACTERES_MINIMOS) return [];
  const palavras = limpo.split(/\s+/u).filter(Boolean);
  return palavras.length >= PALAVRAS_MINIMAS ? palavras : [];
}

function similaridade(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const conjuntoA = new Set(a);
  const conjuntoB = new Set(b);
  let comuns = 0;
  for (const palavra of conjuntoA) {
    if (conjuntoB.has(palavra)) comuns += 1;
  }
  return comuns / Math.max(conjuntoA.size, conjuntoB.size);
}

export interface DeteccaoDeLoopDeEntrada {
  detectado: boolean;
  ocorrenciasConsecutivas: number;
}

/**
 * Compara somente a sequência mais recente. Uma mensagem diferente interrompe
 * a contagem, portanto uma frase antiga igual não aciona a proteção.
 */
export function detectarLoopDeEntrada(
  mensagensMaisRecentesPrimeiro: readonly string[],
  limite: number,
): DeteccaoDeLoopDeEntrada {
  if (!Number.isInteger(limite) || limite < 3 || limite > 10) {
    return { detectado: false, ocorrenciasConsecutivas: 0 };
  }

  const atual = normalizar(mensagensMaisRecentesPrimeiro[0] ?? '');
  if (atual.length === 0) return { detectado: false, ocorrenciasConsecutivas: 0 };

  let ocorrenciasConsecutivas = 1;
  for (const mensagem of mensagensMaisRecentesPrimeiro.slice(1)) {
    const candidata = normalizar(mensagem);
    if (similaridade(atual, candidata) < SIMILARIDADE_MINIMA) break;
    ocorrenciasConsecutivas += 1;
    if (ocorrenciasConsecutivas >= limite) {
      return { detectado: true, ocorrenciasConsecutivas };
    }
  }

  return { detectado: false, ocorrenciasConsecutivas };
}

export async function carregarEntradasRecentesDoContato(
  db: Queryable,
  input: { organizationId: string; contactId: string; limite: number },
): Promise<string[]> {
  const { rows } = await db.query<{ body: string }>(
    `select body
       from messages
      where organization_id = $1
        and contact_id = $2
        and direction = 'inbound'
        and type = 'text'
        and body is not null
        and btrim(body) <> ''
        and sent_at >= now() - interval '15 minutes'
      order by sent_at desc, created_at desc, id desc
      limit $3`,
    [input.organizationId, input.contactId, input.limite],
  );
  return rows.map((row) => row.body);
}
