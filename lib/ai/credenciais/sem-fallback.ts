import { logger } from "@/lib/logger";

import { AVISO_SEM_CREDENCIAL_PROPRIA } from "./aviso";

export { AVISO_SEM_CREDENCIAL_PROPRIA };

export const NOME_ERRO_SEM_CREDENCIAL_PROPRIA = "llm_own_credential_required";

/**
 * Organização sem chave própria loga UM aviso, não um por mensagem. Sem isto,
 * uma operação com 100 mensagens por dia enche o log com a mesma linha — e
 * quem lê o log deixa de ver o que importa. A tela é quem avisa o usuário.
 */
const INTERVALO_DO_AVISO_MS = 6 * 60 * 60 * 1000;
const ultimoAviso = new Map<string, number>();

/** Só para testes. */
export function reiniciarAvisosSemCredencial(): void {
  ultimoAviso.clear();
}

export function ehErroSemCredencialPropria(err: unknown): boolean {
  return err instanceof Error && err.name === NOME_ERRO_SEM_CREDENCIAL_PROPRIA;
}

export class CredencialPropriaObrigatoriaError extends Error {
  override readonly name = NOME_ERRO_SEM_CREDENCIAL_PROPRIA;
  /**
   * Só a ausência de chave é permanente: tentar de novo no minuto seguinte
   * dá o mesmo resultado. A fila lê isto e chama `cancelJob`, em vez de
   * `failJob` (5 tentativas + alerta crítico). Falha de LEITURA do banco
   * continua não-terminal, para o job re-tentar.
   */
  readonly terminal: boolean;

  constructor(
    organizationId: string,
    reason: "settings_unavailable" | "binding_unavailable" | "credential_unavailable",
    context: { provider?: string; purpose?: string } = {},
  ) {
    super(AVISO_SEM_CREDENCIAL_PROPRIA);
    this.terminal = reason === "credential_unavailable";
    // `settings_unavailable`/`binding_unavailable` são falha de LEITURA (banco
    // fora), não ausência de chave: continuam sempre visíveis.
    const agora = Date.now();
    const chave = `${organizationId}|${reason}`;
    const anterior = ultimoAviso.get(chave);
    if (reason === "credential_unavailable" && anterior !== undefined && agora - anterior < INTERVALO_DO_AVISO_MS) {
      return;
    }
    ultimoAviso.set(chave, agora);
    logger.warn("IA desativada: organização sem chave de IA própria cadastrada", {
      code: this.name,
      organization_id: organizationId,
      reason,
      ...context,
    });
  }
}
