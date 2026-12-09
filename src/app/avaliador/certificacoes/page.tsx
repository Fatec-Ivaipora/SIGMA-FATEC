"use client";

import { useEffect, useState } from "react";
import { Award, Clock, Download, Loader2 } from "lucide-react";
import { Sidebar } from "@/components/Sidebar";
import { navParaPerfil } from "@/lib/navAvaliacao";
import { useRequireAuth } from "@/lib/useRequireAuth";
import {
  baixarCertificado,
  baixarCertificadoApresentacaoGrupo,
  baixarCertificadosApresentacaoGrupoLote,
  baixarCertificadoBancaTCC,
  baixarCertificadosBancaTCCLote,
} from "@/lib/baixarCertificado";

// "organizador" (2026-12-04, achado real do usuário — cadastrado na comissão
// organizadora de um evento, "minha conta não tem o certificado de
// organização"): vem de organizadoresEvento, não de trabalhos, mas entra na
// mesma lista — ver GET /api/certificados/minhas-declaracoes.
// "orientador" (2026-12-04, achado real do usuário — "também tem que dar de
// orientador aqui na tela"): só o orientador PRINCIPAL de TCC tem conta
// vinculada (orientadorUid) — ver mesma rota. Único papel que baixa por
// trabalhoId em vez de eventoId (ver baixar() abaixo).
// "banca_tcc" (2026-12-09, pedido explícito do usuário — "não era pra o
// certificado aparecer ali [na tela de bancas], era pra aparecer no menu
// certificados"): certificado de banca de TCC (3 membros juntos num
// documento só), 1 linha por EVENTO — antes só dava pra baixar em
// /avaliador/banca. Com mais de 1 trabalho nesse papel+evento, baixa todos
// juntos num PDF só (2026-12-09, outro pedido explícito do usuário — "os da
// banca de tcc poderia ter ficado junto em um único pdf em vez de vários"),
// mesmo espírito do orientador de MAC logo abaixo.
type Papel = "avaliador" | "moderador" | "organizador" | "orientador" | "banca_tcc";

type Grupo = {
  eventoId: string;
  eventoNome: string;
  papel: Papel;
  algumLiberado: boolean;
  trabalhoId?: string;
  // Só vem preenchido pro papel "orientador" (2026-12-09) — usado em
  // baixar() pra escolher entre a declaração individual de orientador(a)
  // (TCC) e o certificado de apresentação em grupo (MAC/simples), já que a
  // MAC agora também pode vincular orientadorUid por nome (ver
  // src/lib/vincularOrientador.ts) e passou a aparecer aqui também.
  eventoTipo?: string;
  // Pro orientador de MAC (2026-12-09, achado real do usuário — "da Mariana
  // só apareceu 1, ela tinha uns 28 trabalhos") e pra banca de TCC
  // (2026-12-09, "os da banca de tcc poderia ter ficado junto em um único
  // pdf"): TODOS os trabalhos desse papel+evento — cada um gera sua própria
  // página, então com mais de 1 o download junta tudo num PDF só (ver
  // baixar() abaixo).
  trabalhoIds?: string[];
  // Só vem preenchido pro papel "banca_tcc" com EXATAMENTE 1 trabalho
  // (2026-12-09) — nome(s) do(s) aluno(s) dele, pra diferenciar das outras
  // linhas do mesmo evento. Com mais de 1 trabalho não dá pra resumir num
  // nome só, cai pro nome do evento (ver render abaixo).
  rotulo?: string;
};

export default function AvaliadorCertificacoesPage() {
  // "orientador" (2026-11-17, pedido explícito do usuário — ver comentário
  // em navAvaliacao.ts) — alcança a tela igual avaliador/moderador. Desde
  // 2026-12-04 ("também tem que dar de orientador aqui na tela") também
  // aparece aqui a declaração individual de orientador (ver
  // minhas-declaracoes/route.ts, que busca por orientadorUid). O certificado
  // de BANCA de TCC (3 membros juntos num documento só) morava em "Minhas
  // bancas" (/avaliador/banca) até 2026-12-09 — mudou pra cá a pedido
  // explícito do usuário ("não era pra o certificado aparecer ali, era pra
  // aparecer no menu certificados"), papel "banca_tcc" abaixo.
  //
  // "professor" (2026-11-27, pedido explícito do usuário — "precisa corrigir
  // para os perfis que foram moderadores e avaliadores conseguirem baixar").
  // Desde f07030b, quem era só avaliador/moderador de um evento encerrado
  // volta pro cargo neutro "professor" — e continua tendo direito à
  // declaração daquele evento. Por isso a lista vem do servidor
  // (GET /api/certificados/minhas-declaracoes, Admin SDK, só o próprio uid)
  // e não mais de useTrabalhos: as regras do Firestore negam ler trabalhos
  // por avaliadorUid/moderadorUid a quem não tem mais esse papel, e a tela
  // ficava vazia.
  const { user, perfil, carregando } = useRequireAuth(["avaliador", "moderador", "orientador", "professor"]);

  const [baixandoChave, setBaixandoChave] = useState<string | null>(null);
  const [erroChave, setErroChave] = useState<{ chave: string; msg: string } | null>(null);

  // Uma declaração por (evento, papel) — não por trabalho: a mesma pessoa
  // avalia/modera vários trabalhos do mesmo evento, mas recebe uma só
  // declaração (2026-08-28). "Aguardando liberação" aparece assim que tem
  // pelo menos 1 trabalho aceito, mesmo antes da organização liberar —
  // mesma regra, agora calculada no servidor.
  const [grupos, setGrupos] = useState<Grupo[]>([]);
  const [carregandoLista, setCarregandoLista] = useState(true);
  const [erroLista, setErroLista] = useState<string | null>(null);
  useEffect(() => {
    if (!user) return;
    let cancelado = false;
    (async () => {
      try {
        const idToken = await user.getIdToken();
        const res = await fetch("/api/certificados/minhas-declaracoes", {
          headers: { Authorization: `Bearer ${idToken}` },
        });
        const corpo = await res.json().catch(() => ({}));
        if (cancelado) return;
        if (!res.ok) {
          setErroLista(corpo.erro ?? "Não foi possível carregar as declarações.");
          return;
        }
        setGrupos(
          (
            (corpo.declaracoes ?? []) as {
              eventoId: string;
              eventoNome: string;
              papel: Papel;
              liberado: boolean;
              trabalhoId?: string;
              eventoTipo?: string;
              trabalhoIds?: string[];
              rotulo?: string;
            }[]
          ).map((d) => ({
            eventoId: d.eventoId,
            eventoNome: d.eventoNome,
            papel: d.papel,
            algumLiberado: d.liberado,
            trabalhoId: d.trabalhoId,
            eventoTipo: d.eventoTipo,
            trabalhoIds: d.trabalhoIds,
            rotulo: d.rotulo,
          })),
        );
      } catch {
        if (!cancelado) setErroLista("Não foi possível carregar as declarações.");
      } finally {
        if (!cancelado) setCarregandoLista(false);
      }
    })();
    return () => {
      cancelado = true;
    };
  }, [user]);

  async function baixar(g: Grupo) {
    if (!user) return;
    const chave = `${g.eventoId}_${g.papel}`;
    setErroChave(null);
    setBaixandoChave(chave);
    // Orientador baixa por trabalho(s), não por eventoId — é a única exceção
    // (ver comentário no tipo Papel acima e em minhas-declaracoes/route.ts).
    // TCC baixa a declaração individual de orientador(a) (texto genérico, 1
    // trabalho representa todos). MAC/simples baixa o certificado de
    // apresentação: 1 só se só orientou 1 trabalho nesse evento, ou todos
    // juntos num PDF só se orientou mais de 1 (2026-12-09, achado real do
    // usuário — "a Mariana foi orientadora de 28, baixa um só pdf"). Banca de
    // TCC (2026-12-09) segue o mesmo espírito: 1 só se só tiver 1 trabalho
    // nesse evento, todos juntos num PDF só se tiver mais de 1 ("os da banca
    // de tcc poderia ter ficado junto em um único pdf").
    const resultado =
      g.papel === "banca_tcc"
        ? !g.trabalhoIds?.length
          ? ({ ok: false, erro: "Não foi possível identificar o(s) trabalho(s)." } as const)
          : g.trabalhoIds.length === 1
            ? await baixarCertificadoBancaTCC(user, g.trabalhoIds[0])
            : await baixarCertificadosBancaTCCLote(user, g.trabalhoIds)
        : g.papel === "orientador"
          ? g.eventoTipo === "tcc"
            ? g.trabalhoId
              ? await baixarCertificado(user, { papel: "orientador", trabalhoId: g.trabalhoId })
              : ({ ok: false, erro: "Não foi possível identificar o trabalho." } as const)
            : !g.trabalhoIds?.length
              ? ({ ok: false, erro: "Não foi possível identificar o(s) trabalho(s)." } as const)
              : g.trabalhoIds.length === 1
                ? await baixarCertificadoApresentacaoGrupo(user, g.trabalhoIds[0])
                : await baixarCertificadosApresentacaoGrupoLote(user, g.trabalhoIds)
          : await baixarCertificado(user, { papel: g.papel, eventoId: g.eventoId });
    if (!resultado.ok) setErroChave({ chave, msg: resultado.erro });
    setBaixandoChave(null);
  }

  if (carregando || !perfil || !user) return null;

  return (
    <main className="flex flex-1 flex-col md:flex-row">
      <Sidebar
        navItems={navParaPerfil(perfil)}
        activeHref="/avaliador/certificacoes"
        userName={perfil.nome}
        userRoleLabel={perfil.papel === "professor" ? "Professor" : "Avaliador"}
        userInitials={(perfil.nome || "?").slice(0, 2).toUpperCase()}
        showAjuda
      />

      <div className="flex flex-1 flex-col overflow-x-hidden md:h-screen md:overflow-y-auto">
        <header className="border-b border-fatec-line bg-white px-6 py-5 md:px-10">
          <h1 className="text-xl font-bold tracking-[-0.01em] text-fatec-navy-900">
            Certificações
          </h1>
          <p className="text-sm text-fatec-muted">
            Declarações emitidas por sua participação como avaliador(a),
            moderador(a), orientador(a) ou organização — uma por evento (e,
            pra banca de TCC, uma por trabalho).
          </p>
        </header>

        <div className="flex-1 px-6 py-8 md:px-10">
          {carregandoLista ? (
            <div className="flex items-center justify-center gap-2 py-16 text-sm text-fatec-muted">
              <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.75} />
              Carregando declarações...
            </div>
          ) : erroLista ? (
            <p className="rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-700">{erroLista}</p>
          ) : grupos.length === 0 ? (
            <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-fatec-line bg-white px-6 py-16 text-center">
              <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-fatec-navy-50 text-fatec-navy-800">
                <Award className="h-6 w-6" strokeWidth={1.75} />
              </span>
              <p className="font-medium text-fatec-navy-900">
                Nenhuma declaração ainda
              </p>
              <p className="max-w-sm text-sm text-fatec-muted">
                Declarações aparecem aqui assim que um trabalho que você
                avaliou ou moderou tiver o resultado final aceito, ou quando
                você entrar na comissão organizadora de um evento — o
                download libera depois que a organização confirmar o evento.
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {grupos.map((g) => {
                const chave = `${g.eventoId}_${g.papel}`;
                return (
                  <div
                    key={chave}
                    className="flex flex-col gap-2 rounded-2xl border border-fatec-line bg-white p-5"
                  >
                    <div className="flex items-center gap-4">
                      <span className="flex h-11 w-11 flex-none items-center justify-center rounded-xl bg-fatec-orange-100 text-fatec-orange-600">
                        <Award className="h-5 w-5" strokeWidth={1.75} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium text-fatec-navy-900">
                          {/* Banca de TCC com 1 trabalho só mostra o(s)
                              aluno(s) em destaque (2026-12-09); com mais de 1
                              não dá pra resumir num nome só, cai pro nome do
                              evento, igual todo mundo. */}
                          {g.papel === "banca_tcc" && g.rotulo ? g.rotulo : g.eventoNome}
                        </p>
                        <p className="text-sm text-fatec-muted">
                          {g.papel === "avaliador"
                            ? "Avaliação"
                            : g.papel === "moderador"
                              ? "Apresentação"
                              : g.papel === "orientador"
                                ? "Orientação"
                                : g.papel === "banca_tcc"
                                  ? g.rotulo
                                    ? "Certificado de banca de TCC"
                                    : `Certificado de banca de TCC · ${g.eventoNome}`
                                  : "Organização"}
                          {/* Quantos trabalhos (2026-12-09) — pro orientador
                              de MAC ou banca de TCC com mais de 1: avisa que
                              o download vai juntar tudo num PDF só. */}
                          {g.trabalhoIds && g.trabalhoIds.length > 1
                            ? ` · ${g.trabalhoIds.length} trabalhos`
                            : ""}
                        </p>
                      </div>
                      {g.algumLiberado ? (
                        <button
                          type="button"
                          onClick={() => baixar(g)}
                          disabled={baixandoChave === chave}
                          className="flex flex-none items-center gap-1.5 rounded-xl bg-fatec-orange-500 px-4 py-2 text-sm font-semibold text-white shadow-md shadow-fatec-orange-500/25 transition-colors hover:bg-fatec-orange-600 disabled:cursor-not-allowed disabled:bg-fatec-navy-100 disabled:text-fatec-muted disabled:shadow-none"
                        >
                          {baixandoChave === chave ? (
                            <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.75} />
                          ) : (
                            <Download className="h-4 w-4" strokeWidth={1.75} />
                          )}
                          {g.papel === "banca_tcc" ? "Baixar certificado" : "Baixar declaração"}
                        </button>
                      ) : (
                        <span className="flex flex-none items-center gap-1.5 text-xs font-medium text-fatec-muted">
                          <Clock className="h-3.5 w-3.5" strokeWidth={1.75} />
                          Aguardando liberação
                        </span>
                      )}
                    </div>
                    {erroChave?.chave === chave && (
                      <p className="rounded-xl bg-rose-50 px-4 py-2.5 text-sm text-rose-700">
                        {erroChave.msg}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
