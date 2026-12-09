import { NextResponse } from "next/server";
import { renderToBuffer } from "@react-pdf/renderer";
import { PDFDocument } from "pdf-lib";
import { getAdminAuth, getAdminDb } from "@/lib/firebaseAdmin";
import { CertificadoGrupoApresentacaoPDF } from "@/lib/certificadosPdf";
import { ASSINANTES_CERTIFICADO, type AssinanteCertificado } from "@/lib/assinantesCertificado";
import { tituloExibicao } from "@/lib/tituloTrabalho";
import { numeroRegistroExistente } from "@/lib/registroCertificados";
import { ehStaffDoEvento } from "@/lib/server/autorizacaoEvento";

// Limite de segurança (2026-12-09) — ninguém hoje passa disso (a Mariana,
// o caso real que motivou essa rota, tem 28), só evita que um uso indevido
// tente gerar centenas de PDFs numa chamada só.
const MAX_TRABALHOS = 100;

/** Baixa, num PDF SÓ, o certificado de apresentação de vários trabalhos
 * (2026-12-09, pedido explícito do usuário — "a Mariana foi orientadora de
 * 28, ela baixa um só pdf só", em vez de 28 downloads separados). Gera cada
 * certificado com a MESMA lógica de /api/certificados/apresentacao-grupo
 * (duplicada de propósito, não compartilhada — aquela rota já está em
 * produção, self-service incluído; evitar mexer nela de novo por causa
 * dessa feature nova) e junta as páginas com pdf-lib no final. Pula (não
 * falha tudo) qualquer trabalho sem permissão, não aceito, não liberado ou
 * com evento mal configurado — melhor emitir os que dá do que travar por
 * causa de 1 problema isolado. */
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

    const mergedDoc = await PDFDocument.create();
    let algumIncluido = false;

    for (const trabalhoId of trabalhoIds) {
      const trabalhoSnap = await db.doc(`trabalhos/${trabalhoId}`).get();
      const trabalho = trabalhoSnap.data();
      if (!trabalho) continue;

      const ehStaff = ehStaffDoEvento(chamador, trabalho.eventoId);
      const souEsteOrientador = trabalho.orientadorUid === uid;
      if (!ehStaff && !souEsteOrientador) continue;
      if (trabalho.status !== "aceito") continue;
      if (!ehStaff && !trabalho.certificadoLiberado) continue;

      const eventoSnap = await db.doc(`eventos/${trabalho.eventoId}`).get();
      const evento = eventoSnap.data();
      if (!evento?.dataRealizacao) continue;

      const assinantes: AssinanteCertificado[] = ((evento.assinantesCertificadoIds as string[] | undefined) ?? [])
        .map((id) => ASSINANTES_CERTIFICADO.find((a) => a.id === id))
        .filter((a): a is AssinanteCertificado => !!a);
      if (assinantes.length === 0) continue;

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

      const individualDoc = await PDFDocument.load(buffer);
      const paginas = await mergedDoc.copyPages(individualDoc, individualDoc.getPageIndices());
      paginas.forEach((pagina) => mergedDoc.addPage(pagina));
      algumIncluido = true;
    }

    if (!algumIncluido) {
      return NextResponse.json(
        { erro: "Nenhum desses certificados está disponível pra baixar ainda." },
        { status: 400 },
      );
    }

    const bytes = await mergedDoc.save();
    return new NextResponse(new Uint8Array(bytes), {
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
