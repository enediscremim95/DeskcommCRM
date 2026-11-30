export function deveResgatarTurnoSemEnvio(input: {
  ativo: boolean;
  tipoDoTurno: string | null;
  quantidadeDeDesfechos: number;
  ferramentaDeEnvioDisponivel: boolean;
}): boolean {
  return (
    input.ativo &&
    input.tipoDoTurno === 'inbound_turn' &&
    input.quantidadeDeDesfechos === 0 &&
    input.ferramentaDeEnvioDisponivel
  );
}

