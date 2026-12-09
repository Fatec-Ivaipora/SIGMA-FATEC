import { NextResponse } from "next/server";
import { renderToBuffer } from "@react-pdf/renderer";
import { getAdminAuth, getAdminDb } from "@/lib/firebaseAdmin";
import { DeclaracaoPDF } from "@/lib/certificadosPdf";
import { ASSINANTES_CERTIFICADO, type AssinanteCertificado } from "@/lib/assinantesCertificado";
import { idFirestoreValido } from "@/lib/idPublico";
import { ehStaffDoEvento } from "@/lib/server/autorizacaoEvento";

function slug(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
}

/** Certificado de participação com carga horária pro(s) aluno(s) de TCC
 * (2026-12-09, pedido explícito do usuário — "todos alunos tem que receber
 * um certificado de participação de horas com o nome e a quantidade de
 * horas que o evento dá"). Separado do certificado de BANCA (3 membros,
 * sem hora nenhuma, ver /api/certificados/banca-tcc) — esse aqui é 1 por
 * aluno, mesma liberação por pessoa (avaliacoesBanca[].certificadoLiberado)
 * e reaproveita o mesmo modelo/texto já usado pro certificado individual de
 * MAC (papel "aluno" em DeclaracaoPDF, "autor(a) de trabalho científico").
 */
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
    const db = getAdminDb();
    const trabalhoId = new URL(request.url).searchParams.get("trabalhoId");
    if (!idFirestoreValido(trabalhoId)) {
      return NextResponse.json({ erro: "trabalhoId é obrigatório." }, { status: 400 });
    }

    const trabalhoSnap = await db.doc(`trabalhos/${trabalhoId}`).get();
    const trabalho = trabalhoSnap.data();
    if (!trabalho) {
      return NextResponse.json({ erro: "Trabalho não encontrado." }, { status: 404 });
    }

    const participantesUids = (trabalho.participantesUids as string[] | undefined) ?? [];
    const participantesNomes = (trabalho.participantesNomes as string[] | undefined) ?? [];
    const pertence = trabalho.alunoUid === uid || participantesUids.includes(uid);

    const chamadorSnap = await db.doc(`usuarios/${uid}`).get();
    const chamador = chamadorSnap.data();
    const ehStaff = ehStaffDoEvento(chamador, trabalho.eventoId as string);
    if (!pertence && !ehStaff) {
      return NextResponse.json({ erro: "Sem permissão." }, { status: 403 });
    }

    // uidAlvo: quem baixa o próprio (aluno/colega) sempre vê o seu; staff
    // sem ninguém específico cai no autor principal, só pra prévia (mesmo
    // espírito de /api/certificados/banca-tcc, que também não distingue
    // dupla pro staff).
    const uidAlvo = pertence ? uid : (trabalho.alunoUid as string | undefined);

    // Liberação por aluno (2026-12-09) — mesma trava já usada pro
    // certificado de banca: só exige aprovado + liberado de quem está
    // baixando o PRÓPRIO; staff continua podendo conferir a qualquer momento.
    const avaliacoesBanca =
      (trabalho.avaliacoesBanca as
        | { alunoUid: string; statusFinal?: string; certificadoLiberado?: boolean }[]
        | undefined) ?? [];
    const minhaAvaliacao = avaliacoesBanca.find((a) => a.alunoUid === uidAlvo);
    if (!ehStaff && (minhaAvaliacao?.statusFinal !== "tcc_aprovado" || !minhaAvaliacao.certificadoLiberado)) {
      return NextResponse.json(
        { erro: "Seu certificado ainda não foi liberado pela organização." },
        { status: 400 },
      );
    }

    const nomeDeQuemBaixa =
      uidAlvo === trabalho.alunoUid
        ? (trabalho.alunoNome as string)
        : (participantesNomes[participantesUids.indexOf(uidAlvo ?? "")] ?? (trabalho.alunoNome as string));

    const eventoSnap = await db.doc(`eventos/${trabalho.eventoId}`).get();
    const evento = eventoSnap.data();
    if (!evento) {
      return NextResponse.json({ erro: "Evento não encontrado." }, { status: 404 });
    }
    if (!evento.cargaHoraria) {
      return NextResponse.json({ erro: "Evento sem carga horária configurada." }, { status: 400 });
    }
    if (!evento.dataRealizacao) {
      return NextResponse.json({ erro: "Evento sem data de realização." }, { status: 400 });
    }

    // Mesma regra do certificado de banca (2026-11-17) — curso DO ALUNO, só
    // cai pro cursoRestrito do evento se o cadastro dele não tiver curso.
    const alunoSnap = uidAlvo ? await db.doc(`usuarios/${uidAlvo}`).get() : null;
    const curso =
      (alunoSnap?.data()?.curso as string | undefined) ?? (evento.cursoRestrito as string[] | undefined)?.[0];
    if (!curso) {
      return NextResponse.json({ erro: "Evento sem curso configurado." }, { status: 400 });
    }

    const assinantes: AssinanteCertificado[] = ((evento.assinantesCertificadoIds as string[] | undefined) ?? [])
      .map((id) => ASSINANTES_CERTIFICADO.find((a) => a.id === id))
      .filter((a): a is AssinanteCertificado => !!a)
      .filter((a) => !a.cursoRestrito || a.cursoRestrito.includes(curso));
    if (assinantes.length === 0) {
      return NextResponse.json({ erro: "Evento sem assinantes configurados." }, { status: 400 });
    }

    const hoje = new Date().toISOString().slice(0, 10);
    const buffer = await renderToBuffer(
      DeclaracaoPDF({
        nome: nomeDeQuemBaixa,
        papel: "aluno",
        eventoNome: evento.nome as string,
        dataRealizacao: evento.dataRealizacao as string,
        cargaHoraria: evento.cargaHoraria as number,
        assinantes,
        dataAssinatura: hoje,
        logoCabecalhoId: evento.logoCertificadoId as string | undefined,
        modeloIlustrado: !evento.tipo,
      }),
    );

    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="certificado-participacao-${slug(nomeDeQuemBaixa)}.pdf"`,
      },
    });
  } catch (e) {
    console.error("Erro ao gerar certificado de participação de TCC:", e);
    return NextResponse.json({ erro: "Erro interno." }, { status: 500 });
  }
}
