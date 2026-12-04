/**
 * Endereço que o SERVIDOR usa para falar com o Supabase.
 *
 * Se SUPABASE_INTERNAL_URL existir (HTTP do Envoy na rede Docker), preferimos
 * ela para admin, SSR, proxy/getUser e health — sem sair pela internet.
 * NEXT_PUBLIC_SUPABASE_URL permanece a URL pública do navegador.
 */
import { env } from "@/lib/env";

/**
 * Ausente e string vazia são o mesmo estado: desligado. O schema de `lib/env.ts`
 * já entrega `""` quando a variável não existe; um teste que substitui `env` por
 * um objeto parcial (sem esta chave) precisa do mesmo resultado, senão o proxy
 * e o health quebram antes de exercitar o que medem.
 */
function urlInterna(): string {
  const cru = env.SUPABASE_INTERNAL_URL;
  return typeof cru === "string" ? cru.trim() : "";
}

export function supabaseServerUrl(): string {
  const internal = urlInterna();
  return internal.replace(/\/$/, "") || env.NEXT_PUBLIC_SUPABASE_URL;
}

export function supabaseServerFetchHeaders(): Record<string, string> {
  if (!urlInterna()) return {};
  try {
    const host = new URL(env.NEXT_PUBLIC_SUPABASE_URL).host;
    return {
      "X-Forwarded-Host": host,
      "X-Forwarded-Proto": "https",
    };
  } catch {
    return {};
  }
}

/** Fragmento `global` do client supabase-js / @supabase/ssr. */
export function supabaseServerGlobal(extraHeaders: Record<string, string> = {}) {
  return {
    headers: {
      ...supabaseServerFetchHeaders(),
      ...extraHeaders,
    },
  };
}
