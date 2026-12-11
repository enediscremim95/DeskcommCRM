import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { routeSharedForm } from "../../lib/webhooks/shared-form";
import { prepareSharedIntake, projectEvidence } from "../../lib/channels/shared-intake";
import type { WebhookSourceSnapshot } from "../../lib/webhooks/lead-reserve";
import { createTestChannel, sql } from "./gov-helpers";

let pool: pg.Pool;
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: () => pool }));
const brandOne = randomUUID(),
  brandTwo = randomUUID(),
  pair = randomUUID(),
  sourceOne = randomUUID(),
  sourceTwo = randomUUID();
let physical: string;
const firstProject = "Projeto Um";
const secondProject = "Projeto Dois";
beforeAll(() => {
  const port = Number(process.env.TEST_DB_PORT);
  if (!process.env.TEST_DB_CONTAINER || !Number.isInteger(port) || port <= 0)
    throw new Error("Banco descartável obrigatório");
  pool = new pg.Pool({
    host: "127.0.0.1",
    port,
    database: "postgres",
    user: "postgres",
    password: "postgres",
    max: 3,
  });
  vi.stubEnv("SHARED_INBOX_ORGANIZATIONS", brandOne + "," + brandTwo);
  for (const [org, source] of [
    [brandOne, sourceOne],
    [brandTwo, sourceTwo],
  ]) {
    sql(`insert into public.organizations(id,slug,legal_name,display_name) values ('${org}','lab-${org}','Lab','Lab');
         insert into public.webhook_sources(id,organization_id,name,path_token,default_pipeline_id,default_stage_id)
         select '${source}','${org}','Fixture','${source}',p.id,s.id from public.crm_pipelines p
         join public.crm_stages s on s.pipeline_id=p.id where p.organization_id='${org}' limit 1`);
  }
  physical = createTestChannel({ organizationId: brandOne });
  const logical = createTestChannel({ organizationId: brandTwo });
  sql(`insert into shared_inbox.pairs values ('${pair}','${physical}');
       insert into shared_inbox.members(pair_id,slot,organization_id,channel_id,form_destination_id)
       values ('${pair}',1,'${brandOne}','${physical}','${sourceOne}'),('${pair}',2,'${brandTwo}','${logical}','${sourceTwo}');`);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await pool?.end();
});

it("o roteador real consulta o cadastro de empreendimentos e preserva a carteira entre formulário e WhatsApp", async () => {
  await pool.query("insert into shared_inbox.sources values($1,$2,$3),($1,$4,$5)", [
    pair,
    "project:" + projectEvidence(firstProject),
    brandOne,
    "project:" + projectEvidence(secondProject),
    brandTwo,
  ]);
  const entry = {
    id: sourceOne,
    organization_id: brandOne,
    field_map: {},
  } as WebhookSourceSnapshot;
  const form = (phone: string, property: string) =>
    routeSharedForm(
      entry,
      { phone, empreendimento: property },
      "synthetic-" + phone + property,
      "application/json",
    );
  expect((await form("+12025550114", secondProject))?.organization_id).toBe(brandTwo);
  expect((await form("+12025550115", firstProject))?.organization_id).toBe(brandOne);
  expect(await form("+12025550116", "Referência desconhecida")).toBeNull();
  const phone = "+12025550117";
  const [fromForm, fromChat] = await Promise.all([
    form(phone, firstProject),
    prepareSharedIntake({
      organizationId: brandOne,
      sourceId: physical,
      kind: "waha",
      eventId: "opaque",
      phone,
      evidence: "project:" + projectEvidence(secondProject),
      payload: {},
    }),
  ]);
  expect(fromForm?.organization_id).toBe(fromChat.org_id);
  expect([brandOne, brandTwo]).toContain(fromChat.org_id);
  expect(
    sql(
      `select count(*) from shared_inbox.assignments where pair_id='${pair}' and identity_key='${phone}'`,
    ),
  ).toBe("1");
});

it("reconhece produto no formulário codificado somente junto à sua fonte e aceita o código em imovel no JSON", async () => {
  const product = "Residencial de Teste";
  const code = "LAB-1007";
  await pool.query("insert into shared_inbox.sources values($1,$2,$3),($1,$4,$5)", [
    pair,
    "form-product:" + sourceTwo + ":" + projectEvidence(product),
    brandTwo,
    "project:" + projectEvidence(code),
    brandOne,
  ]);
  const a = { id: sourceOne, organization_id: brandOne, field_map: {} } as WebhookSourceSnapshot;
  const b = { ...a, id: sourceTwo, organization_id: brandTwo };
  const submit = (source: WebhookSourceSnapshot, phone: string, id: string) => {
    const encoded = new URLSearchParams({
      telefone: phone,
      produto: product,
      assunto: "Interesse",
      pagina: "site.example/imovel",
      external_id: id,
    });
    return routeSharedForm(
      source,
      Object.fromEntries(encoded),
      encoded.toString(),
      "application/x-www-form-urlencoded",
    );
  };
  expect((await submit(b, "+12025550181", "one"))?.organization_id).toBe(brandTwo);
  expect(await submit(a, "+12025550182", "two")).toBeNull();
  const payload = { telefone: "+12025550183", imovel: code, external_id: "three" };
  expect(
    (await routeSharedForm(a, payload, JSON.stringify(payload), "application/json"))
      ?.organization_id,
  ).toBe(brandOne);
  expect((await submit(b, payload.telefone, "four"))?.organization_id).toBe(brandOne);
  await pool.query("insert into shared_inbox.sources values($1,$2,$3)", [
    pair,
    "form:" + sourceOne,
    brandOne,
  ]);
  try {
    const general = { telefone: "+12025550184", imovel: "", external_id: "five" };
    expect(
      (await routeSharedForm(a, general, JSON.stringify(general), "application/json"))
        ?.organization_id,
    ).toBe(brandOne);
  } finally {
    await pool.query("delete from shared_inbox.sources where pair_id=$1 and source_key=$2", [
      pair,
      "form:" + sourceOne,
    ]);
  }
});
