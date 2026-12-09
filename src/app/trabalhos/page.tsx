"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Search,
  ChevronDown,
  ChevronUp,
  ArrowUpDown,
  Send,
  Minus,
  Plus,
  Check,
  X,
  Award,
  ListChecks,
  Scale,
  GraduationCap,
  Users,
  Printer,
  Loader2,
  Megaphone,
  File,
} from "lucide-react";
import { serverTimestamp, writeBatch, doc, updateDoc, deleteField } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { Sidebar } from "@/components/Sidebar";
import { Modal } from "@/components/Modal";
import { StatusBadge } from "@/components/StatusBadge";
import { DetalheTrabalhoModal } from "@/components/DetalheTrabalhoModal";
import { AvisoConflitos } from "@/components/AvisoConflitos";
import { planejarDistribuicao, conflitoDeInteresse } from "@/lib/conflitoInteresse";
import { useSessoesDoEvento } from "@/lib/data/sessoes";
import { SubmeterTrabalhoModal, type DadosSubmissao } from "@/components/SubmeterTrabalhoModal";
import { NAV_ADMIN } from "@/lib/navAdmin";
import { useRequireAuth } from "@/lib/useRequireAuth";
import { useEventos, type Evento } from "@/lib/data/eventos";
import {
  useTrabalhos,
  type TrabalhoStatus,
  type Trabalho,
  type NotasCriterios,
  atualizarTrabalho,
} from "@/lib/data/trabalhos";
import { useUsuarios, type UsuarioRegistro } from "@/lib/data/usuarios";
import { useInscritosDoEvento } from "@/lib/data/inscricoes";
import { useMonitoresDoEvento } from "@/lib/data/monitores";
import { useOrganizadoresDoEvento } from "@/lib/data/organizadores";
import {
  notificarAtribuicao,
  notificarStatusTrabalho,
  notificarConviteColega,
  notificarAlteracaoAdmin,
} from "@/lib/notificarEmail";
import { tituloExibicao } from "@/lib/tituloTrabalho";
import { baixarCertificadosImpressao, baixarPodioPorArea, baixarRelatorioNotasTcc } from "@/lib/baixarCertificado";
import { useAuth } from "@/lib/auth";
import { CRITERIOS_AVALIACAO, NOTAS_AVALIACAO } from "@/lib/criteriosAvaliacao";
import {
  enviarParaResultadoTCC,
  liberarCertificadosBancaTCC,
  NOTA_MINIMA_APROVACAO_TCC,
  type AvaliacaoBancaAluno,
} from "@/lib/data/bancas";
// Reaproveitado (2026-12-01, pedido explícito do usuário — "lançar manual
// pro professor caso aconteça alguma coisa") — mesmo formulário de critérios
// que o avaliador usa pra se autoavaliar; `uid`/`meuNome` já eram props
// livres lá, nunca travadas no usuário logado, então dá pra usar aqui pro
// admin lançar em nome de outra pessoa.
import { FormularioNotaBanca } from "@/app/avaliador/banca/page";
import { analisarEmpatesPorArea, STATUS_JA_AVALIADO } from "@/lib/analiseEmpate";
import { normalizarBusca, TextoComDestaque } from "@/lib/destaqueBusca";

type Etapa =
  | "submissao"
  | "avaliacao"
  | "revisao"
  | "resultado"
  | "apresentacao"
  | "resultado_final";

const ETAPAS: { key: Etapa; label: string }[] = [
  { key: "submissao", label: "Submissão" },
  { key: "avaliacao", label: "Avaliação" },
  { key: "revisao", label: "Revisão" },
  { key: "resultado", label: "Resultado" },
  { key: "apresentacao", label: "Desempate" },
  { key: "resultado_final", label: "Resultado Final" },
];

const STATUS_POR_ETAPA: Record<Etapa, TrabalhoStatus[]> = {
  submissao: ["submissao"],
  avaliacao: ["aguardando_avaliacao"],
  // "entregue_com_atraso" (2026-11-04) fica aqui também — aluno corrigiu um
  // "revisao" depois do prazo de avaliação encerrar; o avaliador ganha uma
  // exceção e ainda consegue avaliar esse trabalho específico (ver
  // firestore.rules), mas continua listado aqui pra registrar, no fim do
  // evento, quem respondeu atrasado versus quem nunca respondeu.
  // "revisao_realizada" (2026-11-05) também — trabalho legado que ganhou
  // nota tarde fica travado aqui pra sempre, nunca passa pra "Resultado"
  // (ver comentário em TrabalhoStatus).
  revisao: ["revisao", "entregue_com_atraso", "revisao_realizada"],
  resultado: ["avaliado"],
  // "apresentado" entrou em 2026-11-10 (pedido explícito do usuário —
  // "quero acompanhar os trabalhos que estão sendo avaliados... na minha
  // tela de admin vai aparecer em desempate a situação apresentado, a
  // presença e a nota que o moderador deu"). Fica só aqui — NÃO entra em
  // Resultado Final (duas abas com o mesmo trabalho não faz sentido no
  // fluxo manual: só vira "aceito"/"nao_aceito" quando o admin clica
  // "Enviar para resultado final", daí sim some daqui e aparece lá).
  apresentacao: ["aguardando_apresentacao", "apresentado"],
  resultado_final: ["aceito", "nao_aceito"],
};

// Etapas em que a organização seleciona trabalhos e distribui entre pessoas
// (avaliadores na Submissão, moderadores no Resultado) — mesma mecânica nos
// dois casos, só troca o papel-alvo (2026-08-26).
// "revisao" entrou em 2026-11-06 (pedido explícito do usuário — "a comissão
// está sendo pressionada a reavaliar esses trabalhos... criar uma forma de
// enviar aqueles que estão em revisão para pessoas específicas"): reaproveita
// a MESMA distribuição manual de avaliador, só que a partir da aba Revisão —
// ver trabalhosSelecionaveisRevisao (só os 46 legados aparecem com
// checkbox) e o campo extra em camposEnvio que limpa revisaoLegado.
const ETAPA_PARA_PAPEL_ALVO: Partial<Record<Etapa, "avaliador" | "moderador">> = {
  submissao: "avaliador",
  revisao: "avaliador",
  resultado: "moderador",
};

// Status que significam "já passou pela avaliação" — usado pro pódio por
// área considerar todo mundo que já tem nota, mesmo quem já saiu de
// "avaliado" (ver analiseResultadoPorArea). "revisao_realizada" (2026-11-05)
// FICA DE FORA de propósito, mesmo tendo notaAvaliador — pedido explícito do
// usuário: esses trabalhos legados apresentam normalmente, mas não
// concorrem a pódio/prêmio nem entram no cálculo de empate.
//
// "revisao" ENTRA (2026-11-06, pedido explícito do usuário) — desde que a
// nota já tenha sido travada ANTES de mandar pra revisão (fluxo corrigido
// em 2026-11-05: professor dá nota + pede ajuste de texto no mesmo passo).
// A nota é definitiva, então o trabalho já concorre a pódio/empate na hora,
// sem esperar o aluno corrigir o texto — "a revisão não deveria interferir
// no evento, é só pra facilitar na hora de levar os resumos aceitos pra
// revista depois". `analiseResultadoPorArea` abaixo já exige
// `typeof t.notaAvaliador === "number"`, então isso NUNCA pega os
// trabalhos legados sem nota (que continuam de fora até alguém os
// reavaliar — ver tela Revisão, "Enviar para reavaliação").
// Ouro/prata/bronze por posição no pódio (2026-11-09, pedido explícito do
// usuário — "melhore essa tag de premiado por cor dourado, prata e bronze
// e com 1º premiado/2º premiado/3º premiado"). Fallback (posição > 3, não
// deveria acontecer nunca) cai no laranja genérico de antes.
const CORES_POSICAO_PODIO: Record<number, string> = {
  1: "bg-yellow-100 text-yellow-800",
  2: "bg-slate-200 text-slate-700",
  3: "bg-orange-200 text-orange-900",
};

function formatarData(valor: unknown): string {
  if (!valor || typeof valor !== "object" || !("toDate" in valor)) return "—";
  return (valor as { toDate(): Date }).toDate().toLocaleDateString("pt-BR");
}

function formatarDataHora(valor: unknown): string {
  if (!valor || typeof valor !== "object" || !("toDate" in valor)) return "—";
  return (valor as { toDate(): Date }).toDate().toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

// Milissegundos do envio (cai pra última edição em trabalho sem enviadoEm) —
// ordena a tabela pelo último envio recebido (2026-10-28).
function momentoEnvio(t: Trabalho): number {
  const valor = (t.enviadoEm ?? t.atualizadoEm) as { toMillis?: () => number } | undefined;
  return typeof valor?.toMillis === "function" ? valor.toMillis() : 0;
}

/** Situação do pagamento de TODO o grupo nesse evento (2026-08-31,
 * ampliado 2026-11-09 — achado real do usuário: "tem alguns trabalhos
 * aparecendo como não pago, mas e se no grupo de 6 pessoas 5 pagaram e só
 * o autor principal não pagou?"). Antes só olhava o `alunoUid` (autor
 * principal) e rotulava "Não pago" mesmo quando o resto do grupo já tinha
 * pago — parecia que ninguém tinha pago, mas o certificado é liberado POR
 * PESSOA (ver /api/certificados — cada participante tem sua própria
 * inscrição), então colegas pagos recebem o certificado normalmente
 * mesmo com o autor principal inadimplente. Badge agora resume o grupo
 * (Pago/Não pago só quando é unânime, "X/Y pago" quando é misto) e o
 * hover mostra nome + status de cada um (verde quem já pagou). Evento sem
 * taxa não tem pagamento pra checar. A leitura funciona aqui (admin/
 * organização) mesmo sendo de outra pessoa — ver firestore.rules,
 * inscricoesEvento permite admin/organização lerem qualquer inscrição. */
function CelulaSituacaoPagamento({ trabalho, evento }: { trabalho: Trabalho; evento: Evento | undefined }) {
  const temTaxa = !!evento?.valorInscricao;
  const { inscritos, carregando } = useInscritosDoEvento(temTaxa ? trabalho.eventoId : undefined);

  if (!temTaxa) {
    return <span className="text-xs text-fatec-muted">Gratuito</span>;
  }
  if (carregando) {
    return <span className="text-xs text-fatec-muted">…</span>;
  }

  const porUid = new Map(inscritos.map((i) => [i.uid, i]));
  const membros = [
    { uid: trabalho.alunoUid, nome: trabalho.alunoNome },
    ...(trabalho.participantesUids ?? []).map((uid, i) => ({
      uid,
      nome: trabalho.participantesNomes?.[i] ?? uid,
    })),
  ].map((m) => ({ ...m, pago: porUid.get(m.uid)?.status === "pago" }));

  const qtdPagos = membros.filter((m) => m.pago).length;
  const todosPagaram = qtdPagos === membros.length;
  const ninguemPagou = qtdPagos === 0;
  const rotulo = todosPagaram ? "Pago" : ninguemPagou ? "Não pago" : `${qtdPagos}/${membros.length} pago`;

  return (
    <div className="group/pagamento relative inline-block">
      <span
        className={`inline-flex w-fit cursor-default items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${
          todosPagaram
            ? "bg-emerald-100 text-emerald-700"
            : ninguemPagou
              ? "bg-amber-100 text-amber-700"
              : "bg-fatec-sky-100 text-fatec-sky-700"
        }`}
      >
        {rotulo}
      </span>
      {membros.length > 1 && (
        <div className="invisible absolute left-0 top-full z-20 mt-1 w-max max-w-[220px] rounded-xl border border-fatec-line bg-white p-2.5 opacity-0 shadow-lg transition-opacity group-hover/pagamento:visible group-hover/pagamento:opacity-100">
          {membros.map((m) => (
            <p
              key={m.uid}
              className={`whitespace-nowrap text-xs ${m.pago ? "font-medium text-emerald-600" : "text-fatec-muted"}`}
            >
              {m.nome}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

function SecaoInscritos({
  titulo,
  icone,
  pessoas,
  mostrarPago,
}: {
  titulo: string;
  icone: React.ReactNode;
  pessoas: { uid: string; nome: string; email: string; status: string }[];
  mostrarPago: boolean;
}) {
  return (
    <div>
      <h3 className="flex items-center gap-1.5 text-sm font-semibold text-fatec-navy-900">
        {icone}
        {titulo}
        <span className="font-normal text-fatec-muted">({pessoas.length})</span>
      </h3>
      <div className="mt-2 flex flex-col divide-y divide-fatec-line overflow-hidden rounded-xl border border-fatec-line bg-white">
        {pessoas.map((p) => {
          const pago = p.status === "pago";
          return (
            <div key={p.uid} className="flex items-center gap-3 px-4 py-3">
              <span className="flex h-8 w-8 flex-none items-center justify-center rounded-full bg-fatec-navy-800 text-xs font-semibold text-white">
                {(p.nome || "?").slice(0, 2).toUpperCase()}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-fatec-navy-900">{p.nome}</p>
                <p className="truncate text-xs text-fatec-muted">{p.email}</p>
              </div>
              <span
                className={`flex-none rounded-full px-2.5 py-1 text-xs font-semibold ${
                  pago ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"
                }`}
              >
                {mostrarPago ? (pago ? "Pago" : "Não pago") : "Inscrito"}
              </span>
            </div>
          );
        })}
        {pessoas.length === 0 && (
          <p className="px-4 py-3 text-sm text-fatec-muted">Ninguém encontrado.</p>
        )}
      </div>
    </div>
  );
}

/** Evento "simples" (2026-09-22) não tem trabalho/avaliação — no lugar da
 * pipeline de ETAPAS, essa tela mostra só quem se inscreveu (mesmo
 * conteúdo de InscritosEventoModal.tsx, aqui em tela cheia em vez de modal).
 * "Liberar certificados" morava aqui, mudou pra aba Ensalamento (2026-09-30,
 * pedido explícito do usuário) — lá dá pra ver a presença de verdade antes
 * de decidir, que é o critério que mais importa (o pagamento mostrado
 * abaixo é só informativo, quem trava de verdade é /api/certificados). */
function InscritosSimplesView({ evento }: { evento: Evento }) {
  const { inscritos } = useInscritosDoEvento(evento.id);
  const [busca, setBusca] = useState("");
  // Filtro por pagamento (2026-10-05, pedido explícito do usuário) — só faz
  // sentido quando o evento cobra inscrição (mesmo critério de mostrarPago
  // abaixo); evento gratuito não tem "pago/não pago", só "inscrito".
  const [filtroPagamento, setFiltroPagamento] = useState<"todos" | "pago" | "nao_pago">("todos");

  const filtrados = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    return inscritos.filter((i) => {
      const bateBusca =
        !termo || i.nome.toLowerCase().includes(termo) || i.email.toLowerCase().includes(termo);
      const batePagamento =
        filtroPagamento === "todos" ||
        (filtroPagamento === "pago" ? i.status === "pago" : i.status !== "pago");
      return bateBusca && batePagamento;
    });
  }, [inscritos, busca, filtroPagamento]);

  const daFatec = filtrados.filter((i) => i.vinculoFatec !== false);
  const externos = filtrados.filter((i) => i.vinculoFatec === false);
  const pagos = inscritos.filter((i) => i.status === "pago").length;

  return (
    <div className="flex-1 px-6 py-8 md:px-10">
      <div className="flex flex-col gap-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="rounded-xl bg-fatec-navy-50 px-4 py-3 text-sm text-fatec-muted">
            <span className="font-semibold text-fatec-navy-900">{inscritos.length}</span>{" "}
            {inscritos.length === 1 ? "inscrito" : "inscritos"}
            {!!evento.valorInscricao && (
              <>
                {" — "}
                <span className="font-semibold text-emerald-700">{pagos} pagos</span>,{" "}
                <span className="font-semibold text-amber-700">
                  {inscritos.length - pagos} pendentes
                </span>
              </>
            )}
            .
          </div>

          <div className="relative sm:w-72">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-fatec-muted"
              strokeWidth={1.75}
            />
            <input
              type="text"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Buscar por nome ou e-mail"
              className="w-full rounded-xl border border-fatec-line bg-white py-2.5 pl-10 pr-4 text-sm text-fatec-ink placeholder:text-fatec-muted/70 outline-none transition-colors focus:border-fatec-sky-600"
            />
          </div>
        </div>

        {/* Filtro por pagamento (2026-10-05, pedido explícito do usuário) —
            só em evento pago, igual mostrarPago abaixo: gratuito não tem
            "pago/não pago" pra filtrar. */}
        {!!evento.valorInscricao && (
          <div className="flex flex-wrap gap-1 self-start rounded-xl bg-fatec-navy-50 p-1">
            {(
              [
                { label: "Todos", valor: "todos" },
                { label: "Pago", valor: "pago" },
                { label: "Não pago", valor: "nao_pago" },
              ] as const
            ).map((v) => (
              <button
                key={v.valor}
                type="button"
                onClick={() => setFiltroPagamento(v.valor)}
                className={`rounded-lg px-3.5 py-1.5 text-sm font-semibold transition-colors ${
                  filtroPagamento === v.valor
                    ? "bg-white text-fatec-navy-900 shadow-sm"
                    : "text-fatec-muted hover:text-fatec-navy-900"
                }`}
              >
                {v.label}
              </button>
            ))}
          </div>
        )}

        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <SecaoInscritos
            titulo="Alunos da Fatec"
            icone={<GraduationCap className="h-4 w-4" strokeWidth={1.75} />}
            pessoas={daFatec}
            mostrarPago={!!evento.valorInscricao}
          />
          <SecaoInscritos
            titulo="Externos"
            icone={<Users className="h-4 w-4" strokeWidth={1.75} />}
            pessoas={externos}
            mostrarPago={!!evento.valorInscricao}
          />
        </div>
      </div>
    </div>
  );
}

type EtapaTCC = "inscricao" | "avaliacao" | "resultado";

const ETAPAS_TCC: { key: EtapaTCC; label: string }[] = [
  { key: "inscricao", label: "Inscrição" },
  { key: "avaliacao", label: "Avaliação" },
  { key: "resultado", label: "Resultado" },
];

// 1 LINHA por ALUNO inscrito, não por trabalho (2026-11-27, pedido
// explícito do usuário — "hoje mostra só os 42 trabalhos, tem que mostrar
// os 48 inscritos": TCC em dupla passou a ser avaliado aluno por aluno
// (ver avaliacoesBanca em src/lib/data/trabalhos.ts), então a lista
// também precisa ter 1 linha por pessoa — um trabalho de dupla vira 2
// linhas (mesmo título/orientador/banca, nota e resultado próprios de
// cada um). Coautor com convite ainda pendente não vira linha (não
// confirmou participação).
type LinhaTCC = {
  trabalho: Trabalho;
  alunoUid: string;
  alunoNome: string;
  avaliacao?: AvaliacaoBancaAluno;
};

function linhasDoTrabalho(t: Trabalho): LinhaTCC[] {
  const pendentes = new Set(t.convitesPendentes ?? []);
  const participantesConfirmados = (t.participantesUids ?? [])
    .map((uid, i) => ({ uid, nome: t.participantesNomes?.[i] ?? uid }))
    .filter((p) => !pendentes.has(p.uid));
  return [{ uid: t.alunoUid, nome: t.alunoNome }, ...participantesConfirmados].map((a) => ({
    trabalho: t,
    alunoUid: a.uid,
    alunoNome: a.nome,
    avaliacao: t.avaliacoesBanca?.find((av) => av.alunoUid === a.uid),
  }));
}

// Etapa de CADA linha (2026-11-27) — "Inscrição"/"Avaliação" ainda seguem
// o status do TRABALHO (agendamento de banca é compartilhado pelos 2
// autores da dupla), mas "Resultado" passa a ser por ALUNO: como cada um
// pode ter as 3 notas e a decisão em momentos diferentes, os 2 autores do
// mesmo trabalho podem estar em etapas diferentes ao mesmo tempo.
function etapaDaLinha(linha: LinhaTCC): EtapaTCC {
  if (linha.trabalho.status === "tcc_inscrito") return "inscricao";
  if (linha.avaliacao?.statusFinal) return "resultado";
  return "avaliacao";
}

// Mesmo cálculo de src/app/avaliador/banca/page.tsx (2026-11-30, pedido
// explícito do usuário — "falta o horário da apresentação, tem a data mas
// não a hora") — duplicado aqui de propósito (um é client, outro também,
// mas em arquivos diferentes, sem um lugar compartilhado pra isso ainda).
function somarMinutos(horario: string, minutos: number): string {
  const [h, m] = horario.split(":").map(Number);
  const total = h * 60 + m + minutos;
  const hh = Math.floor(total / 60) % 24;
  const mm = total % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

function rotuloHorarioBanca(
  horarioIndex: number | undefined,
  horarioInicioBanca: string | undefined,
  duracaoBancaMinutos: number | undefined,
): string | null {
  if (horarioIndex == null) return null;
  if (horarioInicioBanca && duracaoBancaMinutos) {
    const ini = somarMinutos(horarioInicioBanca, horarioIndex * duracaoBancaMinutos);
    const fim = somarMinutos(horarioInicioBanca, (horarioIndex + 1) * duracaoBancaMinutos);
    return `${ini}–${fim}`;
  }
  return `Horário ${horarioIndex + 1}`;
}

/** Badge "X/3 notas lançadas" com tooltip no hover mostrando QUEM da banca
 * (orientador + 2 avaliadores) já lançou e quem ainda falta (2026-11-30,
 * pedido explícito do usuário — "preciso ver o nome de que avaliador
 * lançou ou não a nota"). Vermelho sempre que falta alguém — tanto o
 * número quanto o nome de quem falta no tooltip. */
function BadgeNotasBanca({
  trabalho,
  avaliacao,
  onClicarMembro,
  notaFinalParaExibir,
}: {
  trabalho: Trabalho;
  avaliacao?: AvaliacaoBancaAluno;
  // Clicável (2026-12-01, pedido explícito do usuário — "clico no nome e
  // aparece o modal de avaliação do professor, e eu passo o que ele fez no
  // papel pra ali") — lançar/corrigir manualmente em nome de quem não vai
  // lançar sozinho no sistema.
  onClicarMembro?: (membro: { uid: string; nome: string }) => void;
  // Modo "Resultado" (2026-12-02, pedido explícito do usuário — "não quero
  // o botão aprovar e reprovado, quero criar uma regra... se eu passar o
  // mouse em cima da nota eu consigo ver o nome do professor e a nota que
  // ele deu"): quando informado, troca o gatilho "X/3 notas lançadas" por
  // uma tag colorida Aprovado/Reprovado — mesmo tooltip de quem deu o quê.
  notaFinalParaExibir?: number;
}) {
  const roster = [
    ...(trabalho.orientadorUid
      ? [{ uid: trabalho.orientadorUid, nome: trabalho.nomeOrientador ?? "Orientador(a)" }]
      : []),
    ...(trabalho.bancaAvaliadores ?? []),
  ];
  const notaPorUid = new Map((avaliacao?.notas ?? []).map((n) => [n.uid, n.nota]));
  const total = roster.length || 3;
  const feitos = roster.filter((p) => notaPorUid.has(p.uid)).length;
  const completo = roster.length > 0 && feitos === total;

  // Clique para abrir, não mais hover com atraso pra fechar (2026-12-02,
  // pedido explícito do usuário — o delay de 1s pra dar tempo de clicar num
  // nome também deixava o balão "poluindo a tela" quando ele só passava o
  // mouse de leitura e seguia em frente). Referência: Radix UI/WAI-ARIA APG
  // tratam isso como dois padrões distintos — Tooltip (hover, conteúdo não
  // interativo, fecha sozinho) vs. Popover (clique, pode ter botões dentro,
  // só fecha com clique fora ou Esc). Como este balão tem nomes clicáveis
  // dentro, ele é um Popover, não um Tooltip — por isso dependia de uma
  // corrida contra o temporizador. Clique elimina a corrida de vez.
  const [aberto, setAberto] = useState(false);
  const containerRef = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    if (!aberto) return;
    function aoClicarFora(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setAberto(false);
      }
    }
    function aoTeclarEsc(e: KeyboardEvent) {
      if (e.key === "Escape") setAberto(false);
    }
    document.addEventListener("mousedown", aoClicarFora);
    document.addEventListener("keydown", aoTeclarEsc);
    return () => {
      document.removeEventListener("mousedown", aoClicarFora);
      document.removeEventListener("keydown", aoTeclarEsc);
    };
  }, [aberto]);

  return (
    <span className="relative inline-block" ref={containerRef}>
      <button
        type="button"
        onClick={() => setAberto((v) => !v)}
        disabled={roster.length === 0}
        aria-expanded={aberto}
        className="disabled:cursor-default"
      >
        {notaFinalParaExibir != null ? (
          <span
            className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
              notaFinalParaExibir >= NOTA_MINIMA_APROVACAO_TCC
                ? "bg-emerald-50 text-emerald-700"
                : "bg-rose-50 text-rose-700"
            }`}
          >
            {notaFinalParaExibir >= NOTA_MINIMA_APROVACAO_TCC ? "Aprovado" : "Reprovado"} (
            {notaFinalParaExibir.toFixed(1)})
          </span>
        ) : (
          <span
            className={`underline decoration-dotted underline-offset-2 ${completo ? "font-semibold text-emerald-600" : "font-semibold text-red-600"}`}
          >
            {feitos}/{total} notas lançadas
          </span>
        )}
      </button>
      {roster.length > 0 && aberto && (
        <span className="absolute bottom-full left-1/2 z-20 mb-1.5 flex w-56 -translate-x-1/2 flex-col gap-1 rounded-lg border border-fatec-line bg-white p-2.5 text-left shadow-lg">
          {roster.map((p) => {
            const nota = notaPorUid.get(p.uid);
            const conteudo = (
              <>
                <span className="truncate">{p.nome}</span>
                <span className="flex-none">{nota != null ? nota.toFixed(1) : "faltando"}</span>
              </>
            );
            const classeTexto = nota != null ? "text-fatec-navy-900" : "font-semibold text-red-600";
            return onClicarMembro ? (
              <button
                key={p.uid}
                type="button"
                onClick={() => {
                  onClicarMembro(p);
                  setAberto(false);
                }}
                title={`Lançar/corrigir nota em nome de ${p.nome}`}
                className={`flex items-center justify-between gap-2 rounded px-1 py-0.5 text-xs transition-colors hover:bg-fatec-navy-50 ${classeTexto}`}
              >
                {conteudo}
              </button>
            ) : (
              <span key={p.uid} className={`flex items-center justify-between gap-2 text-xs ${classeTexto}`}>
                {conteudo}
              </span>
            );
          })}
        </span>
      )}
    </span>
  );
}

/** Lançar/corrigir nota EM NOME de um membro da banca (2026-12-01, pedido
 * explícito do usuário — "precisamos criar um formo de lançar manual pro
 * professor caso aconteça alguma coisa... eu passo o que ele fez no papel
 * pra ali"). Reaproveita o MESMO formulário de critérios que o próprio
 * avaliador usa (FormularioNotaBanca, de @/app/avaliador/banca/page) — só
 * muda quem está "logado" do ponto de vista da nota (uid/nome do membro,
 * não do admin que está digitando). `firestore.rules` já permite isso
 * (souAdmin() não tem a restrição de affectedKeys que avaliador/orientador/
 * moderador têm, ver match /trabalhos/{id}), confirmado antes de construir
 * — não precisou de rota de servidor nova. */
function ModalLancarNotaManual({
  trabalho,
  alunoUid,
  alunoNome,
  membro,
  notasExistentes,
  onClose,
}: {
  trabalho: Trabalho;
  alunoUid: string;
  alunoNome: string;
  membro: { uid: string; nome: string };
  notasExistentes?: Record<string, number>;
  onClose: () => void;
}) {
  const [notas, setNotas] = useState<Record<string, number>>(notasExistentes ?? {});
  return (
    <Modal open onClose={onClose} title={`Lançar nota em nome de ${membro.nome}`}>
      <div className="flex flex-col gap-4">
        <div className="rounded-xl border border-fatec-line bg-fatec-navy-50/40 p-3">
          <p className="text-sm font-medium text-fatec-navy-900">{alunoNome}</p>
          <p className="text-xs text-fatec-muted">{tituloExibicao(trabalho.titulo)}</p>
        </div>
        <p className="text-xs text-fatec-muted">
          Só use isso se {membro.nome} preencheu a nota no papel e não vai lançar sozinho(a) no
          sistema — confira com cuidado antes de salvar, fica registrado como se tivesse sido
          lançada por ele(a).
        </p>
        <FormularioNotaBanca
          trabalho={trabalho}
          uid={membro.uid}
          meuNome={membro.nome}
          alunoUid={alunoUid}
          alunoNome={alunoNome}
          notas={notas}
          onNotasChange={setNotas}
          onEnviado={onClose}
        />
      </div>
    </Modal>
  );
}

/** Evento TCC (2026-11-16) — igual espírito de InscritosSimplesView acima
 * (early return no lugar da pipeline de MAC), mas com 3 abas próprias em vez
 * de lista única, já que TCC tem etapas (ainda que bem mais simples que
 * MAC). Self-contido: recebe os trabalhos já filtrados pelo pai, e monta
 * `linhasDoTrabalho` (1 linha por aluno) antes de filtrar por etapa. */
function TrabalhosTCCView({
  evento,
  trabalhosDoEvento,
}: {
  evento: Evento;
  trabalhosDoEvento: Trabalho[];
}) {
  const [etapa, setEtapa] = usePersistido<EtapaTCC>("trabalhos_tcc_etapa", "inscricao");
  const [busca, setBusca] = usePersistido<string>("trabalhos_tcc_busca", "");
  // Filtro avaliado/não avaliado (2026-11-30, pedido explícito do usuário —
  // "facilitar" achar quem ainda falta avaliar) — só faz sentido na aba
  // Avaliação (Inscrição/Resultado não têm essa distinção). "Avaliado" =
  // já tem as 3 notas (mesmo critério de notasCompletas abaixo, usado pra
  // liberar o checkbox de "Enviar para resultado").
  const [filtroAvaliacao, setFiltroAvaliacao] = usePersistido<
    "todos" | "avaliados" | "nao_avaliados"
  >("trabalhos_tcc_filtroAvaliacao", "todos");
  // Filtro aprovado/reprovado (2026-12-02, pedido explícito do usuário) — só
  // faz sentido na aba Resultado, já que é onde a tag Aprovado/Reprovado
  // aparece (regra automática pela média, ver NOTA_MINIMA_APROVACAO_TCC).
  const [filtroResultado, setFiltroResultado] = usePersistido<
    "todos" | "aprovados" | "reprovados"
  >("trabalhos_tcc_filtroResultado", "todos");
  // Liberar certificado EM LOTE (2026-12-02, pedido explícito do usuário —
  // "o botão liberar certificado tem que ficar em cima dessa seção, a
  // mesma linha da barra de busca... liberar certificado 34") — 1 botão só
  // no topo da aba Resultado, cobrindo todo mundo aprovado (nunca
  // reprovado) que ainda não foi liberado, dentro do que está visível
  // (respeita a busca, igual "Enviar para resultado" acima).
  const [liberandoCertificados, setLiberandoCertificados] = useState(false);
  async function handleLiberarCertificados() {
    if (candidatosLiberarCertificado.length === 0) return;
    setLiberandoCertificados(true);
    try {
      await liberarCertificadosBancaTCC(candidatosLiberarCertificado);
    } finally {
      setLiberandoCertificados(false);
    }
  }

  // Relatório de notas finais, dividido por curso (2026-12-09, pedido
  // explícito do usuário — "no resultado precisamos de um botão gerar
  // relatório de notas... dividido em enfermagem e biomedicina"; CSV
  // adicionado no mesmo dia, outro pedido explícito). Ver
  // /api/relatorios/notas-tcc.
  const { user } = useAuth();
  const [gerandoRelatorioNotas, setGerandoRelatorioNotas] = useState<"pdf" | "csv" | null>(null);
  const [erroRelatorioNotas, setErroRelatorioNotas] = useState<string | null>(null);
  async function handleGerarRelatorioNotas(formato: "pdf" | "csv") {
    if (!user) return;
    setErroRelatorioNotas(null);
    setGerandoRelatorioNotas(formato);
    const resultado = await baixarRelatorioNotasTcc(user, evento.id, formato);
    if (!resultado.ok) setErroRelatorioNotas(resultado.erro);
    setGerandoRelatorioNotas(null);
  }
  // Envio em lote pra Resultado (2026-11-24, pedido explícito do usuário —
  // "igual na MAC, seleciona os trabalhos e envia pra resultado só os que
  // estão com as 3 notas; quem falta nota fica banca agendada, não pode
  // ser enviado"). Chave composta "trabalhoId::alunoUid" (2026-11-27) —
  // agora o envio é por aluno, não por trabalho. Zera ao trocar de
  // etapa/evento (igual outros estados dessa tela).
  const [selecionadosTCC, setSelecionadosTCC] = useState<Set<string>>(new Set());
  const [enviandoResultado, setEnviandoResultado] = useState(false);
  // Lançar/corrigir nota em nome de alguém da banca (2026-12-01, pedido
  // explícito do usuário) — aberto ao clicar num nome dentro do tooltip de
  // BadgeNotasBanca.
  const [lancandoManual, setLancandoManual] = useState<{
    trabalho: Trabalho;
    alunoUid: string;
    alunoNome: string;
    membro: { uid: string; nome: string };
    notasExistentes?: Record<string, number>;
  } | null>(null);

  const todasAsLinhas = useMemo(
    () => trabalhosDoEvento.flatMap(linhasDoTrabalho),
    [trabalhosDoEvento],
  );

  async function handleEnviarParaResultado() {
    if (selecionadosTCC.size === 0) return;
    setEnviandoResultado(true);
    try {
      const selecoes = [...selecionadosTCC]
        .map((chave) => {
          const [trabalhoId, alunoUid] = chave.split("::");
          const trabalho = trabalhosDoEvento.find((t) => t.id === trabalhoId);
          return trabalho ? { trabalho, alunoUid } : null;
        })
        .filter((s): s is { trabalho: Trabalho; alunoUid: string } => !!s);
      await enviarParaResultadoTCC(selecoes);
      setSelecionadosTCC(new Set());
    } finally {
      setEnviandoResultado(false);
    }
  }

  const contagem = (e: EtapaTCC) => todasAsLinhas.filter((l) => etapaDaLinha(l) === e).length;

  // Contagem por filtro avaliado/não avaliado (2026-11-30, pedido explícito
  // do usuário) — sempre sobre a aba Avaliação inteira (ignora a busca por
  // texto, igual a contagem das abas acima já faz).
  const linhasDaAvaliacao = useMemo(
    () => todasAsLinhas.filter((l) => etapaDaLinha(l) === "avaliacao"),
    [todasAsLinhas],
  );
  const contagemAvaliados = linhasDaAvaliacao.filter((l) => (l.avaliacao?.notas.length ?? 0) === 3).length;
  const contagemFiltroAvaliacao = (f: "todos" | "avaliados" | "nao_avaliados") =>
    f === "todos"
      ? linhasDaAvaliacao.length
      : f === "avaliados"
        ? contagemAvaliados
        : linhasDaAvaliacao.length - contagemAvaliados;

  // Contagem por filtro aprovado/reprovado (2026-12-02, pedido explícito do
  // usuário), mesmo espírito do filtro avaliado/não avaliado acima — sempre
  // sobre a aba Resultado inteira, ignorando a busca por texto.
  const linhasDoResultado = useMemo(
    () => todasAsLinhas.filter((l) => etapaDaLinha(l) === "resultado"),
    [todasAsLinhas],
  );
  const contagemAprovados = linhasDoResultado.filter(
    (l) => l.avaliacao?.statusFinal === "tcc_aprovado",
  ).length;
  const contagemFiltroResultado = (f: "todos" | "aprovados" | "reprovados") =>
    f === "todos"
      ? linhasDoResultado.length
      : f === "aprovados"
        ? contagemAprovados
        : linhasDoResultado.length - contagemAprovados;

  const exibidos = useMemo(() => {
    // Busca ignorando acento (2026-12-02, pedido explícito do usuário —
    // orientador/avaliador "não acha" quando o termo digitado vem sem
    // acento e o nome guardado tem) e agora também por avaliador da banca
    // (antes só titulo/aluno/orientador) — vale pras duas etapas
    // (Avaliação e Resultado), já que a banca é a mesma nas duas.
    const termo = normalizarBusca(busca.trim());
    return todasAsLinhas
      .filter((l) => etapaDaLinha(l) === etapa)
      .filter((l) => {
        if (etapa !== "avaliacao" || filtroAvaliacao === "todos") return true;
        const avaliado = (l.avaliacao?.notas.length ?? 0) === 3;
        return filtroAvaliacao === "avaliados" ? avaliado : !avaliado;
      })
      .filter((l) => {
        if (etapa !== "resultado" || filtroResultado === "todos") return true;
        const aprovado = l.avaliacao?.statusFinal === "tcc_aprovado";
        return filtroResultado === "aprovados" ? aprovado : !aprovado;
      })
      .filter(
        (l) =>
          !termo ||
          normalizarBusca(l.trabalho.titulo).includes(termo) ||
          normalizarBusca(l.alunoNome).includes(termo) ||
          normalizarBusca(l.trabalho.nomeOrientador ?? "").includes(termo) ||
          (l.trabalho.bancaAvaliadores ?? []).some((a) =>
            normalizarBusca(a.nome ?? "").includes(termo),
          ),
      )
      .sort((a, b) => momentoEnvio(b.trabalho) - momentoEnvio(a.trabalho));
  }, [todasAsLinhas, etapa, busca, filtroAvaliacao, filtroResultado]);

  // Elegíveis pro botão "Liberar certificado" em lote (2026-12-02) — só
  // aprovado (nunca reprovado) e ainda não liberado, dentro do que está
  // exibido agora (etapa já vem filtrada por `exibidos`, busca também).
  // Sem useMemo de propósito (2026-12-02, achado real — o React Compiler
  // não conseguia preservar a memoização aqui, "Existing memoization could
  // not be preserved"); a lista já vem pequena (e `exibidos` em si já é
  // memoizado), recalcular isso a cada render é barato.
  const candidatosLiberarCertificado = exibidos
    .filter((l) => l.avaliacao?.statusFinal === "tcc_aprovado" && !l.avaliacao?.certificadoLiberado)
    .map((l) => ({ trabalho: l.trabalho, alunoUid: l.alunoUid }));

  // "Selecionar todos" (2026-11-30, pedido explícito do usuário — "pra eu
  // não ter que selecionar os 48 um a um") — só marca quem já tem as 3
  // notas (mesmo critério do checkbox de cada linha, que fica desabilitado
  // sem isso) e só entre os EXIBIDOS (respeita busca/filtro avaliado-não
  // avaliado da vez). Clicar de novo com tudo marcado desmarca tudo.
  const chavesElegiveisVisiveis = useMemo(
    () =>
      exibidos
        .filter((l) => (l.avaliacao?.notas.length ?? 0) === 3)
        .map((l) => `${l.trabalho.id}::${l.alunoUid}`),
    [exibidos],
  );
  const todosVisiveisSelecionados =
    chavesElegiveisVisiveis.length > 0 &&
    chavesElegiveisVisiveis.every((c) => selecionadosTCC.has(c));
  function alternarSelecionarTodos() {
    setSelecionadosTCC((prev) => {
      if (todosVisiveisSelecionados) {
        const novo = new Set(prev);
        for (const c of chavesElegiveisVisiveis) novo.delete(c);
        return novo;
      }
      return new Set([...prev, ...chavesElegiveisVisiveis]);
    });
  }

  return (
    <div className="flex-1 px-6 py-8 md:px-10">
      <div className="overflow-x-auto pb-1">
        <div className="flex w-fit overflow-hidden rounded-xl border border-fatec-line">
          {ETAPAS_TCC.map((e, i) => {
            const ativa = etapa === e.key;
            return (
              <button
                key={e.key}
                type="button"
                onClick={() => {
                  setEtapa(e.key);
                  setSelecionadosTCC(new Set());
                  setFiltroAvaliacao("todos");
                  setFiltroResultado("todos");
                }}
                style={{
                  clipPath:
                    i === ETAPAS_TCC.length - 1
                      ? "polygon(0 0, 100% 0, 100% 100%, 0 100%, 18px 50%)"
                      : "polygon(0 0, calc(100% - 18px) 0, 100% 50%, calc(100% - 18px) 100%, 0 100%, 18px 50%)",
                  marginLeft: i === 0 ? 0 : -18,
                }}
                className={`relative flex items-center gap-2 py-3 pl-6 pr-8 text-sm font-semibold transition-colors ${
                  ativa
                    ? "z-10 bg-fatec-orange-500 text-white"
                    : "bg-fatec-navy-50 text-fatec-navy-800 hover:bg-fatec-navy-100"
                }`}
              >
                {e.label}
                <span
                  className={`rounded-full px-2 py-0.5 text-xs font-bold ${
                    ativa ? "bg-white/20 text-white" : "bg-white text-fatec-navy-700"
                  }`}
                >
                  {contagem(e.key)}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        {etapa === "avaliacao" && chavesElegiveisVisiveis.length > 0 && (
          <label className="flex items-center gap-2 rounded-xl border border-fatec-line bg-white px-3 py-2.5 text-sm font-medium text-fatec-navy-900">
            <input
              type="checkbox"
              checked={todosVisiveisSelecionados}
              onChange={alternarSelecionarTodos}
              className="h-4 w-4 rounded border-fatec-line text-fatec-orange-500 focus:ring-fatec-orange-500"
            />
            Selecionar todos ({chavesElegiveisVisiveis.length})
          </label>
        )}
        <div className="flex items-center gap-2 rounded-xl border border-fatec-line bg-white px-4 py-2.5 sm:w-72">
          <Search className="h-4 w-4 flex-none text-fatec-muted" strokeWidth={1.75} />
          <input
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Buscar por título, aluno, orientador ou avaliador"
            className="min-w-0 flex-1 bg-transparent text-sm text-fatec-ink placeholder:text-fatec-muted/70 outline-none"
          />
        </div>
        {etapa === "avaliacao" && (
          <div className="flex gap-1 rounded-xl bg-fatec-navy-50 p-1">
            {(
              [
                { valor: "todos" as const, label: "Todos" },
                { valor: "nao_avaliados" as const, label: "Não avaliados" },
                { valor: "avaliados" as const, label: "Avaliados" },
              ]
            ).map((f) => (
              <button
                key={f.valor}
                type="button"
                onClick={() => setFiltroAvaliacao(f.valor)}
                className={`rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors ${
                  filtroAvaliacao === f.valor
                    ? "bg-white text-fatec-navy-900 shadow-sm"
                    : "text-fatec-muted hover:text-fatec-navy-900"
                }`}
              >
                {f.label} ({contagemFiltroAvaliacao(f.valor)})
              </button>
            ))}
          </div>
        )}
        {etapa === "resultado" && (
          <div className="flex gap-1 rounded-xl bg-fatec-navy-50 p-1">
            {(
              [
                { valor: "todos" as const, label: "Todos" },
                { valor: "aprovados" as const, label: "Aprovados" },
                { valor: "reprovados" as const, label: "Reprovados" },
              ]
            ).map((f) => (
              <button
                key={f.valor}
                type="button"
                onClick={() => setFiltroResultado(f.valor)}
                className={`rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors ${
                  filtroResultado === f.valor
                    ? "bg-white text-fatec-navy-900 shadow-sm"
                    : "text-fatec-muted hover:text-fatec-navy-900"
                }`}
              >
                {f.label} ({contagemFiltroResultado(f.valor)})
              </button>
            ))}
          </div>
        )}
        {etapa === "avaliacao" && (
          <button
            type="button"
            onClick={handleEnviarParaResultado}
            className="ml-auto inline-flex items-center gap-1.5 rounded-xl bg-fatec-orange-500 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-fatec-orange-600 disabled:cursor-not-allowed disabled:bg-fatec-navy-100 disabled:text-fatec-muted"
            disabled={selecionadosTCC.size === 0 || enviandoResultado}
          >
            {enviandoResultado ? "Enviando..." : "Enviar para resultado"}
            {selecionadosTCC.size > 0 && ` (${selecionadosTCC.size})`}
          </button>
        )}
        {etapa === "resultado" && (
          <div className={`flex items-center gap-2 ${candidatosLiberarCertificado.length > 0 ? "" : "ml-auto"}`}>
            <button
              type="button"
              onClick={() => handleGerarRelatorioNotas("pdf")}
              disabled={gerandoRelatorioNotas !== null}
              className="rounded-xl border border-fatec-line px-4 py-2.5 text-sm font-semibold text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50 disabled:cursor-not-allowed disabled:text-fatec-muted"
            >
              {gerandoRelatorioNotas === "pdf" ? "Gerando..." : "Gerar relatório de notas"}
            </button>
            <button
              type="button"
              onClick={() => handleGerarRelatorioNotas("csv")}
              disabled={gerandoRelatorioNotas !== null}
              title="Baixar a mesma lista em CSV (pra abrir no Excel)"
              className="rounded-xl border border-fatec-line px-4 py-2.5 text-sm font-semibold text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50 disabled:cursor-not-allowed disabled:text-fatec-muted"
            >
              {gerandoRelatorioNotas === "csv" ? "Gerando..." : "Baixar CSV"}
            </button>
          </div>
        )}
        {etapa === "resultado" && candidatosLiberarCertificado.length > 0 && (
          <button
            type="button"
            onClick={handleLiberarCertificados}
            disabled={liberandoCertificados}
            className="ml-auto rounded-xl bg-fatec-orange-500 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-fatec-orange-600 disabled:cursor-not-allowed disabled:bg-fatec-navy-100 disabled:text-fatec-muted"
          >
            {liberandoCertificados
              ? "Liberando..."
              : `Liberar certificado (${candidatosLiberarCertificado.length})`}
          </button>
        )}
      </div>
      {etapa === "resultado" && erroRelatorioNotas && (
        <p className="mt-2 rounded-xl bg-rose-50 px-4 py-2.5 text-sm text-rose-700">{erroRelatorioNotas}</p>
      )}

      {/* overflow-hidden tirado de propósito (2026-11-30, achado real — o
          tooltip de BadgeNotasBanca abre pra cima e ficava cortado pela
          borda arredondada da primeira linha); cantos continuam
          arredondados pelo rounded-xl mesmo sem o clip. */}
      <div className="mt-6 flex flex-col divide-y divide-fatec-line rounded-xl border border-fatec-line bg-white">
        {exibidos.map((linha) => {
          const { trabalho: t, alunoUid, alunoNome, avaliacao } = linha;
          const notasCompletas = (avaliacao?.notas.length ?? 0) === 3;
          const chaveSelecao = `${t.id}::${alunoUid}`;
          // "Avaliado" assim que as 3 notas completam (2026-11-30, pedido
          // explícito do usuário — "pra dar pra diferenciar quem já foi
          // avaliado e quem vai ser ainda"), mesmo antes de mandar pra
          // Resultado — trabalho.status em si nunca passa de
          // "tcc_banca_agendada" (ver avaliacoesBanca em
          // src/lib/data/trabalhos.ts), então sem isso ficava "Banca
          // agendada" até alguém clicar "Enviar para resultado" em lote.
          const statusExibido =
            avaliacao?.statusFinal ?? (notasCompletas ? "tcc_avaliado" : t.status);
          return (
          <div
            key={chaveSelecao}
            className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex min-w-0 items-start gap-3">
              {etapa === "avaliacao" && (
                <input
                  type="checkbox"
                  checked={selecionadosTCC.has(chaveSelecao)}
                  disabled={!notasCompletas}
                  onChange={(e) =>
                    setSelecionadosTCC((prev) => {
                      const novo = new Set(prev);
                      if (e.target.checked) novo.add(chaveSelecao);
                      else novo.delete(chaveSelecao);
                      return novo;
                    })
                  }
                  title={
                    notasCompletas
                      ? "Selecionar pra enviar pra Resultado"
                      : "Só pode enviar depois que as 3 notas forem lançadas"
                  }
                  className="mt-1 h-4 w-4 flex-none rounded border-fatec-line text-fatec-orange-500 focus:ring-fatec-orange-500 disabled:cursor-not-allowed disabled:opacity-40"
                />
              )}
              <div className="min-w-0">
              <p className="truncate text-sm font-medium text-fatec-navy-900">
                <TextoComDestaque texto={tituloExibicao(t.titulo)} termo={busca} />
              </p>
              <p className="truncate text-xs text-fatec-muted">
                <TextoComDestaque texto={alunoNome} termo={busca} /> · orientador(a):{" "}
                <TextoComDestaque texto={t.nomeOrientador ?? "—"} termo={busca} />
              </p>
              {etapa === "avaliacao" && (
                <p className="mt-0.5 text-xs text-fatec-muted">
                  {t.bancaData ? (
                    <>
                      Banca em {formatarData({ toDate: () => new Date(`${t.bancaData}T00:00:00`) })}
                      {(() => {
                        const horario = rotuloHorarioBanca(
                          t.bancaHorarioIndex,
                          evento.horarioInicioBanca,
                          evento.duracaoBancaMinutos,
                        );
                        return horario ? `, ${horario}` : "";
                      })()}
                      {t.bancaAvaliadores?.length ? (
                        <>
                          {" · "}
                          {t.bancaAvaliadores.map((a, i, arr) => (
                            <span key={a.uid}>
                              <TextoComDestaque texto={a.nome} termo={busca} />
                              {i < arr.length - 1 ? ", " : ""}
                            </span>
                          ))}
                        </>
                      ) : (
                        ""
                      )}
                      {" · "}
                      <BadgeNotasBanca
                        trabalho={t}
                        avaliacao={avaliacao}
                        onClicarMembro={(membro) =>
                          setLancandoManual({
                            trabalho: t,
                            alunoUid,
                            alunoNome,
                            membro,
                            notasExistentes: avaliacao?.notas.find((n) => n.uid === membro.uid)?.notas,
                          })
                        }
                      />
                    </>
                  ) : (
                    "Banca ainda não agendada"
                  )}
                </p>
              )}
              </div>
            </div>
            <div className="flex flex-none flex-wrap items-center gap-2">
              {/* Aprovado/Reprovado automático pela média, sem botão
                  (2026-12-02, pedido explícito do usuário — "não quero o
                  botão aprovar e reprovado, quero criar uma regra") — mesmo
                  componente/tooltip de "X/3 notas lançadas" na aba
                  Avaliação, só que em modo tag. */}
              {etapa === "resultado" && avaliacao?.notaFinal != null && (
                <BadgeNotasBanca
                  trabalho={t}
                  avaliacao={avaliacao}
                  notaFinalParaExibir={avaliacao.notaFinal}
                  onClicarMembro={(membro) =>
                    setLancandoManual({
                      trabalho: t,
                      alunoUid,
                      alunoNome,
                      membro,
                      notasExistentes: avaliacao?.notas.find((n) => n.uid === membro.uid)?.notas,
                    })
                  }
                />
              )}
              {/* Indicador só de leitura (2026-12-02) — a ação virou 1 botão
                  em lote no topo da aba ("Liberar certificado (N)"), não
                  mais por linha. */}
              {etapa === "resultado" &&
                avaliacao?.statusFinal === "tcc_aprovado" &&
                avaliacao.certificadoLiberado && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700">
                    <Check className="h-3.5 w-3.5" strokeWidth={2} />
                    Certificado liberado
                  </span>
                )}
              {etapa !== "resultado" && <StatusBadge status={statusExibido} />}
            </div>
          </div>
          );
        })}
        {exibidos.length === 0 && (
          <p className="px-4 py-6 text-center text-sm text-fatec-muted">
            Ninguém nessa etapa ainda.
          </p>
        )}
      </div>
      {evento.cursoRestrito && evento.cursoRestrito.length > 0 && (
        <p className="mt-4 text-xs text-fatec-muted">
          Evento restrito ao{evento.cursoRestrito.length > 1 ? "s cursos de" : " curso de"}{" "}
          {evento.cursoRestrito.join(", ")}.
        </p>
      )}
      {lancandoManual && (
        <ModalLancarNotaManual
          trabalho={lancandoManual.trabalho}
          alunoUid={lancandoManual.alunoUid}
          alunoNome={lancandoManual.alunoNome}
          membro={lancandoManual.membro}
          notasExistentes={lancandoManual.notasExistentes}
          onClose={() => setLancandoManual(null)}
        />
      )}
    </div>
  );
}

/** Persiste em localStorage, sobrevivendo a F5 (2026-11-30, pedido
 * explícito do usuário — "guardar no cache o trabalho que eu estou olhando,
 * porque todo F5 eu perco o que tava fazendo, tenho que pesquisar de novo").
 * SSR-safe (lazy initializer só lê localStorage se `window` já existe) —
 * essa página é "use client", mas o primeiro render ainda roda no
 * servidor. Falha de leitura/escrita (modo privado, cota cheia) nunca
 * trava a tela, só não persiste nesse caso. */
function usePersistido<T extends string>(chave: string, padrao: T): [T, (v: T) => void] {
  const [valor, setValor] = useState<T>(() => {
    if (typeof window === "undefined") return padrao;
    try {
      return (window.localStorage.getItem(chave) as T | null) ?? padrao;
    } catch {
      return padrao;
    }
  });
  useEffect(() => {
    try {
      window.localStorage.setItem(chave, valor);
    } catch {
      // Modo privado/cota cheia — segue sem persistir.
    }
  }, [chave, valor]);
  return [valor, setValor];
}

export default function TrabalhosAdminPage() {
  const { user, perfil, carregando } = useRequireAuth(["admin", "organizacao"]);
  const { eventos } = useEventos(perfil);
  const { trabalhos } = useTrabalhos(perfil, user?.uid);
  const { usuarios } = useUsuarios();

  const [etapa, setEtapaBruta] = usePersistido<Etapa>("trabalhos_etapa", "submissao");
  const [busca, setBusca] = usePersistido<string>("trabalhos_busca", "");
  const [eventoId, setEventoId] = usePersistido<string>("trabalhos_eventoId", "todos");
  const [areaFiltro, setAreaFiltro] = usePersistido<string>("trabalhos_areaFiltro", "Todas as áreas");
  // Só empatados (2026-09-08, pedido explícito) — nem todo trabalho avaliado
  // vai pra apresentação, só os que empataram em nota dentro da mesma área
  // temática (prêmio é "em cada categoria", item 6.6 do edital) — sem isso a
  // organização não tinha como saber quem precisa da apresentação pra
  // desempatar.
  const [soEmpatados, setSoEmpatados] = useState(false);
  // Filtro de presença/falta na apresentação (2026-11-11, pedido explícito
  // do usuário — "poermos filtrar quanto faltaram quantos vieram"). Só faz
  // sentido nas abas Desempate e Resultado Final (únicas que mostram a
  // coluna Apresentação) — ver o botão abaixo, renderizado só nessas duas.
  const [presencaFiltro, setPresencaFiltro] = useState<"todos" | "presente" | "falta">(
    "todos",
  );
  // Filtro por posição do pódio (2026-11-11, pedido explícito do usuário —
  // "preciso de um filtro em ações para filtro 1,2,3 porque os 3 2 e 1
  // fica se bagunçando"): com "Todas as áreas" selecionado, as posições de
  // áreas diferentes ficam intercaladas na tabela — esse filtro isola só
  // quem é 1º, só 2º ou só 3º, de qualquer área, pra não precisar catar
  // linha por linha. Só faz sentido em Resultado Final (única aba com a
  // coluna Ações mostrando a posição premiada).
  const [posicaoFiltro, setPosicaoFiltro] = useState<"todos" | 1 | 2 | 3>("todos");

  // Ordenação por nota (2026-09-11, pedido explícito) — clicar no cabeçalho
  // alterna maior→menor / menor→maior; null = ordem padrão (como veio do
  // Firestore). É UMA SÓ ordenação mesmo em Resultado Final, onde a tabela
  // mostra nota av e nota apr em colunas separadas (transparência de onde
  // veio o resultado — ver trabalhosExibidos) mas ambas ordenam pelo mesmo
  // critério: quem tem as duas notas ordena pela SOMA (é o placar real de
  // quem passou por desempate); quem só tem av ordena só por ela. Ordenar
  // cada coluna separadamente foi tentado e revertido (2026-09-11): dá
  // ranking capenga, ex. 25 av + 24 apr (total 49) aparecia atrás de 10 av +
  // 25 apr (total 35) se você olhasse só a coluna apr.
  // Padrão "maior nota primeiro" (2026-11-10, pedido explícito do usuário
  // — "sempre que eu mudo de área ou troco de resultado para resultado
  // final embaralha tudo... quero sempre ver a maior primeiro"). Antes
  // começava null (sem ordenar por nota, caía no "último envio primeiro")
  // e trocar de etapa resetava pra null de novo — ver setEtapa abaixo, não
  // reseta mais.
  const [direcaoOrdenacaoNota, setDirecaoOrdenacaoNota] = useState<"desc" | "asc" | null>("desc");
  const alternarOrdenacaoNota = () =>
    setDirecaoOrdenacaoNota((atual) => (atual === "desc" ? "asc" : "desc"));

  // Qual coluna a ordenação de nota segue, em Apresentação/Resultado Final
  // (2026-11-11, pedido explícito do usuário — "hoje se eu filtro por av
  // ele mostra do maior pro menor e vice versa, mas eu quero... filtrar o
  // des por nota tbm mas não da pra usar os 2 juntos"). Antes as duas
  // colunas ("Nota av"/"Nota des") chamavam o mesmo alternarOrdenacaoNota
  // e caíam na mesma soma — clicar numa não tinha efeito nenhum diferente
  // de clicar na outra. `null` = ainda não escolheu nenhuma, cai no padrão
  // "maior nota primeiro" de sempre (posição real do pódio em Resultado
  // Final, soma/av em Apresentação); "av"/"des" = ordena só por aquela
  // coluna sozinha, clicar na outra troca pra ela (nunca as duas juntas).
  const [colunaOrdenacaoNota, setColunaOrdenacaoNota] = useState<"av" | "des" | null>(null);
  const ordenarPorColuna = (coluna: "av" | "des") => {
    if (colunaOrdenacaoNota === coluna) {
      alternarOrdenacaoNota();
    } else {
      setColunaOrdenacaoNota(coluna);
      setDirecaoOrdenacaoNota("desc");
    }
  };

  // Ver detalhes / editar um trabalho (2026-09-11) — clicar no título da
  // tabela abre o resumo completo; "Editar" (só admin) troca pro mesmo
  // wizard de submissão em modo edição, pra corrigir casos excepcionais
  // (prazo perdido, orientador errado, colega esquecido etc — admin já tem
  // update liberado em firestore.rules, sem trava de prazo).
  const [trabalhoDetalhe, setTrabalhoDetalhe] = useState<Trabalho | null>(null);
  // Nota da comissão organizadora pros trabalhos da aba Revisão (2026-11-06,
  // pedido explícito do usuário — só admin/organização acessam essa tela,
  // então o botão "Dar nota" já fica restrito a quem já tem acesso aqui).
  const [notaComissao, setNotaComissao] = useState<Trabalho | null>(null);
  const [notasComissao, setNotasComissao] = useState<Record<string, number>>({});
  const [salvandoNotaComissao, setSalvandoNotaComissao] = useState(false);
  const [trabalhoEditando, setTrabalhoEditando] = useState<Trabalho | null>(null);

  // Mesma lógica de src/app/aluno/trabalhos/page.tsx#salvarEdicao (convite
  // pendente só pra colega novo, reenvia pra avaliação se estava em
  // "revisao") — admin corrigindo em casos excepcionais segue as mesmas
  // regras de consistência, só que sem a trava de prazo (essa já não existe
  // pro update dele em firestore.rules).
  async function salvarEdicaoAdmin(trabalho: Trabalho, dados: DadosSubmissao) {
    const uidsAntigos = new Set(trabalho.participantesUids ?? []);
    const novosConvites = dados.participantesUids.filter((uid) => !uidsAntigos.has(uid));
    const convitesPendentes = Array.from(
      new Set([
        ...(trabalho.convitesPendentes ?? []).filter((uid) =>
          dados.participantesUids.includes(uid),
        ),
        ...novosConvites,
      ]),
    );
    await atualizarTrabalho(trabalho.id, {
      ...dados,
      convitesPendentes,
      ...(trabalho.status === "revisao"
        ? { status: "aguardando_avaliacao" as const, comentarioRevisao: null }
        : {}),
      atualizadoEm: serverTimestamp(),
    });
    if (user) {
      novosConvites.forEach((colegaUid) => notificarConviteColega(user, trabalho.id, colegaUid));

      // Alerta de segurança (2026-09-11, pedido explícito): TODOS os
      // autores de antes e depois da edição ficam sabendo que um admin
      // mexeu no trabalho — inclusive quem acabou de ser removido agora
      // mesmo, pra não sumir sem explicação nenhuma.
      const destinatarios = Array.from(
        new Set([trabalho.alunoUid, ...uidsAntigos, ...dados.participantesUids]),
      );
      notificarAlteracaoAdmin(user, trabalho.id, destinatarios);
    }
    setTrabalhoEditando(null);
  }

  // Abre sempre em "Todos os eventos" (2026-10-16, pedido explícito do
  // usuário, mesmo achado de Relatórios) — a pré-seleção automática do
  // evento em destaque (2026-08-31) fazia a tela parecer travada no evento
  // de sempre; ficou pior ainda depois que encerrado passou a sumir do
  // dropdown (o destaque podia ser um evento JÁ ENCERRADO, tipo a Semana
  // de Medicina: o `<select>` mostrava "Todos os eventos" — primeira opção,
  // já que o valor selecionado de verdade não tinha mais option — mas o
  // conteúdo embaixo continuava sendo só daquele evento). A pessoa escolhe
  // o evento ela mesma.

  // Monitores do evento selecionado — "Emitir certificados" libera junto
  // com os trabalhos aceitos (2026-09-01). Só faz sentido com um evento
  // específico escolhido (não em "todos", que mistura vários eventos).
  const { monitores: monitoresDoEventoAtual } = useMonitoresDoEvento(
    eventoId !== "todos" ? eventoId : undefined,
  );
  // Organização do evento — mesmo espírito de monitor acima, mas sem
  // nenhum requisito pra receber (2026-12-04, pedido explícito do usuário —
  // "não quero um botão separado, quero que quando for clicado para
  // liberar certificado o da organização seja liberado junto porque eles
  // não dependem de nada para receber"): "Liberar certificados" já libera
  // todo mundo marcado como organização desse evento, sem checar nada além
  // de já não estar liberado.
  const { organizadores: organizadoresDoEventoAtual } = useOrganizadoresDoEvento(
    eventoId !== "todos" ? eventoId : undefined,
  );

  const [selecionados, setSelecionados] = useState<Set<string>>(new Set());
  const [modalEnviar, setModalEnviar] = useState(false);
  const [papelAlvoEnvio, setPapelAlvoEnvio] = useState<"avaliador" | "moderador">("avaliador");
  const [distribuicao, setDistribuicao] = useState<
    { uid: string; nome: string; quantidade: number }[]
  >([]);
  const [modoManual, setModoManual] = useState(false);
  const [menuLoteAberto, setMenuLoteAberto] = useState(false);
  const [menuResultadoAberto, setMenuResultadoAberto] = useState(false);

  // Seleção não sobrevive troca de etapa (2026-08-25 -> agora tem 2 etapas
  // selecionáveis, Submissão e Resultado, então isso passa a importar de
  // verdade).
  function setEtapa(nova: Etapa) {
    setEtapaBruta(nova);
    setSelecionados(new Set());
    setMenuResultadoAberto(false);
  }

  const todosLabel =
    perfil?.papel === "admin" ? "Todos os eventos" : "Todos os meus eventos";

  // Encerrado some do seletor (2026-10-16, pedido explícito do usuário) —
  // só enche espaço num fluxo que é sobre trabalho em andamento; eventoId só
  // muda por este dropdown (sem deep-link por URL nessa tela), então não
  // tem risco de ficar com um encerrado selecionado "invisível" na lista.
  // "Ver encerrados" (2026-10-21, pedido explícito do usuário) — só admin:
  // botão ao lado do seletor que devolve os encerrados pra lista (marcados
  // "(encerrado)"), pra consultar trabalho/certificado de evento que já
  // fechou. Desligado = comportamento acima, de sempre.
  const [mostrarEncerrados, setMostrarEncerrados] = useState(false);
  const podeVerEncerrados = perfil?.papel === "admin";
  const eventosSelecionaveis = useMemo(
    () => eventos.filter((e) => !e.encerrado || (podeVerEncerrados && mostrarEncerrados)),
    [eventos, podeVerEncerrados, mostrarEncerrados],
  );

  function alternarEncerrados() {
    // Esconder de novo com um encerrado selecionado volta pra "todos" —
    // senão ele ficaria selecionado sem aparecer no dropdown (mesmo
    // problema descrito no comentário de "Abre sempre em Todos" acima).
    if (mostrarEncerrados && eventos.find((e) => e.id === eventoId)?.encerrado) {
      setEventoId("todos");
      setAreaFiltro("Todas as áreas");
    }
    setMostrarEncerrados((v) => !v);
  }

  // Evento "simples" (2026-09-22) não tem trabalho/avaliação nenhuma — essa
  // tela vira só uma lista de inscritos + liberar certificado, ver o early
  // return logo depois do guard de carregando abaixo.
  const eventoSelecionado =
    eventoId !== "todos" ? eventos.find((e) => e.id === eventoId) : undefined;

  const areasParaFiltro = useMemo(() => {
    if (eventoId === "todos") {
      const set = new Set<string>();
      for (const e of eventos) (e.areasTematicas ?? []).forEach((a) => set.add(a));
      return Array.from(set).sort();
    }
    return eventos.find((e) => e.id === eventoId)?.areasTematicas ?? [];
  }, [eventos, eventoId]);

  // Análise de ranking por área temática — ver comentário completo (regra
  // de empate, bug corrigido em 2026-11-09, por que o pool é "qualquer
  // trabalho com nota" e não só status "avaliado") em
  // `analisarEmpatesPorArea`, src/lib/analiseEmpate.ts — extraído pra lá
  // em 2026-11-10 pra ser reaproveitado também em src/app/ensalamento/
  // page.tsx (tag de "tem empate" na grade).
  const analiseResultadoPorArea = useMemo(() => {
    const comNota = trabalhos.filter(
      (t) =>
        STATUS_JA_AVALIADO.includes(t.status) &&
        typeof t.notaAvaliador === "number" &&
        // Quem faltou na apresentação sai do cálculo do pódio inteiro
        // (2026-11-10, pedido explícito do usuário) — como se não
        // existisse pra fins de ranking, mesmo com nota boa na avaliação.
        // `premiado` desse trabalho já foi zerado na hora de marcar falta
        // (ver onMarcarPresenca), não depende de recálculo nenhum aqui.
        t.compareceuApresentacao !== false,
    );
    return analisarEmpatesPorArea(comNota);
  }, [trabalhos]);

  const idsEmpatados = useMemo(() => {
    const empatados = new Set<string>();
    for (const analise of analiseResultadoPorArea.values()) {
      analise.empatados.forEach((id) => empatados.add(id));
    }
    return empatados;
  }, [analiseResultadoPorArea]);

  // Quem já tem posição sem ambiguidade nenhuma (não está em `empatados`)
  // e o `premiado` que vai levar pro Resultado Final (2026-11-10, pedido
  // explícito do usuário — aba Desempate ganha "Enviar para resultado
  // final" em lote, mas só libera o checkbox quando o grupo INTEIRO já
  // está resolvido — "o checkbox fica desabilitado até o grupo inteiro
  // ter nota", confirmado com o usuário). Vem do mesmo
  // analiseResultadoPorArea de sempre, só reorganizado por id.
  const premiadoFinalPorId = useMemo(() => {
    const mapa = new Map<string, boolean>();
    for (const analise of analiseResultadoPorArea.values()) {
      analise.premiadosDiretos.forEach((id) => mapa.set(id, true));
      analise.aceitosDiretos.forEach((id) => mapa.set(id, false));
    }
    return mapa;
  }, [analiseResultadoPorArea]);

  // Posição exata (1º/2º/3º) de quem já ficou premiado, por área
  // (2026-11-09, pedido explícito do usuário — "vou lá no resultado final
  // tá premiado mas não sei a posição").
  //
  // CORRIGIDO (bug real, achado em 2026-11-10 — "Relatos de Experiências:
  // RPG com nota 22 aparecia como 1º Premiado, mas tem 2 trabalhos com
  // nota 25 ainda em empate — o RPG na verdade é 3º, não dá nem pra mudar
  // isso"): a versão anterior calculava a posição só entre quem JÁ tinha
  // `premiado === true`, ignorando quem ainda está pendurado em empate
  // (status "avaliado", sem premiado ainda) mas tem nota mais alta. Agora
  // reaproveita `analiseResultadoPorArea.posicoes` (src/lib/analiseEmpate.ts),
  // que já calcula a posição sobre o pool INTEIRO da área (empatados
  // incluídos) — o trabalho só não entra lá dentro quando não tem posição
  // sem ambiguidade nenhuma (aí fica sem badge de posição mesmo).
  const posicaoPremiado = useMemo(() => {
    const posicoes = new Map<string, number>();
    for (const analise of analiseResultadoPorArea.values()) {
      for (const [id, posicao] of Object.entries(analise.posicoes)) {
        posicoes.set(id, posicao);
      }
    }
    return posicoes;
  }, [analiseResultadoPorArea]);

  // Empate que persiste mesmo com a nota do moderador (2026-11-11, achado
  // real: "ano passado mesmo com o desempate teve caso de 10 trabalhos
  // terem nota máxima no desempate"). Painel dedicado — removido o
  // seletor de posição manual (travava sempre que o grupo empatado era
  // maior que as vagas reais abertas, ver INFO.md) e substituído por
  // edição direta da nota (reaproveita abrirEdicaoNotaDes/
  // salvarNotaDesManual, a mesma correção manual que já existe na tabela
  // principal) — a comissão ajusta a nota de cada um até os valores não
  // empatarem mais, e `analisarEmpatesPorArea` resolve a posição sozinho,
  // sem precisar de um campo `posicaoManual` separado. Mostra o POOL
  // INTEIRO da área (não só os empatados) — pedido explícito do usuário
  // (2026-11-11, "preciso que eles fiquem em empatados para eu poder
  // definir a nota e depois enviar") — se só mostrasse os empatados, cada
  // trabalho sumiria da tela assim que a nota dele parasse de empatar,
  // antes da comissão terminar de ajustar o grupo inteiro.
  type AreaComEmpatePersistente = {
    chave: string;
    eventoNome: string;
    areaTematica: string;
    pool: Trabalho[];
    idsEmpatadosDaArea: Set<string>;
  };
  const areasComEmpatePersistente = useMemo((): AreaComEmpatePersistente[] => {
    const resultado: AreaComEmpatePersistente[] = [];
    for (const [chave, analise] of analiseResultadoPorArea) {
      if (analise.empatados.length === 0) continue;
      const idsEmpatadosDaArea = new Set(analise.empatados);
      const pool = trabalhos.filter(
        (t) =>
          STATUS_JA_AVALIADO.includes(t.status) &&
          typeof t.notaAvaliador === "number" &&
          t.compareceuApresentacao !== false &&
          `${t.eventoId}::${t.areaTematica}` === chave,
      );
      if (eventoId !== "todos" && pool[0]?.eventoId !== eventoId) continue;
      const todosComNotaModerador = pool
        .filter((t) => idsEmpatadosDaArea.has(t.id))
        .every((t) => typeof t.notaModerador === "number");
      if (!todosComNotaModerador) continue;
      pool.sort((a, b) => {
        const diffAv = (b.notaAvaliador ?? 0) - (a.notaAvaliador ?? 0);
        if (diffAv !== 0) return diffAv;
        return (b.notaModerador ?? 0) - (a.notaModerador ?? 0);
      });
      const eventoNome = eventos.find((e) => e.id === pool[0]?.eventoId)?.nome ?? "";
      resultado.push({
        chave,
        eventoNome,
        areaTematica: pool[0]?.areaTematica ?? "",
        pool,
        idsEmpatadosDaArea,
      });
    }
    return resultado;
  }, [analiseResultadoPorArea, trabalhos, eventos, eventoId]);

  // Base sem o filtro de presença ainda — serve tanto pra contar quantos
  // vieram/faltaram (badge do filtro abaixo) quanto como ponto de partida
  // de trabalhosFiltrados, pra não duplicar a mesma lista de condições
  // duas vezes com risco de uma desalinhar da outra.
  const trabalhosAntesDaPresenca = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    return trabalhos.filter((t) => {
      const bateEtapa = STATUS_POR_ETAPA[etapa].includes(t.status);
      const bateEvento = eventoId === "todos" || t.eventoId === eventoId;
      const bateArea =
        areaFiltro === "Todas as áreas" || t.areaTematica === areaFiltro;
      const bateEmpate = !soEmpatados || idsEmpatados.has(t.id);
      const bateBusca =
        !termo ||
        t.titulo.toLowerCase().includes(termo) ||
        t.alunoNome?.toLowerCase().includes(termo);
      return bateEtapa && bateEvento && bateArea && bateEmpate && bateBusca;
    });
  }, [trabalhos, busca, eventoId, areaFiltro, etapa, soEmpatados, idsEmpatados]);

  const contagemPresenca = useMemo(() => {
    let presentes = 0;
    let faltas = 0;
    for (const t of trabalhosAntesDaPresenca) {
      if (t.compareceuApresentacao === true) presentes++;
      else if (t.compareceuApresentacao === false) faltas++;
    }
    return { presentes, faltas };
  }, [trabalhosAntesDaPresenca]);

  // Contagem pro filtro de posição (ver posicaoFiltro acima) — mesma base
  // de trabalhosAntesDaPresenca, sem considerar o filtro de presença (cada
  // filtro conta sobre o contexto geral, não um em cima do outro).
  const contagemPosicao = useMemo(() => {
    const contagem = { 1: 0, 2: 0, 3: 0 };
    for (const t of trabalhosAntesDaPresenca) {
      const posicao = posicaoPremiado.get(t.id);
      if (posicao === 1 || posicao === 2 || posicao === 3) contagem[posicao]++;
    }
    return contagem;
  }, [trabalhosAntesDaPresenca, posicaoPremiado]);

  const trabalhosFiltrados = useMemo(() => {
    let lista = trabalhosAntesDaPresenca;
    if (
      presencaFiltro !== "todos" &&
      (etapa === "apresentacao" || etapa === "resultado_final")
    ) {
      lista = lista.filter((t) =>
        presencaFiltro === "presente"
          ? t.compareceuApresentacao === true
          : t.compareceuApresentacao === false,
      );
    }
    if (posicaoFiltro !== "todos" && etapa === "resultado_final") {
      lista = lista.filter((t) => posicaoPremiado.get(t.id) === posicaoFiltro);
    }
    return lista;
  }, [trabalhosAntesDaPresenca, presencaFiltro, posicaoFiltro, etapa, posicaoPremiado]);

  // Lista exibida na tabela — igual a trabalhosFiltrados, só que reordenada
  // por nota quando o usuário clica no cabeçalho (ver direcaoOrdenacaoNota
  // acima). Mantida separada de trabalhosFiltrados de propósito: a ordem "de
  // chegada" continua sendo usada pra dividir trabalhos entre
  // avaliadores/moderadores de forma estável, e não deve mudar só porque a
  // organização reordenou a tabela pra olhar as notas.
  const trabalhosExibidos = useMemo(() => {
    // Sem ordenação por nota: o último envio recebido primeiro (2026-10-28,
    // pedido explícito do usuário). Só a exibição — trabalhosFiltrados (usado
    // na divisão entre avaliadores) continua como está.
    if (!direcaoOrdenacaoNota) {
      return [...trabalhosFiltrados].sort((a, b) => momentoEnvio(b) - momentoEnvio(a));
    }
    // Coluna explícita (2026-11-11, pedido explícito do usuário — "quero...
    // filtrar o des por nota tbm mas não da pra usar os 2 juntos"): "av"
    // ordena só por notaAvaliador, "des" só por notaModerador — nunca os
    // dois juntos, escolher uma desativa a outra (ver colunaOrdenacaoNota
    // acima). Sem coluna escolhida ainda, cai no padrão de sempre: soma
    // (av+apr) quando existem as duas, só av quando o trabalho venceu sem
    // precisar de apresentação.
    const valorDe = (t: Trabalho) => {
      if (colunaOrdenacaoNota === "av") return t.notaAvaliador;
      if (colunaOrdenacaoNota === "des") return t.notaModerador;
      return etapa === "resultado_final"
        ? typeof t.notaModerador === "number"
          ? (t.notaAvaliador ?? 0) + t.notaModerador
          : t.notaAvaliador
        : t.notaAvaliador;
    };
    const sinal = direcaoOrdenacaoNota === "desc" ? -1 : 1;
    return [...trabalhosFiltrados].sort((a, b) => {
      // Resultado Final, sem coluna explícita (2026-11-11, bug real achado
      // pelo usuário — "a pontuação foi certa mas a ordem tá errada"):
      // comparar SOMA (av+apr, até 50) com AV sozinha (até 25) é comparar
      // escalas diferentes — um 1º lugar que venceu sem precisar de
      // apresentação (av=25 sozinha) aparecia listado DEPOIS de 2º/3º
      // lugares que só tiveram nota alta porque SOMARAM av+apr. A posição
      // (1º/2º/3º) já sai certa de `posicaoPremiado` (vem de
      // analisarEmpatesPorArea, a mesma fonte de sempre) — é só a ORDEM da
      // tabela que usava outro critério. Só entra aqui quando o usuário
      // não escolheu "Nota av"/"Nota des" explicitamente — essa escolha
      // sempre ordena pela coluna sozinha, mesmo que isso bagunce a ordem
      // do pódio (é exatamente pra comparar uma nota isolada da outra).
      if (etapa === "resultado_final" && colunaOrdenacaoNota === null) {
        const posA = posicaoPremiado.get(a.id);
        const posB = posicaoPremiado.get(b.id);
        if (posA !== undefined && posB !== undefined) {
          return sinal * (posA - posB) * -1;
        }
        if (posA !== undefined) return -1;
        if (posB !== undefined) return 1;
      }
      const va = valorDe(a);
      const vb = valorDe(b);
      const na = typeof va === "number";
      const nb = typeof vb === "number";
      // Quem não tem nota nenhuma fica sempre por último, nas duas direções.
      if (na && nb) return sinal * (va - vb);
      if (na) return -1;
      if (nb) return 1;
      return 0;
    });
  }, [trabalhosFiltrados, direcaoOrdenacaoNota, colunaOrdenacaoNota, etapa, posicaoPremiado]);

  // Orientador pode ser alocado como avaliador de um evento (2026-08-25,
  // RF-46). Também entra quem tem "avaliador" em papeisAvaliacao mesmo com
  // outro papel primário (2026-10-16, achado real cadastrando os
  // avaliadores da X MAC: organização que também avalia ficava invisível
  // aqui, só o moderador já tinha essa checagem — mesmo padrão agora).
  const avaliadoresDisponiveis = useMemo(
    () =>
      usuarios.filter(
        (u) =>
          u.papel === "avaliador" ||
          u.papel === "orientador" ||
          u.papeisAvaliacao?.includes("avaliador"),
      ),
    [usuarios],
  );

  // Moderadores (2026-08-26) — papel primário "moderador" ou combinado via
  // papeisAvaliacao (ex.: orientador que também modera apresentações).
  const moderadoresDisponiveis = useMemo(
    () => usuarios.filter((u) => u.papel === "moderador" || u.papeisAvaliacao?.includes("moderador")),
    [usuarios],
  );

  const pessoasDisponiveis: UsuarioRegistro[] =
    papelAlvoEnvio === "avaliador" ? avaliadoresDisponiveis : moderadoresDisponiveis;

  // Trabalhos selecionados na etapa Submissão — usada tanto pra descobrir
  // se compartilham evento/área quanto pra fatiar a divisão entre
  // avaliadores. Deriva de `trabalhos` (lista inteira), não de
  // `trabalhosFiltrados` (2026-10-28, corrigido — achado ao vivo: marcar
  // trabalhos em buscas diferentes, com o campo de busca ainda preenchido
  // na última, fazia a modal "Enviar para avaliação" só considerar o
  // trabalho ainda visível no filtro atual, mesmo com o contador "(N)" do
  // botão mostrando a seleção global certa). `selecionados` é zerado toda
  // troca de etapa (ver setEtapa), então já não precisa refiltrar por
  // etapa aqui — ids ali dentro sempre pertencem à etapa atual.
  const trabalhosSelecionadosObjs = useMemo(
    () => trabalhos.filter((t) => selecionados.has(t.id)),
    [trabalhos, selecionados],
  );

  const eventoComumSelecionado = useMemo(() => {
    if (trabalhosSelecionadosObjs.length === 0) return null;
    const primeiro = trabalhosSelecionadosObjs[0].eventoId;
    return trabalhosSelecionadosObjs.every((t) => t.eventoId === primeiro)
      ? primeiro
      : null;
  }, [trabalhosSelecionadosObjs]);

  const areaComumSelecionada = useMemo(() => {
    if (trabalhosSelecionadosObjs.length === 0) return null;
    const primeira = trabalhosSelecionadosObjs[0].areaTematica;
    return trabalhosSelecionadosObjs.every((t) => t.areaTematica === primeira)
      ? primeira
      : null;
  }, [trabalhosSelecionadosObjs]);

  // Pessoas (avaliador ou moderador, conforme papelAlvoEnvio) designadas pra
  // essa área nesse evento (ver areasTematicas em AtribuicaoEvento) — só
  // existe divisão automática quando isso não é vazio.
  const pessoasDaArea = useMemo(() => {
    if (!eventoComumSelecionado || !areaComumSelecionada) return [];
    return pessoasDisponiveis.filter((a) =>
      (a.atribuicoesEventos ?? []).some(
        (at) =>
          at.eventoId === eventoComumSelecionado &&
          (at.areasTematicas ?? []).includes(areaComumSelecionada),
      ),
    );
  }, [pessoasDisponiveis, eventoComumSelecionado, areaComumSelecionada]);

  // Fallback do modo manual: pessoas do evento em comum, se alguma; senão,
  // todo mundo cadastrado com esse papel (seleção mistura eventos, ou
  // ninguém foi designado ainda pro evento).
  const pessoasParaManual = useMemo(() => {
    if (!eventoComumSelecionado) return pessoasDisponiveis;
    const doEvento = pessoasDisponiveis.filter((a) =>
      (a.atribuicoesEventos ?? []).some((at) => at.eventoId === eventoComumSelecionado),
    );
    return doEvento.length > 0 ? doEvento : pessoasDisponiveis;
  }, [pessoasDisponiveis, eventoComumSelecionado]);

  function distribuicaoPadrao(
    lista: { uid: string; nome: string }[],
    total: number,
  ): { uid: string; nome: string; quantidade: number }[] {
    const base = Math.floor(total / lista.length);
    const resto = total % lista.length;
    return lista.map((a, i) => ({ ...a, quantidade: base + (i < resto ? 1 : 0) }));
  }

  // Reavaliação externa, sem login (2026-11-06, pedido explícito do usuário
  // — "muitos dos professores que se prontificaram a ajudar nessa segunda
  // revisão não são avaliadores e nem estão no SIGMA... uma tela de
  // avaliação externa que não precisa de login"). ⚠ EXCEÇÃO TEMPORÁRIA — ver
  // comentário em src/app/api/revisao-externa/convidar/route.ts, remover
  // depois que os legados da X MAC forem reavaliados. Envia TODOS os
  // selecionados pra UM e-mail só (admin repete a seleção+envio pra cada
  // pessoa, uns 4-5 trabalhos por vez).
  const [modalReavaliacaoExterna, setModalReavaliacaoExterna] = useState(false);
  const [emailExterno, setEmailExterno] = useState("");
  const [nomeExterno, setNomeExterno] = useState("");
  const [enviandoExterno, setEnviandoExterno] = useState(false);
  const [erroExterno, setErroExterno] = useState<string | null>(null);

  async function enviarReavaliacaoExterna() {
    if (!user || !eventoComumSelecionado) return;
    setEnviandoExterno(true);
    setErroExterno(null);
    try {
      const idToken = await user.getIdToken();
      const res = await fetch("/api/revisao-externa/convidar", {
        method: "POST",
        headers: { Authorization: `Bearer ${idToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          eventoId: eventoComumSelecionado,
          trabalhoIds: [...selecionados],
          email: emailExterno,
          nome: nomeExterno,
        }),
      });
      const dados = await res.json().catch(() => null);
      if (!res.ok) {
        setErroExterno(dados?.erro ?? "Não foi possível enviar o convite.");
        return;
      }
      setModalReavaliacaoExterna(false);
      setEmailExterno("");
      setNomeExterno("");
      setSelecionados(new Set());
    } finally {
      setEnviandoExterno(false);
    }
  }

  function abrirModalEnviar(papel: "avaliador" | "moderador") {
    setPapelAlvoEnvio(papel);
    // Recalcula na hora em vez de reaproveitar pessoasDaArea/pessoasParaManual
    // memoizados: setPapelAlvoEnvio só reflete no próximo render, então esses
    // memos ainda estariam com o alvo antigo neste exato ponto do código. A
    // modal em si (JSX abaixo) já usa os memoizados normalmente, porque aí
    // o estado já assentou.
    const disponiveis = papel === "avaliador" ? avaliadoresDisponiveis : moderadoresDisponiveis;
    const daArea = !eventoComumSelecionado || !areaComumSelecionada
      ? []
      : disponiveis.filter((a) =>
          (a.atribuicoesEventos ?? []).some(
            (at) =>
              at.eventoId === eventoComumSelecionado &&
              (at.areasTematicas ?? []).includes(areaComumSelecionada),
          ),
        );
    setModoManual(daArea.length === 0);
    setDistribuicao(
      daArea.length > 0
        ? distribuicaoPadrao(
            daArea.map((a) => ({ uid: a.uid, nome: a.nome })),
            selecionados.size,
          )
        : [],
    );
    setModalEnviar(true);
  }

  function ajustarQuantidade(uid: string, delta: number) {
    setDistribuicao((prev) =>
      prev.map((linha) =>
        linha.uid === uid
          ? { ...linha, quantidade: Math.max(0, linha.quantidade + delta) }
          : linha,
      ),
    );
  }

  // Modo manual (2026-10-28, pedido explícito do usuário — achado real: "não
  // conseguimos selecionar mais de um avaliador por vez sem área temática")
  // — marca/desmarca uma pessoa na divisão; some da lista some do
  // `distribuicao`, aparece já com 1 trabalho reservado (fácil de ajustar
  // pelos botões +/-, mesmo padrão da divisão automática).
  function alternarPessoaManual(pessoa: { uid: string; nome: string }) {
    setDistribuicao((prev) => {
      const jaMarcada = prev.some((p) => p.uid === pessoa.uid);
      if (jaMarcada) return prev.filter((p) => p.uid !== pessoa.uid);
      return [...prev, { ...pessoa, quantidade: 1 }];
    });
  }

  // "Selecionar todos" no modo manual (2026-10-28, pedido explícito do
  // usuário — achado real: marcar um por um fica complicado com 25
  // avaliadores). Marca todo mundo já dividindo os trabalhos igualmente
  // entre eles (mesmo cálculo de "Dividir igualmente entre os marcados"),
  // em vez de 1 trabalho reservado por pessoa — evita que a soma passe
  // longe do total e precise ajustar manualmente depois.
  const todosManualMarcados =
    pessoasParaManual.length > 0 &&
    pessoasParaManual.every((a) => distribuicao.some((d) => d.uid === a.uid));

  function alternarTodosManual() {
    setDistribuicao(
      todosManualMarcados
        ? []
        : distribuicaoPadrao(
            pessoasParaManual.map((a) => ({ uid: a.uid, nome: a.nome })),
            selecionados.size,
          ),
    );
  }

  const somaDistribuicao = distribuicao.reduce((acc, l) => acc + l.quantidade, 0);

  const contagem = (e: Etapa) =>
    trabalhos.filter((t) => STATUS_POR_ETAPA[e].includes(t.status)).length;

  // Botão/ação de liberar certificado é exclusivo do admin (pedido do
  // usuário, 2026-08-28) — organização vê a aba Resultado Final normalmente,
  // sem esse controle.
  const podeLiberarCertificados = etapa === "resultado_final" && perfil?.papel === "admin";

  // Certificados pra imprimir no papel timbrado (2026-11-04, pedido explícito
  // do usuário — "liberar pra secretaria gerar"): organização do evento também
  // gera, não só o admin. Precisa de um evento escolhido no filtro. A
  // secretaria imprime ANTES do evento: entram todos os trabalhos que já
  // foram pra avaliação. Com trabalhos marcados na tabela, imprime só esses.
  // Botão só na aba Avaliação (2026-11-11, pedido explícito do usuário —
  // restringiu de "todas as abas" pra essa só).
  const [gerandoImpressao, setGerandoImpressao] = useState(false);
  const [erroImpressao, setErroImpressao] = useState<string | null>(null);
  async function imprimirCertificados() {
    if (!user || eventoId === "todos") return;
    setErroImpressao(null);
    setGerandoImpressao(true);
    const r = await baixarCertificadosImpressao(user, eventoId, [...selecionados]);
    if (!r.ok) setErroImpressao(r.erro);
    setGerandoImpressao(false);
  }

  // Pódio por área temática, pra chamar no palco (2026-11-11, pedido
  // explícito do usuário — "no final do evento podermos imprimir e levar
  // lá na frente no palco e chamar os premiados de cada área"). Dentro de
  // "Funções em lote", só Resultado Final — reaproveita a mesma
  // analisarEmpatesPorArea de sempre (ver GET /api/trabalhos/podio), nunca
  // uma conta de posição própria.
  const [gerandoPodio, setGerandoPodio] = useState(false);
  const [erroPodio, setErroPodio] = useState<string | null>(null);
  async function gerarPodioPorArea() {
    if (!user || eventoId === "todos") return;
    setErroPodio(null);
    setGerandoPodio(true);
    const r = await baixarPodioPorArea(user, eventoId);
    if (!r.ok) setErroPodio(r.erro);
    setGerandoPodio(false);
  }

  // Mural público de certificados de apresentação/premiação (2026-11-13,
  // pedido explícito do usuário, decisão com o chefe da comissão: "ter um
  // lugar pra postar igual do edital... subimos todos lá e deixamos
  // exposto pra eles"). Em vez de gerar e subir centenas de arquivos na
  // mão, o PDF de cada trabalho é gerado na hora que alguém clica (ver
  // GET /api/certificados/grupo/apresentacao|premiacao) — sempre reflete
  // o estado atual (nota corrigida, posição recalculada etc.), sem
  // arquivo nenhum pra re-subir depois de qualquer ajuste. Esse botão só
  // ativa/desativa o mural (mesmo padrão de "Consulta pública" em
  // Ensalamento); link fica em /certificados/{eventoId}.
  const [modalCertificadosPublicos, setModalCertificadosPublicos] = useState(false);
  const [alternandoCertificadosPublicos, setAlternandoCertificadosPublicos] = useState(false);
  const [copiouLinkCertificados, setCopiouLinkCertificados] = useState(false);
  const urlCertificadosPublicos =
    typeof window !== "undefined" && eventoId !== "todos"
      ? `${window.location.origin}/certificados/${eventoId}`
      : "";
  async function alternarCertificadosPublicos(ativar: boolean) {
    if (eventoId === "todos") return;
    setAlternandoCertificadosPublicos(true);
    try {
      await updateDoc(doc(db, "eventos", eventoId), { certificadosGrupoPublicosAtivo: ativar });
    } finally {
      setAlternandoCertificadosPublicos(false);
    }
  }

  // "Liberar certificados" age sobre tudo que está aceito e ainda não foi
  // liberado, dentro dos filtros ativos — sem precisar selecionar nada.
  const trabalhosPendentesDeLiberacao = useMemo(
    () => trabalhosFiltrados.filter((t) => t.status === "aceito" && !t.certificadoLiberado),
    [trabalhosFiltrados],
  );

  const monitoresPendentesDeLiberacao = useMemo(
    () => monitoresDoEventoAtual.filter((m) => !m.certificadoLiberado),
    [monitoresDoEventoAtual],
  );

  const organizadoresPendentesDeLiberacao = useMemo(
    () => organizadoresDoEventoAtual.filter((o) => !o.certificadoLiberado),
    [organizadoresDoEventoAtual],
  );

  // Quantas PESSOAS vão ganhar certificado individual, não quantos
  // trabalhos (2026-11-13, pedido explícito do usuário — "quero que lá
  // apareça quantos certificados vão ser criados individualmente, porque
  // lá está 292 [contando trabalho] no momento"). Cada trabalho vira 1
  // certificado por integrante (aluno + cada colega), não 1 só.
  const pessoasPendentesDeLiberacao = useMemo(
    () =>
      trabalhosPendentesDeLiberacao.reduce(
        (soma, t) => soma + 1 + (t.participantesUids?.length ?? 0),
        0,
      ) +
      monitoresPendentesDeLiberacao.length +
      organizadoresPendentesDeLiberacao.length,
    [trabalhosPendentesDeLiberacao, monitoresPendentesDeLiberacao, organizadoresPendentesDeLiberacao],
  );

  // Checkbox de seleção também aparece no Resultado Final (2026-08-31) —
  // usado pelo "Aceitar todos selecionados" do menu de funções em lote —
  // e no Desempate (2026-11-10, "Enviar para resultado final" em lote).
  const mostrarCheckbox =
    !!ETAPA_PARA_PAPEL_ALVO[etapa] || etapa === "resultado_final" || etapa === "apresentacao";

  // Na aba Revisão, só os 46 legados (sem nota, fluxo antigo) podem ser
  // selecionados pra reavaliação (2026-11-06, pedido explícito do usuário —
  // escopo confirmado: "só os 46 legados", não os que já seguem o fluxo
  // corrigido com nota travada nem o que já virou "Revisão concluída").
  // Na aba Desempate (2026-11-10), só quem já está "apresentado" E já tem
  // posição resolvida (fora de `idsEmpatados` — grupo inteiro com nota do
  // moderador) pode ser selecionado pra "Enviar para resultado final";
  // quem ainda está "aguardando apresentação" ou num empate parcial fica
  // sem checkbox mesmo. Fora dessas duas abas, todo mundo visível pode
  // ser selecionado, igual sempre foi.
  const podeSelecionar = useCallback(
    (t: Trabalho): boolean => {
      if (etapa === "revisao") return t.revisaoLegado === true;
      if (etapa === "apresentacao") return t.status === "apresentado" && !idsEmpatados.has(t.id);
      return true;
    },
    [etapa, idsEmpatados],
  );

  // Só os selecionados que ainda fazem sentido aceitar (já apresentados,
  // aguardando decisão) — selecionar um já aceito/recusado não faz nada.
  // Mesmo bug do trabalhosSelecionadosObjs acima, mesma correção — selação
  // pode ter vindo de buscas/filtros diferentes dentro da mesma etapa.
  const selecionadosElegiveisParaAceite = useMemo(
    () => trabalhos.filter((t) => selecionados.has(t.id) && t.status === "apresentado"),
    [trabalhos, selecionados],
  );

  function alternarSelecao(id: string) {
    setSelecionados((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  // Checkbox "selecionar todos" no cabeçalho (2026-08-31, igual serviço de
  // e-mail) — seleciona/desseleciona só os trabalhos visíveis com o filtro
  // atual (ex.: uma área temática), não a tabela inteira sem filtro.
  // `podeSelecionar` (2026-11-06, ampliado 2026-11-10 pro Desempate) filtra
  // pra só quem é selecionável em cada aba.
  const trabalhosSelecionaveisVisiveis = useMemo(
    () => trabalhosFiltrados.filter((t) => podeSelecionar(t)),
    [trabalhosFiltrados, podeSelecionar],
  );
  const todosVisiveisSelecionados =
    trabalhosSelecionaveisVisiveis.length > 0 &&
    trabalhosSelecionaveisVisiveis.every((t) => selecionados.has(t.id));

  function alternarSelecaoTodos() {
    setSelecionados((prev) => {
      if (todosVisiveisSelecionados) {
        const next = new Set(prev);
        for (const t of trabalhosSelecionaveisVisiveis) next.delete(t.id);
        return next;
      }
      const next = new Set(prev);
      for (const t of trabalhosSelecionaveisVisiveis) next.add(t.id);
      return next;
    });
  }

  // Conflito de interesse (2026-10-27, pedido explícito do usuário) —
  // professor pode ser orientador e avaliador/moderador ao mesmo tempo.
  // Divisão automática: plano que desvia os conflitos sempre que dá.
  // Envio manual: lista os trabalhos selecionados em que a pessoa escolhida
  // é autora/orientadora/coorientadora, pra quem envia decidir.
  const planoDistribuicao = useMemo(
    () => planejarDistribuicao(trabalhosSelecionadosObjs, distribuicao),
    [trabalhosSelecionadosObjs, distribuicao],
  );
  // Campos e status gravados mudam conforme o alvo do envio (2026-08-26).
  function camposEnvio(uid: string, nome: string) {
    return papelAlvoEnvio === "avaliador"
      ? { status: "aguardando_avaliacao" as const, avaliadorUid: uid, avaliadorNome: nome }
      : { status: "aguardando_apresentacao" as const, moderadorUid: uid, moderadorNome: nome };
  }

  async function confirmarEnvioDistribuido() {
    if (somaDistribuicao !== selecionados.size) return;

    // Conflito de interesse (2026-10-27, trava de verdade desde 2026-10-28):
    // em vez de fatiar na ordem da tabela, cada trabalho vai pra quem ainda
    // tem vaga e NÃO é autor/orientador/coorientador dele — ver
    // planejarDistribuicao. Trabalho que só tinha o próprio orientador como
    // opção fica fora de `atribuicoes` (listado em `naoAtribuidos`, já
    // avisado na modal antes de chegar aqui) — nunca é enviado pra ele.
    const batch = writeBatch(db);
    for (const { trabalho, pessoa } of planoDistribuicao.atribuicoes) {
      batch.update(doc(db, "trabalhos", trabalho.id), {
        ...camposEnvio(pessoa.uid, pessoa.nome),
        atualizadoEm: serverTimestamp(),
      });
    }
    await batch.commit();
    if (user) {
      notificarAtribuicao(
        user,
        distribuicao
          .filter((linha) => linha.quantidade > 0)
          .map((linha) => ({ uid: linha.uid, papel: papelAlvoEnvio, quantidade: linha.quantidade })),
        eventoComumSelecionado,
      );
    }
    setSelecionados(new Set());
    setModalEnviar(false);
  }

  /** Etapa Resultado Final (2026-08-26) — organização confirma aceite,
   * fecha a pendência 8.2 (RF-19). Redesenhado em 2026-09-11: quem chega
   * aqui já passou por apresentação porque empatou na fronteira do top 3 —
   * "aceitar" sozinho não significa mais "ganhou", significa só "participou
   * de verdade". `premiado` marca quem de fato ficou com a vaga que sobrou
   * no pódio (decide Certificado x Declaração na hora de baixar). "Recusar"
   * continua existindo só pra reprovação de verdade (raro), nunca é o
   * destino padrão de quem perdeu o desempate. */
  async function decidirResultado(
    id: string,
    decisao: "premiar" | "aceitar" | "recusar",
  ) {
    await updateDoc(doc(db, "trabalhos", id), {
      status: decisao === "recusar" ? "nao_aceito" : "aceito",
      premiado: decisao === "premiar",
      atualizadoEm: serverTimestamp(),
    });
    if (user) {
      notificarStatusTrabalho(user, id, decisao === "recusar" ? "nao_aceito" : "aceito");
    }
  }

  /** Abre a nota da comissão já com a nota anterior do avaliador marcada
   * (quando existir) — a comissão confirma ou ajusta. */
  function abrirNotaComissao(t: Trabalho) {
    const anterior = (t.notasCriterios ?? {}) as unknown as Record<string, unknown>;
    const iniciais: Record<string, number> = {};
    for (const c of CRITERIOS_AVALIACAO) {
      if (typeof anterior[c.key] === "number") iniciais[c.key] = anterior[c.key] as number;
    }
    setNotasComissao(iniciais);
    setNotaComissao(t);
  }

  /** Nota da comissão vira avaliação normal: status "avaliado", entra no
   * Resultado e concorre ao pódio/empate como qualquer outro (2026-11-06,
   * pedido explícito do usuário — "deixar o botão Dar nota para a
   * organização e admin", que já é a única audiência desta tela).
   * `notaPelaComissao` só registra quem deu a nota; avaliadorUid/
   * avaliadorNome ficam como estavam. */
  async function salvarNotaComissao() {
    if (!notaComissao) return;
    if (!CRITERIOS_AVALIACAO.every((c) => notasComissao[c.key])) return;
    const soma = CRITERIOS_AVALIACAO.reduce((acc, c) => acc + notasComissao[c.key], 0);
    setSalvandoNotaComissao(true);
    try {
      await atualizarTrabalho(notaComissao.id, {
        status: "avaliado",
        notasCriterios: notasComissao as unknown as NotasCriterios,
        notaAvaliador: soma,
        notaPelaComissao: true,
        comentarioRevisao: null,
        atualizadoEm: serverTimestamp(),
      });
      // Avisa o aluno (2026-11-06, pedido explícito do usuário) — sem isso
      // ele só saberia entrando no SIGMA pra conferir.
      if (user) notificarStatusTrabalho(user, notaComissao.id, "reavaliado");
      setNotaComissao(null);
    } finally {
      setSalvandoNotaComissao(false);
    }
  }

  /** Libera o certificado/declaração pro aluno/avaliador/moderador verem na
   * própria tela de Certificações — separado do aceite em si, pra decidir o
   * momento (2026-08-28). Exclusivo do admin (pedido do usuário) — a
   * organização vê a aba Resultado Final normalmente, mas não esse botão. */
  async function liberarCertificado(id: string) {
    await updateDoc(doc(db, "trabalhos", id), {
      certificadoLiberado: true,
      atualizadoEm: serverTimestamp(),
    });
  }

  /** Corrige presença/falta marcada errado pelo moderador (2026-11-11,
   * pedido explícito do usuário — "a professora clicou errado... para caso
   * aconteça mais a gente corrija manualmente"). Exclusivo do admin. Além
   * de presente/falta, admin também precisa conseguir voltar pro estado
   * "ainda não confirmado" (`null` aqui = apaga o campo) — achado real: um
   * trabalho foi marcado "faltou" por engano ANTES da apresentação
   * acontecer, então o certo não era presente nem falta, era nenhum dos
   * dois ainda. Mesma regra de sempre pro `premiado` (ver onMarcarPresenca
   * em avaliador/trabalhos/page.tsx): só falta tira o prêmio. */
  async function corrigirPresenca(id: string, presente: boolean | null) {
    await updateDoc(doc(db, "trabalhos", id), {
      compareceuApresentacao: presente === null ? deleteField() : presente,
      ...(presente === false ? { premiado: false } : {}),
      atualizadoEm: serverTimestamp(),
    });
  }

  // Correção manual da nota do desempate/apresentação (2026-11-11, pedido
  // explícito do usuário — "podemos precisar em alguns caso eu clicar na
  // nota e poder mudar a nota"). Exclusivo do admin. Só troca o número
  // (`notaModerador`) — não mexe em `notasCriteriosApresentacao` (o
  // detalhamento por critério fica desatualizado de propósito; nada mais
  // no sistema lê esse detalhamento pra ranking/certificado, só a tela do
  // próprio moderador). Faixa 7-21 porque são 7 critérios de 1 a 3 cada
  // (ver CRITERIOS_APRESENTACAO em avaliador/trabalhos/page.tsx) — só
  // validado aqui no client; firestore.rules libera admin pra atualizar
  // trabalhos sem checar valor nenhum (mesma regra de sempre pro papel
  // admin), então essa faixa é só pra não deixar digitar qualquer coisa
  // sem querer, não é uma trava de segurança.
  const [editandoNotaDes, setEditandoNotaDes] = useState<string | null>(null);
  const [valorNotaDesEditado, setValorNotaDesEditado] = useState("");
  const [erroNotaDes, setErroNotaDes] = useState<string | null>(null);

  function abrirEdicaoNotaDes(t: Trabalho) {
    setEditandoNotaDes(t.id);
    setValorNotaDesEditado(t.notaModerador != null ? String(t.notaModerador) : "");
    setErroNotaDes(null);
  }

  async function salvarNotaDesManual(id: string) {
    const valor = Number(valorNotaDesEditado);
    if (!Number.isInteger(valor) || valor < 7 || valor > 21) {
      setErroNotaDes("Precisa ser um número inteiro de 7 a 21.");
      return;
    }
    await updateDoc(doc(db, "trabalhos", id), {
      notaModerador: valor,
      atualizadoEm: serverTimestamp(),
    });
    setEditandoNotaDes(null);
  }

  // Libera todo mundo que já está aceito na aba Resultado Final (respeitando
  // os filtros de busca/área/evento ativos) — não precisa selecionar nada
  // (pedido do usuário, 2026-08-28). Libera junto os monitores do evento
  // selecionado (2026-09-01) — eles não têm trabalho nenhum, então entram
  // por fora dessa lista.
  // Resultado da numeração em lote (2026-11-13, pedido explícito do
  // usuário — "precisamos gerar a ata e avisar qual foi o último número
  // usado para eles poderem continuar", mesmo caso da Semana de
  // Medicina). Fica na tela até fechar — é informação que precisa ser
  // copiada pra avisar quem continua a numeração depois.
  const [resultadoNumeracao, setResultadoNumeracao] = useState<{
    totalPessoas: number;
    totalPremiacoes: number;
    naoPagos: number;
    primeiroNumero: number | null;
    ultimoNumero: number | null;
  } | null>(null);
  const [erroNumeracao, setErroNumeracao] = useState<string | null>(null);

  async function liberarTodosCertificados() {
    const batch = writeBatch(db);
    for (const t of trabalhosPendentesDeLiberacao) {
      batch.update(doc(db, "trabalhos", t.id), {
        certificadoLiberado: true,
        atualizadoEm: serverTimestamp(),
      });
    }
    for (const m of monitoresPendentesDeLiberacao) {
      batch.update(doc(db, "monitoresEvento", m.id), {
        certificadoLiberado: true,
      });
    }
    for (const o of organizadoresPendentesDeLiberacao) {
      batch.update(doc(db, "organizadoresEvento", o.id), {
        certificadoLiberado: true,
      });
    }
    await batch.commit();

    // Numera todo mundo (por pessoa, não por trabalho) na hora — nunca
    // mais na hora do download (ver /api/certificados/numerar-trabalhos).
    // Só faz sentido com um evento específico escolhido (número é por
    // evento); idempotente, seguro clicar de novo depois (quem já tem
    // número mantém).
    if (!user || eventoId === "todos") return;
    setErroNumeracao(null);
    setResultadoNumeracao(null);
    const idToken = await user.getIdToken();
    const r = await fetch("/api/certificados/numerar-trabalhos", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
      body: JSON.stringify({ eventoId }),
    });
    const corpo = await r.json();
    if (!r.ok) setErroNumeracao(corpo.erro ?? "Não foi possível numerar os certificados individuais.");
    else setResultadoNumeracao(corpo);
  }

  // Resolve de uma vez toda área que NÃO tem empate na fronteira do top 3
  // (2026-09-11) — pega analiseResultadoPorArea (já filtrado pro evento
  // selecionado) e aceita direto: premiadosDiretos vira aceito+premiado,
  // aceitosDiretos vira só aceito. Quem está com empate (analise.empatados)
  // fica de fora, esperando a apresentação — continua indo por "Enviar para
  // apresentação" do jeito que já funciona.
  const podeAceitarSemEmpate = etapa === "resultado" && eventoId !== "todos";

  // analiseResultadoPorArea agora olha o pódio inteiro da área (ver comentário
  // acima), então premiadosDiretos/aceitosDiretos podem incluir trabalhos que
  // já foram resolvidos antes — aqui só interessa quem ainda está esperando
  // decisão (status "avaliado" de verdade).
  const idsAindaAvaliado = useMemo(
    () => new Set(trabalhos.filter((t) => t.status === "avaliado").map((t) => t.id)),
    [trabalhos],
  );

  const resumoAceiteSemEmpate = useMemo(() => {
    if (!podeAceitarSemEmpate) return { premiados: 0, aceitos: 0 };
    let premiados = 0;
    let aceitos = 0;
    for (const [chave, analise] of analiseResultadoPorArea) {
      if (!chave.startsWith(`${eventoId}::`)) continue;
      premiados += analise.premiadosDiretos.filter((id) => idsAindaAvaliado.has(id)).length;
      aceitos += analise.aceitosDiretos.filter((id) => idsAindaAvaliado.has(id)).length;
    }
    return { premiados, aceitos };
  }, [analiseResultadoPorArea, eventoId, podeAceitarSemEmpate, idsAindaAvaliado]);

  // Contagem só pro rótulo/disabled do botão "Liberar trabalhos para
  // moderadores" (2026-11-04) — empatados desse evento que ainda estão
  // "avaliado" de verdade, mesmo cálculo de liberarTrabalhosParaModeradores.
  const qtdEmpatadosParaLiberar = useMemo(() => {
    if (!podeAceitarSemEmpate) return 0;
    let total = 0;
    for (const [chave, analise] of analiseResultadoPorArea) {
      if (!chave.startsWith(`${eventoId}::`)) continue;
      total += analise.empatados.filter((id) => idsAindaAvaliado.has(id)).length;
    }
    return total;
  }, [analiseResultadoPorArea, eventoId, podeAceitarSemEmpate, idsAindaAvaliado]);

  // Sem e-mail (2026-11-09, pedido explícito do usuário — "quero enviar
  // sem empate sem eles receberem nada"). Só essa ação específica; o
  // aceite manual por trabalho (decidirResultado) e o aceite em lote dos
  // empatados (aceitarSelecionados) continuam notificando normalmente.
  async function aceitarSemEmpate() {
    if (eventoId === "todos") return;
    const batch = writeBatch(db);
    let algumAceito = false;
    for (const [chave, analise] of analiseResultadoPorArea) {
      if (!chave.startsWith(`${eventoId}::`)) continue;
      for (const id of analise.premiadosDiretos) {
        if (!idsAindaAvaliado.has(id)) continue;
        batch.update(doc(db, "trabalhos", id), {
          status: "aceito",
          premiado: true,
          atualizadoEm: serverTimestamp(),
        });
        algumAceito = true;
      }
      for (const id of analise.aceitosDiretos) {
        if (!idsAindaAvaliado.has(id)) continue;
        batch.update(doc(db, "trabalhos", id), {
          status: "aceito",
          premiado: false,
          atualizadoEm: serverTimestamp(),
        });
        algumAceito = true;
      }
    }
    if (!algumAceito) return;
    await batch.commit();
  }

  // Sessões do evento selecionado (2026-11-04) — só pra achar a sala de
  // cada trabalho empatado na hora de "Liberar trabalhos para moderadores"
  // (sessaoId -> salaId -> evento.moderadoresPorSala, ver /ensalamento).
  const { sessoes: sessoesDoEvento } = useSessoesDoEvento(
    eventoId !== "todos" ? eventoId : undefined,
  );

  // Resultado de "Liberar trabalhos para moderadores" — trabalhos que não
  // deu pra resolver sozinho (sala sem moderador, ou moderador da sala em
  // conflito com aquele trabalho específico) ficam aqui pra quem administra
  // resolver na mão, reaproveitando o "Enviar para desempate" manual.
  const [pendentesLiberacao, setPendentesLiberacao] = useState<
    { trabalho: Trabalho; motivo: string }[] | null
  >(null);

  // Liga o ensalamento (sala + moderador da sala) com o desempate
  // (2026-11-04, pedido explícito do usuário — "evita que a gente tenha
  // que enviar pros moderadores os trabalhos empatados"). Pra cada trabalho
  // empatado ainda não liberado (status "avaliado" de verdade, não só
  // reaparecendo no cálculo): acha a sessão pelo sessaoId, a sala pela
  // sessão, o moderador da sala em evento.moderadoresPorSala — se tudo
  // bater e não houver conflito de interesse, grava moderadorUid/Nome +
  // status "aguardando_apresentacao", igual o "Enviar para desempate"
  // manual já fazia. Quem não bateu (sem sala ainda, sala sem moderador, ou
  // moderador em conflito) fica em pendentesLiberacao pra resolver na mão.
  async function liberarTrabalhosParaModeradores() {
    if (eventoId === "todos") return;
    const eventoAtual = eventos.find((e) => e.id === eventoId);
    const moderadoresPorSala = eventoAtual?.moderadoresPorSala ?? {};
    const sessaoPorId = new Map(sessoesDoEvento.map((s) => [s.id, s]));

    const idsDoEvento = new Set<string>();
    for (const [chave, analise] of analiseResultadoPorArea) {
      if (!chave.startsWith(`${eventoId}::`)) continue;
      analise.empatados.forEach((id) => idsDoEvento.add(id));
    }
    const trabalhosEmpatados = trabalhos.filter(
      (t) => idsDoEvento.has(t.id) && idsAindaAvaliado.has(t.id),
    );

    const batch = writeBatch(db);
    const porModerador = new Map<string, { uid: string; nome: string; quantidade: number }>();
    const pendentes: { trabalho: Trabalho; motivo: string }[] = [];
    let temAtualizacao = false;

    for (const t of trabalhosEmpatados) {
      const sessao = t.sessaoId ? sessaoPorId.get(t.sessaoId) : undefined;
      if (!sessao) {
        pendentes.push({ trabalho: t, motivo: "Ainda não foi ensalado (sem sala)." });
        continue;
      }
      const moderador = moderadoresPorSala[sessao.salaId];
      if (!moderador) {
        pendentes.push({ trabalho: t, motivo: "A sala onde está não tem moderador atribuído." });
        continue;
      }
      if (conflitoDeInteresse(moderador, t)?.nivel === "certo") {
        pendentes.push({
          trabalho: t,
          motivo: "O moderador da sala tem conflito de interesse com esse trabalho.",
        });
        continue;
      }
      batch.update(doc(db, "trabalhos", t.id), {
        status: "aguardando_apresentacao",
        moderadorUid: moderador.uid,
        moderadorNome: moderador.nome,
        atualizadoEm: serverTimestamp(),
      });
      temAtualizacao = true;
      const atual = porModerador.get(moderador.uid) ?? {
        uid: moderador.uid,
        nome: moderador.nome,
        quantidade: 0,
      };
      atual.quantidade++;
      porModerador.set(moderador.uid, atual);
    }

    // Colegas de sala que NÃO estão empatados (já têm posição decidida só
    // pela nota da avaliação) também vão pro moderador — não pra dar nota
    // nenhuma, só pra marcar presença (2026-11-10, pedido explícito do
    // usuário — "tem alunos que sabemos que já está em primeiro... mas não
    // vai vir apresentar, e isso é injusto com os demais"). Se o moderador
    // marcar falta, o trabalho perde só o "Premiado" (continua aceito, ver
    // onMarcarPresenca) e analiseResultadoPorArea já recalcula sozinho a
    // posição de quem sobe no CÁLCULO (badge "Premiado"/posição exibida) —
    // mas a decisão em si (clicar Premiar/Aceitar) continua manual, pedido
    // explícito do usuário (2026-11-10 — "quero acompanhar os trabalhos...
    // e eu mesmo selecionar e enviar para resultado final"; ver comentário
    // removido do antigo auto-finalizador, substituído pelos botões
    // Premiar/Aceitar/Recusar de sempre na aba Resultado Final). Nunca
    // sobrescreve quem já foi marcado (`typeof compareceuApresentacao !==
    // "boolean"`), nem mexe no status (fica "aceito" do jeito que já
    // estava).
    //
    // Roda pra TODA sala com moderador atribuído (não só pras que tiveram
    // empate nessa leva) — bug real corrigido em 2026-11-11: antes só
    // olhava `salasAtendidas` (salas com empate), então uma sala sem
    // nenhum empate (todos os trabalhos já "aceito" direto) nunca entrava
    // aqui, e o moderador dela ficava sem nenhum trabalho (achado pelo
    // usuário — "a moderadora maria vitória elesbão não recebeu nem um,
    // tá em branco").
    for (const [salaId, moderador] of Object.entries(moderadoresPorSala)) {
      const idsDaSala = new Set(
        sessoesDoEvento.filter((s) => s.salaId === salaId).flatMap((s) => s.trabalhoIds),
      );
      for (const trabalhoId of idsDaSala) {
        if (idsDoEvento.has(trabalhoId)) continue; // já processado acima
        const t = trabalhos.find((tr) => tr.id === trabalhoId);
        if (!t || typeof t.compareceuApresentacao === "boolean") continue;
        if (!STATUS_JA_AVALIADO.includes(t.status)) continue;
        if (conflitoDeInteresse(moderador, t)?.nivel === "certo") continue;
        batch.update(doc(db, "trabalhos", trabalhoId), {
          moderadorUid: moderador.uid,
          moderadorNome: moderador.nome,
          atualizadoEm: serverTimestamp(),
        });
        temAtualizacao = true;
      }
    }

    if (temAtualizacao) {
      await batch.commit();
      if (user) {
        notificarAtribuicao(
          user,
          Array.from(porModerador.values()).map((m) => ({
            uid: m.uid,
            papel: "moderador" as const,
            quantidade: m.quantidade,
          })),
          eventoId,
        );
      }
    }
    setPendentesLiberacao(pendentes);
  }

  // Aceita em lote os selecionados que estão "apresentado" (2026-08-31,
  // função em lote pra não precisar clicar ✓ um por um em eventos grandes —
  // chegaram a ter 600+ trabalhos na MAC). Ignora silenciosamente quem foi
  // selecionado mas já não está mais aguardando decisão. Sempre premiado:false
  // (2026-09-11) — premiar é decisão individual, deliberada, por linha
  // ("Premiar" no lugar do ✓ antigo); o lote é só pra aceitar em massa quem
  // já não vai ficar com a vaga do pódio.
  async function aceitarTodosSelecionados() {
    const batch = writeBatch(db);
    for (const t of selecionadosElegiveisParaAceite) {
      batch.update(doc(db, "trabalhos", t.id), {
        status: "aceito",
        premiado: false,
        atualizadoEm: serverTimestamp(),
      });
    }
    await batch.commit();
    if (user) {
      selecionadosElegiveisParaAceite.forEach((t) => notificarStatusTrabalho(user, t.id, "aceito"));
    }
    setSelecionados(new Set());
  }

  // "Enviar para resultado final" em lote, só na aba Desempate (2026-11-10,
  // pedido explícito do usuário — "eu mesmo selecionar e enviar para
  // resultado final... aí acontece o cálculo da posição"). Cada
  // selecionado já passou por `podeSelecionar` na hora de marcar o
  // checkbox (status "apresentado" + grupo inteiro resolvido, fora de
  // `idsEmpatados`), mas confere de novo aqui antes de gravar — nunca
  // confia só no que a tela já filtrou. `premiadoFinalPorId` é o mesmo
  // cálculo de sempre (analiseResultadoPorArea): quem é premiado direto
  // ou só aceito, sem "Recusar" automático nenhum (isso continua manual,
  // nos botões de sempre da aba Resultado Final).
  async function enviarParaResultadoFinal() {
    const elegiveis = trabalhos.filter(
      (t) =>
        selecionados.has(t.id) &&
        t.status === "apresentado" &&
        !idsEmpatados.has(t.id) &&
        premiadoFinalPorId.has(t.id),
    );
    if (elegiveis.length === 0) return;
    const batch = writeBatch(db);
    for (const t of elegiveis) {
      batch.update(doc(db, "trabalhos", t.id), {
        status: "aceito",
        premiado: premiadoFinalPorId.get(t.id) ?? false,
        atualizadoEm: serverTimestamp(),
      });
    }
    await batch.commit();
    if (user) {
      elegiveis.forEach((t) => notificarStatusTrabalho(user, t.id, "aceito"));
    }
    setSelecionados(new Set());
  }

  if (carregando || !perfil) return null;

  // Nenhum evento selecionado (2026-11-28, pedido explícito do usuário —
  // achado real: ao entrar na tela, "todos" ficava selecionado por padrão e
  // já mostrava Avaliação/Revisão/as demais etapas com os trabalhos de
  // TODOS os eventos misturados, como se alguém tivesse escolhido um
  // evento de verdade — confuso). Agora "todos" nunca mostra trabalho
  // nenhum, só esse aviso — a pessoa precisa escolher um evento específico
  // (ativo ou, com "Ver encerrados" ligado, encerrado) pra ver algo.
  if (eventoId === "todos") {
    return (
      <main className="flex flex-1 flex-col md:flex-row">
        <Sidebar
          navItems={NAV_ADMIN}
          activeHref="/trabalhos"
          userName={perfil.nome}
          userRoleLabel={perfil.papel === "admin" ? "Admin" : "Organização"}
          userInitials={(perfil.nome || "?").slice(0, 2).toUpperCase()}
        />

        <div className="flex flex-1 flex-col overflow-x-hidden md:h-screen md:overflow-y-auto">
          <header className="flex flex-col gap-4 border-b border-fatec-line bg-white px-6 py-5 md:flex-row md:items-center md:justify-between md:px-10">
            <div>
              <h1 className="text-xl font-bold tracking-[-0.01em] text-fatec-navy-900">
                Trabalhos
              </h1>
              <p className="text-sm text-fatec-muted">
                Escolha um evento pra ver os trabalhos inscritos.
              </p>
            </div>

            <div className="flex flex-col gap-2 md:flex-row md:items-center">
              {podeVerEncerrados && (
                <button
                  type="button"
                  onClick={alternarEncerrados}
                  className={`rounded-xl px-4 py-2.5 text-sm font-semibold transition-colors ${
                    mostrarEncerrados
                      ? "bg-fatec-navy-900 text-white hover:bg-fatec-navy-800"
                      : "border border-fatec-line bg-white text-fatec-navy-900 hover:bg-fatec-navy-50"
                  }`}
                >
                  {mostrarEncerrados ? "Ocultar encerrados" : "Ver encerrados"}
                </button>
              )}
              <div className="relative">
                <select
                  value={eventoId}
                  onChange={(e) => {
                    setEventoId(e.target.value);
                    setAreaFiltro("Todas as áreas");
                  }}
                  className="w-full appearance-none rounded-xl border border-fatec-line bg-white py-2.5 pl-4 pr-9 text-sm font-medium text-fatec-navy-900 outline-none focus:border-fatec-sky-600 md:w-64"
                >
                  <option value="todos">{todosLabel}</option>
                  {eventosSelecionaveis.map((ev) => (
                    <option key={ev.id} value={ev.id}>
                      {ev.nome}
                      {ev.encerrado ? " (encerrado)" : ""}
                    </option>
                  ))}
                </select>
                <ChevronDown
                  className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fatec-muted"
                  strokeWidth={1.75}
                />
              </div>
            </div>
          </header>

          <div className="flex flex-1 justify-center px-6 pt-20 pb-16">
            {/* Destaque maior/mais bonito (2026-12-02, pedido explícito do
                usuário — ícone/texto maiores ainda, e mais pra cima, "na
                altura dos olhos" em vez de centralizado no meio da tela:
                `items-center` no container viraram `pt-20` fixo acima, não
                mais `items-center` (que descia demais em tela alta). */}
            <div className="flex flex-col items-center gap-5 text-center">
              <span className="flex h-28 w-28 items-center justify-center rounded-2xl bg-fatec-orange-100 text-fatec-orange-500">
                <File className="h-14 w-14" strokeWidth={1.5} />
              </span>
              <div className="flex flex-col items-center gap-2">
                <p className="text-2xl font-bold text-fatec-orange-500">Selecione um evento</p>
                <p className="max-w-sm text-sm text-fatec-muted">
                  ativo ou encerrado para ver os trabalhos inscritos.
                </p>
              </div>
            </div>
          </div>
        </div>
      </main>
    );
  }

  // Evento TCC (2026-11-16) — etapas próprias (Inscrição/Avaliação/
  // Resultado), bem diferentes da pipeline de MAC abaixo. Mesmo espírito do
  // early return de evento "simples" logo abaixo: cabeçalho e seletor de
  // evento continuam os mesmos, só o conteúdo muda.
  if (eventoSelecionado?.tipo === "tcc") {
    return (
      <main className="flex flex-1 flex-col md:flex-row">
        <Sidebar
          navItems={NAV_ADMIN}
          activeHref="/trabalhos"
          userName={perfil.nome}
          userRoleLabel={perfil.papel === "admin" ? "Admin" : "Organização"}
          userInitials={(perfil.nome || "?").slice(0, 2).toUpperCase()}
        />

        <div className="flex flex-1 flex-col overflow-x-hidden md:h-screen md:overflow-y-auto">
          <header className="flex flex-col gap-4 border-b border-fatec-line bg-white px-6 py-5 md:flex-row md:items-center md:justify-between md:px-10">
            <div>
              <h1 className="text-xl font-bold tracking-[-0.01em] text-fatec-navy-900">
                Trabalhos
              </h1>
              <p className="text-sm text-fatec-muted">
                Esse evento é Apresentação de TCC — Inscrição, Avaliação e
                Resultado.
              </p>
            </div>

            <div className="flex flex-col gap-2 md:flex-row md:items-center">
              {podeVerEncerrados && (
                <button
                  type="button"
                  onClick={alternarEncerrados}
                  className={`rounded-xl px-4 py-2.5 text-sm font-semibold transition-colors ${
                    mostrarEncerrados
                      ? "bg-fatec-navy-900 text-white hover:bg-fatec-navy-800"
                      : "border border-fatec-line bg-white text-fatec-navy-900 hover:bg-fatec-navy-50"
                  }`}
                >
                  {mostrarEncerrados ? "Ocultar encerrados" : "Ver encerrados"}
                </button>
              )}
              <div className="relative">
                <select
                  value={eventoId}
                  onChange={(e) => {
                    setEventoId(e.target.value);
                    setAreaFiltro("Todas as áreas");
                  }}
                  className="w-full appearance-none rounded-xl border border-fatec-line bg-white py-2.5 pl-4 pr-9 text-sm font-medium text-fatec-navy-900 outline-none focus:border-fatec-sky-600 md:w-64"
                >
                  <option value="todos">{todosLabel}</option>
                  {eventosSelecionaveis.map((ev) => (
                    <option key={ev.id} value={ev.id}>
                      {ev.nome}
                      {ev.encerrado ? " (encerrado)" : ""}
                    </option>
                  ))}
                </select>
                <ChevronDown
                  className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fatec-muted"
                  strokeWidth={1.75}
                />
              </div>
            </div>
          </header>

          <TrabalhosTCCView
            evento={eventoSelecionado}
            trabalhosDoEvento={trabalhos.filter((t) => t.eventoId === eventoSelecionado.id)}
          />
        </div>
      </main>
    );
  }

  // Evento simples (2026-09-22) — sem trabalho/avaliação, mostra a lista de
  // inscritos em vez de toda a pipeline de ETAPAS abaixo. Cabeçalho e
  // seletor de evento continuam os mesmos, só o conteúdo muda.
  if (eventoSelecionado?.tipo === "simples") {
    return (
      <main className="flex flex-1 flex-col md:flex-row">
        <Sidebar
          navItems={NAV_ADMIN}
          activeHref="/trabalhos"
          userName={perfil.nome}
          userRoleLabel={perfil.papel === "admin" ? "Admin" : "Organização"}
          userInitials={(perfil.nome || "?").slice(0, 2).toUpperCase()}
        />

        <div className="flex flex-1 flex-col overflow-x-hidden md:h-screen md:overflow-y-auto">
          <header className="flex flex-col gap-4 border-b border-fatec-line bg-white px-6 py-5 md:flex-row md:items-center md:justify-between md:px-10">
            <div>
              <h1 className="text-xl font-bold tracking-[-0.01em] text-fatec-navy-900">
                Trabalhos
              </h1>
              <p className="text-sm text-fatec-muted">
                Esse evento é do tipo “simples” — sem trabalho, só inscrição
                e certificado de participação.
              </p>
            </div>

            <div className="flex flex-col gap-2 md:flex-row md:items-center">
              {podeVerEncerrados && (
                <button
                  type="button"
                  onClick={alternarEncerrados}
                  className={`rounded-xl px-4 py-2.5 text-sm font-semibold transition-colors ${
                    mostrarEncerrados
                      ? "bg-fatec-navy-900 text-white hover:bg-fatec-navy-800"
                      : "border border-fatec-line bg-white text-fatec-navy-900 hover:bg-fatec-navy-50"
                  }`}
                >
                  {mostrarEncerrados ? "Ocultar encerrados" : "Ver encerrados"}
                </button>
              )}
              <div className="relative">
                <select
                  value={eventoId}
                  onChange={(e) => {
                    setEventoId(e.target.value);
                    setAreaFiltro("Todas as áreas");
                  }}
                  className="w-full appearance-none rounded-xl border border-fatec-line bg-white py-2.5 pl-4 pr-9 text-sm font-medium text-fatec-navy-900 outline-none focus:border-fatec-sky-600 md:w-64"
                >
                  <option value="todos">{todosLabel}</option>
                  {eventosSelecionaveis.map((ev) => (
                    <option key={ev.id} value={ev.id}>
                      {ev.nome}
                      {ev.encerrado ? " (encerrado)" : ""}
                    </option>
                  ))}
                </select>
                <ChevronDown
                  className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fatec-muted"
                  strokeWidth={1.75}
                />
              </div>
            </div>
          </header>

          <InscritosSimplesView evento={eventoSelecionado} />
        </div>
      </main>
    );
  }

  return (
    <main className="flex flex-1 flex-col md:flex-row">
      <Sidebar
        navItems={NAV_ADMIN}
        activeHref="/trabalhos"
        userName={perfil.nome}
        userRoleLabel={perfil.papel === "admin" ? "Admin" : "Organização"}
        userInitials={(perfil.nome || "?").slice(0, 2).toUpperCase()}
      />

      <div className="flex flex-1 flex-col overflow-x-hidden md:h-screen md:overflow-y-auto">
        <header className="flex flex-col gap-4 border-b border-fatec-line bg-white px-6 py-5 md:flex-row md:items-center md:justify-between md:px-10">
          <div>
            <h1 className="text-xl font-bold tracking-[-0.01em] text-fatec-navy-900">
              Trabalhos
            </h1>
            <p className="text-sm text-fatec-muted">
              Da submissão ao resultado final, em seis etapas.
            </p>
          </div>

          <div className="flex flex-col gap-2 md:flex-row md:items-center">
            {podeVerEncerrados && (
              <button
                type="button"
                onClick={alternarEncerrados}
                className={`rounded-xl px-4 py-2.5 text-sm font-semibold transition-colors ${
                  mostrarEncerrados
                    ? "bg-fatec-navy-900 text-white hover:bg-fatec-navy-800"
                    : "border border-fatec-line bg-white text-fatec-navy-900 hover:bg-fatec-navy-50"
                }`}
              >
                {mostrarEncerrados ? "Ocultar encerrados" : "Ver encerrados"}
              </button>
            )}
            <div className="relative">
              <select
                value={eventoId}
                onChange={(e) => {
                  setEventoId(e.target.value);
                  setAreaFiltro("Todas as áreas");
                }}
                className="w-full appearance-none rounded-xl border border-fatec-line bg-white py-2.5 pl-4 pr-9 text-sm font-medium text-fatec-navy-900 outline-none focus:border-fatec-sky-600 md:w-64"
              >
                <option value="todos">{todosLabel}</option>
                {eventosSelecionaveis.map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    {ev.nome}
                    {ev.encerrado ? " (encerrado)" : ""}
                  </option>
                ))}
              </select>
              <ChevronDown
                className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fatec-muted"
                strokeWidth={1.75}
              />
            </div>
          </div>
        </header>

        <div className="flex-1 px-6 py-8 md:px-10">
          {/* overflow-x-auto próprio (2026-08-31): sem isso, em telas
              estreitas as abas ficavam cortadas pelo overflow-x-hidden do
              container pai, sem jeito nenhum de alcançar as últimas. */}
          <div className="overflow-x-auto pb-1">
            <div className="flex w-fit overflow-hidden rounded-xl border border-fatec-line">
            {ETAPAS.map((e, i) => {
              const ativa = etapa === e.key;
              return (
                <button
                  key={e.key}
                  type="button"
                  onClick={() => setEtapa(e.key)}
                  style={{
                    clipPath:
                      i === ETAPAS.length - 1
                        ? "polygon(0 0, 100% 0, 100% 100%, 0 100%, 18px 50%)"
                        : "polygon(0 0, calc(100% - 18px) 0, 100% 50%, calc(100% - 18px) 100%, 0 100%, 18px 50%)",
                    marginLeft: i === 0 ? 0 : -18,
                  }}
                  className={`relative flex items-center gap-2 py-3 pl-6 pr-8 text-sm font-semibold transition-colors ${
                    ativa
                      ? "z-10 bg-fatec-orange-500 text-white"
                      : "bg-fatec-navy-50 text-fatec-navy-800 hover:bg-fatec-navy-100"
                  }`}
                >
                  {e.label}
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-bold ${
                      ativa
                        ? "bg-white/20 text-white"
                        : "bg-white text-fatec-navy-700"
                    }`}
                  >
                    {contagem(e.key)}
                  </span>
                </button>
              );
            })}
            </div>
          </div>

          <div className="mt-6 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="flex items-center gap-2 rounded-xl border border-fatec-line bg-white px-4 py-2.5 sm:w-64">
                <Search
                  className="h-4 w-4 flex-none text-fatec-muted"
                  strokeWidth={1.75}
                />
                <input
                  value={busca}
                  onChange={(e) => setBusca(e.target.value)}
                  placeholder="Buscar por título ou aluno"
                  className="min-w-0 flex-1 bg-transparent text-sm text-fatec-ink placeholder:text-fatec-muted/70 outline-none"
                />
              </div>

              <div className="relative">
                <select
                  value={areaFiltro}
                  onChange={(e) => setAreaFiltro(e.target.value)}
                  className="w-full appearance-none rounded-xl border border-fatec-line bg-white py-2.5 pl-4 pr-9 text-sm font-medium text-fatec-navy-900 outline-none focus:border-fatec-sky-600 sm:w-auto"
                >
                  <option value="Todas as áreas">Todas as áreas</option>
                  {areasParaFiltro.map((a) => (
                    <option key={a} value={a}>
                      {a}
                    </option>
                  ))}
                </select>
                <ChevronDown
                  className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fatec-muted"
                  strokeWidth={1.75}
                />
              </div>

              <button
                type="button"
                onClick={() => setSoEmpatados((v) => !v)}
                title="Mostra só quem empatou em nota com outro trabalho da mesma área — são esses que precisam da apresentação pra desempatar"
                className={`flex items-center gap-1.5 rounded-xl border px-4 py-2.5 text-sm font-medium transition-colors ${
                  soEmpatados
                    ? "border-fatec-orange-500 bg-fatec-orange-50 text-fatec-orange-700"
                    : "border-fatec-line bg-white text-fatec-navy-900 hover:bg-fatec-navy-50"
                }`}
              >
                <Scale className="h-4 w-4 flex-none" strokeWidth={1.75} />
                Só empatados
                {idsEmpatados.size > 0 && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-xs font-semibold ${
                      soEmpatados ? "bg-fatec-orange-500 text-white" : "bg-fatec-navy-100 text-fatec-navy-800"
                    }`}
                  >
                    {idsEmpatados.size}
                  </span>
                )}
              </button>

              {(etapa === "apresentacao" || etapa === "resultado_final") && (
                <div className="flex items-center gap-1 rounded-xl border border-fatec-line bg-white p-1">
                  <button
                    type="button"
                    onClick={() => setPresencaFiltro("todos")}
                    className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                      presencaFiltro === "todos"
                        ? "bg-fatec-navy-900 text-white"
                        : "text-fatec-navy-900 hover:bg-fatec-navy-50"
                    }`}
                  >
                    Todos
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setPresencaFiltro((v) => (v === "presente" ? "todos" : "presente"))
                    }
                    title="Só quem foi marcado presente na apresentação"
                    className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                      presencaFiltro === "presente"
                        ? "bg-emerald-100 text-emerald-700"
                        : "text-fatec-navy-900 hover:bg-fatec-navy-50"
                    }`}
                  >
                    <Check className="h-3.5 w-3.5 flex-none" strokeWidth={2.5} />
                    Presentes
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-xs font-semibold ${
                        presencaFiltro === "presente"
                          ? "bg-emerald-500 text-white"
                          : "bg-fatec-navy-100 text-fatec-navy-800"
                      }`}
                    >
                      {contagemPresenca.presentes}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setPresencaFiltro((v) => (v === "falta" ? "todos" : "falta"))
                    }
                    title="Só quem foi marcado falta na apresentação"
                    className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                      presencaFiltro === "falta"
                        ? "bg-rose-100 text-rose-700"
                        : "text-fatec-navy-900 hover:bg-fatec-navy-50"
                    }`}
                  >
                    <X className="h-3.5 w-3.5 flex-none" strokeWidth={2.5} />
                    Faltas
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-xs font-semibold ${
                        presencaFiltro === "falta"
                          ? "bg-rose-500 text-white"
                          : "bg-fatec-navy-100 text-fatec-navy-800"
                      }`}
                    >
                      {contagemPresenca.faltas}
                    </span>
                  </button>
                </div>
              )}

              {etapa === "resultado_final" && (
                <div className="flex items-center gap-1 rounded-xl border border-fatec-line bg-white p-1">
                  <button
                    type="button"
                    onClick={() => setPosicaoFiltro("todos")}
                    className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                      posicaoFiltro === "todos"
                        ? "bg-fatec-navy-900 text-white"
                        : "text-fatec-navy-900 hover:bg-fatec-navy-50"
                    }`}
                  >
                    Todos
                  </button>
                  {([1, 2, 3] as const).map((posicao) => (
                    <button
                      key={posicao}
                      type="button"
                      onClick={() =>
                        setPosicaoFiltro((v) => (v === posicao ? "todos" : posicao))
                      }
                      title={`Só quem é ${posicao}º Premiado, de qualquer área`}
                      className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                        posicaoFiltro === posicao
                          ? CORES_POSICAO_PODIO[posicao]
                          : "text-fatec-navy-900 hover:bg-fatec-navy-50"
                      }`}
                    >
                      {posicao}º
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-xs font-semibold ${
                          posicaoFiltro === posicao
                            ? "bg-white/60"
                            : "bg-fatec-navy-100 text-fatec-navy-800"
                        }`}
                      >
                        {contagemPosicao[posicao]}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* "Ações do resultado" sempre aparece na aba Resultado, mesmo
                * sem evento específico selecionado — antes virava o botão
                * antigo "Enviar para desempate" sozinho nesse caso, sem
                * acesso a "Liberar trabalhos para moderadores" nenhuma, e o
                * usuário achou que o botão novo "não existia" (2026-11-05,
                * achado real). Agora fica cinza/desabilitado com um aviso,
                * mesmo padrão sempre, nunca troca de botão. */}
              {etapa === "resultado" ? (
                <div className="relative flex-none">
                  <button
                    type="button"
                    onClick={() => podeAceitarSemEmpate && setMenuResultadoAberto((v) => !v)}
                    disabled={!podeAceitarSemEmpate}
                    title={!podeAceitarSemEmpate ? "Selecione um evento específico pra usar essas ações" : undefined}
                    className="flex items-center justify-center gap-1.5 rounded-xl bg-fatec-orange-500 px-4 py-2.5 text-sm font-semibold text-white shadow-md shadow-fatec-orange-500/25 transition-colors hover:bg-fatec-orange-600 disabled:cursor-not-allowed disabled:bg-fatec-navy-100 disabled:text-fatec-muted disabled:shadow-none"
                  >
                    <Send className="h-4 w-4 flex-none" strokeWidth={1.75} />
                    Ações do resultado
                    <ChevronDown className="h-4 w-4 flex-none" strokeWidth={1.75} />
                  </button>

                  {menuResultadoAberto && podeAceitarSemEmpate && (
                    <>
                      <div
                        className="fixed inset-0 z-10"
                        onClick={() => setMenuResultadoAberto(false)}
                      />
                      <div className="absolute right-0 z-20 mt-2 w-72 rounded-xl border border-fatec-line bg-white p-1.5 shadow-lg">
                        <button
                          type="button"
                          disabled={
                            resumoAceiteSemEmpate.premiados + resumoAceiteSemEmpate.aceitos === 0
                          }
                          onClick={() => {
                            aceitarSemEmpate();
                            setMenuResultadoAberto(false);
                          }}
                          title="Resolve de uma vez toda área sem empate na fronteira do top 3 — os 3 melhores viram Aceito+Premiado, o resto vira só Aceito. Quem está empatado fica de fora, esperando ir pro desempate."
                          className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-sm font-medium text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50 disabled:cursor-not-allowed disabled:text-fatec-muted disabled:hover:bg-transparent"
                        >
                          <Check className="h-4 w-4 flex-none" strokeWidth={1.75} />
                          Aceitar sem empate
                          {resumoAceiteSemEmpate.premiados + resumoAceiteSemEmpate.aceitos > 0 &&
                            ` (${resumoAceiteSemEmpate.premiados + resumoAceiteSemEmpate.aceitos})`}
                        </button>
                        <button
                          type="button"
                          disabled={selecionados.size === 0}
                          onClick={() => {
                            abrirModalEnviar("moderador");
                            setMenuResultadoAberto(false);
                          }}
                          className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-sm font-medium text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50 disabled:cursor-not-allowed disabled:text-fatec-muted disabled:hover:bg-transparent"
                        >
                          <Send className="h-4 w-4 flex-none" strokeWidth={1.75} />
                          Enviar para desempate
                          {selecionados.size > 0 && ` (${selecionados.size})`}
                        </button>
                        <button
                          type="button"
                          disabled={qtdEmpatadosParaLiberar === 0}
                          onClick={() => {
                            liberarTrabalhosParaModeradores();
                            setMenuResultadoAberto(false);
                          }}
                          title="Pra cada empatado, acha a sala onde já está (ensalamento) e o moderador designado pra ela — libera direto pro SIGMA dele, sem precisar escolher na mão."
                          className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-sm font-medium text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50 disabled:cursor-not-allowed disabled:text-fatec-muted disabled:hover:bg-transparent"
                        >
                          <Users className="h-4 w-4 flex-none" strokeWidth={1.75} />
                          Liberar trabalhos para moderadores
                          {qtdEmpatadosParaLiberar > 0 && ` (${qtdEmpatadosParaLiberar})`}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              ) : etapa === "apresentacao" ? (
                <button
                  type="button"
                  disabled={selecionados.size === 0}
                  onClick={enviarParaResultadoFinal}
                  title="Marca como Aceito/Premiado quem já está apresentado e com posição resolvida (grupo inteiro com nota do moderador) — mesmo cálculo de sempre."
                  className="flex flex-none items-center justify-center gap-1.5 rounded-xl bg-fatec-orange-500 px-4 py-2.5 text-sm font-semibold text-white shadow-md shadow-fatec-orange-500/25 transition-colors hover:bg-fatec-orange-600 disabled:cursor-not-allowed disabled:bg-fatec-navy-100 disabled:text-fatec-muted disabled:shadow-none"
                >
                  <Send className="h-4 w-4 flex-none" strokeWidth={1.75} />
                  Enviar para resultado final
                  {selecionados.size > 0 && ` (${selecionados.size})`}
                </button>
              ) : (
                ETAPA_PARA_PAPEL_ALVO[etapa] && (
                  <button
                    type="button"
                    disabled={selecionados.size === 0}
                    onClick={() => abrirModalEnviar(ETAPA_PARA_PAPEL_ALVO[etapa]!)}
                    className="flex flex-none items-center justify-center gap-1.5 rounded-xl bg-fatec-orange-500 px-4 py-2.5 text-sm font-semibold text-white shadow-md shadow-fatec-orange-500/25 transition-colors hover:bg-fatec-orange-600 disabled:cursor-not-allowed disabled:bg-fatec-navy-100 disabled:text-fatec-muted disabled:shadow-none"
                  >
                    <Send className="h-4 w-4 flex-none" strokeWidth={1.75} />
                    {etapa === "revisao"
                      ? "Enviar para reavaliação"
                      : ETAPA_PARA_PAPEL_ALVO[etapa] === "avaliador"
                        ? "Enviar para avaliação"
                        : "Enviar para desempate"}
                    {selecionados.size > 0 && ` (${selecionados.size})`}
                  </button>
                )
              )}

              {/* ⚠ EXCEÇÃO TEMPORÁRIA (2026-11-06) — ver comentário em
                * src/app/api/revisao-externa/convidar/route.ts. */}
              {etapa === "revisao" && (
                <button
                  type="button"
                  disabled={selecionados.size === 0}
                  onClick={() => setModalReavaliacaoExterna(true)}
                  title="Pra professores convidados que não têm conta no SIGMA — manda um link público, sem login, pra avaliar só os trabalhos marcados"
                  className="flex flex-none items-center justify-center gap-1.5 rounded-xl border border-fatec-line px-4 py-2.5 text-sm font-semibold text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50 disabled:cursor-not-allowed disabled:text-fatec-muted"
                >
                  <Send className="h-4 w-4 flex-none" strokeWidth={1.75} />
                  Enviar para reavaliação externa
                  {selecionados.size > 0 && ` (${selecionados.size})`}
                </button>
              )}

              {etapa === "avaliacao" && (
                <button
                    type="button"
                    onClick={imprimirCertificados}
                    disabled={eventoId === "todos" || gerandoImpressao}
                    title={
                      eventoId === "todos"
                        ? "Escolha o evento no filtro para imprimir os certificados"
                        : "PDF com os certificados de apresentação (sem o fundo) para imprimir no papel timbrado — só os marcados, se houver"
                    }
                    className="flex flex-none items-center justify-center gap-1.5 rounded-xl border border-fatec-line bg-white px-4 py-2.5 text-sm font-semibold text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50 disabled:cursor-not-allowed disabled:text-fatec-muted"
                  >
                    {gerandoImpressao ? (
                      <Loader2 className="h-4 w-4 flex-none animate-spin" strokeWidth={1.75} />
                    ) : (
                      <Printer className="h-4 w-4 flex-none" strokeWidth={1.75} />
                    )}
                    Imprimir certificados (papel timbrado)
                    {selecionados.size > 0 && ` (${selecionados.size})`}
                </button>
              )}
              {etapa === "avaliacao" && erroImpressao && (
                <span className="text-xs font-medium text-rose-700">{erroImpressao}</span>
              )}

              {podeLiberarCertificados && (
                <div className="relative flex-none">
                  <button
                    type="button"
                    onClick={() => setMenuLoteAberto((v) => !v)}
                    className="flex items-center justify-center gap-1.5 rounded-xl bg-fatec-orange-500 px-4 py-2.5 text-sm font-semibold text-white shadow-md shadow-fatec-orange-500/25 transition-colors hover:bg-fatec-orange-600"
                  >
                    <ListChecks className="h-4 w-4 flex-none" strokeWidth={1.75} />
                    Funções em lote
                    <ChevronDown className="h-4 w-4 flex-none" strokeWidth={1.75} />
                  </button>

                  {menuLoteAberto && (
                    <>
                      <div
                        className="fixed inset-0 z-10"
                        onClick={() => setMenuLoteAberto(false)}
                      />
                      <div className="absolute right-0 z-20 mt-2 w-72 rounded-xl border border-fatec-line bg-white p-1.5 shadow-lg">
                        <button
                          type="button"
                          disabled={selecionadosElegiveisParaAceite.length === 0}
                          onClick={() => {
                            aceitarTodosSelecionados();
                            setMenuLoteAberto(false);
                          }}
                          className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-sm font-medium text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50 disabled:cursor-not-allowed disabled:text-fatec-muted disabled:hover:bg-transparent"
                        >
                          <Check className="h-4 w-4 flex-none" strokeWidth={1.75} />
                          Aceitar todos selecionados
                          {selecionadosElegiveisParaAceite.length > 0 &&
                            ` (${selecionadosElegiveisParaAceite.length})`}
                        </button>
                        <button
                          type="button"
                          disabled={
                            trabalhosPendentesDeLiberacao.length === 0 &&
                            monitoresPendentesDeLiberacao.length === 0 &&
                            organizadoresPendentesDeLiberacao.length === 0
                          }
                          onClick={() => {
                            liberarTodosCertificados();
                            setMenuLoteAberto(false);
                          }}
                          className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-sm font-medium text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50 disabled:cursor-not-allowed disabled:text-fatec-muted disabled:hover:bg-transparent"
                        >
                          <Award className="h-4 w-4 flex-none" strokeWidth={1.75} />
                          Emitir certificados individuais
                          {pessoasPendentesDeLiberacao > 0 && ` (${pessoasPendentesDeLiberacao})`}
                        </button>
                        <button
                          type="button"
                          disabled={eventoId === "todos"}
                          onClick={() => {
                            setModalCertificadosPublicos(true);
                            setMenuLoteAberto(false);
                          }}
                          title="Mural público (sem login) com os certificados de apresentação e de premiação de cada trabalho"
                          className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-sm font-medium text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50 disabled:cursor-not-allowed disabled:text-fatec-muted disabled:hover:bg-transparent"
                        >
                          <Megaphone className="h-4 w-4 flex-none" strokeWidth={1.75} />
                          Emitir certificados públicos
                          {eventoSelecionado?.certificadosGrupoPublicosAtivo && (
                            <span className="ml-auto h-1.5 w-1.5 flex-none rounded-full bg-emerald-500" />
                          )}
                        </button>
                        <button
                          type="button"
                          disabled={eventoId === "todos" || gerandoPodio}
                          onClick={() => {
                            gerarPodioPorArea();
                            setMenuLoteAberto(false);
                          }}
                          title="PDF com 1º/2º/3º lugar de cada área temática, pra chamar no palco no final do evento"
                          className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-sm font-medium text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50 disabled:cursor-not-allowed disabled:text-fatec-muted disabled:hover:bg-transparent"
                        >
                          {gerandoPodio ? (
                            <Loader2 className="h-4 w-4 flex-none animate-spin" strokeWidth={1.75} />
                          ) : (
                            <Printer className="h-4 w-4 flex-none" strokeWidth={1.75} />
                          )}
                          Gerar PDF do pódio por área
                        </button>
                        {erroPodio && (
                          <p className="px-3 py-1.5 text-xs font-medium text-rose-700">{erroPodio}</p>
                        )}
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>

          {etapa === "apresentacao" && areasComEmpatePersistente.length > 0 && (
            <div className="mt-4 flex flex-col gap-4">
              {areasComEmpatePersistente.map((area) => {
                const analise = analiseResultadoPorArea.get(area.chave)!;
                return (
                  <div
                    key={area.chave}
                    className="rounded-2xl border border-fatec-orange-200 bg-fatec-orange-50/60 p-5"
                  >
                    <p className="text-sm font-semibold text-fatec-orange-800">
                      Empate persiste mesmo com a nota do moderador — {area.eventoNome} ·{" "}
                      {area.areaTematica}
                    </p>
                    <p className="mt-0.5 text-sm text-fatec-orange-700/80">
                      Ajuste a nota do desempate de cada um até ninguém mais empatar — a posição
                      final é recalculada sozinha. Clique na nota pra editar.
                    </p>

                    <div className="mt-3 overflow-hidden rounded-xl border border-fatec-line bg-white">
                      {area.pool.map((t) => {
                        const empatado = area.idsEmpatadosDaArea.has(t.id);
                        const posicao = analise.posicoes[t.id];
                        return (
                          <div
                            key={t.id}
                            className={`flex items-center justify-between gap-3 border-b border-fatec-line px-4 py-2.5 last:border-b-0 ${
                              empatado ? "bg-fatec-sky-50" : ""
                            }`}
                          >
                            <p className="min-w-0 flex-1 truncate text-sm font-medium text-fatec-navy-900">
                              {tituloExibicao(t.titulo)}
                            </p>
                            <span className="w-10 flex-none text-center text-sm font-semibold text-fatec-ink">
                              {t.notaAvaliador}
                            </span>
                            <div className="w-14 flex-none text-center">
                              {editandoNotaDes === t.id ? (
                                <div className="flex flex-col items-center gap-1">
                                  <input
                                    type="number"
                                    min={7}
                                    max={21}
                                    autoFocus
                                    value={valorNotaDesEditado}
                                    onChange={(e) => setValorNotaDesEditado(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter") salvarNotaDesManual(t.id);
                                      if (e.key === "Escape") setEditandoNotaDes(null);
                                    }}
                                    onBlur={() => salvarNotaDesManual(t.id)}
                                    className="w-14 rounded-lg border border-fatec-sky-600 px-1.5 py-0.5 text-center text-sm font-semibold text-fatec-navy-900 outline-none"
                                  />
                                  {erroNotaDes && (
                                    <span className="whitespace-nowrap text-[11px] font-medium text-rose-600">
                                      {erroNotaDes}
                                    </span>
                                  )}
                                </div>
                              ) : perfil?.papel === "admin" ? (
                                <button
                                  type="button"
                                  onClick={() => abrirEdicaoNotaDes(t)}
                                  title="Clique pra corrigir manualmente a nota do desempate"
                                  className="rounded-lg px-1.5 py-0.5 text-sm font-semibold text-fatec-ink transition-colors hover:bg-fatec-navy-50"
                                >
                                  {t.notaModerador ?? "—"}
                                </button>
                              ) : (
                                <span className="text-sm font-semibold text-fatec-ink">
                                  {t.notaModerador ?? "—"}
                                </span>
                              )}
                            </div>
                            <div className="w-28 flex-none text-right">
                              {empatado ? (
                                <span className="text-xs font-semibold text-fatec-sky-700">
                                  Empatado
                                </span>
                              ) : posicao ? (
                                <span
                                  className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${CORES_POSICAO_PODIO[posicao] ?? ""}`}
                                >
                                  {posicao}º Premiado
                                </span>
                              ) : (
                                <span className="text-xs text-fatec-muted">Aceito</span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="mt-4 overflow-hidden rounded-2xl border border-fatec-line bg-white">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-sm">
                <thead>
                  <tr className="border-b border-fatec-line text-xs uppercase tracking-[-0.01em] text-fatec-muted">
                    {mostrarCheckbox && (
                      <th className="w-10 px-3 py-2">
                        <input
                          type="checkbox"
                          aria-label="Selecionar todos"
                          checked={todosVisiveisSelecionados}
                          onChange={alternarSelecaoTodos}
                          className="h-4 w-4 rounded border-fatec-line text-fatec-orange-500 focus:ring-fatec-orange-500"
                        />
                      </th>
                    )}
                    <th className="px-3 py-2 font-semibold">Trabalho</th>
                    <th className="px-3 py-2 font-semibold">Evento</th>
                    <th className="px-3 py-2 font-semibold">Área temática</th>
                    {etapa !== "submissao" && (
                      <th className="px-3 py-2 font-semibold">Avaliador</th>
                    )}
                    {(etapa === "apresentacao" || etapa === "resultado_final") && (
                      <th className="px-3 py-2 font-semibold">Moderador</th>
                    )}
                    <th className="px-3 py-2 font-semibold">Status</th>
                    {/* Revisão também mostra a nota do avaliador (2026-11-06, pedido
                      * explícito do usuário — a comissão precisa ver se o
                      * professor já tinha dado nota antes de dar a dela). */}
                    {(etapa === "resultado" || etapa === "revisao") && (
                      <th className="px-3 py-2 text-center font-semibold">
                        <button
                          type="button"
                          onClick={() => ordenarPorColuna("av")}
                          className="mx-auto flex items-center gap-1 uppercase tracking-[-0.01em] text-fatec-muted transition-colors hover:text-fatec-navy-900"
                        >
                          Nota av (/25)
                          {direcaoOrdenacaoNota === "desc" ? (
                            <ChevronDown className="h-3.5 w-3.5" strokeWidth={2} />
                          ) : direcaoOrdenacaoNota === "asc" ? (
                            <ChevronUp className="h-3.5 w-3.5" strokeWidth={2} />
                          ) : (
                            <ArrowUpDown className="h-3.5 w-3.5" strokeWidth={2} />
                          )}
                        </button>
                      </th>
                    )}
                    {(etapa === "resultado_final" || etapa === "apresentacao") && (
                      <>
                        <th className="px-3 py-2 text-center font-semibold" title="Nota da avaliação — clique pra ordenar só por ela">
                          <button
                            type="button"
                            onClick={() => ordenarPorColuna("av")}
                            className="mx-auto flex items-center gap-1 uppercase tracking-[-0.01em] text-fatec-muted transition-colors hover:text-fatec-navy-900"
                          >
                            Nota av (/25)
                            {colunaOrdenacaoNota !== "av" ? (
                              <ArrowUpDown className="h-3.5 w-3.5" strokeWidth={2} />
                            ) : direcaoOrdenacaoNota === "desc" ? (
                              <ChevronDown className="h-3.5 w-3.5" strokeWidth={2} />
                            ) : (
                              <ChevronUp className="h-3.5 w-3.5" strokeWidth={2} />
                            )}
                          </button>
                        </th>
                        <th
                          className="px-3 py-2 text-center font-semibold"
                          title="Nota do desempate — só existe pra quem empatou e precisou dela (moderador já deu) ou terminou de apresentar. Clique pra ordenar só por ela (desativa a ordenação por nota av)."
                        >
                          <button
                            type="button"
                            onClick={() => ordenarPorColuna("des")}
                            className="mx-auto flex items-center gap-1 uppercase tracking-[-0.01em] text-fatec-muted transition-colors hover:text-fatec-navy-900"
                          >
                            Nota des (/25)
                            {colunaOrdenacaoNota !== "des" ? (
                              <ArrowUpDown className="h-3.5 w-3.5" strokeWidth={2} />
                            ) : direcaoOrdenacaoNota === "desc" ? (
                              <ChevronDown className="h-3.5 w-3.5" strokeWidth={2} />
                            ) : (
                              <ChevronUp className="h-3.5 w-3.5" strokeWidth={2} />
                            )}
                          </button>
                        </th>
                      </>
                    )}
                    {etapa === "resultado_final" || etapa === "apresentacao" ? (
                      <th
                        className="px-3 py-2 text-center font-semibold"
                        title="Confirmado pelo moderador na sala — quem faltou perde a vaga do pódio"
                      >
                        Apresentação
                      </th>
                    ) : etapa === "resultado" ? null : (
                      <>
                        <th className="px-3 py-2 font-semibold" title="Mais recentes primeiro">
                          Enviado em ↓
                        </th>
                        <th className="px-3 py-2 font-semibold">Última edição</th>
                      </>
                    )}
                    <th className="px-3 py-2 font-semibold">Situação</th>
                    {(etapa === "resultado_final" || etapa === "revisao") && (
                      <th className="border-l border-fatec-line px-4 py-2 font-semibold">Ações</th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {trabalhosExibidos.map((t) => (
                    <tr
                      key={t.id}
                      className="border-b border-fatec-line last:border-0 hover:bg-fatec-navy-50/60"
                    >
                      {mostrarCheckbox && (
                        <td className="px-3 py-2.5 align-top">
                          <input
                            type="checkbox"
                            checked={selecionados.has(t.id)}
                            onChange={() => alternarSelecao(t.id)}
                            disabled={!podeSelecionar(t)}
                            title={
                              podeSelecionar(t)
                                ? undefined
                                : etapa === "apresentacao"
                                  ? "Ainda aguardando apresentação, ou o grupo empatado não está totalmente resolvido ainda (algum colega de empate sem nota do moderador)"
                                  : "Esse trabalho já segue o fluxo com nota travada ou já foi reavaliado — só os trabalhos legados (sem nota) entram na reavaliação manual"
                            }
                            className="h-4 w-4 rounded border-fatec-line text-fatec-orange-500 focus:ring-fatec-orange-500 disabled:cursor-not-allowed disabled:opacity-30"
                          />
                        </td>
                      )}
                      <td className="max-w-[300px] px-3 py-2.5 align-top">
                        <button
                          type="button"
                          onClick={() => setTrabalhoDetalhe(t)}
                          className="text-left"
                        >
                          <p className="line-clamp-2 font-medium leading-snug text-fatec-navy-900 hover:text-fatec-sky-600 hover:underline">
                            {tituloExibicao(t.titulo)}
                          </p>
                        </button>
                        <p className="mt-0.5 truncate text-xs text-fatec-muted">
                          {t.alunoNome}
                          {(t.participantesNomes?.length ?? 0) > 0 &&
                            ` +${t.participantesNomes!.length}`}
                        </p>
                      </td>
                      <td className="px-3 py-2.5 align-top text-fatec-ink">
                        {eventos.find((e) => e.id === t.eventoId)?.nome ?? t.eventoId}
                      </td>
                      <td className="px-3 py-2.5 align-top text-fatec-ink">
                        {t.areaTematica}
                      </td>
                      {etapa !== "submissao" && (
                        <td className="px-3 py-2.5 align-top text-fatec-ink">
                          {t.avaliadorNome ?? "—"}
                        </td>
                      )}
                      {(etapa === "apresentacao" || etapa === "resultado_final") && (
                        <td className="px-3 py-2.5 align-top text-fatec-ink">
                          {t.moderadorNome ?? "—"}
                        </td>
                      )}
                      <td className="px-3 py-2.5 align-top">
                        <StatusBadge status={t.status} />
                      </td>
                      {etapa === "resultado" && (
                        <td className="px-3 py-2.5 text-center align-top font-semibold text-fatec-navy-900">
                          {t.notaAvaliador ?? "—"}
                        </td>
                      )}
                      {etapa === "revisao" && (
                        <td className="px-3 py-2.5 text-center align-top">
                          {typeof t.notaAvaliador === "number" ? (
                            <span className="font-semibold text-fatec-navy-900">{t.notaAvaliador}</span>
                          ) : (
                            <span className="whitespace-nowrap rounded-full bg-fatec-navy-50 px-2 py-0.5 text-xs font-medium text-fatec-muted">
                              Sem nota
                            </span>
                          )}
                        </td>
                      )}
                      {(etapa === "resultado_final" || etapa === "apresentacao") && (
                        <>
                          <td className="px-3 py-2.5 text-center align-top font-semibold text-fatec-navy-900">
                            {t.notaAvaliador ?? "—"}
                          </td>
                          <td className="px-3 py-2.5 text-center align-top font-semibold text-fatec-navy-900">
                            {editandoNotaDes === t.id ? (
                              <div className="flex flex-col items-center gap-1">
                                <input
                                  type="number"
                                  min={7}
                                  max={21}
                                  autoFocus
                                  value={valorNotaDesEditado}
                                  onChange={(e) => setValorNotaDesEditado(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") salvarNotaDesManual(t.id);
                                    if (e.key === "Escape") setEditandoNotaDes(null);
                                  }}
                                  onBlur={() => salvarNotaDesManual(t.id)}
                                  className="w-14 rounded-lg border border-fatec-sky-600 px-1.5 py-0.5 text-center text-sm font-semibold text-fatec-navy-900 outline-none"
                                />
                                {erroNotaDes && (
                                  <span className="whitespace-nowrap text-[11px] font-medium text-rose-600">
                                    {erroNotaDes}
                                  </span>
                                )}
                              </div>
                            ) : perfil?.papel === "admin" ? (
                              <button
                                type="button"
                                onClick={() => abrirEdicaoNotaDes(t)}
                                title="Clique pra corrigir manualmente a nota do desempate"
                                className="rounded-lg px-1.5 py-0.5 transition-colors hover:bg-fatec-navy-50"
                              >
                                {t.notaModerador ?? "—"}
                              </button>
                            ) : (
                              t.notaModerador ?? "—"
                            )}
                          </td>
                        </>
                      )}
                      {etapa === "resultado_final" || etapa === "apresentacao" ? (
                        <td className="px-3 py-2.5 text-center align-top">
                          {t.compareceuApresentacao === true ? (
                            perfil?.papel === "admin" ? (
                              <button
                                type="button"
                                onClick={() => corrigirPresenca(t.id, false)}
                                className="mx-auto flex h-6 w-6 items-center justify-center rounded-full bg-emerald-100 text-emerald-700 transition-colors hover:bg-rose-100 hover:text-rose-700"
                                title="Presente na apresentação — clique para corrigir pra falta"
                              >
                                <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
                              </button>
                            ) : (
                              <span
                                className="mx-auto flex h-6 w-6 items-center justify-center rounded-full bg-emerald-100 text-emerald-700"
                                title="Presente na apresentação"
                              >
                                <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
                              </span>
                            )
                          ) : t.compareceuApresentacao === false ? (
                            perfil?.papel === "admin" ? (
                              <button
                                type="button"
                                onClick={() => corrigirPresenca(t.id, null)}
                                className="mx-auto flex h-6 w-6 items-center justify-center rounded-full bg-rose-100 text-rose-700 transition-colors hover:bg-fatec-navy-100 hover:text-fatec-muted"
                                title="Faltou — perdeu a vaga do pódio — clique para corrigir pra ainda não confirmado"
                              >
                                <X className="h-3.5 w-3.5" strokeWidth={2.5} />
                              </button>
                            ) : (
                              <span
                                className="mx-auto flex h-6 w-6 items-center justify-center rounded-full bg-rose-100 text-rose-700"
                                title="Faltou — perdeu a vaga do pódio"
                              >
                                <X className="h-3.5 w-3.5" strokeWidth={2.5} />
                              </span>
                            )
                          ) : perfil?.papel === "admin" ? (
                            <button
                              type="button"
                              onClick={() => corrigirPresenca(t.id, true)}
                              className="mx-auto flex h-6 w-6 items-center justify-center rounded-full bg-fatec-navy-50 text-fatec-muted transition-colors hover:bg-emerald-100 hover:text-emerald-700"
                              title="Ainda não confirmado pelo moderador — clique para corrigir pra presente"
                            >
                              —
                            </button>
                          ) : (
                            <span
                              className="mx-auto flex h-6 w-6 items-center justify-center rounded-full bg-fatec-navy-50 text-fatec-muted"
                              title="Ainda não confirmado pelo moderador"
                            >
                              —
                            </span>
                          )}
                        </td>
                      ) : etapa === "resultado" ? null : (
                        <>
                          <td className="whitespace-nowrap px-3 py-2.5 align-top font-medium text-fatec-navy-900">
                            {formatarDataHora(t.enviadoEm)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 align-top text-fatec-muted">
                            {formatarData(t.atualizadoEm)}
                          </td>
                        </>
                      )}
                      <td className="whitespace-nowrap px-3 py-2.5 align-top">
                        <CelulaSituacaoPagamento
                          trabalho={t}
                          evento={eventos.find((e) => e.id === t.eventoId)}
                        />
                      </td>
                      {etapa === "revisao" && (
                        <td className="border-l border-fatec-line px-4 py-3 align-top">
                          <button
                            type="button"
                            onClick={() => abrirNotaComissao(t)}
                            className="whitespace-nowrap rounded-lg bg-fatec-orange-500 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-fatec-orange-600"
                          >
                            Dar nota
                          </button>
                        </td>
                      )}
                      {etapa === "resultado_final" && (
                        <td className="border-l border-fatec-line px-4 py-3 align-top">
                          {/* Empatou, voltou da apresentação, ainda sem decisão
                              (2026-09-11): "Premiar" pra quem fica com a vaga do
                              pódio que sobrou, "Aceitar" pra quem participou mas
                              não ficou com ela (nunca é "recusado" só por
                              perder o desempate) — "Recusar" fica separado,
                              só pra reprovação de verdade. */}
                          {t.status === "apresentado" && (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                aria-label="Premiar"
                                title="Premiar — fica com a vaga do pódio, ganha Certificado"
                                onClick={() => decidirResultado(t.id, "premiar")}
                                className="flex h-8 w-8 items-center justify-center rounded-lg text-fatec-orange-600 transition-colors hover:bg-fatec-orange-50"
                              >
                                <Award className="h-4 w-4" strokeWidth={2} />
                              </button>
                              <button
                                type="button"
                                aria-label="Aceitar sem prêmio"
                                title="Aceitar — participou, ganha Declaração"
                                onClick={() => decidirResultado(t.id, "aceitar")}
                                className="flex h-8 w-8 items-center justify-center rounded-lg text-emerald-600 transition-colors hover:bg-emerald-50"
                              >
                                <Check className="h-4 w-4" strokeWidth={2} />
                              </button>
                              <button
                                type="button"
                                aria-label="Recusar"
                                title="Recusar — só pra reprovação de verdade, não pra quem só perdeu o desempate"
                                onClick={() => decidirResultado(t.id, "recusar")}
                                className="flex h-8 w-8 items-center justify-center rounded-lg text-rose-600 transition-colors hover:bg-rose-50"
                              >
                                <X className="h-4 w-4" strokeWidth={2} />
                              </button>
                            </div>
                          )}
                          {t.status === "aceito" && (
                            <div className="flex flex-col items-start gap-2">
                              <span
                                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ${
                                  t.premiado
                                    ? (CORES_POSICAO_PODIO[posicaoPremiado.get(t.id) ?? 0] ??
                                      "bg-fatec-orange-100 text-fatec-orange-700")
                                    : "bg-fatec-navy-50 text-fatec-muted"
                                }`}
                              >
                                {t.premiado && <Award className="h-3 w-3" strokeWidth={2} />}
                                {t.premiado
                                  ? `${posicaoPremiado.get(t.id) ?? "?"}º Premiado`
                                  : "Aceito"}
                              </span>
                              {perfil?.papel === "admin" && (
                                t.certificadoLiberado ? (
                                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                                    <Award className="h-3.5 w-3.5" strokeWidth={1.75} />
                                    Certificado liberado
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => liberarCertificado(t.id)}
                                    className="inline-flex items-center gap-1.5 rounded-lg border border-fatec-line px-2.5 py-1.5 text-xs font-semibold text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50"
                                  >
                                    <Award className="h-3.5 w-3.5" strokeWidth={1.75} />
                                    Liberar certificado
                                  </button>
                                )
                              )}
                            </div>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}

                  {trabalhosFiltrados.length === 0 && (
                    <tr>
                      <td
                        colSpan={10}
                        className="px-4 py-8 text-center text-sm text-fatec-muted"
                      >
                        Nenhum trabalho nesta etapa.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      <Modal
        open={modalEnviar}
        onClose={() => setModalEnviar(false)}
        title={
          etapa === "revisao"
            ? "Enviar para reavaliação"
            : papelAlvoEnvio === "avaliador"
              ? "Enviar para avaliação"
              : "Enviar para desempate"
        }
      >
        <p className="text-sm text-fatec-ink">
          Enviar <span className="font-semibold">{selecionados.size}</span>{" "}
          trabalho(s) selecionado(s) para{" "}
          {etapa === "revisao" ? "reavaliação" : papelAlvoEnvio === "avaliador" ? "avaliação" : "desempate"}.
          {etapa === "revisao" && (
            <>
              {" "}
              A nota anterior (se houver) é descartada — quem receber vai avaliar do zero, como se
              fosse a primeira vez.
            </>
          )}
        </p>

        {!modoManual && pessoasDaArea.length > 0 ? (
          <div className="mt-5 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium text-fatec-navy-900">
                Dividir entre os {papelAlvoEnvio === "avaliador" ? "avaliadores" : "moderadores"} de{" "}
                {areaComumSelecionada}
              </span>
              <button
                type="button"
                onClick={() => {
                  setModoManual(true);
                  setDistribuicao([]);
                }}
                className="flex-none text-xs font-semibold text-fatec-sky-600 hover:text-fatec-navy-800"
              >
                Escolher manualmente
              </button>
            </div>

            <div className="flex flex-col gap-2">
              {distribuicao.map((linha) => (
                <div
                  key={linha.uid}
                  className="flex items-center justify-between gap-3 rounded-xl border border-fatec-line px-4 py-2.5"
                >
                  <span className="truncate text-sm font-medium text-fatec-navy-900">
                    {linha.nome}
                  </span>
                  <div className="flex flex-none items-center gap-2">
                    <button
                      type="button"
                      aria-label={`Diminuir para ${linha.nome}`}
                      onClick={() => ajustarQuantidade(linha.uid, -1)}
                      disabled={linha.quantidade <= 0}
                      className="flex h-7 w-7 items-center justify-center rounded-lg border border-fatec-line text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <Minus className="h-3.5 w-3.5" strokeWidth={2} />
                    </button>
                    <span className="w-6 text-center text-sm font-semibold tabular-nums text-fatec-navy-900">
                      {linha.quantidade}
                    </span>
                    <button
                      type="button"
                      aria-label={`Aumentar para ${linha.nome}`}
                      onClick={() => ajustarQuantidade(linha.uid, 1)}
                      className="flex h-7 w-7 items-center justify-center rounded-lg border border-fatec-line text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50"
                    >
                      <Plus className="h-3.5 w-3.5" strokeWidth={2} />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <p
              className={`text-sm ${
                somaDistribuicao === selecionados.size
                  ? "text-fatec-muted"
                  : "font-medium text-fatec-orange-600"
              }`}
            >
              {somaDistribuicao} / {selecionados.size} trabalhos distribuídos
              {somaDistribuicao !== selecionados.size &&
                " — ajuste os números até bater o total"}
            </p>
          </div>
        ) : (
          <div className="mt-5 flex flex-col gap-3">
            {areaComumSelecionada && pessoasDaArea.length === 0 && (
              <p className="text-sm text-fatec-muted">
                Nenhum {papelAlvoEnvio === "avaliador" ? "avaliador" : "moderador"} cadastrado
                para {areaComumSelecionada} neste evento — escolha manualmente abaixo.
              </p>
            )}

            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium text-fatec-navy-900">
                Marque um ou mais {papelAlvoEnvio === "avaliador" ? "avaliadores" : "moderadores"}
              </span>
              <div className="flex flex-none items-center gap-3">
                {pessoasParaManual.length > 0 && (
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-fatec-sky-600">
                    <input
                      type="checkbox"
                      checked={todosManualMarcados}
                      onChange={alternarTodosManual}
                      className="h-3.5 w-3.5 rounded border-fatec-line text-fatec-orange-500 focus:ring-fatec-sky-600"
                    />
                    Selecionar todos
                  </label>
                )}
                {pessoasDaArea.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setModoManual(false);
                      setDistribuicao(
                        distribuicaoPadrao(
                          pessoasDaArea.map((a) => ({ uid: a.uid, nome: a.nome })),
                          selecionados.size,
                        ),
                      );
                    }}
                    className="flex-none text-xs font-semibold text-fatec-sky-600 hover:text-fatec-navy-800"
                  >
                    Voltar pra divisão automática
                  </button>
                )}
              </div>
            </div>

            {/* Lista com checkbox (2026-10-28, pedido explícito do usuário —
                achado real: "hoje não conseguimos selecionar mais de um
                avaliador por vez sem área temática") — marcar adiciona na
                divisão (1 trabalho reservado pra começar), desmarcar tira;
                os números ajustam com os mesmos botões +/- da divisão
                automática. Scroll porque pode ter 25+ pessoas na lista. */}
            <div className="flex max-h-64 flex-col gap-2 overflow-y-auto">
              {pessoasParaManual.length === 0 && (
                <p className="text-sm text-fatec-muted">
                  Nenhum {papelAlvoEnvio === "avaliador" ? "avaliador" : "moderador"} cadastrado.
                </p>
              )}
              {pessoasParaManual.map((a) => {
                const linha = distribuicao.find((d) => d.uid === a.uid);
                const marcado = !!linha;
                return (
                  <div
                    key={a.uid}
                    className="flex items-center justify-between gap-3 rounded-xl border border-fatec-line px-4 py-2.5"
                  >
                    <label className="flex min-w-0 flex-1 items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={marcado}
                        onChange={() => alternarPessoaManual({ uid: a.uid, nome: a.nome })}
                        className="h-4 w-4 flex-none rounded border-fatec-line text-fatec-orange-500 focus:ring-fatec-sky-600"
                      />
                      <span className="truncate text-sm font-medium text-fatec-navy-900">
                        {a.nome}
                      </span>
                    </label>
                    {marcado && (
                      <div className="flex flex-none items-center gap-2">
                        <button
                          type="button"
                          aria-label={`Diminuir para ${a.nome}`}
                          onClick={() => ajustarQuantidade(a.uid, -1)}
                          disabled={linha.quantidade <= 0}
                          className="flex h-7 w-7 items-center justify-center rounded-lg border border-fatec-line text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <Minus className="h-3.5 w-3.5" strokeWidth={2} />
                        </button>
                        <span className="w-6 text-center text-sm font-semibold tabular-nums text-fatec-navy-900">
                          {linha.quantidade}
                        </span>
                        <button
                          type="button"
                          aria-label={`Aumentar para ${a.nome}`}
                          onClick={() => ajustarQuantidade(a.uid, 1)}
                          className="flex h-7 w-7 items-center justify-center rounded-lg border border-fatec-line text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50"
                        >
                          <Plus className="h-3.5 w-3.5" strokeWidth={2} />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {distribuicao.length > 1 && (
              <button
                type="button"
                onClick={() =>
                  setDistribuicao(
                    distribuicaoPadrao(
                      distribuicao.map(({ uid, nome }) => ({ uid, nome })),
                      selecionados.size,
                    ),
                  )
                }
                className="self-start text-xs font-semibold text-fatec-sky-600 hover:text-fatec-navy-800"
              >
                Dividir igualmente entre os marcados
              </button>
            )}

            <p
              className={`text-sm ${
                somaDistribuicao === selecionados.size
                  ? "text-fatec-muted"
                  : "font-medium text-fatec-orange-600"
              }`}
            >
              {somaDistribuicao} / {selecionados.size} trabalhos distribuídos
              {somaDistribuicao !== selecionados.size &&
                " — marque mais gente ou ajuste os números"}
            </p>
          </div>
        )}

        <AvisoConflitos
          conflitos={planoDistribuicao.conflitos}
          naoAtribuidos={planoDistribuicao.naoAtribuidos}
          automatico={!modoManual && pessoasDaArea.length > 0}
        />

        <div className="mt-6 flex gap-2">
          <button
            type="button"
            onClick={() => setModalEnviar(false)}
            className="rounded-xl border border-fatec-line px-4 py-2.5 text-sm font-semibold text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={confirmarEnvioDistribuido}
            disabled={somaDistribuicao !== selecionados.size}
            className="rounded-xl bg-fatec-orange-500 px-4 py-2.5 text-sm font-semibold text-white shadow-md shadow-fatec-orange-500/25 transition-colors hover:bg-fatec-orange-600 disabled:cursor-not-allowed disabled:bg-fatec-navy-100 disabled:text-fatec-muted"
          >
            Enviar
          </button>
        </div>
      </Modal>

      {/* ⚠ EXCEÇÃO TEMPORÁRIA (2026-11-06) — ver comentário em
        * src/app/api/revisao-externa/convidar/route.ts, remover junto com
        * o resto da feature depois que os legados da X MAC forem
        * reavaliados. */}
      <Modal
        open={modalReavaliacaoExterna}
        onClose={() => setModalReavaliacaoExterna(false)}
        title="Enviar para reavaliação externa"
      >
        <p className="text-sm text-fatec-ink">
          Enviar <span className="font-semibold">{selecionados.size}</span> trabalho(s)
          selecionado(s) pra um professor sem conta no SIGMA. Ele recebe um e-mail com um link
          público (sem login) pra avaliar só esses trabalhos.
        </p>
        <label className="mt-4 flex flex-col gap-1.5">
          <span className="text-sm font-medium text-fatec-navy-900">E-mail do professor</span>
          <input
            type="email"
            value={emailExterno}
            onChange={(e) => setEmailExterno(e.target.value)}
            placeholder="nome@exemplo.com"
            className="rounded-xl border border-fatec-line bg-white px-4 py-2.5 text-sm text-fatec-ink outline-none focus:border-fatec-sky-600"
          />
        </label>
        <label className="mt-3 flex flex-col gap-1.5">
          <span className="text-sm font-medium text-fatec-navy-900">Nome (opcional)</span>
          <input
            value={nomeExterno}
            onChange={(e) => setNomeExterno(e.target.value)}
            placeholder="Pra personalizar o e-mail — ele confirma o próprio nome na primeira vez que abrir o link"
            className="rounded-xl border border-fatec-line bg-white px-4 py-2.5 text-sm text-fatec-ink outline-none focus:border-fatec-sky-600"
          />
        </label>
        {erroExterno && <p className="mt-3 text-sm text-rose-600">{erroExterno}</p>}
        <div className="mt-6 flex gap-2">
          <button
            type="button"
            onClick={() => setModalReavaliacaoExterna(false)}
            className="rounded-xl border border-fatec-line px-5 py-2.5 text-sm font-semibold text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={enviarReavaliacaoExterna}
            disabled={!emailExterno.trim() || enviandoExterno}
            className="rounded-xl bg-fatec-orange-500 px-5 py-2.5 text-sm font-semibold text-white shadow-md shadow-fatec-orange-500/25 transition-colors hover:bg-fatec-orange-600 disabled:cursor-not-allowed disabled:bg-fatec-navy-100 disabled:text-fatec-muted disabled:shadow-none"
          >
            {enviandoExterno ? "Enviando..." : "Enviar convite"}
          </button>
        </div>
      </Modal>

      <Modal
        open={!!notaComissao}
        onClose={() => setNotaComissao(null)}
        title="Nota da comissão organizadora"
      >
        {notaComissao && (
          <div className="flex flex-col gap-5">
            <div>
              <p className="font-medium text-fatec-navy-900">{tituloExibicao(notaComissao.titulo)}</p>
              <p className="text-sm text-fatec-muted">
                {notaComissao.areaTematica} · Avaliador: {notaComissao.avaliadorNome ?? "—"}
              </p>
            </div>
            {notaComissao.comentarioRevisao && (
              <div className="rounded-xl border border-fatec-orange-200 bg-fatec-orange-50 px-4 py-3">
                <p className="text-xs font-semibold text-fatec-orange-700">O que o avaliador tinha pedido</p>
                <p className="mt-1 whitespace-pre-line text-sm text-fatec-ink">{notaComissao.comentarioRevisao}</p>
              </div>
            )}
            <div>
              <p className="text-xs font-semibold text-fatec-muted">Resumo</p>
              <p className="mt-1 max-h-64 overflow-y-auto whitespace-pre-line rounded-xl border border-fatec-line px-4 py-3 text-sm text-fatec-ink">
                {notaComissao.resumo}
              </p>
            </div>
            <div className="flex flex-col gap-4 border-t border-fatec-line pt-5">
              <span className="text-sm font-medium text-fatec-navy-900">
                Critérios (1 a 5 cada — a nota final é a soma)
                {typeof notaComissao.notaAvaliador === "number" && (
                  <span className="font-normal text-fatec-muted">
                    {" "}— já vem marcada a nota do avaliador ({notaComissao.notaAvaliador}/25)
                  </span>
                )}
              </span>
              {CRITERIOS_AVALIACAO.map((c) => (
                <div
                  key={c.key}
                  className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="min-w-0 sm:max-w-sm">
                    <p className="text-sm font-medium text-fatec-navy-900">{c.label}</p>
                    <p className="text-xs text-fatec-muted">{c.descricao}</p>
                  </div>
                  <div className="flex flex-none gap-2">
                    {NOTAS_AVALIACAO.map((n) => (
                      <button
                        key={n.valor}
                        type="button"
                        onClick={() => setNotasComissao((prev) => ({ ...prev, [c.key]: n.valor }))}
                        className={`flex h-9 w-9 items-center justify-center rounded-xl border text-sm font-semibold transition-colors ${
                          notasComissao[c.key] === n.valor
                            ? "border-fatec-orange-500 bg-fatec-orange-500 text-white"
                            : "border-fatec-line text-fatec-navy-900 hover:border-fatec-orange-500/60"
                        }`}
                      >
                        {n.valor}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
              <p className="text-sm text-fatec-muted">
                Total:{" "}
                <span className="font-semibold text-fatec-navy-900">
                  {CRITERIOS_AVALIACAO.reduce((acc, c) => acc + (notasComissao[c.key] ?? 0), 0)}
                </span>{" "}
                / {CRITERIOS_AVALIACAO.length * 5}
              </p>
            </div>
            <p className="text-xs text-fatec-muted">
              Ao salvar, o trabalho vai para a aba Resultado e concorre normalmente.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={salvarNotaComissao}
                disabled={
                  salvandoNotaComissao || !CRITERIOS_AVALIACAO.every((c) => notasComissao[c.key])
                }
                className="rounded-xl bg-fatec-orange-500 px-6 py-2.5 text-sm font-semibold text-white shadow-md shadow-fatec-orange-500/25 transition-colors hover:bg-fatec-orange-600 disabled:cursor-not-allowed disabled:bg-fatec-navy-100 disabled:text-fatec-muted disabled:shadow-none"
              >
                {salvandoNotaComissao ? "Salvando..." : "Salvar nota"}
              </button>
              <button
                type="button"
                onClick={() => setNotaComissao(null)}
                className="rounded-xl border border-fatec-line px-6 py-2.5 text-sm font-semibold text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50"
              >
                Cancelar
              </button>
            </div>
          </div>
        )}
      </Modal>

      <DetalheTrabalhoModal
        trabalho={trabalhoDetalhe}
        evento={eventos.find((e) => e.id === trabalhoDetalhe?.eventoId)}
        onClose={() => setTrabalhoDetalhe(null)}
        onEditar={
          perfil?.papel === "admin"
            ? () => {
                setTrabalhoEditando(trabalhoDetalhe);
                setTrabalhoDetalhe(null);
              }
            : undefined
        }
      />

      {trabalhoEditando && (
        <SubmeterTrabalhoModal
          open={!!trabalhoEditando}
          eventoId={trabalhoEditando.eventoId}
          temTaxa={!!eventos.find((e) => e.id === trabalhoEditando.eventoId)?.valorInscricao}
          eventoNome={eventos.find((e) => e.id === trabalhoEditando.eventoId)?.nome ?? ""}
          areasDisponiveis={eventos.find((e) => e.id === trabalhoEditando.eventoId)?.areasTematicas ?? []}
          areasComplexas={eventos.find((e) => e.id === trabalhoEditando.eventoId)?.areasTematicasComplexas ?? []}
          modalidadesPermitidas={eventos.find((e) => e.id === trabalhoEditando.eventoId)?.modalidadesApresentacao}
          resumoAcademico
          meuUid={user?.uid}
          autorPrincipal={{ nome: trabalhoEditando.alunoNome, souEu: false }}
          modoEdicao
          valoresIniciais={{
            titulo: trabalhoEditando.titulo,
            resumo: trabalhoEditando.resumo,
            palavrasChave: trabalhoEditando.palavrasChave,
            areaTematica: trabalhoEditando.areaTematica,
            modalidadeApresentacao: trabalhoEditando.modalidadeApresentacao,
            nomeOrientador: trabalhoEditando.nomeOrientador,
            nomesCoorientadores: trabalhoEditando.nomesCoorientadores,
            participantes: (trabalhoEditando.participantesUids ?? []).map((uid, i) => ({
              uid,
              nome: trabalhoEditando.participantesNomes?.[i] ?? uid,
            })),
          }}
          onClose={() => setTrabalhoEditando(null)}
          onSubmit={(dados) => salvarEdicaoAdmin(trabalhoEditando, dados)}
        />
      )}

      <Modal
        open={!!pendentesLiberacao}
        onClose={() => setPendentesLiberacao(null)}
        title="Liberar trabalhos para moderadores"
      >
        {pendentesLiberacao && (
          <>
            {pendentesLiberacao.length === 0 ? (
              <p className="text-sm text-fatec-ink">
                Todos os trabalhos empatados foram liberados pros moderadores
                das salas onde já estão. E-mail enviado pra cada um.
              </p>
            ) : (
              <>
                <p className="text-sm text-fatec-ink">
                  {pendentesLiberacao.length} trabalho(s) não deu pra resolver
                  sozinho — precisam de decisão manual (use &quot;Enviar para
                  desempate&quot; só pra esses).
                </p>
                <ul className="mt-3 flex flex-col gap-2">
                  {pendentesLiberacao.map(({ trabalho, motivo }) => (
                    <li
                      key={trabalho.id}
                      className="rounded-xl border border-fatec-orange-200 bg-fatec-orange-50 px-4 py-2.5 text-sm"
                    >
                      <p className="font-medium text-fatec-navy-900">
                        {tituloExibicao(trabalho.titulo)}
                      </p>
                      <p className="mt-0.5 text-fatec-orange-700">{motivo}</p>
                    </li>
                  ))}
                </ul>
              </>
            )}
            <div className="mt-6 flex gap-2">
              <button
                type="button"
                onClick={() => setPendentesLiberacao(null)}
                className="rounded-xl border border-fatec-line px-5 py-2.5 text-sm font-semibold text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50"
              >
                Fechar
              </button>
              {pendentesLiberacao.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSelecionados(new Set(pendentesLiberacao!.map((p) => p.trabalho.id)));
                    setPendentesLiberacao(null);
                  }}
                  className="w-fit rounded-xl bg-fatec-orange-500 px-6 py-2.5 text-sm font-semibold text-white shadow-md shadow-fatec-orange-500/25 transition-colors hover:bg-fatec-orange-600"
                >
                  Selecionar pendentes
                </button>
              )}
            </div>
          </>
        )}
      </Modal>

      <Modal
        open={modalCertificadosPublicos}
        onClose={() => setModalCertificadosPublicos(false)}
        title="Emitir certificados públicos"
      >
        <p className="text-sm text-fatec-ink">
          Mural sem login, igual o de Editais — a pessoa busca pelo nome ou
          título do trabalho e baixa o certificado de apresentação e/ou de
          premiação na hora. Não precisa gerar nem subir nada: assim que o
          trabalho fica &quot;Aceito&quot;/premiado, já aparece lá.
        </p>
        <div className="mt-5 flex items-center justify-between gap-3 rounded-xl border border-fatec-line px-4 py-3">
          <span className="flex items-center gap-2 text-sm font-medium text-fatec-navy-900">
            <span
              className={`h-2 w-2 rounded-full ${
                eventoSelecionado?.certificadosGrupoPublicosAtivo ? "bg-emerald-500" : "bg-fatec-muted"
              }`}
            />
            {eventoSelecionado?.certificadosGrupoPublicosAtivo ? "Ativo" : "Desativado"}
          </span>
          <button
            type="button"
            onClick={() => alternarCertificadosPublicos(!eventoSelecionado?.certificadosGrupoPublicosAtivo)}
            disabled={alternandoCertificadosPublicos}
            className={`rounded-lg px-4 py-2 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
              eventoSelecionado?.certificadosGrupoPublicosAtivo
                ? "border border-fatec-line text-fatec-navy-900 hover:bg-fatec-navy-50"
                : "bg-fatec-orange-500 text-white shadow-md shadow-fatec-orange-500/25 hover:bg-fatec-orange-600"
            }`}
          >
            {alternandoCertificadosPublicos
              ? "Salvando..."
              : eventoSelecionado?.certificadosGrupoPublicosAtivo
                ? "Desativar"
                : "Ativar"}
          </button>
        </div>

        {eventoSelecionado?.certificadosGrupoPublicosAtivo && (
          <div className="mt-4 flex items-center gap-2">
            <input
              readOnly
              value={urlCertificadosPublicos}
              onFocus={(e) => e.currentTarget.select()}
              className="flex-1 truncate rounded-lg border border-fatec-line bg-white px-3 py-2 text-xs text-fatec-ink outline-none"
            />
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(urlCertificadosPublicos);
                setCopiouLinkCertificados(true);
                setTimeout(() => setCopiouLinkCertificados(false), 2000);
              }}
              className="flex-none rounded-lg border border-fatec-line bg-white px-3 py-2 text-xs font-semibold text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50"
            >
              {copiouLinkCertificados ? "Copiado!" : "Copiar link"}
            </button>
          </div>
        )}
      </Modal>

      <Modal
        open={!!resultadoNumeracao || !!erroNumeracao}
        onClose={() => {
          setResultadoNumeracao(null);
          setErroNumeracao(null);
        }}
        title="Numeração dos certificados individuais e de premiação"
      >
        {erroNumeracao && <p className="text-sm text-rose-700">{erroNumeracao}</p>}
        {resultadoNumeracao && (
          <>
            <p className="text-sm text-fatec-ink">
              {resultadoNumeracao.totalPessoas} pessoa(s) numerada(s) — quem já tinha número de
              antes manteve o mesmo, só quem era novo ganhou agora.
            </p>
            {resultadoNumeracao.totalPremiacoes > 0 && (
              <p className="mt-1 text-sm text-fatec-ink">
                {resultadoNumeracao.totalPremiacoes} certificado(s) de premiação numerado(s).
              </p>
            )}
            {resultadoNumeracao.naoPagos > 0 && (
              <p className="mt-1 text-sm text-fatec-muted">
                {resultadoNumeracao.naoPagos} pessoa(s) ficaram de fora por ainda não terem
                pago a inscrição.
              </p>
            )}
            {resultadoNumeracao.primeiroNumero !== null && (
              <p className="mt-3 rounded-xl bg-fatec-navy-50 px-4 py-3 text-sm font-semibold text-fatec-navy-900">
                Números de {resultadoNumeracao.primeiroNumero} até{" "}
                {resultadoNumeracao.ultimoNumero} — esse último é o que avisa pro próximo
                evento continuar a sequência.
              </p>
            )}
          </>
        )}
      </Modal>
    </main>
  );
}
