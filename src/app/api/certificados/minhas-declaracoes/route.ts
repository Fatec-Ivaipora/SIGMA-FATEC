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
 * desses aceitos tiver certificadoLiberado. */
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
    const [comoAvaliador, comoModerador, comoOrganizador, comoOrientadorTCC] = await Promise.all([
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
      // nunca aparece aqui — só admin/organização emite esse.
      db.collection("trabalhos").where("orientadorUid", "==", uid).where("status", "==", "aceito").get(),
    ]);

    type Grupo = {
      eventoId: string;
      papel: "avaliador" | "moderador" | "organizador" | "orientador";
      liberado: boolean;
      // Só usado pelo papel "orientador" — a declaração ali é emitida por
      // trabalho (GET /api/certificados?papel=orientador&trabalhoId=... pra
      // TCC, ou GET /api/certificados/apresentacao-grupo?trabalhoId=... pra
      // MAC — ver eventoTipo abaixo), não por evento, mas o CONTEÚDO não
      // muda entre os trabalhos que a mesma pessoa orientou no mesmo evento
      // (só evento+nome) — qualquer um serve de representante; prioriza um
      // que já esteja liberado.
      trabalhoId?: string;
      // Só preenchido pro papel "orientador" (2026-12-09) — o front usa isso
      // pra escolher qual das 2 rotas acima chamar: "tcc" baixa a declaração
      // individual de orientador(a); qualquer outro tipo (MAC/simples) baixa
      // o certificado de apresentação em grupo, que é o que existe pra eles.
      eventoTipo?: string;
    };
    const grupos = new Map<string, Grupo>();
    const registrar = (
      eventoId: string,
      papel: Grupo["papel"],
      liberado: boolean,
      trabalhoId?: string,
    ) => {
      const chave = `${eventoId}_${papel}`;
      const atual = grupos.get(chave) ?? { eventoId, papel, liberado: false };
      if (trabalhoId && (!atual.trabalhoId || (liberado && !atual.liberado))) {
        atual.trabalhoId = trabalhoId;
      }
      atual.liberado = atual.liberado || liberado;
      grupos.set(chave, atual);
    };
    for (const d of comoAvaliador.docs) registrar(d.data().eventoId as string, "avaliador", d.data().certificadoLiberado === true);
    for (const d of comoModerador.docs) registrar(d.data().eventoId as string, "moderador", d.data().certificadoLiberado === true);
    for (const d of comoOrganizador.docs) registrar(d.data().eventoId as string, "organizador", d.data().certificadoLiberado === true);
    for (const d of comoOrientadorTCC.docs) registrar(d.data().eventoId as string, "orientador", d.data().certificadoLiberado === true, d.id);

    const eventoIds = [...new Set([...grupos.values()].map((g) => g.eventoId))];
    const eventos = eventoIds.length ? await db.getAll(...eventoIds.map((id) => db.doc(`eventos/${id}`))) : [];
    const nomeEvento = new Map(eventos.map((e) => [e.id, (e.data()?.nome as string | undefined) ?? e.id]));
    const tipoEvento = new Map(eventos.map((e) => [e.id, e.data()?.tipo as string | undefined]));

    return NextResponse.json({
      declaracoes: [...grupos.values()].map((g) => ({
        ...g,
        eventoNome: nomeEvento.get(g.eventoId) ?? g.eventoId,
        ...(g.papel === "orientador" ? { eventoTipo: tipoEvento.get(g.eventoId) } : {}),
      })),
    });
  } catch (e) {
    console.error("Erro ao listar declarações:", e);
    return NextResponse.json({ erro: "Erro interno ao listar as declarações." }, { status: 500 });
  }
}
