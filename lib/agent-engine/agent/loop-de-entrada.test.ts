import type { Queryable } from '../queue/queue';
import { carregarEntradasRecentesDoContato, detectarLoopDeEntrada } from './loop-de-entrada';

describe('detectarLoopDeEntrada', () => {
  const textoDoRobo =
    'Olá, sou o assistente virtual. Para continuar, informe uma das opções disponíveis no menu.';

  it('interrompe na terceira entrada longa idêntica', () => {
    expect(detectarLoopDeEntrada([textoDoRobo, textoDoRobo, textoDoRobo], 3)).toEqual({
      detectado: true,
      ocorrenciasConsecutivas: 3,
    });
  });

  it('considera números e pontuação variáveis como entradas quase idênticas', () => {
    const mensagens = [
      'Protocolo 991. Escolha uma opção do menu para que eu possa continuar seu atendimento!',
      'Protocolo 884: escolha uma opção do menu para que eu possa continuar seu atendimento.',
      'Protocolo 772, escolha uma opção do menu para que eu possa continuar seu atendimento',
    ];

    expect(detectarLoopDeEntrada(mensagens, 3).detectado).toBe(true);
  });

  it('não aciona abaixo do limite', () => {
    expect(detectarLoopDeEntrada([textoDoRobo, textoDoRobo], 3).detectado).toBe(false);
  });

  it('ignora respostas curtas e genéricas', () => {
    expect(detectarLoopDeEntrada(['ok', 'ok', 'ok'], 3)).toEqual({
      detectado: false,
      ocorrenciasConsecutivas: 0,
    });
  });

  it('uma entrada diferente interrompe a sequência', () => {
    const diferente =
      'Gostaria de saber o valor do serviço e quais horários vocês têm disponíveis nesta semana.';
    expect(detectarLoopDeEntrada([textoDoRobo, diferente, textoDoRobo], 3).detectado).toBe(false);
  });

  it('carrega somente inbounds recentes do contato e da organização', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ body: textoDoRobo }] });
    const db = { query } as unknown as Queryable;

    await expect(
      carregarEntradasRecentesDoContato(db, {
        organizationId: 'org-1',
        contactId: 'contato-1',
        limite: 3,
      }),
    ).resolves.toEqual([textoDoRobo]);

    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toMatch(/organization_id\s*=\s*\$1/u);
    expect(sql).toMatch(/contact_id\s*=\s*\$2/u);
    expect(sql).toContain("direction = 'inbound'");
    expect(sql).toContain("interval '15 minutes'");
    expect(params).toEqual(['org-1', 'contato-1', 3]);
  });
});
