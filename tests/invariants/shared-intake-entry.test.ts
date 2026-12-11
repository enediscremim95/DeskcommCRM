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
