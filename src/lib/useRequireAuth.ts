"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import {
  useAuth,
  ROTA_POR_PAPEL,
  temPapel,
  souOrganizadorAtivo,
  temCargoDuplo,
  type Papel,
} from "@/lib/auth";

export function useRequireAuth(papeisPermitidos?: Papel[]) {
  const { user, perfil, carregando } = useAuth();
  const router = useRouter();

  // Elevação temporária (2026-12-04): quem está cadastrado como organizador
  // ativo de algum evento (ver souOrganizadorAtivo) passa em qualquer gate
  // que aceite "organizacao", sem precisar ter esse papel de verdade na
  // conta — ver comentário de eventosOrganizadosAtivos em src/lib/auth.tsx.
  // Cargo duplo (2026-12-04): admin/organizacao com capacidade de avaliação
  // atribuída também passa no gate de "professor" (ver temCargoDuplo).
  const temAcesso =
    !papeisPermitidos ||
    papeisPermitidos.some((p) => temPapel(perfil, p)) ||
    (papeisPermitidos.includes("organizacao") && souOrganizadorAtivo(perfil)) ||
    (papeisPermitidos.includes("professor") && temCargoDuplo(perfil));

  useEffect(() => {
    if (carregando) return;

    if (!user) {
      router.replace("/login");
      return;
    }

    if (!perfil) return;

    if (!temAcesso) {
      router.replace(ROTA_POR_PAPEL[perfil.papel]);
    }
  }, [user, perfil, carregando, temAcesso, router]);

  return { user, perfil, carregando: carregando || (!!user && !perfil) };
}
