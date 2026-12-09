"use client";

import type { User } from "firebase/auth";

type ChaveCertificado =
  | { papel: "aluno"; trabalhoId: string }
  // uidAlvo (2026-09-11) — só faz efeito quando quem chama é admin/organização
  // emitindo em nome de outra pessoa (tela Declarações → Emitir certificado);
  // pra auto-atendimento normal, omitir e a rota usa o próprio uid de quem
  // chama.
  | { papel: "avaliador" | "moderador" | "monitor" | "organizador"; eventoId: string; uidAlvo?: string }
  // Orientador nunca é auto-atendimento — é texto livre no trabalho, sem
  // conta vinculada, só admin/organização emite (ver /api/certificados).
  // coorientador (2026-10-27): índice em trabalho.nomesCoorientadores — mesma
  // rota do orientador, só muda o nome e o papel na declaração.
  | { papel: "orientador"; trabalhoId: string; coorientador?: number }
  // Certificado de participação (2026-09-22) — evento "simples", sem
  // trabalho nenhum por trás, só a inscrição do próprio uid nesse evento.
  // uidAlvo (2026-10-01) — mesmo espírito do avaliador/moderador/monitor
  // acima, pra tela Declarações → "Emitir certificado" gerar o de outra
  // pessoa.
  | { papel: "participante"; eventoId: string; uidAlvo?: string };

/** Dispara o download no navegador a partir de uma resposta de PDF já
 * confirmada (2026-10-19, extraído de baixarCertificado pra reaproveitar em
 * baixarAta também) — nome do arquivo vem do Content-Disposition que o
 * servidor já manda, nunca inventado no client. */
function dispararDownload(blob: Blob, nomeArquivo: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = nomeArquivo;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** Busca o PDF autenticado e dispara o download no navegador — usado tanto
 * pelo certificado do aluno (por trabalho) quanto pelas declarações de
 * avaliador/moderador/monitor/orientador (ver /api/certificados). */
export async function baixarCertificado(
  user: User,
  chave: ChaveCertificado,
): Promise<{ ok: true } | { ok: false; erro: string }> {
  const idToken = await user.getIdToken();
  const query =
    chave.papel === "aluno" || chave.papel === "orientador"
      ? `trabalhoId=${encodeURIComponent(chave.trabalhoId)}&papel=${chave.papel}` +
        (chave.papel === "orientador" && chave.coorientador !== undefined
          ? `&coorientador=${chave.coorientador}`
          : "")
      : `eventoId=${encodeURIComponent(chave.eventoId)}&papel=${chave.papel}` +
        ("uidAlvo" in chave && chave.uidAlvo
          ? `&uidAlvo=${encodeURIComponent(chave.uidAlvo)}`
          : "");

  const res = await fetch(`/api/certificados?${query}`, {
    headers: { Authorization: `Bearer ${idToken}` },
  });

  if (!res.ok) {
    const corpo = await res.json().catch(() => null);
    return { ok: false, erro: corpo?.erro ?? "Não foi possível gerar o certificado." };
  }

  const blob = await res.blob();
  const nomeArquivo =
    res.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] ??
    "certificado.pdf";
  dispararDownload(blob, nomeArquivo);

  return { ok: true };
}

/** Ata de Registro (2026-10-19, pedido explícito do usuário) — rota própria
 * (/api/certificados/ata), fora do leque de `papel` acima: não é documento
 * de uma pessoa, é a lista de todo mundo registrado num evento. Mesmo
 * padrão de download de `baixarCertificado`. */
export async function baixarAta(
  user: User,
  dados: { eventoId: string; numeroAta: string; ano: string; livro: string },
): Promise<{ ok: true } | { ok: false; erro: string }> {
  const idToken = await user.getIdToken();
  const query = new URLSearchParams(dados).toString();

  const res = await fetch(`/api/certificados/ata?${query}`, {
    headers: { Authorization: `Bearer ${idToken}` },
  });

  if (!res.ok) {
    const corpo = await res.json().catch(() => null);
    return { ok: false, erro: corpo?.erro ?? "Não foi possível gerar a ata." };
  }

  const blob = await res.blob();
  const nomeArquivo =
    res.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] ?? "ata.pdf";
  dispararDownload(blob, nomeArquivo);

  return { ok: true };
}

/** Lista de presença de um período em PDF (2026-10-21, pedido explícito do
 * usuário) — ver GET /api/inscricoes/lista-presenca/pdf. Mesmo padrão de
 * download de `baixarAta`. */
export async function baixarListaPresenca(
  user: User,
  dados: { eventoId: string; periodo: number },
): Promise<{ ok: true } | { ok: false; erro: string }> {
  const idToken = await user.getIdToken();
  const query = new URLSearchParams({
    eventoId: dados.eventoId,
    periodo: String(dados.periodo),
  }).toString();

  const res = await fetch(`/api/inscricoes/lista-presenca/pdf?${query}`, {
    headers: { Authorization: `Bearer ${idToken}` },
  });

  if (!res.ok) {
    const corpo = await res.json().catch(() => null);
    return { ok: false, erro: corpo?.erro ?? "Não foi possível gerar a lista de presença." };
  }

  const blob = await res.blob();
  const nomeArquivo =
    res.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] ??
    "lista-presenca.pdf";
  dispararDownload(blob, nomeArquivo);

  return { ok: true };
}

/** Relatório de participantes por curso em PDF (2026-10-28) — ver GET
 * /api/relatorios/participantes-curso. Sem `curso` = todos os cursos. */
export async function baixarRelatorioCursos(
  user: User,
  dados: { eventoId: string; curso?: string },
): Promise<{ ok: true } | { ok: false; erro: string }> {
  const idToken = await user.getIdToken();
  const query = new URLSearchParams({ eventoId: dados.eventoId, ...(dados.curso ? { curso: dados.curso } : {}) });
  const res = await fetch(`/api/relatorios/participantes-curso?${query.toString()}`, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!res.ok) {
    const corpo = await res.json().catch(() => null);
    return { ok: false, erro: corpo?.erro ?? "Não foi possível gerar o relatório." };
  }
  const blob = await res.blob();
  const nomeArquivo =
    res.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] ?? "relatorio-participantes.pdf";
  dispararDownload(blob, nomeArquivo);
  return { ok: true };
}

/** PDF da participação por turma do Edubox (um curso ou todos) — ver
 * /api/relatorios/turmas-edubox. */
export async function baixarRelatorioTurmas(
  user: User,
  dados: { eventoId: string; curso?: string },
): Promise<{ ok: true } | { ok: false; erro: string }> {
  const idToken = await user.getIdToken();
  const query = new URLSearchParams({
    eventoId: dados.eventoId,
    formato: "pdf",
    ...(dados.curso ? { curso: dados.curso } : {}),
  });
  const res = await fetch(`/api/relatorios/turmas-edubox?${query.toString()}`, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!res.ok) {
    const corpo = await res.json().catch(() => null);
    return { ok: false, erro: corpo?.erro ?? "Não foi possível gerar o relatório por turma." };
  }
  const blob = await res.blob();
  const nomeArquivo =
    res.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] ?? "relatorio-turmas.pdf";
  dispararDownload(blob, nomeArquivo);
  return { ok: true };
}

/** Certificados de apresentação pra imprimir no papel timbrado (sem fundo),
 * um por página — ver /api/certificados/impressao. */
export async function baixarCertificadosImpressao(
  user: User,
  eventoId: string,
  ids: string[] = [],
): Promise<{ ok: true } | { ok: false; erro: string }> {
  const idToken = await user.getIdToken();
  const query = new URLSearchParams({ eventoId, ...(ids.length ? { ids: ids.join(",") } : {}) });
  const res = await fetch(`/api/certificados/impressao?${query.toString()}`, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!res.ok) {
    const corpo = await res.json().catch(() => null);
    return { ok: false, erro: corpo?.erro ?? "Não foi possível gerar os certificados para impressão." };
  }
  const blob = await res.blob();
  const nomeArquivo =
    res.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] ?? "certificados-impressao.pdf";
  dispararDownload(blob, nomeArquivo);
  return { ok: true };
}

/** PDF do ensalamento, pra postar nos grupos (2026-11-05, pedido explícito
 * do usuário) — ver GET /api/ensalamento/pdf. Mesmo padrão de download das
 * funções acima. */
export async function baixarGradeEnsalamentoPdf(
  user: User,
  eventoId: string,
): Promise<{ ok: true } | { ok: false; erro: string }> {
  const idToken = await user.getIdToken();
  const res = await fetch(`/api/ensalamento/pdf?eventoId=${encodeURIComponent(eventoId)}`, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!res.ok) {
    const corpo = await res.json().catch(() => null);
    return { ok: false, erro: corpo?.erro ?? "Não foi possível gerar o PDF do ensalamento." };
  }
  const blob = await res.blob();
  const nomeArquivo =
    res.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] ?? "ensalamento.pdf";
  dispararDownload(blob, nomeArquivo);
  return { ok: true };
}

/** Relatório de pessoas por cargo (avaliador/orientador/moderador/monitor),
 * pra anexar em prestação de contas ao MEC (2026-11-25, pedido explícito do
 * usuário) — ver GET /api/relatorios/cargo-evento. Mesmo padrão de download
 * das funções acima. */
export async function baixarRelatorioCargoEvento(
  user: User,
  params: { eventoId: string; cargo: "avaliador" | "orientador" | "moderador" | "monitor" },
): Promise<{ ok: true } | { ok: false; erro: string }> {
  const idToken = await user.getIdToken();
  const query = new URLSearchParams(params).toString();
  const res = await fetch(`/api/relatorios/cargo-evento?${query}`, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!res.ok) {
    const corpo = await res.json().catch(() => null);
    return { ok: false, erro: corpo?.erro ?? "Não foi possível gerar o relatório." };
  }
  const blob = await res.blob();
  const nomeArquivo =
    res.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] ?? "relatorio-cargo.pdf";
  dispararDownload(blob, nomeArquivo);
  return { ok: true };
}

/** Relatório de notas finais de TCC, dividido por curso (2026-12-09, pedido
 * explícito do usuário — "no resultado precisamos de um botão gerar
 * relatório de notas... dividido em enfermagem e biomedicina"; CSV
 * adicionado no mesmo dia, outro pedido explícito — "da a opção de baixar
 * em csv"). Ver /api/relatorios/notas-tcc. */
export async function baixarRelatorioNotasTcc(
  user: User,
  eventoId: string,
  formato: "pdf" | "csv" = "pdf",
): Promise<{ ok: true } | { ok: false; erro: string }> {
  const idToken = await user.getIdToken();
  const res = await fetch(
    `/api/relatorios/notas-tcc?eventoId=${encodeURIComponent(eventoId)}&formato=${formato}`,
    { headers: { Authorization: `Bearer ${idToken}` } },
  );
  if (!res.ok) {
    const corpo = await res.json().catch(() => null);
    return { ok: false, erro: corpo?.erro ?? "Não foi possível gerar o relatório." };
  }
  const blob = await res.blob();
  const nomeArquivo =
    res.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] ??
    `relatorio-notas.${formato}`;
  dispararDownload(blob, nomeArquivo);
  return { ok: true };
}

/** PDF da banca de TCC, agrupado por sala (2026-11-24, pedido explícito do
 * usuário) — ver GET /api/ensalamento/pdf-banca. Mesmo padrão de download
 * das funções acima. */
export async function baixarGradeBancaPdf(
  user: User,
  eventoId: string,
): Promise<{ ok: true } | { ok: false; erro: string }> {
  const idToken = await user.getIdToken();
  const res = await fetch(`/api/ensalamento/pdf-banca?eventoId=${encodeURIComponent(eventoId)}`, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!res.ok) {
    const corpo = await res.json().catch(() => null);
    return { ok: false, erro: corpo?.erro ?? "Não foi possível gerar o PDF da banca." };
  }
  const blob = await res.blob();
  const nomeArquivo =
    res.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] ?? "banca-tcc.pdf";
  dispararDownload(blob, nomeArquivo);
  return { ok: true };
}

/** Recibo de pagamento da Inscrição extra (2026-11-11, pedido explícito do
 * usuário) — ver GET /api/inscricoes/recibo/pdf. Mesmo padrão de download
 * das funções acima. */
export async function baixarReciboPagamento(
  user: User,
  dados: { eventoId: string; alunoUid: string },
): Promise<{ ok: true } | { ok: false; erro: string }> {
  const idToken = await user.getIdToken();
  const query = new URLSearchParams(dados).toString();
  const res = await fetch(`/api/inscricoes/recibo/pdf?${query}`, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!res.ok) {
    const corpo = await res.json().catch(() => null);
    return { ok: false, erro: corpo?.erro ?? "Não foi possível gerar o recibo." };
  }
  const blob = await res.blob();
  const nomeArquivo =
    res.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] ?? "recibo.pdf";
  dispararDownload(blob, nomeArquivo);
  return { ok: true };
}

/** Pódio por área temática pra chamar no palco (2026-11-11, pedido
 * explícito do usuário) — ver GET /api/trabalhos/podio. */
export async function baixarPodioPorArea(
  user: User,
  eventoId: string,
): Promise<{ ok: true } | { ok: false; erro: string }> {
  const idToken = await user.getIdToken();
  const res = await fetch(`/api/trabalhos/podio?eventoId=${encodeURIComponent(eventoId)}`, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!res.ok) {
    const corpo = await res.json().catch(() => null);
    return { ok: false, erro: corpo?.erro ?? "Não foi possível gerar o pódio." };
  }
  const blob = await res.blob();
  const nomeArquivo =
    res.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] ?? "podio.pdf";
  dispararDownload(blob, nomeArquivo);
  return { ok: true };
}

/** Certificado de apresentação EM GRUPO, pra admin/organização emitir em
 * "Declarações → Emitir certificado" (2026-11-28, achado real do usuário —
 * ver comentário completo em /api/certificados/apresentacao-grupo). Nome de
 * cada autor + orientador + título, modelo horizontal — diferente de
 * `baixarCertificado({papel:"aluno",...})`, que desde 2026-11-13 é o
 * certificado de PARTICIPAÇÃO individual (sem grupo/título), de
 * autoatendimento do próprio aluno. */
export async function baixarCertificadoApresentacaoGrupo(
  user: User,
  trabalhoId: string,
): Promise<{ ok: true } | { ok: false; erro: string }> {
  const idToken = await user.getIdToken();
  const res = await fetch(`/api/certificados/apresentacao-grupo?trabalhoId=${encodeURIComponent(trabalhoId)}`, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!res.ok) {
    const corpo = await res.json().catch(() => null);
    return { ok: false, erro: corpo?.erro ?? "Não foi possível gerar o certificado." };
  }
  const blob = await res.blob();
  const nomeArquivo =
    res.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] ?? "apresentacao.pdf";
  dispararDownload(blob, nomeArquivo);
  return { ok: true };
}

/** Vários certificados de apresentação JUNTOS num PDF só (2026-12-09, pedido
 * explícito do usuário — "a Mariana foi orientadora de 28, ela baixa um só
 * pdf", em vez de um download por trabalho). Ver /api/certificados/
 * apresentacao-grupo/lote — pula, sem falhar tudo, qualquer trabalho sem
 * permissão/não liberado/não aceito ainda. */
export async function baixarCertificadosApresentacaoGrupoLote(
  user: User,
  trabalhoIds: string[],
): Promise<{ ok: true } | { ok: false; erro: string }> {
  const idToken = await user.getIdToken();
  const res = await fetch(
    `/api/certificados/apresentacao-grupo/lote?trabalhoIds=${encodeURIComponent(trabalhoIds.join(","))}`,
    { headers: { Authorization: `Bearer ${idToken}` } },
  );
  if (!res.ok) {
    const corpo = await res.json().catch(() => null);
    return { ok: false, erro: corpo?.erro ?? "Não foi possível gerar os certificados." };
  }
  const blob = await res.blob();
  const nomeArquivo =
    res.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] ?? "certificados-apresentacao.pdf";
  dispararDownload(blob, nomeArquivo);
  return { ok: true };
}

/** Certificado de banca de TCC (2026-11-16) — ver /api/certificados/banca-tcc. */
export async function baixarCertificadoBancaTCC(
  user: User,
  trabalhoId: string,
): Promise<{ ok: true } | { ok: false; erro: string }> {
  const idToken = await user.getIdToken();
  const res = await fetch(`/api/certificados/banca-tcc?trabalhoId=${encodeURIComponent(trabalhoId)}`, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!res.ok) {
    const corpo = await res.json().catch(() => null);
    return { ok: false, erro: corpo?.erro ?? "Não foi possível gerar o certificado." };
  }
  const blob = await res.blob();
  const nomeArquivo =
    res.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] ?? "banca-tcc.pdf";
  dispararDownload(blob, nomeArquivo);
  return { ok: true };
}

/** Certificado de participação com carga horária pro(s) aluno(s) de TCC
 * (2026-12-09, pedido explícito do usuário — "todos alunos tem que receber
 * um certificado de participação de horas com o nome e a quantidade de
 * horas que o evento dá") — separado do certificado de banca (sem hora
 * nenhuma), ver /api/certificados/participacao-tcc. */
export async function baixarCertificadoParticipacaoTCC(
  user: User,
  trabalhoId: string,
): Promise<{ ok: true } | { ok: false; erro: string }> {
  const idToken = await user.getIdToken();
  const res = await fetch(`/api/certificados/participacao-tcc?trabalhoId=${encodeURIComponent(trabalhoId)}`, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!res.ok) {
    const corpo = await res.json().catch(() => null);
    return { ok: false, erro: corpo?.erro ?? "Não foi possível gerar o certificado." };
  }
  const blob = await res.blob();
  const nomeArquivo =
    res.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] ?? "certificado-participacao.pdf";
  dispararDownload(blob, nomeArquivo);
  return { ok: true };
}

/** Vários certificados de banca de TCC num PDF só (2026-12-09, pedido
 * explícito do usuário — "os da banca de tcc poderia ter ficado junto em um
 * único pdf em vez de vários"). Ver /api/certificados/banca-tcc/lote. */
export async function baixarCertificadosBancaTCCLote(
  user: User,
  trabalhoIds: string[],
): Promise<{ ok: true } | { ok: false; erro: string }> {
  const idToken = await user.getIdToken();
  const res = await fetch(
    `/api/certificados/banca-tcc/lote?trabalhoIds=${encodeURIComponent(trabalhoIds.join(","))}`,
    { headers: { Authorization: `Bearer ${idToken}` } },
  );
  if (!res.ok) {
    const corpo = await res.json().catch(() => null);
    return { ok: false, erro: corpo?.erro ?? "Não foi possível gerar os certificados." };
  }
  const blob = await res.blob();
  const nomeArquivo =
    res.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] ?? "certificados-banca-tcc.pdf";
  dispararDownload(blob, nomeArquivo);
  return { ok: true };
}

/** Etiquetas das pastas (folha Carta, 20 por folha) — ver /api/trabalhos/etiquetas. */
export async function baixarEtiquetasPastas(
  user: User,
  eventoId: string,
): Promise<{ ok: true } | { ok: false; erro: string }> {
  const idToken = await user.getIdToken();
  const res = await fetch(`/api/trabalhos/etiquetas?eventoId=${encodeURIComponent(eventoId)}`, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!res.ok) {
    const corpo = await res.json().catch(() => null);
    return { ok: false, erro: corpo?.erro ?? "Não foi possível gerar as etiquetas." };
  }
  const blob = await res.blob();
  const nomeArquivo =
    res.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] ?? "etiquetas-pastas.pdf";
  dispararDownload(blob, nomeArquivo);
  return { ok: true };
}
