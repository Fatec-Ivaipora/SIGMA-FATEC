"use client";

import { useEffect, useState } from "react";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import { auth, db } from "@/lib/firebase";

/** organizadoresEvento/{eventoId}::{uid} (2026-12-04, pedido explícito do
 * usuário — "na mac não tem o certificado/declaração da organização do
 * evento") — pessoa marcada pela própria organização/admin como parte da
 * organização de um evento (comissão/coordenação, não submete trabalho nem
 * avalia). Mesmo espírito de MonitorEvento (ver src/lib/data/monitores.ts),
 * mas quem organiza costuma ser conta admin/organização/professor, não
 * aluno — por isso a busca de candidato (OrganizadoresEventoModal) olha a
 * coleção `usuarios` inteira, não só o espelho `usuariosPublicos` de alunos.
 * Só existe pra evento sem `tipo` (MAC/Semana de Medicina — 2026-12-04,
 * pedido explícito do usuário: "nem todo evento tem organização, por hora
 * somente o tipo mac e o da semana de medicina"); "simples"/"tcc" nunca
 * mostram o botão "Organização" em Eventos (ver eventos/page.tsx). */
export type OrganizadorEvento = {
  id: string;
  eventoId: string;
  uid: string;
  nome: string;
  email: string;
  certificadoLiberado?: boolean;
};

export function useOrganizadoresDoEvento(eventoId: string | undefined) {
  const [organizadores, setOrganizadores] = useState<OrganizadorEvento[]>([]);
  const [carregando, setCarregando] = useState(true);

  useEffect(() => {
    if (!eventoId) {
      Promise.resolve().then(() => {
        setOrganizadores([]);
        setCarregando(false);
      });
      return;
    }
    const q = query(collection(db, "organizadoresEvento"), where("eventoId", "==", eventoId));
    return onSnapshot(q, (snap) => {
      setOrganizadores(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as OrganizadorEvento));
      setCarregando(false);
    });
  }, [eventoId]);

  return { organizadores, carregando };
}

// Passa por /api/organizadores (Admin SDK), não escreve direto do client
// (2026-12-04) — essa ação também precisa gravar eventosOrganizadosAtivos no
// usuarios/{uid} DA OUTRA pessoa (a elevação temporária, ver src/lib/auth.tsx),
// e firestore.rules só deixa admin editar doc de outra conta; organizacao/
// organizador cadastrando um colega (ação comum) tomaria permission-denied
// nessa segunda escrita se fosse direto do client. Ver rota pra detalhes.
async function chamarApiOrganizadores(
  metodo: "POST" | "DELETE" | "PATCH",
  corpo: Record<string, unknown>,
) {
  const idToken = await auth.currentUser?.getIdToken();
  const resposta = await fetch("/api/organizadores", {
    method: metodo,
    headers: { Authorization: `Bearer ${idToken}`, "Content-Type": "application/json" },
    body: JSON.stringify(corpo),
  });
  if (!resposta.ok) {
    const { erro } = await resposta.json().catch(() => ({ erro: "Erro ao salvar organizador." }));
    throw new Error(erro ?? "Erro ao salvar organizador.");
  }
}

export async function adicionarOrganizador(
  eventoId: string,
  pessoa: { uid: string; nome: string; email: string },
) {
  await chamarApiOrganizadores("POST", { eventoId, ...pessoa });
}

export async function removerOrganizador(eventoId: string, uid: string) {
  const idToken = await auth.currentUser?.getIdToken();
  const resposta = await fetch(`/api/organizadores?eventoId=${eventoId}&uid=${uid}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!resposta.ok) {
    const { erro } = await resposta.json().catch(() => ({ erro: "Erro ao remover organizador." }));
    throw new Error(erro ?? "Erro ao remover organizador.");
  }
}

/** Chamado de alternarEncerrado em eventos/page.tsx — sincroniza de uma vez
 * a elevação de TODA a comissão desse evento (ver PATCH /api/organizadores),
 * igual rebaixarQuemFicouSemEvento já faz pra avaliador/moderador. Melhor-
 * esforço: se falhar (ex. evento sem organizadores cadastrados ainda não dá
 * erro; falha de rede/permissão não deve travar o encerrar em si). */
export async function sincronizarOrganizadoresAoEncerrar(eventoId: string, encerrando: boolean) {
  await chamarApiOrganizadores("PATCH", { eventoId, encerrando });
}
