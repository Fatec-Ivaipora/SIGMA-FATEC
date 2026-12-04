"use client";

import { useEffect, useState } from "react";
import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { caixaAltaNome } from "@/lib/textoNome";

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

export async function adicionarOrganizador(
  eventoId: string,
  pessoa: { uid: string; nome: string; email: string },
) {
  await setDoc(doc(db, "organizadoresEvento", `${eventoId}::${pessoa.uid}`), {
    eventoId,
    uid: pessoa.uid,
    nome: caixaAltaNome(pessoa.nome),
    email: pessoa.email,
    criadoEm: serverTimestamp(),
  });
}

export async function removerOrganizador(eventoId: string, uid: string) {
  await deleteDoc(doc(db, "organizadoresEvento", `${eventoId}::${uid}`));
}
