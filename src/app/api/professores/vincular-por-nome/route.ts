import { NextResponse } from "next/server";
import { getAdminAuth, getAdminDb } from "@/lib/firebaseAdmin";

function semAcento(texto: string): string {
  return texto.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

/** Acha a conta de professor cujo nome bate com o texto livre digitado na
 * MAC (2026-12-09, pedido explícito do usuário — "no perfil dos professores
 * que foram orientadores na mac tem que aparecer o certificado de
 * apresentação"). Diferente de /api/orientadores (usado pelo TCC): aquela
 * rota só lista quem já foi ATRIBUÍDO como orientador(a) de um evento
 * específico — a MAC nunca usou esse mecanismo de atribuição, então
 * restringir a isso aqui dava 0 correspondência (conferido com um script
 * real antes de criar essa rota). Aqui busca entre TODA conta de
 * professor/orientador do sistema, sem exigir atribuição a evento nenhum —
 * é só um vínculo de identidade (quem é essa pessoa), não uma permissão de
 * banca. Mais de 1 conta com o mesmo nome = não arrisca, devolve null (sem
 * vínculo, continua só o texto livre, como sempre foi). Servidor porque
 * firestore.rules não deixa um aluno ler o doc de outro usuário. */
export async function GET(request: Request) {
  const authHeader = request.headers.get("authorization");
  const idToken = authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : null;
  if (!idToken) {
    return NextResponse.json({ erro: "Não autenticado." }, { status: 401 });
  }
  try {
    await getAdminAuth().verifyIdToken(idToken);
  } catch {
    return NextResponse.json({ erro: "Sessão inválida." }, { status: 401 });
  }

  const nome = new URL(request.url).searchParams.get("nome");
  if (!nome?.trim()) {
    return NextResponse.json({ erro: "nome é obrigatório." }, { status: 400 });
  }

  const db = getAdminDb();
  const [porPapelProfessor, porPapelOrientador, porPapeisAvaliacao] = await Promise.all([
    db.collection("usuarios").where("papel", "==", "professor").get(),
    db.collection("usuarios").where("papel", "==", "orientador").get(),
    db.collection("usuarios").where("papeisAvaliacao", "array-contains", "orientador").get(),
  ]);

  const alvo = semAcento(nome);
  const encontrados = new Map<string, string>();
  for (const doc of [...porPapelProfessor.docs, ...porPapelOrientador.docs, ...porPapeisAvaliacao.docs]) {
    const dados = doc.data();
    if (semAcento(dados.nome as string) === alvo) encontrados.set(doc.id, dados.nome as string);
  }

  if (encontrados.size !== 1) {
    return NextResponse.json({ orientador: null });
  }
  const [uid, nomeConta] = [...encontrados.entries()][0];
  return NextResponse.json({ orientador: { uid, nome: nomeConta } });
}
