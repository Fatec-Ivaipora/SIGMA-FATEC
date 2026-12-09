import { NextResponse } from "next/server";
import { renderToBuffer } from "@react-pdf/renderer";
import { getAdminAuth, getAdminDb } from "@/lib/firebaseAdmin";
import { CertificadoBancaTCCPDF } from "@/lib/certificadosPdf";
import { ASSINANTES_CERTIFICADO, type AssinanteCertificado } from "@/lib/assinantesCertificado";
import { tituloExibicao } from "@/lib/tituloTrabalho";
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

/** Certificado de banca de TCC (2026-11-16) — qualquer um dos envolvidos
 * pode baixar: o próprio aluno, o orientador, qualquer um dos 2
 * avaliadores da banca, ou admin/organização do evento. Exige a banca
 * completa (2 avaliadores definidos) — sem isso não tem o que imprimir nos
 * "3 membros". Diferente de /api/certificados/grupo/apresentacao (MAC):
 * essa rota é autenticada, não pública — TCC ainda não tem um mural
 * público equivalente a certificadosGrupoPublicosAtivo. */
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

    const bancaAvaliadoresUids = (trabalho.bancaAvaliadoresUids as string[] | undefined) ?? [];
    const chamadorSnap = await db.doc(`usuarios/${uid}`).get();
    const chamador = chamadorSnap.data();
    const autorizado =
      trabalho.alunoUid === uid ||
      trabalho.orientadorUid === uid ||
      bancaAvaliadoresUids.includes(uid) ||
      ehStaffDoEvento(chamador, trabalho.eventoId);
    if (!autorizado) {
      return NextResponse.json({ erro: "Sem permissão." }, { status: 403 });
    }

    // Liberação por aluno (2026-12-02, pedido explícito do usuário —
    // "liberar certificado dos alunos igual na mac"). Só trava quando quem
    // está baixando é o PRÓPRIO aluno/participante (não orientador,
    // avaliador nem staff — esses continuam podendo conferir o documento a
    // qualquer momento, igual já era antes). Ver liberarCertificadoBancaTCC
    // em src/lib/data/bancas.ts.
    const participantesUids = (trabalho.participantesUids as string[] | undefined) ?? [];
    const ehAluno = trabalho.alunoUid === uid || participantesUids.includes(uid);
    const ehStaff = ehStaffDoEvento(chamador, trabalho.eventoId);
    if (ehAluno && !ehStaff) {
      const avaliacoesBanca =
        (trabalho.avaliacoesBanca as { alunoUid: string; certificadoLiberado?: boolean }[] | undefined) ?? [];
      const minhaAvaliacao = avaliacoesBanca.find((a) => a.alunoUid === uid);
      if (!minhaAvaliacao?.certificadoLiberado) {
        return NextResponse.json(
          { erro: "Seu certificado ainda não foi liberado pela organização." },
          { status: 400 },
        );
      }
    }

    const bancaAvaliadores = (trabalho.bancaAvaliadores as { uid: string; nome: string }[] | undefined) ?? [];
    if (bancaAvaliadores.length < 2 || !trabalho.nomeOrientador) {
      return NextResponse.json({ erro: "A banca desse trabalho ainda não está completa." }, { status: 400 });
    }

    const eventoSnap = await db.doc(`eventos/${trabalho.eventoId}`).get();
    const evento = eventoSnap.data();
    if (!evento) {
      return NextResponse.json({ erro: "Evento não encontrado." }, { status: 404 });
    }
    // O curso impresso no certificado é o curso do PRÓPRIO aluno, não mais
    // "o" curso do evento (2026-11-17, pedido explícito do usuário — evento
    // de TCC agora pode ter mais de um curso restrito, ex. Enfermagem +
    // Fisioterapia compartilhando banca). Cai pro primeiro curso restrito do
    // evento só se o cadastro do aluno não tiver curso preenchido.
    const alunoSnap = trabalho.alunoUid
      ? await db.doc(`usuarios/${trabalho.alunoUid}`).get()
      : null;
    const curso = (alunoSnap?.data()?.curso as string | undefined) ?? evento.cursoRestrito?.[0];
    if (!curso) {
      return NextResponse.json({ erro: "Evento sem curso configurado." }, { status: 400 });
    }

    // Assinante com cursoRestrito só entra quando bate com o curso DESSE
    // aluno (2026-12-09, pedido explícito do usuário — evento de TCC com
    // Enfermagem + Biomedicina junto, Mariana assina um, Joana assina o
    // outro). Quem não tem cursoRestrito (Roni, João...) entra sempre.
    const assinantes: AssinanteCertificado[] = ((evento.assinantesCertificadoIds as string[] | undefined) ?? [])
      .map((id) => ASSINANTES_CERTIFICADO.find((a) => a.id === id))
      .filter((a): a is AssinanteCertificado => !!a)
      .filter((a) => !a.cursoRestrito || a.cursoRestrito.includes(curso));
    if (assinantes.length === 0) {
      return NextResponse.json({ erro: "Evento sem assinantes configurados." }, { status: 400 });
    }

    const dataAssinatura = (trabalho.bancaData as string | undefined) ?? evento.dataRealizacao;
    if (!dataAssinatura) {
      return NextResponse.json({ erro: "Trabalho sem data de banca." }, { status: 400 });
    }

    const buffer = await renderToBuffer(
      CertificadoBancaTCCPDF({
        banca: [...bancaAvaliadores, { nome: trabalho.nomeOrientador as string }],
        tituloTrabalho: tituloExibicao(trabalho.titulo as string),
        // Dupla (2026-12-09, achado real da usuária — "era uma dupla e veio
        // só o nome da primeira autora"): faltava juntar participantesNomes,
        // ficava só o autor principal. Mesma junção já usada em
        // declaracoes/page.tsx pra montar a lista de candidatos.
        alunoNomes: [trabalho.alunoNome as string, ...((trabalho.participantesNomes as string[] | undefined) ?? [])],
        nomeOrientador: trabalho.nomeOrientador as string,
        curso,
        assinantes,
        dataAssinatura,
        logoCabecalhoId: evento.logoCertificadoId as string | undefined,
      }),
    );
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="banca-tcc-${slug(trabalho.titulo as string)}.pdf"`,
      },
    });
  } catch (e) {
    console.error("Erro ao gerar certificado de banca de TCC:", e);
    return NextResponse.json({ erro: "Erro interno." }, { status: 500 });
  }
}
