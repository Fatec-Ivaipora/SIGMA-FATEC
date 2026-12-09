import { NextResponse } from "next/server";
import { getAdminAuth, getAdminDb } from "@/lib/firebaseAdmin";

/** Declarações de avaliador/moderador da PRÓPRIA pessoa logada (2026-11-27,
 * pedido explícito do usuário — "precisa corrigir para os perfis que foram
 * moderadores e avaliadores conseguirem baixar", "sem mudar o que o Mateus
 * subiu hoje").
 *
 * Por que pelo servidor: desde f07030b, quem era só avaliador/moderador de
 * um evento encerrado volta pro cargo neutro "professor" (sem
 * papeisAvaliacao). As regras do Firestore só deixam ler trabalhos por
 * avaliadorUid/moderadorUid quem TEM esse papel, então a tela de
 * Certificações lida direto do client ficava vazia pra essas contas, mesmo
 * com a declaração liberada. Aqui o Admin SDK lê só os trabalhos em que o
 * próprio uid do token é avaliador/moderador — nunca de outra pessoa — e
 * devolve só o resumo (evento, papel, aceito, liberado), sem nenhum dado
 * dos trabalhos. O download em si continua em GET /api/certificados, que
 * já confere pelo uid (não pelo cargo).
 *
 * Mesma regra de agrupamento da tela: uma declaração por (evento, papel);
 * aparece com pelo menos 1 trabalho aceito; libera o download se algum
 * desses aceitos tiver certificadoLiberado. Orientador de MAC com mais de 1
 * trabalho (2026-12-09, achado real do usuário — "da Mariana só apareceu 1,
 * ela tinha uns 28 trabalhos") baixa todos JUNTOS num PDF só (ver
 * trabalhoIds abaixo e /api/certificados/apresentacao-grupo/lote) — cada
 * certificado imprime o título/nomes daquele trabalho específico, diferente
 * da declaração de orientador(a) do TCC (texto genérico, qualquer trabalho
 * serve de representante).
 *
 * Certificado de banca de TCC (2026-12-09, pedido explícito do usuário —
 * "não era pra o certificado aparecer ali [na tela de bancas], era pra
 * aparecer no menu certificados") — 1 entrada por TRABALHO (não por evento,
 * diferente dos outros papéis acima), pra quem é orientador(a) OU um dos 2
 * avaliadores daquela banca específica. Corrigindo um erro nosso: a query de
 * orientador de TCC (comoOrientadorTudo abaixo) tinha `.where("status",
 * "==", "aceito")`, só que um trabalho de TCC NUNCA chega em "aceito" (fica
 * em "tcc_banca_agendada" pra sempre — a aprovação é por ALUNO, em
 * avaliacoesBanca[].statusFinal, não no status do trabalho) — então a
 * declaração de orientador(a) de TCC nunca aparecia pra ninguém. Esse filtro
 * só faz sentido pra MAC (onde "aceito" existe de verdade), então virou uma
 * checagem em memória, só pro ramo que não é TCC. */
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
    const [comoAvaliador, comoModerador, comoOrganizador, comoOrientadorTudo, comoAvaliadorBancaTCC] =
      await Promise.all([
        db.collection("trabalhos").where("avaliadorUid", "==", uid).where("status", "==", "aceito").get(),
        db.collection("trabalhos").where("moderadorUid", "==", uid).where("status", "==", "aceito").get(),
        // Organizador (2026-12-04, achado real do usuário — cadastrado como
        // organizador da comissão de um evento, mas sem essa tela mostrar
        // nenhuma declaração pra baixar) — liberado junto do botão "Liberar
        // certificados" de Trabalhos (ver organizadoresPendentesDeLiberacao em
        // trabalhos/page.tsx), não depende de nenhum trabalho/presença.
        db.collection("organizadoresEvento").where("uid", "==", uid).get(),
        // Orientador — TCC tem conta vinculada de verdade desde sempre
        // (orientadorUid, escolhido no OrientadorPicker — ver comentário em
        // src/lib/data/trabalhos.ts); desde 2026-12-09 a MAC também pode
        // vincular (vínculo automático por nome, sem travar quem não tem
        // conta ainda — ver src/lib/vincularOrientador.ts), pedido explícito
        // do usuário ("no perfil dos professores que foram orientadores na
        // mac tem que aparecer o certificado de apresentação"). Coorientador
        // continua sendo texto livre (nomesCoorientadores), sem uid, então
        // nunca aparece aqui — só admin/organização emite esse. SEM filtro de
        // status aqui (ver comentário acima) — filtra em memória, por tipo de
        // evento, logo abaixo.
        db.collection("trabalhos").where("orientadorUid", "==", uid).get(),
        // Avaliador de banca de TCC (2026-12-09) — certificado de banca é por
        // TRABALHO, não por evento (ver bloco dedicado mais abaixo).
        db.collection("trabalhos").where("bancaAvaliadoresUids", "array-contains", uid).get(),
      ]);

    // Tipo do evento decide como agrupar orientador (ver abaixo) — busca
    // ANTES de montar os grupos, não depois (2026-12-09, achado real do
    // usuário — "da Mariana só apareceu 1, ela tinha uns 28 trabalhos"). Os
    // outros papéis (avaliador/moderador/organizador) só precisam do nome.
    const eventoIdsBrutos = new Set<string>();
    for (const d of comoAvaliador.docs) eventoIdsBrutos.add(d.data().eventoId as string);
    for (const d of comoModerador.docs) eventoIdsBrutos.add(d.data().eventoId as string);
    for (const d of comoOrganizador.docs) eventoIdsBrutos.add(d.data().eventoId as string);
    for (const d of comoOrientadorTudo.docs) eventoIdsBrutos.add(d.data().eventoId as string);
    for (const d of comoAvaliadorBancaTCC.docs) eventoIdsBrutos.add(d.data().eventoId as string);
    const eventoIds = [...eventoIdsBrutos];
    const eventos = eventoIds.length ? await db.getAll(...eventoIds.map((id) => db.doc(`eventos/${id}`))) : [];
    const eventoPorId = new Map(eventos.map((e) => [e.id, e.data()]));
    const nomeDoEvento = (eventoId: string) => (eventoPorId.get(eventoId)?.nome as string | undefined) ?? eventoId;

    type Grupo = {
      eventoId: string;
      eventoNome: string;
      papel: "avaliador" | "moderador" | "organizador" | "orientador" | "banca_tcc";
      liberado: boolean;
      trabalhoId?: string;
      // Só preenchido pro papel "orientador" (2026-12-09) — o front usa isso
      // pra escolher qual rota chamar: "tcc" baixa a declaração individual
      // de orientador(a) (GET /api/certificados?papel=orientador); qualquer
      // outro tipo (MAC/simples) baixa o(s) certificado(s) de apresentação
      // em grupo — 1 só (GET /api/certificados/apresentacao-grupo) ou vários
      // juntos num PDF (GET /api/certificados/apresentacao-grupo/lote, ver
      // trabalhoIds abaixo), dependendo de quantos a pessoa orientou.
      eventoTipo?: string;
      // Só preenchido pro orientador de MAC (2026-12-09) — TODOS os
      // trabalhos que essa pessoa orientou nesse evento, não só 1
      // representante (diferente do TCC): o certificado de apresentação
      // imprime o título/nomes de cada trabalho, então o front precisa de
      // todos pra baixar juntos em /lote quando tiver mais de 1.
      trabalhoIds?: string[];
      // Só preenchido pro papel "banca_tcc" (2026-12-09) — rótulo da linha
      // (título do trabalho), já que esse papel é 1 linha por trabalho, não
      // por evento (eventoNome sozinho não diferenciaria 2 trabalhos do
      // mesmo evento).
      rotulo?: string;
    };
    const grupos = new Map<string, Grupo>();
    const registrarPorEvento = (
      eventoId: string,
      papel: "avaliador" | "moderador" | "organizador",
      liberado: boolean,
    ) => {
      const chave = `${eventoId}_${papel}`;
      const atual = grupos.get(chave) ?? { eventoId, eventoNome: nomeDoEvento(eventoId), papel, liberado: false };
      atual.liberado = atual.liberado || liberado;
      grupos.set(chave, atual);
    };
    for (const d of comoAvaliador.docs) registrarPorEvento(d.data().eventoId as string, "avaliador", d.data().certificadoLiberado === true);
    for (const d of comoModerador.docs) registrarPorEvento(d.data().eventoId as string, "moderador", d.data().certificadoLiberado === true);
    for (const d of comoOrganizador.docs) registrarPorEvento(d.data().eventoId as string, "organizador", d.data().certificadoLiberado === true);

    for (const d of comoOrientadorTudo.docs) {
      const t = d.data();
      const eventoId = t.eventoId as string;
      const eventoTipo = eventoPorId.get(eventoId)?.tipo as string | undefined;
      if (eventoTipo !== "tcc" && t.status !== "aceito") continue; // MAC: só aceito, igual sempre foi.
      if (eventoTipo === "tcc") {
        // TCC: declaração de orientador(a) REMOVIDA daqui (2026-12-09,
        // achado real da usuária — "na tela da maria tem uma coisa a mais
        // que não faz sentido"). Esse mesmo trabalho já entra no papel
        // "banca_tcc" logo abaixo (ver trabalhosBancaTCC), que é o
        // documento de verdade pra quem orientou TCC — essa declaração
        // genérica nunca tinha como liberar mesmo (checava
        // trabalho.certificadoLiberado/status, mas TCC usa
        // avaliacoesBanca[].certificadoLiberado POR ALUNO, nunca esses dois
        // campos) e ficava presa em "Aguardando liberação" pra sempre,
        // duplicando a linha de banca sem nenhuma vantagem.
        continue;
      }
      const liberado = t.certificadoLiberado === true;
      // MAC/simples: 1 declaração por evento, igual avaliador/moderador —
      // mas guarda TODOS os trabalhoIds (não só 1 representante), porque
      // cada um gera seu próprio certificado e o front baixa todos juntos
      // num PDF só (ver /api/certificados/apresentacao-grupo/lote).
      const chave = `${eventoId}_orientador`;
      const atual =
        grupos.get(chave) ??
        { eventoId, eventoNome: nomeDoEvento(eventoId), papel: "orientador" as const, liberado: false, eventoTipo, trabalhoIds: [] };
      atual.trabalhoIds!.push(d.id);
      atual.liberado = atual.liberado || liberado;
      grupos.set(chave, atual);
    }

    // Certificado de banca de TCC — 1 linha por EVENTO (não por trabalho,
    // 2026-12-09, pedido explícito do usuário — "os da banca de tcc poderia
    // ter ficado junto em um único pdf em vez de vários"), igual ao
    // orientador de MAC acima: guarda todos os trabalhoIds, o front baixa 1
    // só se só tiver 1, ou todos juntos num PDF via
    // /api/certificados/banca-tcc/lote se tiver mais de 1. Só entra trabalho
    // com banca completa (mesma exigência de GET /api/certificados/
    // banca-tcc — sem isso não tem o que imprimir nos "3 membros").
    // "Liberado" aqui segue o mesmo sinal que a tela de admin usa
    // (/declaracoes): algum aluno dessa banca já com certificadoLiberado —
    // mesmo a rota de download permitindo baixar antes disso pra quem não é
    // aluno, só mostra como pronto depois que a organização confirmou.
    const trabalhosBancaTCC = new Map<string, FirebaseFirestore.DocumentData & { id: string }>();
    for (const d of comoOrientadorTudo.docs) {
      const t = d.data();
      const eventoTipo = eventoPorId.get(t.eventoId as string)?.tipo as string | undefined;
      if (eventoTipo === "tcc") trabalhosBancaTCC.set(d.id, { id: d.id, ...t });
    }
    for (const d of comoAvaliadorBancaTCC.docs) {
      trabalhosBancaTCC.set(d.id, { id: d.id, ...d.data() });
    }
    const gruposBancaTCC = new Map<string, Grupo>();
    for (const t of trabalhosBancaTCC.values()) {
      const bancaAvaliadores = (t.bancaAvaliadores as { uid: string; nome: string }[] | undefined) ?? [];
      if (bancaAvaliadores.length < 2 || !t.nomeOrientador) continue;
      const avaliacoes = (t.avaliacoesBanca as { certificadoLiberado?: boolean }[] | undefined) ?? [];
      const liberado = avaliacoes.some((a) => a.certificadoLiberado === true);
      const autores = [t.alunoNome, ...((t.participantesNomes as string[] | undefined) ?? [])].filter(Boolean);
      const eventoId = t.eventoId as string;
      const chave = `banca_tcc_${eventoId}`;
      const atual =
        gruposBancaTCC.get(chave) ??
        {
          eventoId,
          eventoNome: nomeDoEvento(eventoId),
          papel: "banca_tcc" as const,
          liberado: false,
          trabalhoIds: [],
        };
      atual.trabalhoIds!.push(t.id as string);
      atual.liberado = atual.liberado || liberado;
      // Rótulo só faz sentido com 1 trabalho só (nome do(s) aluno(s) dele) —
      // com mais de 1, o front mostra o nome do evento (ver certificacoes/page.tsx).
      atual.rotulo = atual.trabalhoIds!.length === 1 ? autores.join(", ") : undefined;
      gruposBancaTCC.set(chave, atual);
    }
    for (const [chave, grupo] of gruposBancaTCC) grupos.set(chave, grupo);

    return NextResponse.json({ declaracoes: [...grupos.values()] });
  } catch (e) {
    console.error("Erro ao listar declarações:", e);
    return NextResponse.json({ erro: "Erro interno ao listar as declarações." }, { status: 500 });
  }
}
