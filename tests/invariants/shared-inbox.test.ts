import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { beforeAll, describe, expect, it } from "vitest";
import { createTestChannel, lastLine, sql } from "./gov-helpers";

const run = promisify(execFile);
const first = randomUUID();
const second = randomUUID();
const third = randomUUID();
const pair = randomUUID();
const agent = randomUUID();
let physical: string;
let logical: string;

function destination(phone: string, key: string) {
  return `(shared_inbox.resolve('${pair}', '${phone}', '${key}'))`;
}

function choose(phone: string, org: string) {
  return `select (shared_inbox.choose('${pair}', '${phone}', '${org}', '${agent}')).organization_id`;
}

function contact(org: string, phone: string) {
  const id = randomUUID();
  sql(`insert into public.contacts(id,organization_id,display_name,phone_number,source)
       values ('${id}','${org}','Fixture','${phone}','whatsapp')`);
  return id;
}

beforeAll(() => {
  for (const org of [first, second, third]) {
    sql(`insert into public.organizations(id,slug,legal_name,display_name)
         values ('${org}','fixture-${org}','Fixture','Fixture')`);
  }
  contact(first, "+5511960050103");
  contact(third, "+5511960050103");
  contact(first, "+12025550104");
  contact(second, "+12025550104");
  physical = createTestChannel({ organizationId: first });
  logical = createTestChannel({ organizationId: second });
  sql(`insert into shared_inbox.pairs values ('${pair}','${physical}');
       insert into shared_inbox.members(pair_id,slot,organization_id,channel_id) values ('${pair}',1,'${first}','${physical}'),('${pair}',2,'${second}','${logical}');
       insert into shared_inbox.sources values ('${pair}','form:one','${first}'),('${pair}','form:two','${second}');
       insert into auth.users(id) values ('${agent}');`);
});

describe("destino da ficha por par de organizações", () => {
  it("usa as fontes cadastradas e conserva o primeiro destino quando muda a origem", () => {
    expect(sql(`select ${destination("+12025550100", "form:two")}.organization_id`)).toBe(second);
    expect(sql(`select ${destination("+12025550100", "form:one")}.organization_id`)).toBe(second);
    expect(sql(`select ${destination("+12025550101", "form:one")}.organization_id`)).toBe(first);
  });

  it("põe o desconhecido em triagem sem criar ficha", () => {
    expect(sql(`select ${destination("+12025550102", "unknown")}.reason`)).toBe("unknown");
    expect(sql("select count(*) from public.contacts where phone_number='+12025550102'")).toBe("0");
  });

  it("reconhece histórico na dupla, inclusive outra grafia, e ignora organização externa", () => {
    // Histórico anterior ao vínculo do canal compartilhado.
    expect(sql(`select ${destination("+551160050103", "form:two")}.organization_id`)).toBe(first);
  });

  it("exige corretor autorizado nas duas marcas para resolver histórico conflitante uma única vez", () => {
    const phone = "+12025550104";
    // As duas fichas foram criadas antes de cadastrar o par.
    expect(sql(`select ${destination(phone, "form:one")}.reason`)).toBe("conflict");
    sql(`insert into public.user_organizations(user_id,organization_id,role,accepted_at)
         values ('${agent}','${first}','agent',now())`);
    expect(() => sql(choose(phone, second))).toThrow();
    sql(`insert into public.user_organizations(user_id,organization_id,role,accepted_at)
         values ('${agent}','${second}','agent',now())`);
    expect(sql(choose(phone, second))).toBe(second);
    expect(sql(choose(phone, second))).toBe(second);
    expect(() => sql(choose(phone, first))).toThrow();
    expect(sql(`select count(*) from public.contacts where phone_number='${phone}'`)).toBe("2");
  });

  it("duas transações independentes terminam com um único destino", async () => {
    const phone = "+12025550105";
    const query = async (key: string) => {
      const stmt = `begin; select ${destination(phone, key)}.organization_id; select pg_sleep(0.15); commit`;
      const { stdout } = await run("docker", [
        "exec",
        process.env.TEST_DB_CONTAINER!,
        "psql",
        "-U",
        "postgres",
        "-d",
        "postgres",
        "-qtA",
        "-v",
        "ON_ERROR_STOP=1",
        "-c",
        stmt,
      ]);
      return stdout.trim();
    };
    const [one, two] = await Promise.all([query("form:one"), query("form:two")]);
    expect([first, second]).toContain(one);
    expect(two).toBe(one);
    contact(one, phone);
    expect(() => contact(one === first ? second : first, phone)).toThrow();
    expect(() => contact(one, phone)).toThrow();
    expect(sql(`select count(*) from public.contacts where phone_number='${phone}'`)).toBe("1");
    expect(sql(`select count(*) from shared_inbox.assignments where identity_key='${phone}'`)).toBe(
      "1",
    );
  });

  it("autoriza a sessão física só para a conversa da marca escolhida e preserva a referência na reconexão", () => {
    const phone = "+12025550106";
    expect(sql(`select ${destination(phone, "form:two")}.organization_id`)).toBe(second);
    const id = contact(second, phone);
    const conversation = randomUUID();
    sql(`insert into public.conversations(id,organization_id,contact_id,channel_session_id,channel,status)
         values ('${conversation}','${second}','${id}','${logical}','whatsapp','open')`);
    const transport = (org: string) =>
      `select session_name || '/' || session_status from shared_inbox.reply_transport('${org}','${conversation}')`;
    const name = sql(
      `select waha_session_name from public.channel_sessions where id='${physical}'`,
    );
    expect(sql(transport(first))).toBe("");
    expect(sql(transport(third))).toBe("");
    for (const status of ["STOPPED", "WORKING"]) {
      sql(`update public.channel_sessions set status='${status}' where id='${physical}'`);
      expect(sql(transport(second))).toBe(`${name}/${status}`);
    }
  });

  it("reserva uma única chegada sem origem e o segundo canal físico é recusado", () => {
    const reserve = (
      channel: string,
    ) => `select coalesce(org_id::text, 'pending') from shared_inbox.prepare(
      '${first}','${channel}','waha','fixture-repeat','+12025550107',null,'{"payload":{"body":"teste"}}')`;
    expect(sql(reserve(physical))).toBe("pending");
    expect(sql(reserve(physical))).toBe("pending");
    expect(
      sql(
        `select count(*) from shared_inbox.pending_events where pair_id='${pair}' and event_key='fixture-repeat'`,
      ),
    ).toBe("1");
    expect(() => sql(reserve(logical))).toThrow();
    expect(sql(`select ${destination("+12025550107", "form:one")}.reason`)).toBe("unknown");
  });

  it("o envio, o eco e a importação disputam a mesma chave na sessão lógica da carteira", () => {
    const phone = "+12025550108";
    expect(sql(`select ${destination(phone, "form:two")}.organization_id`)).toBe(second);
    const id = contact(second, phone);
    const conversation = randomUUID();
    sql(`insert into public.conversations(id,organization_id,contact_id,channel_session_id,channel,status)
         values ('${conversation}','${second}','${id}','${logical}','whatsapp','open')`);
    const insert = (external: string, via: string) => `insert into public.messages
      (organization_id,conversation_id,contact_id,channel_session_id,external_id,type,direction,status,sent_via,body)
      values ('${second}','${conversation}','${id}','${logical}','${external}','text','outbound','sent','${via}','fixture')`;
    sql(insert("fixtureId", "user"));
    expect(() => sql(insert("true_12025550108@c.us_fixtureId", "external_device"))).toThrow();
    expect(() => sql(insert("fixtureId", "external_device"))).toThrow();
    expect(
      sql(`select count(*) from public.messages where conversation_id='${conversation}'`),
    ).toBe("1");
  });

  it("exige vínculo duplo e telefone confirmado para atribuir uma chegada sem número", () => {
    const joint = randomUUID();
    const viewer = randomUUID();
    sql(`insert into auth.users(id) values ('${joint}'),('${viewer}');
      insert into public.user_organizations(user_id,organization_id,role,accepted_at)
      values ('${joint}','${first}','agent',now()),('${joint}','${second}','agent',now()),
             ('${viewer}','${first}','agent',now()),('${viewer}','${second}','viewer',now());
      select * from shared_inbox.prepare('${first}','${physical}','waha','no-number',null,null,'{}')`);
    const event = sql(`select id from shared_inbox.pending_events where event_key='no-number'`);
    const chooseEvent = (user: string, org: string, phone: string) =>
      `select shared_inbox.choose_event('${first}','${user}','${event}','${org}',${phone})`;
    expect(() => sql(chooseEvent(viewer, second, "'+12025550109'"))).toThrow();
    expect(() => sql(chooseEvent(joint, second, "null"))).toThrow();
    expect(sql(chooseEvent(joint, second, "'+12025550109'"))).toBe(second);
    expect(sql(chooseEvent(joint, second, "null"))).toBe(second);
    expect(() => sql(chooseEvent(joint, first, "null"))).toThrow();
  });

  it("a API pública não pode descobrir ou alterar a carteira privada de outra marca", () => {
    for (const role of ["anon", "authenticated"]) {
      expect(lastLine(sql(`select has_schema_privilege('${role}','shared_inbox','usage')`))).toBe(
        "f",
      );
      expect(() => sql(`set role ${role}; select * from shared_inbox.assignments`)).toThrow();
    }
  });
});
