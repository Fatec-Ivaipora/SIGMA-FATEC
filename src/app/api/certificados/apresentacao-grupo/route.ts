import { NextResponse } from "next/server";
import { renderToBuffer } from "@react-pdf/renderer";
import { getAdminAuth, getAdminDb } from "@/lib/firebaseAdmin";
import { CertificadoGrupoApresentacaoPDF } from "@/lib/certificadosPdf";
import { ASSINANTES_CERTIFICADO, type AssinanteCertificado } from "@/lib/assinantesCertificado";
import { tituloExibicao } from "@/lib/tituloTrabalho";
import { numeroRegistroExistente } from "@/lib/registroCertificados";
import { ehStaffDoEvento } from "@/lib/server/autorizacaoEvento";

function slug(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
}

/** Certificado de apresentação em GRUPO, só pra admin/organização emitirem
 * em "Declarações → Emitir certificado" (2026-11-28, achado real do
 * usuário — "o certificado de declaração é por grupo... e aí quando vamos
 * baixar aqui vem individual por aluno"). Essa tela ainda mostrava
 * "Certificado de apresentação" com todos os nomes + título juntos, mas
 * chamava GET /api/certificados?papel=aluno — rota que, desde 2026-11-13,
 * foi repropositada pra "certificado de PARTICIPAÇÃO" individual (sem
 * título, só o nome de quem baixa) exclusivamente pro autoatendimento do
 * aluno (ver comentário lá). O modelo em grupo (nome de cada autor +
 * orientador + título, template horizontal) continuava existindo só no
 * mural público (GET /api/certificados/grupo/apresentacao), que exige
 * `certificadosGrupoPublicosAtivo` — trava que não faz sentido pra
 * staff emitindo direto. Essa rota aqui é a mesma geração do mural, só
 * que com autenticação de staff em vez do toggle público.
 *
 * Número de registro: mesma chave do mural (`{trabalhoId}_aluno`) — é o
 * MESMO documento conceitual, só muda quem está pedindo; só LÊ, nunca cria
 * (a numeração em lote roda em "Emitir certificados individuais"). */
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
    const url = new URL(request.url);
    const trabalhoId = url.searchParams.get("trabalhoId");
    if (!trabalhoId) {
      return NextResponse.json({ erro: "trabalhoId é obrigatório." }, { status: 400 });
    }

    const trabalhoSnap = await db.doc(`trabalhos/${trabalhoId}`).get();
    const trabalho = trabalhoSnap.data();
    if (!trabalho) {
      return NextResponse.json({ erro: "Trabalho não encontrado." }, { status: 404 });
    }

    const chamadorSnap = await db.doc(`usuarios/${uid}`).get();
    const chamador = chamadorSnap.data();
    const ehStaff = ehStaffDoEvento(chamador, trabalho.eventoId);
    // Autoatendimento do orientador da MAC (2026-12-09, pedido explícito do
    // usuário — "no perfil dos professores que foram orientadores na mac
    // tem que aparecer o certificado de apresentação"): só quem tem
    // orientadorUid vinculado (ver src/lib/vincularOrientador.ts) consegue
    // baixar sem ser staff — igual souEsteOrientador em /api/certificados.
    const souEsteOrientador = trabalho.orientadorUid === uid;
    if (!ehStaff && !souEsteOrientador) {
      return NextResponse.json({ erro: "Sem permissão." }, { status: 403 });
    }

    if (trabalho.status !== "aceito") {
      return NextResponse.json(
        { erro: "Esse trabalho ainda não teve o resultado final aceito." },
        { status: 400 },
      );
    }
    if (!ehStaff && !trabalho.certificadoLiberado) {
      return NextResponse.json(
        { erro: "Esse certificado ainda não foi liberado pela organização." },
        { status: 400 },
      );
    }

    const eventoSnap = await db.doc(`eventos/${trabalho.eventoId}`).get();
    const evento = eventoSnap.data();
    if (!evento) {
      return NextResponse.json({ erro: "Evento não encontrado." }, { status: 404 });
    }
    if (!evento.dataRealizacao) {
      return NextResponse.json({ erro: "Evento sem data de realização configurada." }, { status: 400 });
    }
    const assinantes: AssinanteCertificado[] = ((evento.assinantesCertificadoIds as string[] | undefined) ?? [])
      .map((id) => ASSINANTES_CERTIFICADO.find((a) => a.id === id))
      .filter((a): a is AssinanteCertificado => !!a);
    if (assinantes.length === 0) {
      return NextResponse.json(
        {
          erro: `O evento "${evento.nome}" ainda não tem assinantes configurados. Peça pro admin preencher em Eventos → Certificado.`,
        },
        { status: 400 },
      );
    }

    const nomes = [trabalho.alunoNome as string, ...((trabalho.participantesNomes ?? []) as string[])];
    if (trabalho.nomeOrientador) nomes.push(trabalho.nomeOrientador as string);
    nomes.push(...((trabalho.nomesCoorientadores ?? []) as string[]));

    const registroNumero = await numeroRegistroExistente(`${trabalhoId}_aluno`);

    const buffer = await renderToBuffer(
      CertificadoGrupoApresentacaoPDF({
        nomes,
        eventoNome: evento.nome as string,
        dataRealizacao: evento.dataRealizacao as string,
        tituloTrabalho: tituloExibicao(trabalho.titulo as string),
        assinantes,
        registroNumero: registroNumero ?? undefined,
      }),
    );
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="apresentacao-${slug(trabalho.titulo as string)}.pdf"`,
      },
    });
  } catch (e) {
    console.error("Erro ao gerar certificado de apresentação em grupo (staff):", e);
    return NextResponse.json({ erro: "Erro interno." }, { status: 500 });
  }
}
