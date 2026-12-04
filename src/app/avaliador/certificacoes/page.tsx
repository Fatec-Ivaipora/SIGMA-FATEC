"use client";

import { useEffect, useState } from "react";
import { Award, Clock, Download, Loader2 } from "lucide-react";
import { Sidebar } from "@/components/Sidebar";
import { navParaPerfil } from "@/lib/navAvaliacao";
import { useRequireAuth } from "@/lib/useRequireAuth";
import { baixarCertificado } from "@/lib/baixarCertificado";

// "organizador" (2026-12-04, achado real do usuário — cadastrado na comissão
// organizadora de um evento, "minha conta não tem o certificado de
// organização"): vem de organizadoresEvento, não de trabalhos, mas entra na
// mesma lista — ver GET /api/certificados/minhas-declaracoes.
type Papel = "avaliador" | "moderador" | "organizador";

type Grupo = {
  eventoId: string;
  eventoNome: string;
  papel: Papel;
  algumLiberado: boolean;
};

export default function AvaliadorCertificacoesPage() {
  // "orientador" (2026-11-17, pedido explícito do usuário — ver comentário
  // em navAvaliacao.ts) — alcança a tela igual avaliador/moderador; sem
  // trabalho nenhum com avaliadorUid/moderadorUid (é o caso normal de um
  // orientador só de TCC), `grupos` abaixo fica vazio e a tela mostra o
  // mesmo estado vazio que já mostraria pra um avaliador sem certificado
  // nenhum ainda — certificado de banca de TCC é outra tela
  // ("Minhas bancas" em /avaliador/banca), não essa aqui.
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
          ((corpo.declaracoes ?? []) as { eventoId: string; eventoNome: string; papel: Papel; liberado: boolean }[]).map(
            (d) => ({ eventoId: d.eventoId, eventoNome: d.eventoNome, papel: d.papel, algumLiberado: d.liberado }),
          ),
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
    const resultado = await baixarCertificado(user, {
      papel: g.papel,
      eventoId: g.eventoId,
    });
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
            moderador(a) ou organização — uma por evento.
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
                          {g.eventoNome}
                        </p>
                        <p className="text-sm text-fatec-muted">
                          {g.papel === "avaliador"
                            ? "Avaliação"
                            : g.papel === "moderador"
                              ? "Apresentação"
                              : "Organização"}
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
                          Baixar declaração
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
