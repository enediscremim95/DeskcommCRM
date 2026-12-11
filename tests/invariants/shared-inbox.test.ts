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
  physical = createTestChannel({organizationId:first});
  logical = createTestChannel({organizationId:second});
  sql(`insert into shared_inbox.pairs values ('${pair}','${physical}');
       insert into shared_inbox.members values ('${pair}',1,'${first}','${physical}'),('${pair}',2,'${second}','${logical}');
       insert into shared_inbox.sources values ('${pair}','form:one','${first}'),('${pair}','form:two','${second}');
       insert into auth.users(id) values ('${agent}');`);
});

describe("destino da ficha por par de organizações", () => {
  it("usa as fontes cadastradas e conserva o primeiro destino quando muda a origem", () => {
    expect(sql(`select ${destination("+12025550100","form:two")}.organization_id`)).toBe(second);
    expect(sql(`select ${destination("+12025550100","form:one")}.organization_id`)).toBe(second);
    expect(sql(`select ${destination("+12025550101","form:one")}.organization_id`)).toBe(first);
  });

  it("põe o desconhecido em triagem sem criar ficha", () => {
    expect(sql(`select ${destination("+12025550102","unknown")}.reason`)).toBe("unknown");
    expect(sql("select count(*) from public.contacts where phone_number='+12025550102'")).toBe("0");
  });

  it("reconhece histórico na dupla, inclusive outra grafia, e ignora organização externa", () => {
    // Histórico anterior ao vínculo do canal compartilhado.
    expect(sql(`select ${destination("+551160050103","form:two")}.organization_id`)).toBe(first);
  });

  it("exige corretor autorizado nas duas marcas para resolver histórico conflitante uma única vez", () => {
    const phone = "+12025550104";
    // As duas fichas foram criadas antes de cadastrar o par.
    expect(sql(`select ${destination(phone,"form:one")}.reason`)).toBe("conflict");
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
      const stmt = `begin; select ${destination(phone,key)}.organization_id; select pg_sleep(0.15); commit`;
      const { stdout } = await run("docker", ["exec", process.env.TEST_DB_CONTAINER!, "psql",
        "-U", "postgres", "-d", "postgres", "-qtA", "-v", "ON_ERROR_STOP=1", "-c", stmt]);
      return stdout.trim();
    };
    const [one,two] = await Promise.all([query("form:one"),query("form:two")]);
    expect([first, second]).toContain(one);
    expect(two).toBe(one);
    contact(one, phone);
    expect(() => contact(one === first ? second : first, phone)).toThrow();
    expect(() => contact(one, phone)).toThrow();
    expect(sql(`select count(*) from public.contacts where phone_number='${phone}'`)).toBe("1");
    expect(sql(`select count(*) from shared_inbox.assignments where identity_key='${phone}'`)).toBe("1");
  });

  it("autoriza a sessão física só para a conversa da marca escolhida e preserva a referência na reconexão", () => {
    const phone = "+12025550106";
    expect(sql(`select ${destination(phone,"form:two")}.organization_id`)).toBe(second);
    const id = contact(second, phone);
    const conversation = randomUUID();
    sql(`insert into public.conversations(id,organization_id,contact_id,channel_session_id,channel,status)
         values ('${conversation}','${second}','${id}','${logical}','whatsapp','open')`);
    const transport = (org: string) =>
      `select session_name || '/' || session_status from shared_inbox.reply_transport('${org}','${conversation}')`;
    const name = sql(`select waha_session_name from public.channel_sessions where id='${physical}'`);
    expect(sql(transport(first))).toBe("");
    expect(sql(transport(third))).toBe("");
    for (const status of ["STOPPED","WORKING"]) {
      sql(`update public.channel_sessions set status='${status}' where id='${physical}'`);
      expect(sql(transport(second))).toBe(`${name}/${status}`);
    }
  });

  it("a API pública não pode descobrir ou alterar a carteira privada de outra marca", () => {
    for (const role of ["anon", "authenticated"]) {
      expect(lastLine(sql(`select has_schema_privilege('${role}','shared_inbox','usage')`))).toBe("f");
      expect(() => sql(`set role ${role}; select * from shared_inbox.assignments`)).toThrow();
    }
  });
});
