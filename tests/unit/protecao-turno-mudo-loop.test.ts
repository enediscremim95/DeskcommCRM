import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('proteções opt-in do turno de entrada', () => {
  const fonte = readFileSync(
    join(process.cwd(), 'lib/agent-engine/agent/inbound-turn.ts'),
    'utf8',
  );

  it('só avalia repetição quando o agente publicou um limite', () => {
    expect(fonte).toMatch(/agentConfig\?\.limiteEntradasRepetidas != null/u);
    expect(fonte).toContain("reason: 'repeated_inbound_loop'");
    expect(fonte).toContain("porque: 'loop_de_entrada'");
  });

  it('resgata o turno sem expor outras ferramentas e faz handoff se continuar mudo', () => {
    expect(fonte).toMatch(/agentConfig\?\.resgatarTurnoSemEnvio === true/u);
    expect(fonte).toContain('const ferramentasDoResgate: ToolSet = { send_message: ferramentaDeEnvio }');
    expect(fonte).toContain("purpose: 'agent_turn_recovery'");
    expect(fonte).toContain("reason: 'agent_turn_without_reply'");
  });
});

