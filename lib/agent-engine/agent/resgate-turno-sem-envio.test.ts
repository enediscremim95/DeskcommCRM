import { deveResgatarTurnoSemEnvio } from './resgate-turno-sem-envio';

describe('deveResgatarTurnoSemEnvio', () => {
  it('resgata somente inbound opt-in sem nenhum desfecho de envio', () => {
    expect(
      deveResgatarTurnoSemEnvio({
        ativo: true,
        tipoDoTurno: 'inbound_turn',
        quantidadeDeDesfechos: 0,
        ferramentaDeEnvioDisponivel: true,
      }),
    ).toBe(true);
  });

  it.each([
    { ativo: false, tipoDoTurno: 'inbound_turn', quantidadeDeDesfechos: 0, ferramentaDeEnvioDisponivel: true },
    { ativo: true, tipoDoTurno: 'followup_turn', quantidadeDeDesfechos: 0, ferramentaDeEnvioDisponivel: true },
    { ativo: true, tipoDoTurno: 'inbound_turn', quantidadeDeDesfechos: 1, ferramentaDeEnvioDisponivel: true },
    { ativo: true, tipoDoTurno: 'inbound_turn', quantidadeDeDesfechos: 0, ferramentaDeEnvioDisponivel: false },
  ])('não resgata quando alguma precondição falta: %o', (input) => {
    expect(deveResgatarTurnoSemEnvio(input)).toBe(false);
  });
});

