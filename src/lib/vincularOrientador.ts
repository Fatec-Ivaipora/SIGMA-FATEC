"use client";

import type { User } from "firebase/auth";

/** Tenta achar o uid do orientador pelo nome digitado na MAC (2026-12-09,
 * pedido explícito do usuário — "no perfil dos professores que foram
 * orientadores na mac tem que aparecer o certificado de apresentação", e
 * depois confirmado "vínculo automático por nome"). Diferente do TCC
 * (orientador escolhido por conta real, ver OrientadorPicker/orientadorUid
 * em SubmeterTCCModal), na MAC o nome continua sendo texto livre — isso
 * NUNCA trava quem digitou um orientador sem conta ainda, só vincula por
 * trás dos panos quando o nome bate com uma única conta de professor/
 * orientador do sistema (GET /api/professores/vincular-por-nome — NÃO é a
 * mesma rota do TCC, que só lista quem já foi atribuído àquele evento
 * específico; a MAC nunca usou esse mecanismo de atribuição, então
 * restringir a isso dava 0 correspondência, conferido antes de escrever
 * essa função). Sem match (ou mais de 1 conta com o mesmo nome) =
 * undefined, e o trabalho é salvo só com nomeOrientador, como sempre foi. */
export async function tentarVincularOrientador(
  user: User,
  nomeOrientador: string,
): Promise<string | undefined> {
  const nome = nomeOrientador.trim();
  if (!nome) return undefined;
  try {
    const idToken = await user.getIdToken();
    const resposta = await fetch(`/api/professores/vincular-por-nome?nome=${encodeURIComponent(nome)}`, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!resposta.ok) return undefined;
    const corpo = (await resposta.json().catch(() => null)) as
      | { orientador?: { uid: string; nome: string } | null }
      | null;
    return corpo?.orientador?.uid;
  } catch {
    return undefined;
  }
}
