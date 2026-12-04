/**
 * ORGANIZAÇÃO SEM CHAVE DE IA PRÓPRIA: IA DESLIGADA, SEM EXCEÇÃO E SEM REPETIR O LOG.
 *
 * Contexto medido em produção: a chave compartilhada da instalação foi
 * desativada na OpenRouter e as operações que não cadastraram chave própria
 * passaram a gerar, a cada mensagem recebida, `sentiment_classify_failed` com o
 * erro bruto. O combinado é outro: nada de chamada ao provedor, nada de exceção
 * no log e, no máximo, UMA linha de aviso — quem explica é a tela.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const envMock: Record<string, string> = {
  ANTHROPIC_API_KEY: "sk-ant-teste",
  AI_GATEWAY_API_KEY: "",
  OPENROUTER_API_KEY: "",
  OPENAI_API_KEY: "",
};
vi.mock("@/lib/env", () => ({
  get env() {
    return envMock;
  },
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/ai/log-invocation", () => ({ logInvocation: vi.fn() }));
vi.mock("@/lib/ai/cost", () => ({ computeCost: vi.fn(async () => 1) }));
vi.mock("@/lib/ai/gateway-binding", () => ({ resolverModeloDoPonto: vi.fn() }));
vi.mock("ai", () => ({ generateObject: vi.fn() }));
const warn = vi.fn();
vi.mock("@/lib/logger", () => ({ logger: { warn: (...a: unknown[]) => warn(...a), info: vi.fn(), error: vi.fn() } }));

import { generateObject } from "ai";

import { processSentiment } from "@/workers/ai-sentiment-worker";
import {
  AVISO_SEM_CREDENCIAL_PROPRIA,
  CredencialPropriaObrigatoriaError,
  ehErroSemCredencialPropria,
  reiniciarAvisosSemCredencial,
} from "@/lib/ai/credenciais/sem-fallback";
import { resolverModeloDoPonto } from "@/lib/ai/gateway-binding";
import { runModelCall } from "@/lib/agent-engine/edge/llm/run-model-call";

const ORG = "11111111-1111-4111-8111-111111111111";
const evento = {
  id: "evt-1",
  organization_id: ORG,
  entity_id: "msg-1",
  payload: { message_id: "msg-1", conversation_id: "conv-1" },
} as never;

describe("IA sem chave própria", () => {
  beforeEach(() => {
    warn.mockClear();
    reiniciarAvisosSemCredencial();
    vi.mocked(generateObject).mockClear();
  });

  it("o texto do aviso é o combinado: curto e diz o que fazer", () => {
    expect(AVISO_SEM_CREDENCIAL_PROPRIA).toBe(
      "IA desativada: esta operação não tem chave de IA cadastrada. Cadastre a chave da sua conta em Configurações para ativar.",
    );
  });

  it("avisa no log UMA vez por organização, não a cada mensagem", () => {
    for (let i = 0; i < 50; i++) new CredencialPropriaObrigatoriaError(ORG, "credential_unavailable", { purpose: "sentiment_classify" });
    expect(warn).toHaveBeenCalledTimes(1);
    new CredencialPropriaObrigatoriaError("22222222-2222-4222-8222-222222222222", "credential_unavailable");
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("falha de LEITURA (banco fora) continua visível a cada ocorrência", () => {
    new CredencialPropriaObrigatoriaError(ORG, "settings_unavailable");
    new CredencialPropriaObrigatoriaError(ORG, "settings_unavailable");
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("o worker de sentimento pula em silêncio: sem chamada ao provedor e sem console.warn", async () => {
    vi.mocked(resolverModeloDoPonto).mockRejectedValue(new CredencialPropriaObrigatoriaError(ORG, "credential_unavailable"));
    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      for (let i = 0; i < 5; i++) {
        await expect(processSentiment(evento)).resolves.toEqual({ skipped: true, reason: "ia_sem_chave" });
      }
      expect(generateObject).not.toHaveBeenCalled();
      expect(consoleWarn).not.toHaveBeenCalled();
      expect(consoleError).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      consoleWarn.mockRestore();
      consoleError.mockRestore();
    }
  });

  it("erro que NÃO é de chave continua sendo reportado como falha", async () => {
    vi.mocked(resolverModeloDoPonto).mockRejectedValue(new Error("rede caiu"));
    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      await expect(processSentiment(evento)).resolves.toEqual({ skipped: true, reason: "classify_failed" });
      expect(consoleWarn).toHaveBeenCalledTimes(1);
    } finally {
      consoleWarn.mockRestore();
    }
  });

  it("reconhece o erro pelo nome, e só ele", () => {
    expect(ehErroSemCredencialPropria(new CredencialPropriaObrigatoriaError(ORG, "credential_unavailable"))).toBe(true);
    expect(ehErroSemCredencialPropria(new Error("x"))).toBe(false);
    expect(ehErroSemCredencialPropria("x")).toBe(false);
  });
});

function poolSemChavePropria() {
  const query = vi.fn(async (sql: string) => {
    if (sql.includes("settings->'llm'") || sql.includes("settings -> 'llm'")) {
      return {
        rows: [
          {
            llm: {
              provider: "openrouter",
              default_model: "deepseek/deepseek-v4-flash",
              params: {},
              enabled_models: [],
              sem_fallback_compartilhado: true,
            },
          },
        ],
      };
    }
    if (sql.includes("from ai_purpose_bindings") || sql.includes("ai_purpose_bindings")) return { rows: [] };
    if (sql.includes("from ai_provider_credentials") || sql.includes("ai_provider_credentials")) return { rows: [] };
    if (sql.includes("insert into llm_calls")) throw new Error("não deveria gravar llm_calls sem chave");
    return { rows: [] };
  });
  return { query } as never;
}

describe("runModelCall sem chave própria", () => {
  beforeEach(() => {
    warn.mockClear();
    reiniciarAvisosSemCredencial();
  });

  it("a ausência de chave é veto permanente; falha de leitura não é", () => {
    expect(new CredencialPropriaObrigatoriaError(ORG, "credential_unavailable").terminal).toBe(true);
    expect(new CredencialPropriaObrigatoriaError(ORG, "settings_unavailable").terminal).toBe(false);
    expect(new CredencialPropriaObrigatoriaError(ORG, "binding_unavailable").terminal).toBe(false);
  });

  it("não chama o provedor, relança o erro e não loga erro nem stack", async () => {
    const fabrica = vi.fn(() => {
      throw new Error("o provedor não deveria ser instanciado");
    });
    const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() };
    const chamada = () =>
      runModelCall(
        poolSemChavePropria(),
        { cacheTtl: "1h" },
        { tenantId: ORG, purpose: "agent_turn", messages: [{ role: "user", content: "oi" }] },
        { registry: { openrouter: fabrica, anthropic: fabrica, openai: fabrica, google: fabrica }, log: log as never },
      );

    await expect(chamada()).rejects.toMatchObject({ name: "llm_own_credential_required", terminal: true });
    await expect(chamada()).rejects.toMatchObject({ name: "llm_own_credential_required" });
    expect(fabrica).not.toHaveBeenCalled();
    expect(log.error).not.toHaveBeenCalled();
    // O aviso único veio do construtor do erro, não do seam.
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
