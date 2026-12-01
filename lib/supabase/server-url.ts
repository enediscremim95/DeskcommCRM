/**
 * Endereço que o SERVIDOR usa para falar com o Supabase.
 *
 * Se SUPABASE_INTERNAL_URL existir (HTTP do Envoy na rede Docker), preferimos
 * ela para admin, SSR, proxy/getUser e health — sem sair pela internet.
 * NEXT_PUBLIC_SUPABASE_URL permanece a URL pública do navegador.
 */
import { env } from "@/lib/env";

export function supabaseServerUrl(): string {
  const internal = env.SUPABASE_INTERNAL_URL.trim();
  return internal.replace(/\/$/, "") || env.NEXT_PUBLIC_SUPABASE_URL;
}

export function supabaseServerFetchHeaders(): Record<string, string> {
  if (!env.SUPABASE_INTERNAL_URL.trim()) return {};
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
