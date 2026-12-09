import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { MOTIVOS_DE_PERDA } from "@/lib/leads/motivo-da-perda";

const baseline = readFileSync("supabase/baseline.sql", "utf8");
// O self-host aplica o baseline em ordem. A última definição é a que fica ativa.
const gatilho = Array.from(
  baseline.matchAll(/create or replace function (?:"public"\."fn_validate_lost_reason_required"|public\.fn_validate_lost_reason_required)\(\)[\s\S]*?\$\$([\s\S]*?)\$\$;/gi),
).at(-1)?.[1];
const lista = gatilho?.match(/v_canonical text\[\] := array\[([\s\S]*?)\]/)?.[1] ?? "";
const motivosAceitos = Array.from(lista.matchAll(/'([^']+)'/g), ([, motivo]) => motivo);

describe("motivos de perda do modal e do banco", () => {
  it.each(MOTIVOS_DE_PERDA)("aceita %s sem configurar o funil", (motivo) => {
    expect(motivosAceitos).toContain(motivo);
  });
});

it("aplica a mesma regra no upgrade e no baseline do self-host", () => {
  const migration = readFileSync(
    "supabase/migrations/20261209120000_0326_motivos_de_perda_do_modal.sql",
    "utf8",
  );
  expect(gatilho?.trim()).toBe(migration.split("$$")[1]?.trim());
});
