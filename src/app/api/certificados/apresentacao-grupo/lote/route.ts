import { NextResponse } from "next/server";
import { renderToBuffer } from "@react-pdf/renderer";
import { getAdminAuth, getAdminDb } from "@/lib/firebaseAdmin";
import { CertificadosGrupoApresentacaoLotePDF } from "@/lib/certificadosPdf";
import { ASSINANTES_CERTIFICADO, type AssinanteCertificado } from "@/lib/assinantesCertificado";
import { tituloExibicao } from "@/lib/tituloTrabalho";
import { ehStaffDoEvento } from "@/lib/server/autorizacaoEvento";

// Limite de segurança (2026-12-09) — ninguém hoje passa disso (a Mariana,
// o caso real que motivou essa rota, tem 25), só evita que um uso indevido
// tente gerar centenas de PDFs numa chamada só.
const MAX_TRABALHOS = 100;

// Dá folga além do padrão da Vercel (2026-12-09, corrigindo um erro nosso —
// a 1ª versão dessa rota fazia leitura + render POR trabalho, em sequência,
// e travava "carregando" pra sempre com muitos trabalhos; mesmo sintoma já
// visto antes na impressão em lote, ver comentário de
// obterNumerosRegistroEmLote em registroCertificados.ts). Agora é tudo em
// lote (Promise.all / db.getAll) e um renderToBuffer só, mas o maxDuration
// fica de qualquer forma, por segurança.
export const maxDuration = 60;

/** Baixa, num PDF SÓ, o certificado de apresentação de vários trabalhos
 * (2026-12-09, pedido explícito do usuário — "a Mariana foi orientadora de
 * 28, ela baixa um só pdf só", em vez de 28 downloads separados). Mesma
 * lógica de permissão de /api/certificados/apresentacao-grupo (duplicada de
 * propósito, não compartilhada — aquela rota já está em produção,
 * self-service incluído; evitar mexer nela de novo por causa dessa feature
 * nova), mas tudo em lote: 1 leitura pra todos os trabalhos, 1 pra todos os
 * eventos, 1 pra todos os números de registro, 1 renderToBuffer com várias
 * páginas (sem pdf-lib). Pula (não falha tudo) qualquer trabalho sem
 * permissão, não aceito, não liberado ou com evento mal configurado —
 * melhor emitir os que dá do que travar por causa de 1 problema isolado. */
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
        const ehStaff = ehStaffDoEvento(chamador, t.eventoId as string);
        const souEsteOrientador = t.orientadorUid === uid;
        if (!ehStaff && !souEsteOrientador) return false;
        if (t.status !== "aceito") return false;
        if (!ehStaff && !t.certificadoLiberado) return false;
        return true;
      });

    const eventoIds = [...new Set(trabalhos.map((t) => t.eventoId as string))];
    const eventosSnap = eventoIds.length
      ? await db.getAll(...eventoIds.map((id) => db.doc(`eventos/${id}`)))
      : [];
    const eventoPorId = new Map(eventosSnap.map((s) => [s.id, s.data()]));

    const registrosSnap = trabalhos.length
      ? await db.getAll(...trabalhos.map((t) => db.doc(`registrosCertificados/${t.id}_aluno`)))
      : [];
    const registroPorTrabalhoId = new Map(
      registrosSnap.map((s) => [s.id.replace(/_aluno$/, ""), s.data()?.numero as number | undefined]),
    );

    const certificados = trabalhos
      .map((t) => {
        const evento = eventoPorId.get(t.eventoId as string);
        if (!evento?.dataRealizacao) return null;
        const assinantes: AssinanteCertificado[] = ((evento.assinantesCertificadoIds as string[] | undefined) ?? [])
          .map((id) => ASSINANTES_CERTIFICADO.find((a) => a.id === id))
          .filter((a): a is AssinanteCertificado => !!a);
        if (assinantes.length === 0) return null;

        const nomes = [t.alunoNome as string, ...((t.participantesNomes ?? []) as string[])];
        if (t.nomeOrientador) nomes.push(t.nomeOrientador as string);
        nomes.push(...((t.nomesCoorientadores ?? []) as string[]));

        return {
          nomes,
          eventoNome: evento.nome as string,
          dataRealizacao: evento.dataRealizacao as string,
          tituloTrabalho: tituloExibicao(t.titulo as string),
          assinantes,
          registroNumero: registroPorTrabalhoId.get(t.id),
        };
      })
      .filter((c): c is NonNullable<typeof c> => !!c);

    if (certificados.length === 0) {
      return NextResponse.json(
        { erro: "Nenhum desses certificados está disponível pra baixar ainda." },
        { status: 400 },
      );
    }

    const buffer = await renderToBuffer(CertificadosGrupoApresentacaoLotePDF({ certificados }));
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="certificados-apresentacao.pdf"`,
      },
    });
  } catch (e) {
    console.error("Erro ao gerar certificados de apresentação em lote:", e);
    return NextResponse.json({ erro: "Erro interno." }, { status: 500 });
  }
}
