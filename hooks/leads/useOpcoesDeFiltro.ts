"use client";

import { useQuery } from "@tanstack/react-query";

import { useAuth } from "@/hooks/auth/AuthProvider";
import { apiClient } from "@/lib/api/client";
export interface OpcoesDeFiltro {
  motivos: string[];
}

const VAZIO: OpcoesDeFiltro = { motivos: [] };

export function useOpcoesDeFiltro() {
  const { activeOrg } = useAuth();
  return useQuery({
    queryKey: ["leads", "opcoes-de-filtro", activeOrg?.orgId ?? null],
    queryFn: async () => {
      const resposta = await apiClient.get<{ data: OpcoesDeFiltro }>("/api/v1/leads/opcoes-de-filtro");
      return resposta.data ?? VAZIO;
    },
    staleTime: 60_000,
  });
}
