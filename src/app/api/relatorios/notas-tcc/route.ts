import { NextResponse } from "next/server";
import { renderToBuffer } from "@react-pdf/renderer";
import { getAdminAuth, getAdminDb } from "@/lib/firebaseAdmin";
import { RelatorioNotasTccPDF } from "@/lib/relatorioNotasTccPdf";
import { ehStaffDoEvento } from "@/lib/server/autorizacaoEvento";

function slug(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
}

// Campo com vírgula/aspas/quebra de linha precisa ficar entre aspas no CSV
// (RFC 4180) — nome de aluno às vezes tem vírgula (sobrenomes compostos).
function campoCsv(valor: string): string {
  return /[",\n]/.test(valor) ? `"${valor.replace(/"/g, '""')}"` : valor;
}

/** Relatório de notas finais de TCC, dividido por curso (2026-12-09, pedido
 * explícito do usuário — "no resultado precisamos de um botão gerar
 * relatório de notas... nome de cada aluno e a média final, dividido em
 * enfermagem e biomedicina"). Só entra quem já está na etapa Resultado da
 * tela (mesmo critério de etapaDaLinha em trabalhos/page.tsx —
 * avaliacoesBanca[].statusFinal preenchido, que só acontece depois de
 * "Enviar para resultado"), não qualquer um com nota lançada ainda.
 *
 * Curso é o do cadastro do PRÓPRIO aluno (mesma regra de /api/certificados/
 * banca-tcc) — cai pro primeiro curso restrito do evento só se o aluno não
 * tiver curso preenchido. */
export async function GET(request: Request) {
  const authHeader = request.headers.get("authorization");
  const idToken = authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : null;
  if (!idToken) {
    return NextResponse.json({ erro: "Não autenticado." }, { status: 401 });
  }

  try {
    const uid = (await getAdminAuth().verifyIdToken(idToken)).uid;
    const db = getAdminDb();
    const eventoId = new URL(request.url).searchParams.get("eventoId");
    if (!eventoId) {
      return NextResponse.json({ erro: "eventoId é obrigatório." }, { status: 400 });
    }

    const [chamadorSnap, eventoSnap] = await Promise.all([
      db.doc(`usuarios/${uid}`).get(),
      db.doc(`eventos/${eventoId}`).get(),
    ]);
    const chamador = chamadorSnap.data();
    const evento = eventoSnap.data();
    if (!evento) {
      return NextResponse.json({ erro: "Evento não encontrado." }, { status: 404 });
    }
    if (!ehStaffDoEvento(chamador, eventoId)) {
      return NextResponse.json({ erro: "Sem permissão." }, { status: 403 });
    }

    const trabSnap = await db.collection("trabalhos").where("eventoId", "==", eventoId).get();

    type Linha = { alunoUid: string; alunoNome: string; notaFinal: number };
    const linhas: Linha[] = [];
    for (const d of trabSnap.docs) {
      const t = d.data();
      for (const a of (t.avaliacoesBanca ?? []) as {
        alunoUid: string;
        alunoNome: string;
        notaFinal?: number;
        statusFinal?: string;
      }[]) {
        if (!a.statusFinal || a.notaFinal == null) continue;
        linhas.push({ alunoUid: a.alunoUid, alunoNome: a.alunoNome, notaFinal: a.notaFinal });
      }
    }

    const alunoUids = [...new Set(linhas.map((l) => l.alunoUid))];
    const alunosSnap = alunoUids.length
      ? await db.getAll(...alunoUids.map((uidAluno) => db.doc(`usuarios/${uidAluno}`)))
      : [];
    const cursoPorUid = new Map(alunosSnap.map((s) => [s.id, s.data()?.curso as string | undefined]));
    const cursoPadrao = (evento.cursoRestrito as string[] | undefined)?.[0];

    const porCurso = new Map<string, Linha[]>();
    for (const l of linhas) {
      const curso = cursoPorUid.get(l.alunoUid) || cursoPadrao || "Sem curso";
      const lista = porCurso.get(curso) ?? [];
      lista.push(l);
      porCurso.set(curso, lista);
    }

    const grupos = [...porCurso.entries()]
      .sort(([a], [b]) => a.localeCompare(b, "pt-BR"))
      .map(([curso, alunos]) => ({
        curso,
        alunos: alunos
          .sort((a, b) => a.alunoNome.localeCompare(b.alunoNome, "pt-BR"))
          .map((a) => ({ nome: a.alunoNome, notaFinal: a.notaFinal })),
      }));

    const formato = new URL(request.url).searchParams.get("formato") === "csv" ? "csv" : "pdf";

    if (formato === "csv") {
      const linhasCsv = ["Curso,Nome,Nota Final"];
      for (const grupo of grupos) {
        for (const aluno of grupo.alunos) {
          linhasCsv.push(
            `${campoCsv(grupo.curso)},${campoCsv(aluno.nome)},${aluno.notaFinal.toFixed(1)}`,
          );
        }
      }
      // BOM no início (2026-12-09) — sem isso o Excel abre acento errado.
      const csv = "﻿" + linhasCsv.join("\r\n");
      const nomeArquivoCsv = `relatorio-notas-${slug(evento.nome as string)}.csv`;
      return new NextResponse(csv, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${nomeArquivoCsv}"`,
          "Cache-Control": "no-store, no-cache, must-revalidate",
        },
      });
    }

    const geradoEm = new Date().toLocaleString("pt-BR", {
      timeZone: "America/Sao_Paulo",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });

    const buffer = await renderToBuffer(
      RelatorioNotasTccPDF({
        eventoNome: evento.nome as string,
        geradoEm,
        grupos,
      }),
    );

    const nomeArquivo = `relatorio-notas-${slug(evento.nome as string)}.pdf`.toUpperCase();
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${nomeArquivo}"`,
        "Cache-Control": "no-store, no-cache, must-revalidate",
      },
    });
  } catch (e) {
    console.error("Erro ao gerar relatório de notas de TCC:", e);
    return NextResponse.json({ erro: "Erro interno ao gerar o relatório." }, { status: 500 });
  }
}
