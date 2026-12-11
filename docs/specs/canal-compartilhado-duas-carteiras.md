# Atendimento de duas carteiras pelo mesmo canal

## Contrato de operação

Uma única sessão física recebe mensagens. Cada organização mantém seu canal lógico, seus contatos e as permissões atuais do Inbox. Para cada telefone normalizado, o par tem uma decisão persistente. A decisão vem do histórico único ou de uma origem cadastrada no servidor. Uma nova origem não transfere quem já tem carteira. Casos sem origem e históricos presentes nas duas marcas passam por triagem humana. Nomes de organização e identificadores de sessão vindos do navegador não autorizam acesso.

A instalação começa com a configuração vazia. A integração lê os dois UUIDs de organização em `SHARED_INBOX_ORGANIZATIONS`. O par, os dois canais, as fontes e o canal físico são configurações administrativas privadas do banco. Os UUIDs do par no banco e no servidor precisam coincidir. Os dois canais lógicos continuam pertencendo às próprias marcas.

## Caminhos de entrada e saída

| Entrada | Comportamento para o par |
|---|---|
| WhatsApp recebido | As duas rotas WAHA exigem assinatura válida e encaminham a mensagem antes do primeiro log de conteúdo por organização. Uma origem de mensagem ou nome de projeto pode coincidir exatamente com uma referência cadastrada. Grupos ficam fora da captação. |
| Formulário | O token identifica a fonte de entrada. O servidor compara referências cadastradas de fonte, página e projeto. Ao mudar a carteira de destino, usa o funil e a etapa da fonte de destino. Uma origem incerta fica na fila privada. Indisponibilidade da decisão retorna erro para nova tentativa. |
| Importação | O histórico consulta o canal físico e a carteira do telefone. O importador de CSV aplica a decisão antes da escrita. O banco confere organização e contato também nas mensagens importadas. |
| Triagem | A fila abre pelo quadro do funil. Um corretor com acesso de escrita às duas carteiras pode escolher o destino. Para uma entrada sem telefone, é necessário confirmar o número. A escolha persiste antes do reprocessamento. Uma falha conserva o evento para nova tentativa. |
| Resposta | O Inbox verifica a organização e a ficha da conversa antes de resolver a sessão física. A reconexão usa a referência cadastrada. A chave de saída do provedor permite reconhecer o mesmo envio quando o eco ou a importação chegam depois. |

## Validação antes de habilitar

Identificar a sessão que será mantida pelo ID completo. Conferir o vínculo das duas fontes de destino e o catálogo de referências `form:`, `page:`, `project:` e `message:`. A mensagem inicial precisa distinguir o empreendimento por nome exato ou por texto completo cadastrado. A ausência de evidência leva à triagem. Verificar também a assinatura WAHA e o comportamento de reentrega quando o CRM responder 503.

Homologar o formulário real de cada marca, a triagem no navegador pelo perfil do corretor, a fila de importação e a reconexão com transporte de teste. Conferir a associação entre telefone e LID nos registros legados antes de atribuir uma conversa sem telefone confirmado. O código da branch não configura a operação nem altera o pareamento existente.

Para uma ponte JSON que entrega nome ou código em `imovel`, cadastrar os valores exatos em `project:`. Quando a própria fonte identifica a marca, cadastrar `form:<ID da fonte>` para os formulários gerais. Para uma página que envia `produto` por formulário codificado, cadastrar `form-product:<ID da fonte>:<produto normalizado>`. O mesmo texto enviado por outra fonte não herda esse vínculo. Cadastrar apenas evidências que apontem para uma única carteira.

## Preservação das duplicatas anteriores

1. Em modo de leitura, agrupar as duas carteiras pelo telefone normalizado, conferir identidades e separar coincidências duvidosas. Inventariar os identificadores das fichas, conversas, mensagens, anexos, negócios, consentimentos e responsáveis.
2. Registrar a decisão do corretor com a ficha de referência, as fichas anteriores, a autoria e o momento. Preservar os objetos e permissões de origem. Atribuir só os eventos futuros à carteira escolhida.
3. Uma referência restrita pode indicar que existe histórico anterior. Abrir o conteúdo continua exigindo acesso à organização original. Nenhum histórico deve aparecer automaticamente na outra marca.
4. Antes de qualquer intervenção real, validar backup e restauração. Comparar contagens e identificadores por origem antes e depois. Exigir autorização separada para a troca de sessão, para configurar o par ou para alterar dados legados.

## Teste de banco

`bash scripts/test-db.sh tests/invariants/shared-inbox.test.ts` instala e reaplica o baseline em PostgreSQL descartável. A suíte usa organizações e telefones fictícios. O teste de reconexão alterna o estado do canal e verifica sua referência física. A reconexão com um aparelho e o envio real ficam fora deste ensaio.
