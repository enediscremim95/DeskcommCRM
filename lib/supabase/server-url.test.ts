/**
 * O servidor fala com o Supabase pela URL interna quando ela existe.
 * O navegador continua na URL pública — esta função não é para ele.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const envMock: { SUPABASE_INTERNAL_URL?: string; NEXT_PUBLIC_SUPABASE_URL: string } = {
  SUPABASE_INTERNAL_URL: "",
  NEXT_PUBLIC_SUPABASE_URL: "https://projeto.supabase.co",
};

vi.mock("@/lib/env", () => ({
  get env() {
    return envMock;
  },
}));

import { supabaseServerFetchHeaders, supabaseServerGlobal, supabaseServerUrl } from "@/lib/supabase/server-url";

describe("URL do Supabase no servidor", () => {
  beforeEach(() => {
    envMock.SUPABASE_INTERNAL_URL = "";
    envMock.NEXT_PUBLIC_SUPABASE_URL = "https://projeto.supabase.co";
  });

  it("sem URL interna usa a pública e não encaminha host", () => {
    expect(supabaseServerUrl()).toBe("https://projeto.supabase.co");
    expect(supabaseServerFetchHeaders()).toEqual({});
  });

  it("variável ausente num env parcial também cai na URL pública", () => {
    delete envMock.SUPABASE_INTERNAL_URL;
    expect(supabaseServerUrl()).toBe("https://projeto.supabase.co");
    expect(supabaseServerFetchHeaders()).toEqual({});
    expect(supabaseServerGlobal({ "X-Client-Info": "teste" })).toEqual({
      headers: { "X-Client-Info": "teste" },
    });
  });

  it("com URL interna fala no Envoy, tira a barra final e encaminha o host público", () => {
    envMock.SUPABASE_INTERNAL_URL = "http://supabase-envoy:8000/";
    expect(supabaseServerUrl()).toBe("http://supabase-envoy:8000");
    expect(supabaseServerFetchHeaders()).toEqual({
      "X-Forwarded-Host": "projeto.supabase.co",
      "X-Forwarded-Proto": "https",
    });
  });
});
