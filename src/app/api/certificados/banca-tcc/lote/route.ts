import { NextResponse } from "next/server";
import { renderToBuffer } from "@react-pdf/renderer";
import { getAdminAuth, getAdminDb } from "@/lib/firebaseAdmin";
import { CertificadosBancaTCCLotePDF, type DadosCertificadoBancaTCC } from "@/lib/certificadosPdf";
import { ASSINANTES_CERTIFICADO, type AssinanteCertificado } from "@/lib/assinantesCertificado";
import { tituloExibicao } from "@/lib/tituloTrabalho";
import { ehStaffDoEvento } from "@/lib/server/autorizacaoEvento";

// Limite de segurança (2026-12-09), mesmo espírito de
// apresentacao-grupo/lote — ninguém hoje tem tantas bancas assim.
const MAX_TRABALHOS = 100;

// Mesmo motivo de apresentacao-grupo/lote (2026-12-09) — tudo em lote
// (Promise.all/db.getAll) e 1 renderToBuffer só, mas a folga fica de
// qualquer forma.
export const maxDuration = 60;

/** Baixa, num PDF SÓ, o certificado de banca de vários trabalhos de TCC
 * (2026-12-09, pedido explícito do usuário — "os da banca de tcc poderia
 * ter ficado junto em um único pdf em vez de vários"), em vez de 1 download
 * por trabalho na tela de Certificações. Mesma lógica de permissão de
 * /api/certificados/banca-tcc (duplicada de propósito, não compartilhada —
 * aquela rota já está em produção; evitar mexer nela de novo por causa
 * dessa feature nova), mas tudo em lote. Pula (não falha tudo) qualquer
 * trabalho sem permissão, com banca incompleta ou com evento mal
 * configurado — melhor emitir os que dá do que travar por causa de 1
 * problema isolado. */
export async function GET(request: Request) {
  const authHeader = request.headers.get("authorization");
  const idToken = authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : null;
  if (!idToken) {
    return NextResponse.json({ erro: "Não autenticado." }, { status: 401 });
  }

  let uid: string;
  try {
    uid = (await getAdminAuth().verifyIdToken(idToken)).uid;
  } catch {
    return NextResponse.json({ erro: "Sessão inválida." }, { status: 401 });
  }

  try {
    const trabalhoIds = (new URL(request.url).searchParams.get("trabalhoIds") ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, MAX_TRABALHOS);
    if (trabalhoIds.length === 0) {
      return NextResponse.json({ erro: "trabalhoIds é obrigatório." }, { status: 400 });
    }

    const db = getAdminDb();
    const chamadorSnap = await db.doc(`usuarios/${uid}`).get();
    const chamador = chamadorSnap.data();

    const trabalhosSnap = await db.getAll(...trabalhoIds.map((id) => db.doc(`trabalhos/${id}`)));
    const trabalhos = trabalhosSnap
      .map((s) => (s.exists ? { id: s.id, ...s.data()! } : null))
      .filter((t): t is FirebaseFirestore.DocumentData & { id: string } => !!t)
      .filter((t) => {
        const bancaAvaliadoresUids = (t.bancaAvaliadoresUids as string[] | undefined) ?? [];
        const participantesUids = (t.participantesUids as string[] | undefined) ?? [];
        const ehAluno = t.alunoUid === uid || participantesUids.includes(uid);
        const ehStaff = ehStaffDoEvento(chamador, t.eventoId as string);
        const autorizado = ehAluno || t.orientadorUid === uid || bancaAvaliadoresUids.includes(uid) || ehStaff;
        if (!autorizado) return false;
        if (ehAluno && !ehStaff) {
          const avaliacoesBanca =
            (t.avaliacoesBanca as { alunoUid: string; certificadoLiberado?: boolean }[] | undefined) ?? [];
          const minhaAvaliacao = avaliacoesBanca.find((a) => a.alunoUid === uid);
          if (!minhaAvaliacao?.certificadoLiberado) return false;
        }
        const bancaAvaliadores = (t.bancaAvaliadores as { uid: string; nome: string }[] | undefined) ?? [];
        if (bancaAvaliadores.length < 2 || !t.nomeOrientador) return false;
        return true;
      });

    const eventoIds = [...new Set(trabalhos.map((t) => t.eventoId as string))];
    const eventosSnap = eventoIds.length
      ? await db.getAll(...eventoIds.map((id) => db.doc(`eventos/${id}`)))
      : [];
    const eventoPorId = new Map(eventosSnap.map((s) => [s.id, s.data()]));

    const alunoUids = [...new Set(trabalhos.map((t) => t.alunoUid as string).filter(Boolean))];
    const alunosSnap = alunoUids.length
      ? await db.getAll(...alunoUids.map((id) => db.doc(`usuarios/${id}`)))
      : [];
    const cursoPorAlunoUid = new Map(alunosSnap.map((s) => [s.id, s.data()?.curso as string | undefined]));

    const certificados: DadosCertificadoBancaTCC[] = trabalhos
      .map((t): DadosCertificadoBancaTCC | null => {
        const evento = eventoPorId.get(t.eventoId as string);
        if (!evento) return null;
        const curso = cursoPorAlunoUid.get(t.alunoUid as string) || (evento.cursoRestrito as string[] | undefined)?.[0];
        if (!curso) return null;
        const assinantes: AssinanteCertificado[] = ((evento.assinantesCertificadoIds as string[] | undefined) ?? [])
          .map((id) => ASSINANTES_CERTIFICADO.find((a) => a.id === id))
          .filter((a): a is AssinanteCertificado => !!a)
          .filter((a) => !a.cursoRestrito || a.cursoRestrito.includes(curso));
        if (assinantes.length === 0) return null;
        const dataAssinatura = (t.bancaData as string | undefined) ?? evento.dataRealizacao;
        if (!dataAssinatura) return null;

        const bancaAvaliadores = (t.bancaAvaliadores as { uid: string; nome: string }[] | undefined) ?? [];
        return {
          banca: [...bancaAvaliadores, { nome: t.nomeOrientador as string }],
          tituloTrabalho: tituloExibicao(t.titulo as string),
          // Dupla (2026-12-09, achado real da usuária — "era uma dupla e veio
          // só o nome da primeira autora"): mesma correção da rota individual
          // (banca-tcc/route.ts) — faltava juntar participantesNomes.
          alunoNomes: [t.alunoNome as string, ...((t.participantesNomes as string[] | undefined) ?? [])],
          nomeOrientador: t.nomeOrientador as string,
          curso,
          assinantes,
          dataAssinatura,
          logoCabecalhoId: evento.logoCertificadoId as string | undefined,
        };
      })
      .filter((c): c is DadosCertificadoBancaTCC => !!c);

    if (certificados.length === 0) {
      return NextResponse.json(
        { erro: "Nenhum desses certificados está disponível pra baixar ainda." },
        { status: 400 },
      );
    }

    const buffer = await renderToBuffer(CertificadosBancaTCCLotePDF({ certificados }));
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="certificados-banca-tcc.pdf"`,
      },
    });
  } catch (e) {
    console.error("Erro ao gerar certificados de banca de TCC em lote:", e);
    return NextResponse.json({ erro: "Erro interno." }, { status: 500 });
  }
}
