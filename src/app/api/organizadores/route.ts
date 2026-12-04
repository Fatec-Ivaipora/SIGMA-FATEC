import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminAuth, getAdminDb } from "@/lib/firebaseAdmin";
import { ehStaffDoEvento } from "@/lib/server/autorizacaoEvento";
import { caixaAltaNome } from "@/lib/textoNome";

/** organizadoresEvento/{eventoId}::{uid} (2026-12-04) — manter em
 * Admin SDK, não direto do client, porque cada chamada aqui também precisa
 * escrever em usuarios/{uid}.eventosOrganizadosAtivos (a elevação temporária
 * de acesso, ver src/lib/auth.tsx), e firestore.rules só deixa ADMIN editar
 * o doc de OUTRA pessoa — uma organizacao/organizador cadastrando outro
 * organizador (ação bem comum) tomaria permission-denied nessa segunda
 * escrita se fosse direto do client. Aqui o Admin SDK ignora as rules, então
 * a checagem de permissão (ehStaffDoEvento) é feita à mão abaixo. */

async function autenticar(request: Request) {
  const authHeader = request.headers.get("authorization");
  const idToken = authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : null;
  if (!idToken) return null;
  const uid = (await getAdminAuth().verifyIdToken(idToken)).uid;
  const db = getAdminDb();
  const chamador = (await db.doc(`usuarios/${uid}`).get()).data();
  return { db, chamador };
}

export async function POST(request: Request) {
  const sessao = await autenticar(request);
  if (!sessao) return NextResponse.json({ erro: "Não autenticado." }, { status: 401 });
  const { db, chamador } = sessao;

  const { eventoId, uid, nome, email } = (await request.json()) as {
    eventoId?: string;
    uid?: string;
    nome?: string;
    email?: string;
  };
  if (!eventoId || !uid || !nome || !email) {
    return NextResponse.json(
      { erro: "eventoId, uid, nome e email são obrigatórios." },
      { status: 400 },
    );
  }
  if (!ehStaffDoEvento(chamador, eventoId)) {
    return NextResponse.json({ erro: "Sem permissão." }, { status: 403 });
  }

  const evento = (await db.doc(`eventos/${eventoId}`).get()).data();
  if (!evento) {
    return NextResponse.json({ erro: "Evento não encontrado." }, { status: 404 });
  }

  await db.doc(`organizadoresEvento/${eventoId}::${uid}`).set({
    eventoId,
    uid,
    nome: caixaAltaNome(nome),
    email,
    criadoEm: FieldValue.serverTimestamp(),
  });

  // Evento já encerrado: entra na comissão (pra histórico/certificado), mas
  // sem ganhar acesso elevado de um evento que já fechou.
  if (!evento.encerrado) {
    await db.doc(`usuarios/${uid}`).update({
      eventosOrganizadosAtivos: FieldValue.arrayUnion(eventoId),
    });
  }

  return NextResponse.json({ ok: true });
}

export async function DELETE(request: Request) {
  const sessao = await autenticar(request);
  if (!sessao) return NextResponse.json({ erro: "Não autenticado." }, { status: 401 });
  const { db, chamador } = sessao;

  const url = new URL(request.url);
  const eventoId = url.searchParams.get("eventoId");
  const uid = url.searchParams.get("uid");
  if (!eventoId || !uid) {
    return NextResponse.json({ erro: "eventoId e uid são obrigatórios." }, { status: 400 });
  }
  if (!ehStaffDoEvento(chamador, eventoId)) {
    return NextResponse.json({ erro: "Sem permissão." }, { status: 403 });
  }

  await db.doc(`organizadoresEvento/${eventoId}::${uid}`).delete();
  await db.doc(`usuarios/${uid}`).update({
    eventosOrganizadosAtivos: FieldValue.arrayRemove(eventoId),
  });

  return NextResponse.json({ ok: true });
}

/** Encerrar/reabrir evento (chamado de alternarEncerrado em eventos/page.tsx)
 * — sincroniza de uma vez a elevação de TODA a comissão desse evento, igual
 * rebaixarQuemFicouSemEvento já faz pra avaliador/moderador. */
export async function PATCH(request: Request) {
  const sessao = await autenticar(request);
  if (!sessao) return NextResponse.json({ erro: "Não autenticado." }, { status: 401 });
  const { db, chamador } = sessao;

  const { eventoId, encerrando } = (await request.json()) as {
    eventoId?: string;
    encerrando?: boolean;
  };
  if (!eventoId || typeof encerrando !== "boolean") {
    return NextResponse.json(
      { erro: "eventoId e encerrando são obrigatórios." },
      { status: 400 },
    );
  }
  if (!ehStaffDoEvento(chamador, eventoId)) {
    return NextResponse.json({ erro: "Sem permissão." }, { status: 403 });
  }

  const organizadoresSnap = await db
    .collection("organizadoresEvento")
    .where("eventoId", "==", eventoId)
    .get();
  const lote = db.batch();
  for (const docSnap of organizadoresSnap.docs) {
    const uid = docSnap.data().uid as string;
    lote.update(db.doc(`usuarios/${uid}`), {
      eventosOrganizadosAtivos: encerrando
        ? FieldValue.arrayRemove(eventoId)
        : FieldValue.arrayUnion(eventoId),
    });
  }
  await lote.commit();

  return NextResponse.json({ ok: true });
}
