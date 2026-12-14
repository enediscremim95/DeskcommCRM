import { describe, expect, it, vi } from 'vitest';
import type pg from 'pg';

import {
  lerTermosProibidosAoCliente,
  lerVitrines,
  loadPublishedAgentConfig,
  loadPublishedAgentConfigById,
} from './agent-config';

const baseRow = {
  agent_id: 'a1', version_id: 'v1', agent_name: 'Vendedor', system_prompt: 'p',
  provider: 'anthropic', model: 'claude-sonnet-4-6', credential_id: null,
  max_steps: 8, history_message_window: 30, history_token_window: 8000,
  handoff_keywords: null, handoff_tool_enabled: true, tool_ids: null,
  version_created_by: null, agent_created_by: null,
  active_kb_version_id: 'kb-1',
  config: { rag_top_k: 7, rag_similarity_threshold: 0.8 },
};

function poolWith(row: Record<string, unknown> | undefined): pg.Pool {
  return { query: vi.fn().mockResolvedValue({ rows: row ? [row] : [] }) } as unknown as pg.Pool;
}

describe('loadPublishedAgentConfig — campos de RAG', () => {
  it('expõe active_kb_version_id e knobs de RAG do config', async () => {
    const cfg = await loadPublishedAgentConfig(poolWith(baseRow), 'org1', 'cs1');
    expect(cfg?.activeKbVersionId).toBe('kb-1');
    expect(cfg?.ragTopK).toBe(7);
    expect(cfg?.ragSimilarityThreshold).toBe(0.8);
  });

  // 0.40 e não 0.72: o limiar foi CALIBRADO com medição na migration 0097
  // (pergunta literal 0.849, paráfrase 0.49–0.65, irrelevante 0.27). O banco
  // moveu o default e ESTE fallback ficou para trás — e é ele que vale, porque
  // quem corta pelo limiar é o TypeScript, não a RPC. Com 0.72, toda paráfrase
  // era descartada e o RAG parecia quebrado funcionando.
  it('cai nos defaults calibrados (5 / 0.40) quando config é nulo ou fora da faixa', async () => {
    const cfg = await loadPublishedAgentConfig(
      poolWith({ ...baseRow, config: { rag_top_k: 999, rag_similarity_threshold: -1 } }),
      'org1', 'cs1',
    );
    expect(cfg?.ragTopK).toBe(5);
    expect(cfg?.ragSimilarityThreshold).toBe(0.4);
  });

  it('activeKbVersionId nulo quando o agente não tem KB ativa', async () => {
    const cfg = await loadPublishedAgentConfig(poolWith({ ...baseRow, active_kb_version_id: null }), 'org1', 'cs1');
    expect(cfg?.activeKbVersionId).toBeNull();
  });

  it('split_por_paragrafo é opt-in e fica desligado quando a organização não tem a chave', async () => {
    const semChave = await loadPublishedAgentConfig(poolWith(baseRow), 'org-sem-chave', 'cs1');
    const desligado = await loadPublishedAgentConfig(
      poolWith({ ...baseRow, config: { ...baseRow.config, split_por_paragrafo: false } }),
      'org-desligada',
      'cs1',
    );
    const ligado = await loadPublishedAgentConfig(
      poolWith({ ...baseRow, config: { ...baseRow.config, split_por_paragrafo: true } }),
      'org-sublimando',
      'cs1',
    );

    expect(semChave?.splitPorParagrafo).toBe(false);
    expect(desligado?.splitPorParagrafo).toBe(false);
    expect(ligado?.splitPorParagrafo).toBe(true);
  });

  it('sem_saudacao_repetida é opt-in por agente e ausência mantém o padrão desligado', async () => {
    const semChave = await loadPublishedAgentConfig(poolWith(baseRow), 'org-sem-chave', 'cs1');
    const ligado = await loadPublishedAgentConfig(
      poolWith({ ...baseRow, config: { ...baseRow.config, sem_saudacao_repetida: true } }),
      'org-sublimando',
      'cs1',
    );

    expect(semChave?.semSaudacaoRepetida).toBe(false);
    expect(ligado?.semSaudacaoRepetida).toBe(true);
  });

  it('vitrine_por_gatilho é opt-in por agente e ausência mantém o padrão desligado', async () => {
    const semChave = await loadPublishedAgentConfig(poolWith(baseRow), 'org-sem-chave', 'cs1');
    const ligado = await loadPublishedAgentConfig(
      poolWith({ ...baseRow, config: { ...baseRow.config, vitrine_por_gatilho: true } }),
      'org-sublimando',
      'cs1',
    );

    expect(semChave?.vitrinePorGatilho).toBe(false);
    expect(ligado?.vitrinePorGatilho).toBe(true);
  });

  it('handoff_automatico_na_promessa é opt-in por agente e ausência mantém o padrão desligado', async () => {
    const semChave = await loadPublishedAgentConfig(poolWith(baseRow), 'org-sem-chave', 'cs1');
    const desligado = await loadPublishedAgentConfig(
      poolWith({
        ...baseRow,
        config: { ...baseRow.config, handoff_automatico_na_promessa: false },
      }),
      'org-desligada',
      'cs1',
    );
    const ligado = await loadPublishedAgentConfig(
      poolWith({
        ...baseRow,
        config: { ...baseRow.config, handoff_automatico_na_promessa: true },
      }),
      'org-sublimando',
      'cs1',
    );

    expect(semChave?.handoffAutomaticoNaPromessa).toBe(false);
    expect(desligado?.handoffAutomaticoNaPromessa).toBe(false);
    expect(ligado?.handoffAutomaticoNaPromessa).toBe(true);
  });

  it('escalação silenciosa e termos proibidos são opt-in por agente', async () => {
    const semChaves = await loadPublishedAgentConfig(poolWith(baseRow), 'org-sem-chave', 'cs1');
    const ligado = await loadPublishedAgentConfig(
      poolWith({
        ...baseRow,
        config: {
          ...baseRow.config,
          escalacao_silenciosa: true,
          termos_proibidos_ao_cliente: ['Atendente', 'alguém do time'],
        },
      }),
      'org-sublimando',
      'cs1',
    );

    expect(semChaves?.escalacaoSilenciosa).toBe(false);
    expect(semChaves?.termosProibidosAoCliente).toEqual([]);
    expect(ligado?.escalacaoSilenciosa).toBe(true);
    expect(ligado?.termosProibidosAoCliente).toEqual(['Atendente', 'alguém do time']);
  });

  it('max_sends_per_turn é opt-in por agente e ausência não muda outra organização', async () => {
    const semChave = await loadPublishedAgentConfig(poolWith(baseRow), 'org-sem-chave', 'cs1');
    const sublimando = await loadPublishedAgentConfig(
      poolWith({ ...baseRow, config: { ...baseRow.config, max_sends_per_turn: 6 } }),
      'org-sublimando',
      'cs1',
    );

    expect(semChave?.maxSendsPerTurn).toBeNull();
    expect(sublimando?.maxSendsPerTurn).toBe(6);
  });

  it.each([null, 0, 13, 1.5, '6', Number.NaN])(
    'max_sends_per_turn=%p inválido ou nulo cai no teto global',
    async (value) => {
      const cfg = await loadPublishedAgentConfig(
        poolWith({ ...baseRow, config: { ...baseRow.config, max_sends_per_turn: value } }),
        'org-config-invalida',
        'cs1',
      );

      expect(cfg?.maxSendsPerTurn).toBeNull();
    },
  );

  it.each([1, 12])('aceita max_sends_per_turn no limite da faixa: %i', async (value) => {
    const cfg = await loadPublishedAgentConfig(
      poolWith({ ...baseRow, config: { ...baseRow.config, max_sends_per_turn: value } }),
      'org-config-valida',
      'cs1',
    );

    expect(cfg?.maxSendsPerTurn).toBe(value);
  });

  it('proteções contra turno mudo e loop são opt-in por agente', async () => {
    const semChaves = await loadPublishedAgentConfig(poolWith(baseRow), 'org-sem-chave', 'cs1');
    const protegido = await loadPublishedAgentConfig(
      poolWith({
        ...baseRow,
        config: {
          ...baseRow.config,
          resgatar_turno_sem_envio: true,
          limite_entradas_repetidas: 4,
          exigir_reserva_para_confirmacao: true,
        },
      }),
      'org-vitoria-travas',
      'cs1',
    );

    expect(semChaves?.resgatarTurnoSemEnvio).toBe(false);
    expect(semChaves?.limiteEntradasRepetidas).toBeNull();
    expect(semChaves?.exigirReservaParaConfirmacao).toBe(false);
    expect(protegido?.resgatarTurnoSemEnvio).toBe(true);
    expect(protegido?.limiteEntradasRepetidas).toBe(4);
    expect(protegido?.exigirReservaParaConfirmacao).toBe(true);
  });

  it.each([null, 2, 11, 3.5, '4'])(
    'limite_entradas_repetidas=%p inválido mantém a proteção desligada',
    async (value) => {
      const cfg = await loadPublishedAgentConfig(
        poolWith({
          ...baseRow,
          config: { ...baseRow.config, limite_entradas_repetidas: value },
        }),
        'org-config-invalida',
        'cs1',
      );

      expect(cfg?.limiteEntradasRepetidas).toBeNull();
    },
  );
});

describe('loadPublishedAgentConfigById', () => {
  it('filtra por organization_id e agent_id, nessa ordem — risco de vazamento cross-tenant se removido', async () => {
    const pool = poolWith(baseRow);
    await loadPublishedAgentConfigById(pool, 'org1', 'a1');
    const queryMock = pool.query as unknown as ReturnType<typeof vi.fn>;
    expect(queryMock).toHaveBeenCalledTimes(1);
    const [sql, params] = queryMock.mock.calls[0] as [string, unknown[]];
    // params na ORDEM exata — falha se o filtro de org for removido/trocado.
    expect(params).toEqual(['org1', 'a1', false]);
    // e o SQL de fato usa esses params pra filtrar org+id (não só passa o
    // valor sem usar) — falha se o `and a.organization_id = $1` sumir do SQL.
    expect(sql).toMatch(/a\.organization_id\s*=\s*\$1/);
    expect(sql).toMatch(/a\.id\s*=\s*\$2/);
    expect(sql).toContain('reply_assistant');
    expect(sql).toContain('$3::boolean');
  });

  it('retorna null quando o agente não é encontrado', async () => {
    const cfg = await loadPublishedAgentConfigById(poolWith(undefined), 'org1', 'a1');
    expect(cfg).toBeNull();
  });

  it('mapeia a linha com o mesmo mapper de loadPublishedAgentConfig (rag knobs inclusos)', async () => {
    const cfg = await loadPublishedAgentConfigById(poolWith(baseRow), 'org1', 'a1');
    expect(cfg?.agentId).toBe('a1');
    expect(cfg?.agentName).toBe('Vendedor');
    expect(cfg?.provider).toBe('anthropic');
    expect(cfg?.model).toBe('claude-sonnet-4-6');
    expect(cfg?.activeKbVersionId).toBe('kb-1');
    expect(cfg?.ragTopK).toBe(7);
    expect(cfg?.ragSimilarityThreshold).toBe(0.8);
  });
});

describe('config.vitrines', () => {
  it('lê vitrines válidas sem habilitar organizações sem opt-in', async () => {
    const semChave = await loadPublishedAgentConfig(poolWith(baseRow), 'org-sem-chave', 'cs1');
    const comVitrine = await loadPublishedAgentConfig(
      poolWith({
        ...baseRow,
        config: {
          ...baseRow.config,
          vitrines: {
            padrinhos: {
              intro: 'Separei dois modelos pra você 🥰',
              itens: [{ codigo: 'SUBLI-KRAFT', titulo: 'Kit kraft' }],
            },
          },
        },
      }),
      'org-sublimando',
      'cs1',
    );

    expect(semChave?.vitrines).toEqual({});
    expect(comVitrine?.vitrines.padrinhos).toMatchObject({
      intro: 'Separei dois modelos pra você 🥰',
      itens: [{ codigo: 'SUBLI-KRAFT', titulo: 'Kit kraft', fotos: 2 }],
    });
  });

  it('descarta somente assuntos inválidos e nunca lança com jsonb inesperado', () => {
    expect(lerVitrines(null)).toEqual({});
    expect(lerVitrines(['não', 'é', 'mapa'])).toEqual({});
    expect(
      lerVitrines({
        valido: { itens: [{ codigo: 'A', titulo: 'Título válido' }] },
        'Inválido': { itens: [{ codigo: 'B', titulo: 'Maiúscula no assunto' }] },
        quebrado: { intro: 'uma\nduas', itens: [{ codigo: 'C', titulo: 'C' }] },
      }),
    ).toEqual({
      valido: { itens: [{ codigo: 'A', titulo: 'Título válido', fotos: 2 }] },
    });
  });
});

describe('config.termos_proibidos_ao_cliente', () => {
  it('descarta forma inválida, duplicata sem acento/caixa e excesso', () => {
    const termos = lerTermosProibidosAoCliente([
      ' Atendente ',
      'aténdente',
      '',
      7,
      'linha 1\nlinha 2',
      'x'.repeat(81),
      ...Array.from({ length: 50 }, (_, i) => `termo ${i}`),
    ]);

    expect(termos[0]).toBe('Atendente');
    expect(termos).toHaveLength(40);
    expect(termos).not.toContain('aténdente');
  });
});
