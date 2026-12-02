"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowDownUp,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileDown,
  Plus,
  QrCode,
  Scale,
  Search,
  Shuffle,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import { arrayRemove, arrayUnion, doc, Timestamp, updateDoc } from "firebase/firestore";
import QRCode from "qrcode";
import type { User } from "firebase/auth";
import { db } from "@/lib/firebase";
import { Sidebar } from "@/components/Sidebar";
import { Modal } from "@/components/Modal";
import { NAV_ADMIN } from "@/lib/navAdmin";
import { navAlunoPara } from "@/lib/navAluno";
import { useRequireAuth } from "@/lib/useRequireAuth";
import { useAuth } from "@/lib/auth";
import { useEventos, type Evento } from "@/lib/data/eventos";
import { useTrabalhos, type Trabalho, type TrabalhoStatus } from "@/lib/data/trabalhos";
import { useUsuarios, garantirCapacidadeAvaliacao } from "@/lib/data/usuarios";
import { conflitoDeInteresse } from "@/lib/conflitoInteresse";
import { useSalasCatalogo, criarSala, removerSala, type SalaEnsalamento } from "@/lib/data/salas";
import {
  useInscritosDoEvento,
  diasConfirmadosCount,
  type InscricaoEvento,
} from "@/lib/data/inscricoes";
import { useMonitoriasSimplesDoAluno } from "@/lib/data/monitores";
import { useSuplentesDoEvento } from "@/lib/data/suplentes";
import { periodosDoEvento, rotuloPeriodo } from "@/lib/periodosPresenca";
import { normalizarBusca, TextoComDestaque } from "@/lib/destaqueBusca";
import { baixarGradeEnsalamentoPdf, baixarGradeBancaPdf } from "@/lib/baixarCertificado";
import {
  diasDoIntervalo,
  montarBancaAutomatica,
  substituirBancaDoEvento,
  salvarOverflowBanca,
  moverBanca,
  useDisponibilidadeDoEvento,
  type RegraPrioridadeBanca,
  type RegraSalaAvaliador,
  type RegraDiaAvaliador,
} from "@/lib/data/bancas";
import {
  useSessoesDoEvento,
  montarGradeAutomatica,
  substituirGradeDoEvento,
  moverTrabalho,
  type GrupoParaGrade,
} from "@/lib/data/sessoes";
import { tituloExibicao } from "@/lib/tituloTrabalho";
import { analisarEmpatesPorArea, STATUS_JA_AVALIADO } from "@/lib/analiseEmpate";

// Universo do ensalamento (2026-11-04, reescrito — pedido explícito do
// usuário: "quero poder gerar a grade de horários sem precisar esperar o
// resultado das avaliações... todo mundo apresenta, o que importa na
// apresentação é só desempatar os empatados, mas os alunos não sabem
// disso"). TODO trabalho apresenta fisicamente no evento, não importa a
// nota — só dois casos ficam de fora: "submissao" (nem foi mandado pro
// avaliador ainda, admin não processou o lote — confirmado explicitamente
// que não entra) e "nao_aceito" (recusado — seja direto pelo avaliador no
// resumo, seja pelo admin no Resultado Final; quem foi recusado nunca
// apresenta).
const STATUS_ELEGIVEIS: TrabalhoStatus[] = [
  "aguardando_avaliacao",
  "revisao",
  "avaliado",
  "entregue_com_atraso",
  "aguardando_apresentacao",
  "apresentado",
  "aceito",
  // Trabalho legado que ganhou nota tarde, fora do pódio (2026-11-05, ver
  // comentário em TrabalhoStatus) — continua apresentando normalmente.
  "revisao_realizada",
];

const LABEL_MODALIDADE: Record<"oral" | "roda_conversa", string> = {
  oral: "Apresentação Oral",
  roda_conversa: "Roda de Conversa",
};

type Grupo = {
  area: string;
  modalidade: "oral" | "roda_conversa";
  trabalhos: Trabalho[];
};

function paraDatetimeLocal(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatarHorario(d: Date): string {
  return d.toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatarDataLonga(d: Date): string {
  return d.toLocaleDateString("pt-BR", { day: "2-digit", month: "long" });
}

function formatarHoraCurta(d: Date): string {
  return d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

/** Horas já garantidas pra essa pessoa com os dias confirmados até agora —
 * mesma conta de /api/certificados (arredonda só no final, trava no total).
 * null quando o evento nem tem carga horária configurada ainda. */
function horasConcedidasAteAgora(evento: Evento, diasConfirmados: number): number | null {
  if (!evento.cargaHoraria) return null;
  if (diasConfirmados === 0) return 0;
  const dias = periodosDoEvento(evento);
  return Math.min(Math.round((diasConfirmados / dias) * evento.cargaHoraria), evento.cargaHoraria);
}

/** Evento "simples" (2026-09-23) não tem trabalho/sala pra alocar — no
 * lugar das abas Salas/Ensalamento, mostra o QR rotativo de confirmação de
 * presença (pra projetar no local do evento) + a lista de quem já
 * confirmou. Busca um código novo a cada 15s (bem dentro da janela de 60s
 * de cada código, ver src/lib/qrPresenca.ts) e redesenha o QR.
 *
 * `inscritos` vem de fora (2026-09-30) — admin/organização lê direto do
 * Firestore (useInscritosDoEvento, tempo real); monitor-aluno não tem
 * permissão de listar a coleção inteira (firestore.rules só libera a
 * própria inscrição pra quem não é staff do evento), então
 * EnsalamentoMonitorView busca por uma rota própria (Admin SDK) e repassa
 * aqui pronto — o componente em si não sabe nem precisa saber a diferença.
 * `modoMonitor` (2026-09-30, pedido explícito do usuário) esconde as horas
 * por pessoa e a seção "Liberar certificados" — monitor ajuda a bater
 * presença, não decide liberação nem precisa ver a conta de horas; o QR + a
 * listagem com os selos por dia (e o hover/clique de auditoria) continuam
 * iguais, é a parte que dá segurança contra alguém girando os dias sozinho
 * pra um amigo. */
function ConfirmacaoPresencaView({
  evento,
  user,
  inscritos,
  modoMonitor = false,
  somenteConsulta = false,
}: {
  evento: Evento;
  user: User | null | undefined;
  inscritos: InscricaoEvento[];
  modoMonitor?: boolean;
  // Evento encerrado aberto só pra consulta (2026-10-21, pedido explícito
  // do usuário — "ver a presença diária sem ter que baixar"): sem QR e sem
  // marcar/desmarcar presença na mão (a ata e os números de certificado já
  // saíram com base nessas presenças). Filtro por dia, busca e o detalhe
  // de horário/quem confirmou continuam iguais.
  somenteConsulta?: boolean;
}) {
  // Selos de presença só mostram o detalhe, nunca alternam — monitor
  // (sempre) e consulta de evento encerrado.
  const travado = modoMonitor || somenteConsulta;
  const [busca, setBusca] = useState("");
  // Filtro por dia/período + ordenação por horário de check-in (2026-10-08,
  // pedido explícito do usuário — "hoje tá muito difícil ficar procurando
  // pra ver quem tem presença em qual dia"). null = sem filtro/sem ordenar
  // (comportamento de sempre). Busca por horário usa o MESMO campo de texto
  // (ver filtrados abaixo) — não é um campo novo, é a mesma busca também
  // comparando contra "HH:mm" de cada confirmação.
  const [filtroDia, setFiltroDia] = useState<number | null>(null);
  const [ordemCheckin, setOrdemCheckin] = useState<"recentes" | "antigos" | null>(null);
  // Paginação da lista de presenças (2026-10-05, pedido explícito do
  // usuário) — só na EXIBIÇÃO, não na leitura: inscritos de um evento são um
  // conjunto já limitado (não é a base inteira, como em /usuarios), e essa
  // tela precisa continuar ao vivo (onSnapshot) pra mostrar presença
  // confirmando na hora durante o check-in — trocar por paginação real no
  // servidor ia custar essa atualização em tempo real por um ganho de
  // leitura bem menor do que em /usuarios. O que pagina aqui é só quantas
  // linhas a tela desenha de uma vez (mais leve de renderizar numa lista
  // longa), os totais (confirmados/pagos) continuam somando todo mundo.
  const [paginaLista, setPaginaLista] = useState(0);
  const TAMANHO_PAGINA_LISTA = 20;
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [erroQr, setErroQr] = useState<string | null>(null);
  // Evento multi-dia (2026-09-30) — admin escolhe manualmente qual dia está
  // projetando; essa escolha decide qual chave de presencasConfirmadas o
  // scan do aluno grava (ver /api/eventos/qr-atual e
  // /api/inscricoes/confirmar-presenca). dataRealizacaoFim ausente = 1 dia,
  // sem seletor, comportamento de sempre (ver diasDoEvento).
  const diasEvento = periodosDoEvento(evento);
  const [diaSelecionado, setDiaSelecionado] = useState(1);
  // Auditoria de fraude (2026-09-30, pedido explícito do usuário, pensando
  // num futuro monitor-aluno com acesso só ao QR desta tela): clicar/passar
  // o mouse num selo de dia já confirmado mostra a data/hora exata daquela
  // confirmação — os 3 dias confirmados em minutos um do outro é bandeira
  // vermelha de alguém girando os dias sozinho pra um amigo em vez de
  // presença real em dias diferentes.
  const [detalheAberto, setDetalheAberto] = useState<{ uid: string; dia: number } | null>(null);
  // Presença manual (2026-09-30, pedido explícito do usuário) — pra quando
  // a pessoa não consegue escanear (câmera com problema, sem internet no
  // local, etc). Só admin/organização (nunca monitor — ver
  // /api/inscricoes/confirmar-presenca-manual, a mesma auditoria por dia
  // que existe pra desconfiar de um monitor mal-intencionado perderia o
  // sentido se o próprio monitor pudesse marcar presença na mão). Clicar
  // no selo do dia já alterna direto, sem confirmação — dá pra desmarcar
  // do mesmo jeito se clicar de novo.
  const [alternandoPresenca, setAlternandoPresenca] = useState<Set<string>>(new Set());
  const [erroPresencaManual, setErroPresencaManual] = useState<string | null>(null);

  async function alternarPresencaManual(uidAlvo: string, dia: number, confirmar: boolean) {
    if (!user) return;
    const chave = `${uidAlvo}:${dia}`;
    setErroPresencaManual(null);
    setAlternandoPresenca((prev) => new Set(prev).add(chave));
    try {
      const idToken = await user.getIdToken();
      const res = await fetch("/api/inscricoes/confirmar-presenca-manual", {
        method: "POST",
        headers: { Authorization: `Bearer ${idToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ eventoId: evento.id, uid: uidAlvo, dia, confirmar }),
      });
      if (!res.ok) {
        const corpo = await res.json().catch(() => null);
        setErroPresencaManual(corpo?.erro ?? "Não foi possível alterar a presença.");
      }
    } catch {
      setErroPresencaManual("Falha de conexão — tente de novo.");
    } finally {
      setAlternandoPresenca((prev) => {
        const next = new Set(prev);
        next.delete(chave);
        return next;
      });
    }
  }

  useEffect(() => {
    if (!user || somenteConsulta) return;
    let cancelado = false;

    async function buscarQr() {
      try {
        const idToken = await user!.getIdToken();
        const res = await fetch(
          `/api/eventos/qr-atual?eventoId=${evento.id}&dia=${diaSelecionado}`,
          { headers: { Authorization: `Bearer ${idToken}` } },
        );
        const corpo = await res.json();
        if (!res.ok) throw new Error(corpo.erro ?? "Não foi possível gerar o QR.");
        const dataUrl = await QRCode.toDataURL(corpo.texto as string, { width: 320, margin: 1 });
        if (!cancelado) {
          setQrDataUrl(dataUrl);
          setErroQr(null);
        }
      } catch (e) {
        if (!cancelado) setErroQr(e instanceof Error ? e.message : "Erro ao gerar o QR.");
      }
    }

    buscarQr();
    const intervalo = setInterval(buscarQr, 15_000);
    return () => {
      cancelado = true;
      clearInterval(intervalo);
    };
  }, [evento.id, user, diaSelecionado, somenteConsulta]);

  const filtrados = useMemo(() => {
    // Chaves de dia relevantes pra uma pessoa, dado o filtro de dia ativo
    // (2026-10-08) — com filtro, só aquele dia; sem filtro, todos os dias
    // que ela tem confirmados. Usado tanto na busca por horário quanto na
    // ordenação por check-in, pra não duplicar a mesma regra duas vezes.
    // Definidas aqui dentro (não no corpo do componente) só pra não precisar
    // listar como dependência do useMemo — já fecham sobre `filtroDia`, que
    // está na lista de dependências abaixo.
    function chavesRelevantes(i: InscricaoEvento): string[] {
      return filtroDia !== null
        ? [String(filtroDia)]
        : Object.keys(i.presencasConfirmadas ?? {});
    }

    function ultimoCheckin(i: InscricaoEvento): Timestamp | null {
      const valores = chavesRelevantes(i)
        .map((c) => i.presencasConfirmadas?.[c])
        .filter((v): v is Timestamp => !!v);
      if (valores.length === 0) return null;
      return valores.reduce((mais, atual) => (atual.toMillis() > mais.toMillis() ? atual : mais));
    }

    const termo = busca.trim().toLowerCase();
    let lista = inscritos;

    if (filtroDia !== null) {
      lista = lista.filter((i) => !!i.presencasConfirmadas?.[String(filtroDia)]);
    }

    if (termo) {
      lista = lista.filter((i) => {
        if (i.nome.toLowerCase().includes(termo) || i.email.toLowerCase().includes(termo)) {
          return true;
        }
        // Busca por horário (2026-10-08, pedido explícito do usuário, além
        // de nome/e-mail) — compara contra "HH:mm" de cada confirmação
        // relevante, então "17:" ou "17:3" acha quem confirmou nesse
        // intervalo.
        return chavesRelevantes(i).some((chave) => {
          const ts = i.presencasConfirmadas?.[chave];
          if (!ts) return false;
          const hhmm = ts.toDate().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
          return hhmm.includes(termo);
        });
      });
    }

    if (ordemCheckin) {
      lista = [...lista].sort((a, b) => {
        const ta = ultimoCheckin(a);
        const tb = ultimoCheckin(b);
        // Quem não tem check-in (no filtro atual) sempre vai pro fim,
        // independente da direção escolhida — não tem horário pra comparar.
        if (!ta && !tb) return 0;
        if (!ta) return 1;
        if (!tb) return -1;
        const recentesPrimeiro = tb.toMillis() - ta.toMillis();
        return ordemCheckin === "recentes" ? recentesPrimeiro : -recentesPrimeiro;
      });
    }

    return lista;
  }, [inscritos, busca, filtroDia, ordemCheckin]);

  useEffect(() => {
    setPaginaLista(0);
  }, [busca, filtroDia, ordemCheckin]);

  const totalPaginasLista = Math.max(1, Math.ceil(filtrados.length / TAMANHO_PAGINA_LISTA));
  const paginaListaAtual = Math.min(paginaLista, totalPaginasLista - 1);
  const visiveis = filtrados.slice(
    paginaListaAtual * TAMANHO_PAGINA_LISTA,
    paginaListaAtual * TAMANHO_PAGINA_LISTA + TAMANHO_PAGINA_LISTA,
  );

  // "Confirmados" (resumo de apoio no card de liberar + cabeçalho da lista)
  // conta quem tem PELO MENOS 1 dia confirmado — mesmo critério mínimo da
  // liberação do certificado (ver /api/certificados). Evento de 1 dia dá no
  // mesmo de antes (só existe a chave "1").
  const confirmados = inscritos.filter((i) => diasConfirmadosCount(i) > 0).length;

  return (
    <div className="flex flex-col gap-6">
      {somenteConsulta && (
        <p className="rounded-2xl border border-fatec-line bg-fatec-navy-50 px-5 py-3 text-sm text-fatec-navy-900">
          Evento encerrado — só consulta. Use o filtro abaixo pra ver quem
          esteve presente em cada {evento.periodosPresenca ? "período" : "dia"}.
        </p>
      )}
      {!somenteConsulta && (
      <section className="flex flex-col items-center gap-4 rounded-2xl border border-fatec-line bg-white p-8 text-center">
        <span className="flex items-center gap-1.5 text-sm font-semibold uppercase tracking-[-0.01em] text-fatec-sky-600">
          <QrCode className="h-4 w-4" strokeWidth={2} />
          QR de confirmação de presença
        </span>
        <p className="max-w-md text-sm text-fatec-muted">
          Deixe essa tela projetada ou visível no local do evento. Cada
          inscrito escaneia com o celular pra confirmar presença — o código
          muda sozinho a cada minuto, então um print antigo não funciona
          mais.
        </p>
        {diasEvento > 1 && (
          <div className="flex flex-col items-center gap-2">
            <span className="text-xs font-semibold uppercase tracking-[-0.01em] text-fatec-muted">
              Dia projetado agora
            </span>
            <div className="flex flex-wrap items-center justify-center gap-2">
              {Array.from({ length: diasEvento }, (_, i) => i + 1).map((dia) => (
                <button
                  key={dia}
                  type="button"
                  onClick={() => setDiaSelecionado(dia)}
                  className={`rounded-xl px-4 py-2 text-sm font-semibold transition-colors ${
                    diaSelecionado === dia
                      ? "bg-fatec-orange-500 text-white"
                      : "border border-fatec-line text-fatec-navy-900 hover:bg-fatec-navy-50"
                  }`}
                >
                  {rotuloPeriodo(evento, dia)}
                </button>
              ))}
            </div>
          </div>
        )}
        {qrDataUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={qrDataUrl} alt="QR de confirmação de presença" className="h-80 w-80" />
        ) : (
          <div className="flex h-80 w-80 items-center justify-center rounded-xl bg-fatec-navy-50 text-sm text-fatec-muted">
            {erroQr ?? "Gerando QR..."}
          </div>
        )}
      </section>
      )}

      {/* "Liberar certificados" foi removido daqui (2026-10-19, pedido
          explícito do usuário — nova regra: só libera depois de encerrado,
          ver /api/certificados/liberar) — ficou inalcançável nessa tela,
          porque encerrado já some do seletor de evento (topo do arquivo).
          Mora só em Eventos → Certificado agora, que lista encerrado
          também. */}

      <section className="rounded-2xl border border-fatec-line bg-white p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold text-fatec-navy-900">
            Presenças
            <span className="font-normal text-fatec-muted">
              ({confirmados}/{inscritos.length} confirmadas)
            </span>
          </h2>
          <div className="relative sm:w-72">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-fatec-muted"
              strokeWidth={1.75}
            />
            <input
              type="text"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Buscar por nome, e-mail ou horário (ex.: 17:00)"
              className="w-full rounded-xl border border-fatec-line bg-white py-2.5 pl-10 pr-4 text-sm text-fatec-ink placeholder:text-fatec-muted/70 outline-none transition-colors focus:border-fatec-sky-600"
            />
          </div>
        </div>

        {/* Filtro por dia/período + ordenação por check-in (2026-10-08,
            pedido explícito do usuário — "hoje tá muito difícil ficar
            procurando pra ver quem tem presença em qual dia"). Clicar de
            novo no mesmo selo tira o filtro (alterna, não é só "ligar"). */}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {diasEvento > 1 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-semibold uppercase tracking-[-0.01em] text-fatec-muted">
                Filtrar:
              </span>
              {Array.from({ length: diasEvento }, (_, idx) => idx + 1).map((dia) => (
                <button
                  key={dia}
                  type="button"
                  onClick={() => setFiltroDia((atual) => (atual === dia ? null : dia))}
                  className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${
                    filtroDia === dia
                      ? "bg-fatec-orange-500 text-white"
                      : "border border-fatec-line text-fatec-navy-900 hover:bg-fatec-navy-50"
                  }`}
                >
                  {evento.periodosPresenca ? "P" : "D"}
                  {dia}
                  {/* Quantos confirmaram nesse dia (2026-10-21) — resumo
                      diário de bate-olho, sem filtrar um por um. */}
                  <span className="ml-1 font-normal opacity-80">
                    · {inscritos.filter((i) => !!i.presencasConfirmadas?.[String(dia)]).length}
                  </span>
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            onClick={() =>
              setOrdemCheckin((atual) =>
                atual === null ? "recentes" : atual === "recentes" ? "antigos" : null,
              )
            }
            className={`ml-auto flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${
              ordemCheckin
                ? "bg-fatec-sky-100 text-fatec-sky-600"
                : "border border-fatec-line text-fatec-navy-900 hover:bg-fatec-navy-50"
            }`}
          >
            <ArrowDownUp className="h-3.5 w-3.5" strokeWidth={2} />
            {ordemCheckin === "recentes"
              ? "Check-in: mais recentes primeiro"
              : ordemCheckin === "antigos"
                ? "Check-in: mais antigos primeiro"
                : "Ordenar por check-in"}
          </button>
        </div>

        {!travado && (
          <p className="mt-2 text-xs text-fatec-muted">
            Não deu pra escanear o QR? Clique no selo do dia pra marcar (ou
            desmarcar) a presença na mão.
          </p>
        )}
        {erroPresencaManual && (
          <p className="mt-2 rounded-xl bg-rose-50 px-4 py-2.5 text-sm text-rose-700">
            {erroPresencaManual}
          </p>
        )}

        {/* overflow-hidden removido (2026-10-07, achado do usuário) — cortava
            o balão "Dia X confirmado" de quem ficasse na borda da lista
            (primeira linha abrindo pra cima, ou — depois de filtrar a busca
            — a mesma linha virando a ÚLTIMA e cortando embaixo com a
            correção anterior). Nenhuma linha tem fundo de hover (só a
            borda/divide-y), então não tem nada pra "vazar" feio sem essa
            classe — era só isso que cortava o balão. */}
        <div className="mt-4 flex flex-col divide-y divide-fatec-line rounded-xl border border-fatec-line">
          {visiveis.map((i) => {
            const diasConfirmadosPessoa = diasConfirmadosCount(i);
            const horas = horasConcedidasAteAgora(evento, diasConfirmadosPessoa);
            return (
            <div key={i.uid} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-3">
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <span className="flex h-8 w-8 flex-none items-center justify-center rounded-full bg-fatec-navy-800 text-xs font-semibold text-white">
                  {(i.nome || "?").slice(0, 2).toUpperCase()}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-fatec-navy-900">{i.nome}</p>
                  <p className="truncate text-xs text-fatec-muted">{i.email}</p>
                </div>
              </div>
              <div className="flex flex-none flex-wrap items-center gap-1.5 pl-11 sm:justify-end sm:pl-0">
              {!modoMonitor && horas !== null && (
                <span className="flex-none rounded-full bg-fatec-navy-50 px-2.5 py-1 text-xs font-semibold text-fatec-navy-800">
                  {horas}h
                </span>
              )}
              {diasEvento > 1 ? (
                <div className="flex flex-none flex-wrap items-center justify-end gap-1.5">
                  {Array.from({ length: diasEvento }, (_, idx) => idx + 1).map((dia) => {
                    const timestamp = i.presencasConfirmadas?.[String(dia)];
                    const confirmado = !!timestamp;
                    const aberto = detalheAberto?.uid === i.uid && detalheAberto?.dia === dia;
                    const emAndamento = alternandoPresenca.has(`${i.uid}:${dia}`);
                    return (
                      <div key={dia} className="group relative">
                        <button
                          type="button"
                          disabled={travado ? !confirmado : emAndamento}
                          onClick={() => {
                            if (travado) {
                              setDetalheAberto(aberto ? null : confirmado ? { uid: i.uid, dia } : null);
                            } else {
                              alternarPresencaManual(i.uid, dia, !confirmado);
                            }
                          }}
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                            confirmado
                              ? "bg-emerald-100 text-emerald-700 hover:bg-emerald-200"
                              : travado
                                ? "cursor-default bg-fatec-navy-50 text-fatec-muted"
                                : "bg-fatec-navy-50 text-fatec-muted hover:bg-fatec-navy-100"
                          }`}
                        >
                          {confirmado ? (
                            <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={2} />
                          ) : (
                            <Clock className="h-3.5 w-3.5" strokeWidth={2} />
                          )}
                          {evento.periodosPresenca ? "P" : "D"}
                          {dia}
                        </button>
                        {confirmado && timestamp && (
                          <div
                            className={`absolute bottom-full left-1/2 z-10 mb-1.5 w-max -translate-x-1/2 rounded-lg bg-fatec-navy-900 px-2.5 py-1.5 text-xs font-medium text-white shadow-lg transition-opacity ${
                              aberto
                                ? "opacity-100"
                                : "pointer-events-none opacity-0 group-hover:opacity-100"
                            }`}
                          >
                            {rotuloPeriodo(evento, dia)} confirmado
                            <br />
                            {timestamp.toDate().toLocaleString("pt-BR", {
                              day: "2-digit",
                              month: "2-digit",
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                            {(() => {
                              const por = i.presencasConfirmadasPor?.[String(dia)];
                              if (!por) return null;
                              return (
                                <>
                                  {" · "}
                                  {por.tipo === "manual" ? `manual (${por.nome})` : por.nome}
                                </>
                              );
                            })()}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                (() => {
                  const confirmado1 = !!i.presencasConfirmadas?.["1"];
                  const conteudo = confirmado1 ? (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={2} />
                      Confirmada
                    </>
                  ) : (
                    <>
                      <Clock className="h-3.5 w-3.5" strokeWidth={2} />
                      Aguardando
                    </>
                  );
                  if (travado) {
                    return (
                      <span
                        className={`flex-none inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${
                          confirmado1
                            ? "bg-emerald-100 text-emerald-700"
                            : "bg-fatec-navy-50 text-fatec-muted"
                        }`}
                      >
                        {conteudo}
                      </span>
                    );
                  }
                  const emAndamento1 = alternandoPresenca.has(`${i.uid}:1`);
                  return (
                    <button
                      type="button"
                      disabled={emAndamento1}
                      onClick={() => alternarPresencaManual(i.uid, 1, !confirmado1)}
                      className={`flex-none inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                        confirmado1
                          ? "bg-emerald-100 text-emerald-700 hover:bg-emerald-200"
                          : "bg-fatec-navy-50 text-fatec-muted hover:bg-fatec-navy-100"
                      }`}
                    >
                      {conteudo}
                    </button>
                  );
                })()
              )}
              </div>
            </div>
            );
          })}
          {filtrados.length === 0 && (
            <p className="px-4 py-3 text-sm text-fatec-muted">Ninguém encontrado.</p>
          )}
        </div>

        {totalPaginasLista > 1 && (
          <div className="mt-3 flex items-center justify-between">
            <span className="text-xs text-fatec-muted">
              Página {paginaListaAtual + 1} de {totalPaginasLista}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPaginaLista((p) => Math.max(0, p - 1))}
                disabled={paginaListaAtual === 0}
                className="flex items-center gap-1 rounded-xl border border-fatec-line px-3 py-2 text-sm font-semibold text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <ChevronLeft className="h-4 w-4" strokeWidth={1.75} />
                Anterior
              </button>
              <button
                type="button"
                onClick={() => setPaginaLista((p) => Math.min(totalPaginasLista - 1, p + 1))}
                disabled={paginaListaAtual >= totalPaginasLista - 1}
                className="flex items-center gap-1 rounded-xl border border-fatec-line px-3 py-2 text-sm font-semibold text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Próxima
                <ChevronRight className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

// Minúsculo e sem acento — mesmo critério de busca usado em
// OrientadorPicker/colega (2026-11-27).
function semAcento(texto: string): string {
  return (texto ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

type CandidatoAvaliadorEdicao = { uid: string; nome: string; suplente: boolean };

/** Busca com autocompletar pra escolher avaliador na edição manual da
 * banca (2026-11-27, pedido explícito do usuário — "no editar poderia ser
 * um input de pesquisa não um de selecionar, é muita gente") — antes era
 * um <select> com todo mundo disponível naquele dia, que ficava enorme.
 * Candidatos incluem suplentes (tag própria na sugestão) junto de quem já
 * marcou disponibilidade — ver EnsalamentoBancaView. */
function BuscaAvaliadorEdicao({
  candidatos,
  valorUid,
  nomeSelecionado,
  onSelecionar,
  onLimpar,
  placeholder,
}: {
  candidatos: CandidatoAvaliadorEdicao[];
  valorUid: string;
  nomeSelecionado: string;
  onSelecionar: (c: CandidatoAvaliadorEdicao) => void;
  onLimpar: () => void;
  placeholder: string;
}) {
  const [busca, setBusca] = useState("");
  const termo = semAcento(busca);
  const sugestoes = termo ? candidatos.filter((c) => semAcento(c.nome).includes(termo)).slice(0, 8) : [];

  if (valorUid) {
    return (
      <div className="flex items-center gap-1.5 rounded-lg border border-fatec-line bg-fatec-navy-50 px-2 py-1.5 text-xs">
        <span className="max-w-[9rem] truncate">{nomeSelecionado}</span>
        <button
          type="button"
          aria-label="Trocar"
          onClick={onLimpar}
          className="shrink-0 text-fatec-muted hover:text-fatec-navy-900"
        >
          <X className="h-3 w-3" strokeWidth={2} />
        </button>
      </div>
    );
  }

  return (
    <div className="relative">
      <input
        type="text"
        value={busca}
        onChange={(e) => setBusca(e.target.value)}
        placeholder={placeholder}
        className="w-32 rounded-lg border border-fatec-line bg-white px-2 py-1.5 text-xs outline-none focus:border-fatec-sky-600"
      />
      {sugestoes.length > 0 && (
        <div className="absolute inset-x-0 top-full z-10 mt-1 max-h-48 w-56 overflow-y-auto rounded-lg border border-fatec-line bg-white shadow-lg">
          {sugestoes.map((c) => (
            <button
              key={c.uid}
              type="button"
              onClick={() => {
                onSelecionar(c);
                setBusca("");
              }}
              className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-fatec-navy-50"
            >
              <span className="truncate">{c.nome}</span>
              {c.suplente && (
                <span className="flex-none rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700">
                  Suplente
                </span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// Mesmo cálculo de src/app/avaliador/banca/page.tsx e src/app/trabalhos/
// page.tsx (2026-11-30, pedido explícito do usuário — "a hora da
// apresentação depois da data") — duplicado de propósito, cada arquivo é
// um componente client separado, sem um lugar compartilhado pra isso ainda.
function somarMinutosBanca(horario: string, minutos: number): string {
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
    const ini = somarMinutosBanca(horarioInicioBanca, horarioIndex * duracaoBancaMinutos);
    const fim = somarMinutosBanca(horarioInicioBanca, (horarioIndex + 1) * duracaoBancaMinutos);
    return `${ini}–${fim}`;
  }
  return `Horário ${horarioIndex + 1}`;
}

// Ensalamento de banca de TCC (2026-11-16, pedido explícito do usuário) —
// bem diferente do ensalamento por sala×horário abaixo: cruza
// disponibilidade (dia×pessoa, ver src/lib/data/bancas.ts) em vez de
// sala×horário, e cada trabalho ganha 1 dia + os 2 avaliadores (o
// orientador já é fixo, ver orientadorUid no próprio trabalho). Reaproveita
// só o SHELL (cabeçalho/seletor de evento) de EnsalamentoAdminView — o
// conteúdo é inteiramente próprio.
function EnsalamentoBancaView({
  evento,
  trabalhos,
}: {
  evento: Evento;
  trabalhos: Trabalho[];
}) {
  const { user } = useAuth();
  const { disponibilidades } = useDisponibilidadeDoEvento(evento.id);
  // Suplentes (2026-11-27, pedido explícito do usuário) — professor de
  // sobreaviso, selecionável na edição manual da banca mesmo sem ter
  // marcado disponibilidade nesse dia (o ponto dele é justamente cobrir
  // um buraco de última hora, não ficar preso ao calendário normal de
  // disponibilidade).
  const { suplentes } = useSuplentesDoEvento(evento.id);
  const dias = useMemo(
    () => diasDoIntervalo(evento.dataRealizacao ?? "", evento.dataRealizacaoFim ?? ""),
    [evento.dataRealizacao, evento.dataRealizacaoFim],
  );

  // Ordem da lista (2026-12-01, pedido explícito do usuário — "ordene o
  // ensalamento por dia, horário e sala, fica tipo dia 30/11 sala 1 19h,
  // embaixo 30/11 sala 2 19h") — por HORÁRIO antes de sala (não o
  // contrário): mesma hora, salas lado a lado, antes de passar pro próximo
  // horário. Quem ainda não tem banca marcada (dia/horário ausentes) cai
  // no fim, sem bagunçar quem já está marcado.
  const trabalhosOrdenados = useMemo(
    () =>
      [...trabalhos].sort((a, b) => {
        const diaA = a.bancaData ?? "9999-99-99";
        const diaB = b.bancaData ?? "9999-99-99";
        if (diaA !== diaB) return diaA.localeCompare(diaB);
        const horarioA = a.bancaHorarioIndex ?? 999;
        const horarioB = b.bancaHorarioIndex ?? 999;
        if (horarioA !== horarioB) return horarioA - horarioB;
        return (a.bancaSala ?? 999) - (b.bancaSala ?? 999);
      }),
    [trabalhos],
  );

  // Busca (2026-12-02, pedido explícito do usuário — "precisamos de uma
  // barra de pesquisa que pesquise por titulo nome do aluno nome do
  // orientador e nome dos avaliadores para facilitar") — mesmo padrão
  // `.toLowerCase().includes()` já usado em trabalhos/page.tsx, mas
  // ignorando acento (normalizarBusca) pra não falhar quando o termo
  // digitado vem sem acento e o nome guardado tem.
  const [buscaBanca, setBuscaBanca] = useState("");
  const trabalhosFiltrados = useMemo(() => {
    const termo = normalizarBusca(buscaBanca.trim());
    if (!termo) return trabalhosOrdenados;
    return trabalhosOrdenados.filter((t) => {
      const nomesAlunos = [t.alunoNome, ...(t.participantesNomes ?? [])];
      return (
        normalizarBusca(t.titulo ?? "").includes(termo) ||
        nomesAlunos.some((nome) => normalizarBusca(nome ?? "").includes(termo)) ||
        normalizarBusca(t.nomeOrientador ?? "").includes(termo) ||
        (t.bancaAvaliadores ?? []).some((a) => normalizarBusca(a.nome ?? "").includes(termo))
      );
    });
  }, [trabalhosOrdenados, buscaBanca]);

  // PDF da banca agrupado por sala, pra enviar aos alunos (2026-11-24,
  // pedido explícito do usuário — "pode ser um pdf depois para enviarmos
  // pros alunos e uma lista por sala não separado por dias") — ver
  // /api/ensalamento/pdf-banca. A grade na tela foi removida a pedido do
  // próprio usuário ("essa grade por sala, não precisa").
  const [gerandoPdfBanca, setGerandoPdfBanca] = useState(false);
  const [erroPdfBanca, setErroPdfBanca] = useState<string | null>(null);
  async function gerarPdfBanca() {
    if (!user) return;
    setGerandoPdfBanca(true);
    setErroPdfBanca(null);
    const resultado = await baixarGradeBancaPdf(user, evento.id);
    if (!resultado.ok) setErroPdfBanca(resultado.erro);
    setGerandoPdfBanca(false);
  }

  const [gerando, setGerando] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  const [verOverflow, setVerOverflow] = useState(false);
  const [editandoId, setEditandoId] = useState<string | null>(null);
  const [edicaoDia, setEdicaoDia] = useState("");
  const [edicaoAvaliador1, setEdicaoAvaliador1] = useState("");
  const [edicaoAvaliador2, setEdicaoAvaliador2] = useState("");

  // Config de capacidade por dia (2026-11-17, pedido explícito do usuário —
  // "temos que pensar que não pode ter 30 bancas no mesmo dia porque
  // geralmente os professores estão aqui 4h por dia só"). duracaoBanca é
  // só informativo (ajuda a decidir o número de maxBancas, não entra em
  // conta — diferente do duracaoApresentacaoMinutos do Evento MAC, que
  // divide uma janela de horário de verdade); maxBancas é o teto de
  // verdade, usado tanto por montarBancaAutomatica quanto pelo aviso na
  // edição manual abaixo.
  const [duracaoBancaForm, setDuracaoBancaForm] = useState(
    evento.duracaoBancaMinutos != null ? String(evento.duracaoBancaMinutos) : "",
  );
  const [maxBancasForm, setMaxBancasForm] = useState(
    evento.maxBancasPorDia != null ? String(evento.maxBancasPorDia) : "",
  );
  // Grade "Horário × Sala" (2026-11-24, pedido explícito do usuário) — ver
  // comentário de numeroSalasBanca em src/lib/data/eventos.ts: só distribui
  // visualmente as bancas já agendadas, não entra no algoritmo.
  const [numeroSalasForm, setNumeroSalasForm] = useState(
    evento.numeroSalasBanca != null ? String(evento.numeroSalasBanca) : "",
  );
  const [horarioInicioForm, setHorarioInicioForm] = useState(evento.horarioInicioBanca ?? "");
  const [salvandoConfigBanca, setSalvandoConfigBanca] = useState(false);
  // Ajuste de estado durante a renderização (mesmo padrão já usado em
  // eventos/page.tsx) — resincroniza o formulário se o evento selecionado
  // mudar (o componente é remontado por evento, então isso cobre só o caso
  // de o próprio documento atualizar via snapshot).
  const [eventoIdDoFormBanca, setEventoIdDoFormBanca] = useState(evento.id);
  if (evento.id !== eventoIdDoFormBanca) {
    setEventoIdDoFormBanca(evento.id);
    setDuracaoBancaForm(evento.duracaoBancaMinutos != null ? String(evento.duracaoBancaMinutos) : "");
    setMaxBancasForm(evento.maxBancasPorDia != null ? String(evento.maxBancasPorDia) : "");
    setNumeroSalasForm(evento.numeroSalasBanca != null ? String(evento.numeroSalasBanca) : "");
    setHorarioInicioForm(evento.horarioInicioBanca ?? "");
  }

  async function salvarConfigBanca() {
    setSalvandoConfigBanca(true);
    try {
      await updateDoc(doc(db, "eventos", evento.id), {
        ...(duracaoBancaForm.trim() ? { duracaoBancaMinutos: Number(duracaoBancaForm) } : {}),
        ...(maxBancasForm.trim() ? { maxBancasPorDia: Number(maxBancasForm) } : {}),
        ...(numeroSalasForm.trim() ? { numeroSalasBanca: Number(numeroSalasForm) } : {}),
        ...(horarioInicioForm.trim() ? { horarioInicioBanca: horarioInicioForm.trim() } : {}),
      });
    } finally {
      setSalvandoConfigBanca(false);
    }
  }

  const maxBancasPorDia = evento.maxBancasPorDia;
  // Teto é POR SALA (2026-11-24, pedido explícito do usuário — ver
  // montarBancaAutomatica em src/lib/data/bancas.ts); o ajuste manual não
  // escolhe sala, então o aviso abaixo compara contra a capacidade TOTAL
  // do dia (teto × nº de salas), não contra o teto sozinho.
  const numeroSalas = Math.max(1, evento.numeroSalasBanca ?? 1);
  const capacidadeTotalDia = maxBancasPorDia != null ? maxBancasPorDia * numeroSalas : null;

  async function gerarBanca() {
    setGerando(true);
    setConfirmando(false);
    try {
      const { bancasNovas, overflow } = montarBancaAutomatica({
        trabalhos: trabalhos
          .filter((t) => t.orientadorUid)
          .map((t) => ({
            id: t.id,
            orientadorUid: t.orientadorUid!,
            nomeOrientador: t.nomeOrientador ?? "",
          })),
        disponibilidades,
        dias,
        maxBancasPorDia,
        numeroSalas: evento.numeroSalasBanca,
        regras: evento.regrasPrioridadeBanca,
        regrasSala: evento.regrasSalaPorAvaliador,
        regrasDia: evento.regrasDiaPorAvaliador,
      });
      await Promise.all([substituirBancaDoEvento(bancasNovas), salvarOverflowBanca(overflow)]);
    } finally {
      setGerando(false);
    }
  }

  // Resumo "X banca(s) montada(s) · Y sem banca" derivado direto dos
  // trabalhos (2026-11-24, pedido explícito do usuário — a mensagem sumia
  // ao atualizar a página, porque só existia em estado do React; agora é
  // só ler o que já está gravado em cada trabalho, sobrevive a reload e
  // atualiza sozinho se alguém editar na mão depois). `semBanca` só conta
  // quem já foi considerado numa geração e tem motivo gravado — um
  // trabalho recém-submetido, nunca processado, não aparece aqui.
  const comBanca = useMemo(() => trabalhos.filter((t) => t.bancaData).length, [trabalhos]);
  const semBanca = useMemo(
    () => trabalhos.filter((t) => !t.bancaData && t.motivoSemBanca),
    [trabalhos],
  );

  // Quantas bancas já estão marcadas em cada dia, SEM contar a que está
  // sendo editada agora (2026-11-17) — usado pra avisar na edição manual
  // quando o dia escolhido já bateu o teto configurado.
  const bancasPorDiaAtual = useMemo(() => {
    const mapa = new Map<string, number>();
    for (const t of trabalhos) {
      if (!t.bancaData || t.id === editandoId) continue;
      mapa.set(t.bancaData, (mapa.get(t.bancaData) ?? 0) + 1);
    }
    return mapa;
  }, [trabalhos, editandoId]);

  // Mapa uid -> Set(dias disponíveis) — usado pra avisar/filtrar na edição
  // manual (2026-11-17, pedido explícito do usuário: "vai ter um aviso que
  // aquele dia não tem como porque os orientadores não vão ter [disponibilidade]?").
  const diasPorUid = useMemo(
    () => new Map(disponibilidades.map((d) => [d.uid, new Set(d.dias)])),
    [disponibilidades],
  );

  function abrirEdicao(t: Trabalho) {
    setEditandoId(t.id);
    setEdicaoDia(t.bancaData ?? dias[0] ?? "");
    setEdicaoAvaliador1(t.bancaAvaliadores?.[0]?.uid ?? "");
    setEdicaoAvaliador2(t.bancaAvaliadores?.[1]?.uid ?? "");
  }

  // Troca de dia na edição manual (2026-11-17) — os avaliadores escolhidos
  // só continuam marcados se ainda estiverem disponíveis no dia novo;
  // senão, limpa (evita salvar sem querer alguém indisponível no dia
  // escolhido só porque a seleção ficou de um dia anterior).
  function mudarDiaEdicao(t: Trabalho, novoDia: string) {
    setEdicaoDia(novoDia);
    if (edicaoAvaliador1 && !diasPorUid.get(edicaoAvaliador1)?.has(novoDia)) setEdicaoAvaliador1("");
    if (edicaoAvaliador2 && !diasPorUid.get(edicaoAvaliador2)?.has(novoDia)) setEdicaoAvaliador2("");
  }

  async function salvarEdicao(t: Trabalho) {
    // Suplente também entra aqui (2026-11-28, achado real — salvar um
    // suplente escolhido gravava o PRÓPRIO UID como nome, porque esse mapa
    // só tinha gente de `disponibilidades`; suplente nunca precisa estar
    // ali, ver `candidatos` acima, que já mistura os dois pra exibir).
    const nomePorUid = new Map([
      ...disponibilidades.map((d) => [d.uid, d.nome] as const),
      ...suplentes.map((s) => [s.uid, s.nome] as const),
    ]);
    const avaliadores = [edicaoAvaliador1, edicaoAvaliador2]
      .filter(Boolean)
      .filter((uid) => uid !== t.orientadorUid)
      .map((uid) => ({ uid, nome: nomePorUid.get(uid) ?? uid }));
    await moverBanca(t.id, edicaoDia, avaliadores);
    // Gatilho (2026-11-28, pedido explícito do usuário) — quem for
    // escolhido aqui (suplente ou não) já garante capacidade de avaliador
    // + atribuição no evento, pra conseguir entrar em "Minhas bancas" e
    // dar nota. Best-effort: organização não tem permissão de editar
    // conta de outra pessoa (ver comentário em garantirCapacidadeAvaliacao),
    // então isso nunca trava o salvar da banca em si.
    await Promise.all(
      avaliadores.map((a) =>
        garantirCapacidadeAvaliacao(a.uid, evento.id, "avaliador").catch(() => {}),
      ),
    );
    setEditandoId(null);
  }

  // Regras de prioridade (2026-11-25, pedido explícito do usuário — caso
  // real de uma aluna grávida que precisava apresentar numa segunda-feira
  // específica). Ficam salvas no próprio evento (ver RegraPrioridadeBanca
  // em src/lib/data/bancas.ts), então reaparecem da próxima vez que alguém
  // abrir o modal "Gerar banca automaticamente" — uma regra por trabalho
  // (criar uma nova pro mesmo trabalho substitui a anterior).
  const regras = evento.regrasPrioridadeBanca ?? [];
  const [mostrarFormRegra, setMostrarFormRegra] = useState(false);
  const [buscaTrabalhoRegra, setBuscaTrabalhoRegra] = useState("");
  const [trabalhoRegraId, setTrabalhoRegraId] = useState("");
  const [prioridadeRegra, setPrioridadeRegra] = useState<RegraPrioridadeBanca["prioridade"]>("alta");
  const [tipoRestricaoRegra, setTipoRestricaoRegra] = useState<
    "dia" | "avaliador" | "evitar_dia" | "evitar_avaliador"
  >("dia");
  const [diaRestricaoRegra, setDiaRestricaoRegra] = useState("");
  const [avaliadorRestricaoRegra, setAvaliadorRestricaoRegra] = useState("");
  const [salvandoRegra, setSalvandoRegra] = useState(false);

  const trabalhoSelecionadoRegra = trabalhos.find((t) => t.id === trabalhoRegraId);
  const resultadosBuscaRegra = useMemo(() => {
    const termo = buscaTrabalhoRegra.trim().toLocaleLowerCase("pt-BR");
    if (!termo || trabalhoSelecionadoRegra) return [];
    return trabalhos
      .filter(
        (t) =>
          t.alunoNome?.toLocaleLowerCase("pt-BR").includes(termo) ||
          t.titulo?.toLocaleLowerCase("pt-BR").includes(termo),
      )
      .slice(0, 8);
  }, [trabalhos, buscaTrabalhoRegra, trabalhoSelecionadoRegra]);

  function rotuloDiaRegra(dataIso: string) {
    return new Date(`${dataIso}T00:00:00`).toLocaleDateString("pt-BR", {
      weekday: "long",
      day: "2-digit",
      month: "long",
    });
  }

  function abrirFormRegra() {
    setMostrarFormRegra(true);
    setBuscaTrabalhoRegra("");
    setTrabalhoRegraId("");
    setPrioridadeRegra("alta");
    setTipoRestricaoRegra("dia");
    setDiaRestricaoRegra(dias[0] ?? "");
    setAvaliadorRestricaoRegra("");
  }

  async function salvarRegra() {
    const t = trabalhoSelecionadoRegra;
    if (!t) return;
    const ehTipoDia = tipoRestricaoRegra === "dia" || tipoRestricaoRegra === "evitar_dia";
    if (ehTipoDia && !diaRestricaoRegra) return;
    if (!ehTipoDia && !avaliadorRestricaoRegra) return;
    const nomeAvaliador = disponibilidades.find((d) => d.uid === avaliadorRestricaoRegra)?.nome ?? "";
    const novaRegra: RegraPrioridadeBanca = {
      id: `${Date.now()}`,
      trabalhoId: t.id,
      alunoNome: t.alunoNome,
      titulo: t.titulo,
      prioridade: prioridadeRegra,
      restricao:
        tipoRestricaoRegra === "dia"
          ? { tipo: "dia", data: diaRestricaoRegra }
          : tipoRestricaoRegra === "evitar_dia"
            ? { tipo: "evitar_dia", data: diaRestricaoRegra }
            : tipoRestricaoRegra === "avaliador"
              ? { tipo: "avaliador", uid: avaliadorRestricaoRegra, nome: nomeAvaliador }
              : { tipo: "evitar_avaliador", uid: avaliadorRestricaoRegra, nome: nomeAvaliador },
    };
    setSalvandoRegra(true);
    try {
      await updateDoc(doc(db, "eventos", evento.id), {
        regrasPrioridadeBanca: [...regras.filter((r) => r.trabalhoId !== t.id), novaRegra],
      });
      setMostrarFormRegra(false);
    } finally {
      setSalvandoRegra(false);
    }
  }

  async function removerRegra(id: string) {
    await updateDoc(doc(db, "eventos", evento.id), {
      regrasPrioridadeBanca: regras.filter((r) => r.id !== id),
    });
  }

  // Prioridade de sala POR PESSOA (2026-11-27, pedido explícito do usuário
  // — "preciso que seja por avaliador também") — separada da lista de
  // regras por trabalho acima: mira o avaliador/orientador, vale em toda
  // banca em que ele(a) entrar. 1 sala por pessoa (criar outra pra mesma
  // pessoa substitui a anterior).
  const regrasSala = evento.regrasSalaPorAvaliador ?? [];
  const [mostrarFormSala, setMostrarFormSala] = useState(false);
  const [avaliadorRegraSala, setAvaliadorRegraSala] = useState("");
  const [salaRegraSala, setSalaRegraSala] = useState("1");
  const [salvandoRegraSala, setSalvandoRegraSala] = useState(false);

  function abrirFormSala() {
    setMostrarFormSala(true);
    setAvaliadorRegraSala("");
    setSalaRegraSala("1");
  }

  async function salvarRegraSala() {
    if (!avaliadorRegraSala) return;
    const pessoa = disponibilidades.find((d) => d.uid === avaliadorRegraSala);
    if (!pessoa) return;
    const novaRegra: RegraSalaAvaliador = {
      id: `${Date.now()}`,
      avaliadorUid: pessoa.uid,
      avaliadorNome: pessoa.nome,
      sala: Number(salaRegraSala),
    };
    setSalvandoRegraSala(true);
    try {
      await updateDoc(doc(db, "eventos", evento.id), {
        regrasSalaPorAvaliador: [
          ...regrasSala.filter((r) => r.avaliadorUid !== pessoa.uid),
          novaRegra,
        ],
      });
      setMostrarFormSala(false);
    } finally {
      setSalvandoRegraSala(false);
    }
  }

  async function removerRegraSala(id: string) {
    await updateDoc(doc(db, "eventos", evento.id), {
      regrasSalaPorAvaliador: regrasSala.filter((r) => r.id !== id),
    });
  }

  // Prioridade de DIA por pessoa (2026-11-27, pedido explícito do usuário —
  // "nas regras dos avaliadores preciso que tenha a regra dos dias também,
  // alta prioridade pro avaliador no dia x") — mesmo padrão de regrasSala
  // acima, só que pro dia (ver limitação honesta em RegraDiaAvaliador,
  // src/lib/data/bancas.ts: só reordena de verdade quando a pessoa é
  // orientadora do trabalho).
  const regrasDia = evento.regrasDiaPorAvaliador ?? [];
  const [mostrarFormDia, setMostrarFormDia] = useState(false);
  const [avaliadorRegraDia, setAvaliadorRegraDia] = useState("");
  const [diaRegraDia, setDiaRegraDia] = useState(dias[0] ?? "");
  const [salvandoRegraDia, setSalvandoRegraDia] = useState(false);

  function abrirFormDia() {
    setMostrarFormDia(true);
    setAvaliadorRegraDia("");
    setDiaRegraDia(dias[0] ?? "");
  }

  async function salvarRegraDia() {
    if (!avaliadorRegraDia || !diaRegraDia) return;
    const pessoa = disponibilidades.find((d) => d.uid === avaliadorRegraDia);
    if (!pessoa) return;
    const novaRegra: RegraDiaAvaliador = {
      id: `${Date.now()}`,
      avaliadorUid: pessoa.uid,
      avaliadorNome: pessoa.nome,
      dia: diaRegraDia,
    };
    setSalvandoRegraDia(true);
    try {
      await updateDoc(doc(db, "eventos", evento.id), {
        regrasDiaPorAvaliador: [
          ...regrasDia.filter((r) => r.avaliadorUid !== pessoa.uid),
          novaRegra,
        ],
      });
      setMostrarFormDia(false);
    } finally {
      setSalvandoRegraDia(false);
    }
  }

  async function removerRegraDia(id: string) {
    await updateDoc(doc(db, "eventos", evento.id), {
      regrasDiaPorAvaliador: regrasDia.filter((r) => r.id !== id),
    });
  }

  // "Editar" virou modal (2026-11-30, pedido explícito do usuário — "agora
  // com o título e a hora, quando clico em editar fica muito ruim, acho
  // que o editar pode abrir um modal bem estruturado e organizado") — era
  // tudo inline na própria linha, muito apertado depois que título/horário
  // entraram na linha de exibição.
  const trabalhoEditando = trabalhos.find((t) => t.id === editandoId);

  return (
    <div className="flex flex-col gap-6">
      <section className="rounded-2xl border border-fatec-line bg-white p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="font-semibold text-fatec-navy-900">Banca de defesa</h2>
              {/* Contagem de trabalhos (2026-11-25, pedido explícito do
                  usuário — "pra não precisar ficar contando"). */}
              <span className="inline-flex items-center rounded-full bg-fatec-navy-100 px-2.5 py-0.5 text-xs font-semibold text-fatec-navy-900">
                {trabalhos.length} trabalho{trabalhos.length === 1 ? "" : "s"}
              </span>
            </div>
            <p className="mt-1 text-sm text-fatec-muted">
              {disponibilidades.length} avaliador(es)/orientador(es) já
              marcaram disponibilidade · {dias.length} dia(s) na janela do
              evento.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setConfirmando(true)}
            disabled={gerando || dias.length === 0}
            className="inline-flex w-fit items-center gap-1.5 rounded-xl bg-fatec-orange-500 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-fatec-orange-600 disabled:cursor-not-allowed disabled:bg-fatec-navy-100 disabled:text-fatec-muted"
          >
            <Wand2 className="h-4 w-4" strokeWidth={1.75} />
            {gerando ? "Gerando..." : "Gerar banca automaticamente"}
          </button>
        </div>
        {(comBanca > 0 || semBanca.length > 0) && (
          <p className="mt-3 text-sm text-fatec-muted">
            <span className="font-semibold text-emerald-700">
              {comBanca} banca(s) montada(s)
            </span>
            {semBanca.length > 0 && (
              <>
                {" · "}
                <button
                  type="button"
                  onClick={() => setVerOverflow(true)}
                  className="inline-flex items-center gap-1 font-semibold text-amber-700 underline decoration-dotted underline-offset-2 hover:text-amber-800"
                >
                  <AlertTriangle className="h-4 w-4" strokeWidth={1.75} />
                  {semBanca.length} sem banca
                </button>{" "}
                — clique para ver o motivo de cada um.
              </>
            )}
            .
          </p>
        )}

        {/* Modal de overflow (2026-11-17, pedido explícito do usuário —
            "deve aparecer um icone embaixo que eu possa clicar e abrir um
            modal para ver o que deu errado"; gravado em cada trabalho
            desde 2026-11-24, pra essa mensagem não sumir ao atualizar a
            página) — lista, por trabalho que não coube em banca nenhuma,
            o motivo específico calculado em montarBancaAutomatica
            (src/lib/data/bancas.ts), não só a contagem. */}
        {semBanca.length > 0 && (
          <Modal open={verOverflow} onClose={() => setVerOverflow(false)} title="Trabalhos sem banca">
            <ul className="flex flex-col gap-3">
              {semBanca.map((trabalho) => (
                <li
                  key={trabalho.id}
                  className="rounded-xl border border-amber-200 bg-amber-50 p-3"
                >
                  <p className="font-semibold text-fatec-navy-900">
                    {[trabalho.alunoNome, ...(trabalho.participantesNomes ?? [])].filter(Boolean).join(", ")}
                  </p>
                  {trabalho.titulo && (
                    <p className="text-xs text-fatec-muted">{tituloExibicao(trabalho.titulo)}</p>
                  )}
                  {trabalho.nomeOrientador && (
                    <p className="text-xs text-fatec-muted">
                      Orientador(a): {trabalho.nomeOrientador}
                    </p>
                  )}
                  <p className="mt-1 text-sm text-amber-800">{trabalho.motivoSemBanca}</p>
                </li>
              ))}
            </ul>
          </Modal>
        )}

        {/* Capacidade por dia (2026-11-17) — ver comentário no estado
            acima. Mesma linha de inputs pequenos, estilo dos campos de
            configuração do Ensalamento de sala mais abaixo neste arquivo. */}
        <div className="mt-4 flex flex-wrap items-end gap-3 border-t border-fatec-line pt-4">
          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-fatec-navy-900">
              Duração de cada banca (min)
            </span>
            <input
              type="number"
              min="0"
              value={duracaoBancaForm}
              onChange={(e) => setDuracaoBancaForm(e.target.value)}
              placeholder="Ex.: 30"
              className="w-28 rounded-lg border border-fatec-line bg-white px-3 py-1.5 text-sm text-fatec-ink placeholder:text-fatec-muted/70 outline-none focus:border-fatec-sky-600"
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-fatec-navy-900">
              Máximo de bancas por sala/dia
            </span>
            <input
              type="number"
              min="0"
              value={maxBancasForm}
              onChange={(e) => setMaxBancasForm(e.target.value)}
              placeholder="Ex.: 8"
              className="w-28 rounded-lg border border-fatec-line bg-white px-3 py-1.5 text-sm text-fatec-ink placeholder:text-fatec-muted/70 outline-none focus:border-fatec-sky-600"
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-fatec-navy-900">
              Nº de salas simultâneas
            </span>
            <input
              type="number"
              min="1"
              value={numeroSalasForm}
              onChange={(e) => setNumeroSalasForm(e.target.value)}
              placeholder="Ex.: 2"
              className="w-28 rounded-lg border border-fatec-line bg-white px-3 py-1.5 text-sm text-fatec-ink placeholder:text-fatec-muted/70 outline-none focus:border-fatec-sky-600"
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-fatec-navy-900">
              Horário de início (opcional)
            </span>
            <input
              type="time"
              value={horarioInicioForm}
              onChange={(e) => setHorarioInicioForm(e.target.value)}
              className="w-28 rounded-lg border border-fatec-line bg-white px-3 py-1.5 text-sm text-fatec-ink outline-none focus:border-fatec-sky-600"
            />
          </label>
          <button
            type="button"
            onClick={salvarConfigBanca}
            disabled={salvandoConfigBanca}
            className="rounded-lg border border-fatec-line px-3.5 py-1.5 text-sm font-semibold text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50 disabled:cursor-not-allowed disabled:text-fatec-muted"
          >
            {salvandoConfigBanca ? "Salvando..." : "Salvar"}
          </button>
          <span className="text-xs text-fatec-muted">
            Teto é POR SALA, não somado — com 2 salas e máximo 8, o dia aceita até 16
            bancas no total (8 em cada sala). Sem máximo configurado, &quot;Gerar
            banca&quot; não limita quantas bancas caem no mesmo dia.
          </span>
        </div>
        {(evento.numeroSalasBanca ?? 0) > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-fatec-line pt-3">
            <p className="flex-1 text-xs text-fatec-muted">
              Com &quot;Nº de salas simultâneas&quot; preenchido, &quot;Gerar banca
              automaticamente&quot; já evita escalar a mesma pessoa em 2 salas no mesmo
              horário (ela pode, sim, ter bancas diferentes em horários diferentes no
              mesmo dia). Um ajuste manual depois (&quot;Editar&quot;) não passa por essa
              checagem — a banca editada na mão sai da lista por sala até gerar de novo.
            </p>
            <button
              type="button"
              onClick={gerarPdfBanca}
              disabled={gerandoPdfBanca}
              className="inline-flex w-fit flex-none items-center gap-1.5 rounded-lg border border-fatec-line px-3.5 py-1.5 text-sm font-semibold text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50 disabled:cursor-not-allowed disabled:text-fatec-muted"
            >
              <FileDown className="h-4 w-4" strokeWidth={1.75} />
              {gerandoPdfBanca ? "Gerando..." : "Baixar lista por sala (PDF)"}
            </button>
          </div>
        )}
        {erroPdfBanca && <p className="mt-2 text-xs font-medium text-rose-700">{erroPdfBanca}</p>}
      </section>

      <div className="flex items-center gap-2 rounded-xl border border-fatec-line bg-white px-4 py-2.5 sm:w-96">
        <Search className="h-4 w-4 flex-none text-fatec-muted" strokeWidth={1.75} />
        <input
          value={buscaBanca}
          onChange={(e) => setBuscaBanca(e.target.value)}
          placeholder="Buscar por título, aluno, orientador ou avaliador"
          className="min-w-0 flex-1 bg-transparent text-sm text-fatec-ink placeholder:text-fatec-muted/70 outline-none"
        />
      </div>

      <div className="flex flex-col divide-y divide-fatec-line overflow-hidden rounded-xl border border-fatec-line bg-white">
        {trabalhos.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-fatec-muted">
            Nenhum TCC inscrito nesse evento ainda.
          </p>
        ) : trabalhosFiltrados.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-fatec-muted">
            Nenhum trabalho encontrado para essa busca.
          </p>
        ) : (
          trabalhosFiltrados.map((t) => (
          <div key={t.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-fatec-navy-900">
                {/* TCC em dupla (2026-11-25, achado real — "só vejo o nome
                    da Karla... tem que ter o nome de ambas") — junta o
                    autor principal com os outros autores já confirmados. */}
                {[t.alunoNome, ...(t.participantesNomes ?? [])]
                  .filter((nome): nome is string => Boolean(nome))
                  .map((nome, i, arr) => (
                    <span key={nome}>
                      <TextoComDestaque texto={nome} termo={buscaBanca} />
                      {i < arr.length - 1 ? ", " : ""}
                    </span>
                  ))}
              </p>
              <p className="truncate text-xs text-fatec-muted">
                Orientador(a):{" "}
                <TextoComDestaque texto={t.nomeOrientador ?? "—"} termo={buscaBanca} />
              </p>
              {/* Título do trabalho (2026-11-30, pedido explícito do
                  usuário — "embaixo poderia ter o título do trabalho
                  também"). */}
              {t.titulo && (
                <p className="truncate text-xs text-fatec-muted">
                  <TextoComDestaque texto={tituloExibicao(t.titulo)} termo={buscaBanca} />
                </p>
              )}
            </div>

              <div className="flex flex-none items-center gap-3">
                {t.bancaData ? (
                  <div className="flex flex-col items-end gap-1">
                    <div className="flex items-center gap-1.5">
                      {t.bancaSala != null && (
                        <span className="inline-flex items-center rounded-full bg-fatec-navy-50 px-2 py-0.5 text-xs font-semibold text-fatec-navy-800">
                          Sala {t.bancaSala}
                        </span>
                      )}
                      <span className="text-xs font-semibold text-fatec-navy-900">
                        {new Date(`${t.bancaData}T00:00:00`).toLocaleDateString("pt-BR", {
                          day: "2-digit",
                          month: "2-digit",
                        })}
                        {(() => {
                          const horario = rotuloHorarioBanca(
                            t.bancaHorarioIndex,
                            evento.horarioInicioBanca,
                            evento.duracaoBancaMinutos,
                          );
                          return horario ? ` · ${horario}` : "";
                        })()}
                      </span>
                    </div>
                    <span className="text-xs text-fatec-muted">
                      {t.bancaAvaliadores?.length ? (
                        t.bancaAvaliadores.map((a, i, arr) => (
                          <span key={a.uid}>
                            <TextoComDestaque texto={a.nome} termo={buscaBanca} />
                            {i < arr.length - 1 ? ", " : ""}
                          </span>
                        ))
                      ) : (
                        "sem avaliadores"
                      )}
                    </span>
                  </div>
                ) : (
                  <span className="text-xs text-fatec-muted">Sem banca</span>
                )}
                <button
                  type="button"
                  onClick={() => abrirEdicao(t)}
                  className="rounded-lg border border-fatec-line px-3 py-1.5 text-xs font-semibold text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50"
                >
                  Editar
                </button>
              </div>
          </div>
          ))
        )}
      </div>

      <Modal
        open={!!editandoId}
        onClose={() => setEditandoId(null)}
        title="Editar banca"
      >
        {trabalhoEditando && (
          <div className="flex flex-col gap-4">
            <div className="rounded-xl border border-fatec-line bg-fatec-navy-50/40 p-3">
              <p className="text-sm font-medium text-fatec-navy-900">
                {[trabalhoEditando.alunoNome, ...(trabalhoEditando.participantesNomes ?? [])]
                  .filter(Boolean)
                  .join(", ")}
              </p>
              <p className="mt-0.5 text-xs text-fatec-muted">
                Orientador(a): {trabalhoEditando.nomeOrientador ?? "—"}
              </p>
              {trabalhoEditando.titulo && (
                <p className="mt-0.5 text-xs text-fatec-muted">
                  {tituloExibicao(trabalhoEditando.titulo)}
                </p>
              )}
            </div>

            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-fatec-navy-900">Dia</span>
              <select
                value={edicaoDia}
                onChange={(e) => mudarDiaEdicao(trabalhoEditando, e.target.value)}
                className="rounded-lg border border-fatec-line bg-white px-3 py-2 text-sm outline-none focus:border-fatec-sky-600"
              >
                {dias.map((d) => {
                  const indisponivel =
                    trabalhoEditando.orientadorUid &&
                    !diasPorUid.get(trabalhoEditando.orientadorUid)?.has(d);
                  const noLimite =
                    capacidadeTotalDia != null &&
                    (bancasPorDiaAtual.get(d) ?? 0) >= capacidadeTotalDia;
                  return (
                    <option key={d} value={d}>
                      {new Date(`${d}T00:00:00`).toLocaleDateString("pt-BR")}
                      {indisponivel ? " — orientador(a) indisponível" : ""}
                      {noLimite ? " — já no limite de bancas" : ""}
                    </option>
                  );
                })}
              </select>
            </label>

            {[
              [edicaoAvaliador1, setEdicaoAvaliador1, "Avaliador 1"] as const,
              [edicaoAvaliador2, setEdicaoAvaliador2, "Avaliador 2"] as const,
            ].map(([valor, setValor, rotulo], i) => {
              // Só gente disponível NESSE dia aparece pra escolher
              // (2026-11-17, pedido explícito do usuário) — sem isso dava
              // pra "salvar" um avaliador que nunca marcou esse dia como
              // disponível, sem aviso nenhum. Suplente (2026-11-27) é
              // exceção de propósito — fica de fora do calendário normal
              // de disponibilidade, o ponto dele é cobrir um buraco de
              // última hora.
              const outroEscolhido = i === 0 ? edicaoAvaliador2 : edicaoAvaliador1;
              const disponiveisNesseDia = disponibilidades.filter(
                (d) =>
                  d.uid !== trabalhoEditando.orientadorUid &&
                  d.uid !== outroEscolhido &&
                  d.dias.includes(edicaoDia),
              );
              const suplentesCandidatos = suplentes.filter(
                (s) =>
                  s.uid !== trabalhoEditando.orientadorUid &&
                  s.uid !== outroEscolhido &&
                  !disponiveisNesseDia.some((d) => d.uid === s.uid),
              );
              const candidatos: CandidatoAvaliadorEdicao[] = [
                ...disponiveisNesseDia.map((d) => ({
                  uid: d.uid,
                  nome: d.nome,
                  suplente: suplentes.some((s) => s.uid === d.uid),
                })),
                ...suplentesCandidatos.map((s) => ({ uid: s.uid, nome: s.nome, suplente: true })),
              ];
              const nomeSelecionado =
                candidatos.find((c) => c.uid === valor)?.nome ??
                trabalhoEditando.bancaAvaliadores?.find((a) => a.uid === valor)?.nome ??
                valor;
              return (
                <label key={i} className="flex flex-col gap-1.5">
                  <span className="text-xs font-medium text-fatec-navy-900">{rotulo}</span>
                  <BuscaAvaliadorEdicao
                    candidatos={candidatos}
                    valorUid={valor}
                    nomeSelecionado={nomeSelecionado}
                    onSelecionar={(c) => setValor(c.uid)}
                    onLimpar={() => setValor("")}
                    placeholder={`${rotulo}...`}
                  />
                </label>
              );
            })}

            {trabalhoEditando.orientadorUid &&
              !diasPorUid.get(trabalhoEditando.orientadorUid)?.has(edicaoDia) && (
                <p className="text-xs font-medium text-amber-700">
                  ⚠ {trabalhoEditando.nomeOrientador ?? "O orientador(a)"} não marcou
                  disponibilidade nesse dia — só continue se já combinou isso fora do sistema.
                </p>
              )}
            {capacidadeTotalDia != null &&
              (bancasPorDiaAtual.get(edicaoDia) ?? 0) >= capacidadeTotalDia && (
                <p className="text-xs font-medium text-amber-700">
                  ⚠ Esse dia já tem {bancasPorDiaAtual.get(edicaoDia)} banca(s) marcada(s), na
                  capacidade total do dia ({maxBancasPorDia}/sala × {numeroSalas} sala(s) ={" "}
                  {capacidadeTotalDia}) — só continue se os professores topam um horário a mais.
                </p>
              )}
            {(!edicaoAvaliador1 || !edicaoAvaliador2) && (
              <p className="text-xs text-fatec-muted">
                A busca acha quem marcou disponibilidade nesse dia (mude o dia acima se faltar
                opção) ou qualquer suplente do evento, independente do dia.
              </p>
            )}

            <div className="flex items-center justify-end gap-2 border-t border-fatec-line pt-4">
              <button
                type="button"
                onClick={() => setEditandoId(null)}
                className="rounded-xl border border-fatec-line px-4 py-2 text-sm font-semibold text-fatec-navy-900 hover:bg-fatec-navy-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => salvarEdicao(trabalhoEditando)}
                className="rounded-xl bg-fatec-orange-500 px-4 py-2 text-sm font-semibold text-white hover:bg-fatec-orange-600"
              >
                Salvar
              </button>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={confirmando}
        onClose={() => setConfirmando(false)}
        title="Gerar banca automaticamente?"
      >
        <div className="flex flex-col gap-4">
          <p className="text-sm text-fatec-muted">
            Isso substitui a banca de QUALQUER trabalho que já tinha uma —
            os ajustes manuais feitos até agora serão perdidos pros
            trabalhos recalculados.
          </p>

          {/* Regras de prioridade (2026-11-25, pedido explícito do usuário —
              caso real de uma aluna grávida que precisava apresentar numa
              segunda-feira específica). Preferência forte: a geração tenta
              só a restrição pedida pra esse trabalho e, se não der, ele cai
              pro "sem banca" com motivo específico, em vez de ignorar a
              regra ou atropelar outro trabalho. */}
          <div className="flex flex-col gap-3 rounded-xl border border-fatec-line bg-fatec-navy-50/40 p-4">
            <div className="flex items-center justify-between">
              <p className="text-sm font-semibold text-fatec-navy-900">Regras de prioridade</p>
              {!mostrarFormRegra && (
                <button
                  type="button"
                  onClick={abrirFormRegra}
                  disabled={dias.length === 0}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-fatec-orange-600 hover:text-fatec-orange-700 disabled:cursor-not-allowed disabled:text-fatec-muted"
                >
                  <Plus className="h-3.5 w-3.5" strokeWidth={2} />
                  Adicionar regra
                </button>
              )}
            </div>

            {regras.length === 0 && !mostrarFormRegra && (
              <p className="text-xs text-fatec-muted">
                Nenhuma regra — a geração segue só a disponibilidade normal.
              </p>
            )}

            {regras.length > 0 && (
              <ul className="flex flex-col gap-2">
                {regras.map((r) => (
                  <li
                    key={r.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-fatec-line bg-white px-3 py-2 text-xs"
                  >
                    <div>
                      <span
                        className={`mr-1.5 inline-flex rounded-full px-2 py-0.5 font-semibold ${
                          r.prioridade === "alta"
                            ? "bg-red-100 text-red-700"
                            : r.prioridade === "media"
                              ? "bg-amber-100 text-amber-700"
                              : "bg-fatec-navy-100 text-fatec-navy-700"
                        }`}
                      >
                        {r.prioridade === "alta" ? "Alta" : r.prioridade === "media" ? "Média" : "Baixa"}
                      </span>
                      <span className="font-medium text-fatec-navy-900">{r.alunoNome}</span>
                      <span className="text-fatec-muted">
                        {" — "}
                        {r.restricao.tipo === "dia"
                          ? rotuloDiaRegra(r.restricao.data)
                          : r.restricao.tipo === "evitar_dia"
                            ? `evitar ${rotuloDiaRegra(r.restricao.data)}`
                            : r.restricao.tipo === "avaliador"
                              ? `com ${r.restricao.nome}`
                              : `evitar ${r.restricao.nome}`}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => removerRegra(r.id)}
                      className="shrink-0 text-fatec-muted hover:text-red-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {mostrarFormRegra && (
              <div className="flex flex-col gap-3 rounded-lg border border-fatec-line bg-white p-3">
                <div>
                  <label className="text-xs font-medium text-fatec-navy-900">Trabalho (aluno ou título)</label>
                  {trabalhoSelecionadoRegra ? (
                    <div className="mt-1 flex items-center justify-between gap-2 rounded-lg bg-fatec-navy-50 px-3 py-2 text-xs">
                      <span>
                        <span className="font-medium text-fatec-navy-900">
                          {trabalhoSelecionadoRegra.alunoNome}
                        </span>
                        {" — "}
                        {tituloExibicao(trabalhoSelecionadoRegra.titulo)}
                      </span>
                      <button
                        type="button"
                        onClick={() => setTrabalhoRegraId("")}
                        className="shrink-0 font-semibold text-fatec-orange-600 hover:text-fatec-orange-700"
                      >
                        Trocar
                      </button>
                    </div>
                  ) : (
                    <>
                      <input
                        type="text"
                        value={buscaTrabalhoRegra}
                        onChange={(e) => setBuscaTrabalhoRegra(e.target.value)}
                        placeholder="Buscar por nome do aluno ou título..."
                        className="mt-1 w-full rounded-lg border border-fatec-line px-3 py-2 text-xs focus:border-fatec-orange-500 focus:outline-none"
                      />
                      {resultadosBuscaRegra.length > 0 && (
                        <ul className="mt-1 flex max-h-40 flex-col gap-1 overflow-y-auto rounded-lg border border-fatec-line p-1">
                          {resultadosBuscaRegra.map((t) => (
                            <li key={t.id}>
                              <button
                                type="button"
                                onClick={() => setTrabalhoRegraId(t.id)}
                                className="w-full rounded px-2 py-1.5 text-left text-xs hover:bg-fatec-navy-50"
                              >
                                <span className="font-medium text-fatec-navy-900">{t.alunoNome}</span>
                                {" — "}
                                {tituloExibicao(t.titulo)}
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-medium text-fatec-navy-900">Prioridade</label>
                    <select
                      value={prioridadeRegra}
                      onChange={(e) =>
                        setPrioridadeRegra(e.target.value as RegraPrioridadeBanca["prioridade"])
                      }
                      className="mt-1 w-full rounded-lg border border-fatec-line px-3 py-2 text-xs focus:border-fatec-orange-500 focus:outline-none"
                    >
                      <option value="alta">Alta</option>
                      <option value="media">Média</option>
                      <option value="baixa">Baixa</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-xs font-medium text-fatec-navy-900">Tipo de restrição</label>
                    <select
                      value={tipoRestricaoRegra}
                      onChange={(e) =>
                        setTipoRestricaoRegra(
                          e.target.value as "dia" | "avaliador" | "evitar_dia" | "evitar_avaliador",
                        )
                      }
                      className="mt-1 w-full rounded-lg border border-fatec-line px-3 py-2 text-xs focus:border-fatec-orange-500 focus:outline-none"
                    >
                      <option value="dia">Garantir dia específico</option>
                      <option value="avaliador">Garantir avaliador específico</option>
                      <option value="evitar_dia">Evitar dia específico</option>
                      <option value="evitar_avaliador">Evitar avaliador específico</option>
                    </select>
                  </div>
                </div>

                {tipoRestricaoRegra === "dia" || tipoRestricaoRegra === "evitar_dia" ? (
                  <div>
                    <label className="text-xs font-medium text-fatec-navy-900">Dia</label>
                    <select
                      value={diaRestricaoRegra}
                      onChange={(e) => setDiaRestricaoRegra(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-fatec-line px-3 py-2 text-xs focus:border-fatec-orange-500 focus:outline-none"
                    >
                      {dias.map((d) => (
                        <option key={d} value={d}>
                          {rotuloDiaRegra(d)}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div>
                    <label className="text-xs font-medium text-fatec-navy-900">
                      {tipoRestricaoRegra === "evitar_avaliador"
                        ? "Avaliador/orientador a evitar"
                        : "Avaliador/orientador"}
                    </label>
                    <select
                      value={avaliadorRestricaoRegra}
                      onChange={(e) => setAvaliadorRestricaoRegra(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-fatec-line px-3 py-2 text-xs focus:border-fatec-orange-500 focus:outline-none"
                    >
                      <option value="">Selecione...</option>
                      {disponibilidades.map((d) => (
                        <option key={d.uid} value={d.uid}>
                          {d.nome}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setMostrarFormRegra(false)}
                    className="rounded-lg border border-fatec-line px-3 py-1.5 text-xs font-semibold text-fatec-navy-900 hover:bg-fatec-navy-50"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    onClick={salvarRegra}
                    disabled={
                      salvandoRegra ||
                      !trabalhoSelecionadoRegra ||
                      (tipoRestricaoRegra === "dia" || tipoRestricaoRegra === "evitar_dia"
                        ? !diaRestricaoRegra
                        : !avaliadorRestricaoRegra)
                    }
                    className="rounded-lg bg-fatec-orange-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-fatec-orange-600 disabled:cursor-not-allowed disabled:bg-fatec-navy-100 disabled:text-fatec-muted"
                  >
                    {salvandoRegra ? "Salvando..." : "Salvar regra"}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Prioridade de sala POR PESSOA (2026-11-27, pedido explícito do
              usuário — "preciso que seja por avaliador também") — mira o
              avaliador/orientador, não um trabalho: vale em toda banca em
              que ele(a) entrar. Só "tenta primeiro essa sala", nunca trava
              a geração — por isso não tem aviso de "sem banca" aqui. */}
          <div className="flex flex-col gap-3 rounded-xl border border-fatec-line bg-fatec-navy-50/40 p-4">
            <div className="flex items-center justify-between">
              <p className="text-sm font-semibold text-fatec-navy-900">Prioridade de sala por avaliador</p>
              {!mostrarFormSala && (
                <button
                  type="button"
                  onClick={abrirFormSala}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-fatec-orange-600 hover:text-fatec-orange-700"
                >
                  <Plus className="h-3.5 w-3.5" strokeWidth={2} />
                  Adicionar
                </button>
              )}
            </div>

            {regrasSala.length === 0 && !mostrarFormSala && (
              <p className="text-xs text-fatec-muted">
                Nenhuma pessoa com sala fixa — vale pra toda banca em que ela entrar, como
                orientador(a) ou avaliador(a).
              </p>
            )}

            {regrasSala.length > 0 && (
              <ul className="flex flex-col gap-2">
                {regrasSala.map((r) => (
                  <li
                    key={r.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-fatec-line bg-white px-3 py-2 text-xs"
                  >
                    <span>
                      <span className="font-medium text-fatec-navy-900">{r.avaliadorNome}</span>
                      <span className="text-fatec-muted"> — sempre que possível, Sala {r.sala}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => removerRegraSala(r.id)}
                      className="shrink-0 text-fatec-muted hover:text-red-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {mostrarFormSala && (
              <div className="flex flex-col gap-3 rounded-lg border border-fatec-line bg-white p-3">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-medium text-fatec-navy-900">Avaliador/orientador</label>
                    <select
                      value={avaliadorRegraSala}
                      onChange={(e) => setAvaliadorRegraSala(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-fatec-line px-3 py-2 text-xs focus:border-fatec-orange-500 focus:outline-none"
                    >
                      <option value="">Selecione...</option>
                      {disponibilidades.map((d) => (
                        <option key={d.uid} value={d.uid}>
                          {d.nome}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-xs font-medium text-fatec-navy-900">Sala</label>
                    <select
                      value={salaRegraSala}
                      onChange={(e) => setSalaRegraSala(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-fatec-line px-3 py-2 text-xs focus:border-fatec-orange-500 focus:outline-none"
                    >
                      {Array.from({ length: Math.max(1, evento.numeroSalasBanca ?? 1) }, (_, i) => i + 1).map(
                        (n) => (
                          <option key={n} value={n}>
                            Sala {n}
                          </option>
                        ),
                      )}
                    </select>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setMostrarFormSala(false)}
                    className="rounded-lg border border-fatec-line px-3 py-1.5 text-xs font-semibold text-fatec-navy-900 hover:bg-fatec-navy-50"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    onClick={salvarRegraSala}
                    disabled={salvandoRegraSala || !avaliadorRegraSala}
                    className="rounded-lg bg-fatec-orange-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-fatec-orange-600 disabled:cursor-not-allowed disabled:bg-fatec-navy-100 disabled:text-fatec-muted"
                  >
                    {salvandoRegraSala ? "Salvando..." : "Salvar"}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Prioridade de dia POR PESSOA (2026-11-27, pedido explícito do
              usuário — "alta prioridade pro avaliador no dia x") — mesmo
              padrão da sala acima: só "tenta primeiro esse dia", nunca
              trava a geração. */}
          <div className="flex flex-col gap-3 rounded-xl border border-fatec-line bg-fatec-navy-50/40 p-4">
            <div className="flex items-center justify-between">
              <p className="text-sm font-semibold text-fatec-navy-900">Prioridade de dia por avaliador</p>
              {!mostrarFormDia && (
                <button
                  type="button"
                  onClick={abrirFormDia}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-fatec-orange-600 hover:text-fatec-orange-700"
                >
                  <Plus className="h-3.5 w-3.5" strokeWidth={2} />
                  Adicionar
                </button>
              )}
            </div>

            {regrasDia.length === 0 && !mostrarFormDia && (
              <p className="text-xs text-fatec-muted">
                Nenhuma pessoa com dia fixo — funciona de verdade quando ela é
                orientadora do trabalho (o dia só é escolhido depois de saber quem
                avalia, então como avaliadora é só um bônus, sem garantia).
              </p>
            )}

            {regrasDia.length > 0 && (
              <ul className="flex flex-col gap-2">
                {regrasDia.map((r) => (
                  <li
                    key={r.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-fatec-line bg-white px-3 py-2 text-xs"
                  >
                    <span>
                      <span className="font-medium text-fatec-navy-900">{r.avaliadorNome}</span>
                      <span className="text-fatec-muted"> — sempre que possível, {rotuloDiaRegra(r.dia)}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => removerRegraDia(r.id)}
                      className="shrink-0 text-fatec-muted hover:text-red-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {mostrarFormDia && (
              <div className="flex flex-col gap-3 rounded-lg border border-fatec-line bg-white p-3">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-medium text-fatec-navy-900">Avaliador/orientador</label>
                    <select
                      value={avaliadorRegraDia}
                      onChange={(e) => setAvaliadorRegraDia(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-fatec-line px-3 py-2 text-xs focus:border-fatec-orange-500 focus:outline-none"
                    >
                      <option value="">Selecione...</option>
                      {disponibilidades.map((d) => (
                        <option key={d.uid} value={d.uid}>
                          {d.nome}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-xs font-medium text-fatec-navy-900">Dia</label>
                    <select
                      value={diaRegraDia}
                      onChange={(e) => setDiaRegraDia(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-fatec-line px-3 py-2 text-xs focus:border-fatec-orange-500 focus:outline-none"
                    >
                      {dias.map((d) => (
                        <option key={d} value={d}>
                          {rotuloDiaRegra(d)}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setMostrarFormDia(false)}
                    className="rounded-lg border border-fatec-line px-3 py-1.5 text-xs font-semibold text-fatec-navy-900 hover:bg-fatec-navy-50"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    onClick={salvarRegraDia}
                    disabled={salvandoRegraDia || !avaliadorRegraDia || !diaRegraDia}
                    className="rounded-lg bg-fatec-orange-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-fatec-orange-600 disabled:cursor-not-allowed disabled:bg-fatec-navy-100 disabled:text-fatec-muted"
                  >
                    {salvandoRegraDia ? "Salvando..." : "Salvar"}
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={() => setConfirmando(false)}
              className="rounded-xl border border-fatec-line px-5 py-2.5 text-sm font-semibold text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={gerarBanca}
              className="rounded-xl bg-fatec-orange-500 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-fatec-orange-600"
            >
              Gerar banca
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

// Visão admin/organização (2026-09-30, extraído pra ficar ao lado de
// EnsalamentoMonitorView, ver EnsalamentoPage no fim do arquivo) — inalterada
// além do nome, continua com o próprio useRequireAuth (nunca chega a montar
// pra um aluno, o dispatcher já decide antes).
function EnsalamentoAdminView() {
  const { user, perfil, carregando } = useRequireAuth(["admin", "organizacao"]);
  const { eventos } = useEventos(perfil);
  const { trabalhos } = useTrabalhos(perfil, user?.uid);
  // Encerrado some do seletor (2026-10-16, pedido explícito do usuário) —
  // montar grade/confirmar presença é trabalho de evento em andamento,
  // encerrado só ocupa espaço aqui; eventoId só muda pelo próprio
  // dropdown, nunca por URL. "Liberar certificados" de um evento "simples"
  // já encerrado mora em `/eventos` → Certificado (2026-10-19, pedido
  // explícito do usuário — lá SEMPRE lista encerrado, é o lugar certo pra
  // mexer nisso depois que o evento fechou, não aqui).
  // "Ver encerrados" (2026-10-21, pedido explícito do usuário — ver a
  // presença diária de um evento que já fechou, sem baixar nada): só admin,
  // e só evento "simples" encerrado volta pra lista — abre em
  // ConfirmacaoPresencaView com `somenteConsulta` (sem QR, sem marcar na
  // mão). Grade de evento completo encerrado continua fora daqui.
  const [mostrarEncerrados, setMostrarEncerrados] = useState(false);
  const podeVerEncerrados = perfil?.papel === "admin";
  const eventosSelecionaveis = useMemo(
    () =>
      eventos.filter(
        (e) =>
          !e.encerrado || (podeVerEncerrados && mostrarEncerrados && e.tipo === "simples"),
      ),
    [eventos, podeVerEncerrados, mostrarEncerrados],
  );

  const [aba, setAba] = useState<"ensalamento" | "salas">("ensalamento");
  const [eventoId, setEventoId] = useState("");
  const evento = eventos.find((e) => e.id === eventoId);
  const modalidadesDoEvento = evento?.modalidadesApresentacao ?? [];

  const { salas: catalogoSalas } = useSalasCatalogo();
  const { sessoes } = useSessoesDoEvento(eventoId || undefined);
  // Só busca pra evento "simples" (é o único que usa ConfirmacaoPresencaView)
  // — evita um listener ocioso nos demais eventos.
  const { inscritos: inscritosSimples } = useInscritosDoEvento(
    evento?.tipo === "simples" ? eventoId : undefined,
  );

  // Salas escolhidas pra ESTE evento, dentro do catálogo único (ver
  // evento.salasIds em src/lib/data/eventos.ts) — é esse subconjunto que a
  // grade automática usa, não o catálogo inteiro.
  const salasIdsDoEvento = evento?.salasIds ?? [];
  const salas = catalogoSalas.filter((s) => salasIdsDoEvento.includes(s.id));

  // Aba Salas — cadastro no catálogo (só Admin) + seleção pra este evento
  // (Admin ou Organização, é uma escolha por evento como as demais).
  const [nomeSalaForm, setNomeSalaForm] = useState("");
  const [criandoSala, setCriandoSala] = useState(false);
  // Apagar do catálogo afeta TODOS os eventos, não só o selecionado aqui —
  // confirmação obrigatória (2026-09-28, depois de um apagão sem querer: o
  // botão de lixeira fica coladinho no chip de marcar/desmarcar).
  const [salaParaRemover, setSalaParaRemover] = useState<SalaEnsalamento | null>(null);
  const [removendoSala, setRemovendoSala] = useState(false);

  async function confirmarRemoverSala() {
    if (!salaParaRemover) return;
    setRemovendoSala(true);
    try {
      await removerSala(salaParaRemover.id);
      setSalaParaRemover(null);
    } finally {
      setRemovendoSala(false);
    }
  }

  async function handleCriarSala() {
    if (!nomeSalaForm.trim()) return;
    setCriandoSala(true);
    try {
      await criarSala({ nome: nomeSalaForm.trim() });
      setNomeSalaForm("");
    } finally {
      setCriandoSala(false);
    }
  }

  async function toggleSalaDoEvento(salaId: string, incluir: boolean) {
    if (!eventoId) return;
    await updateDoc(doc(db, "eventos", eventoId), {
      salasIds: incluir ? arrayUnion(salaId) : arrayRemove(salaId),
    });
  }

  async function selecionarTodasSalas() {
    if (!eventoId) return;
    await updateDoc(doc(db, "eventos", eventoId), {
      salasIds: catalogoSalas.map((s) => s.id),
    });
  }

  async function limparSelecaoSalas() {
    if (!eventoId) return;
    await updateDoc(doc(db, "eventos", eventoId), { salasIds: [] });
  }

  // Configuração da grade (início/fim das apresentações + duração) — vive no
  // próprio evento, editada aqui na aba Ensalamento (não no wizard de
  // Eventos, é específico desse fluxo).
  const [configForm, setConfigForm] = useState({ inicio: "", fim: "", duracao: "", vagasBanner: "" });
  const [salvandoConfig, setSalvandoConfig] = useState(false);
  const temRodaDeConversa = modalidadesDoEvento.includes("roda_conversa");

  // Reseta o formulário quando o evento selecionado muda — ajuste de estado
  // durante a renderização (padrão recomendado pelo React pra "adjusting
  // state when a prop changes"), não dentro de um useEffect.
  const [eventoIdDoForm, setEventoIdDoForm] = useState(eventoId);
  if (eventoId !== eventoIdDoForm) {
    setEventoIdDoForm(eventoId);
    setConfigForm(
      evento
        ? {
            inicio: evento.apresentacaoInicio
              ? paraDatetimeLocal(evento.apresentacaoInicio.toDate())
              : "",
            fim: evento.apresentacaoFim ? paraDatetimeLocal(evento.apresentacaoFim.toDate()) : "",
            duracao:
              evento.duracaoApresentacaoMinutos != null
                ? String(evento.duracaoApresentacaoMinutos)
                : "",
            vagasBanner:
              evento.vagasBannerPorSala != null ? String(evento.vagasBannerPorSala) : "",
          }
        : { inicio: "", fim: "", duracao: "", vagasBanner: "" },
    );
  }

  const duracaoValida = Number(configForm.duracao) > 0;
  // Só exige "vagas por sala" se o evento aceita roda de conversa — evento
  // só com oral nem mostra esse campo (ver JSX abaixo).
  const vagasBannerValida = !temRodaDeConversa || Number(configForm.vagasBanner) > 0;
  const datasValidas =
    !!configForm.inicio &&
    !!configForm.fim &&
    new Date(configForm.fim).getTime() > new Date(configForm.inicio).getTime();
  const configValidaPraSalvar = duracaoValida && vagasBannerValida && datasValidas;

  async function salvarConfigGrade() {
    if (!eventoId || !configValidaPraSalvar) return;
    setSalvandoConfig(true);
    try {
      await updateDoc(doc(db, "eventos", eventoId), {
        apresentacaoInicio: Timestamp.fromDate(new Date(configForm.inicio)),
        apresentacaoFim: Timestamp.fromDate(new Date(configForm.fim)),
        duracaoApresentacaoMinutos: Number(configForm.duracao),
        ...(temRodaDeConversa ? { vagasBannerPorSala: Number(configForm.vagasBanner) } : {}),
      });
    } finally {
      setSalvandoConfig(false);
    }
  }

  const trabalhosDoEvento = useMemo(
    () =>
      trabalhos.filter(
        (t) =>
          t.eventoId === eventoId &&
          STATUS_ELEGIVEIS.includes(t.status) &&
          !!t.modalidadeApresentacao,
      ),
    [trabalhos, eventoId],
  );

  // Quais trabalhos já estão empatados disputando pódio (2026-11-10,
  // pedido explícito do usuário — "na grade do ensalamento colocar uma
  // tag... as salas que têm trabalhos empatados"), mesmo ANTES de mandar
  // pro moderador — mesmo cálculo de src/app/trabalhos/page.tsx (aba
  // Resultado), ver src/lib/analiseEmpate.ts. Só pra uso interno da tela
  // admin: NUNCA sai no PDF público (os alunos não sabem que o moderador
  // só dá nota nos trabalhos empatados).
  const idsEmpatados = useMemo(() => {
    const comNota = trabalhos.filter(
      (t) =>
        t.eventoId === eventoId &&
        STATUS_JA_AVALIADO.includes(t.status) &&
        typeof t.notaAvaliador === "number",
    );
    const empatados = new Set<string>();
    for (const analise of analisarEmpatesPorArea(comNota).values()) {
      analise.empatados.forEach((id) => empatados.add(id));
    }
    return empatados;
  }, [trabalhos, eventoId]);

  // Moderador por sala (2026-11-04, pedido explícito do usuário — "cada
  // sala tem que ter seu moderador... o moderador vai receber o trabalho
  // no SIGMA dele sem o admin precisar enviar na mão"). Guardado no
  // próprio evento (não na sessão — ver comentário em
  // Evento.moderadoresPorSala), então sobrevive a "Gerar grade" de novo.
  const { usuarios } = useUsuarios();
  const moderadoresDoEvento = useMemo(
    () =>
      usuarios.filter(
        (u) =>
          (u.papel === "moderador" || u.papeisAvaliacao?.includes("moderador")) &&
          (u.atribuicoesEventos ?? []).some((at) => at.eventoId === eventoId),
      ),
    [usuarios, eventoId],
  );
  // Trabalhos já alocados em cada sala (via sessões geradas) — usado só
  // pra checar conflito de interesse na hora de sortear/atribuir
  // moderador, não precisa ficar em sincronia fina com a grade.
  const trabalhosPorSala = useMemo(() => {
    const mapa = new Map<string, Trabalho[]>();
    for (const s of sessoes) {
      const lista = mapa.get(s.salaId) ?? [];
      for (const id of s.trabalhoIds) {
        const t = trabalhosDoEvento.find((tr) => tr.id === id);
        if (t) lista.push(t);
      }
      mapa.set(s.salaId, lista);
    }
    return mapa;
  }, [sessoes, trabalhosDoEvento]);
  const moderadoresPorSala = evento?.moderadoresPorSala ?? {};

  // Trabalhos da sala que o moderador orienta/coorienta/é autor (conflito
  // "certo") — 2026-11-05, pedido explícito do usuário: "no ensalamento ele
  // não pode avaliar trabalhos dele". O sorteio já evitava; isto cobre a
  // atribuição MANUAL (troca no dia) e a grade gerada de novo depois de já
  // ter moderador na sala (os trabalhos mudam de sala, o moderador não).
  function trabalhosEmConflito(moderador: { uid: string; nome: string }, salaId: string): Trabalho[] {
    return (trabalhosPorSala.get(salaId) ?? []).filter(
      (t) => conflitoDeInteresse(moderador, t)?.nivel === "certo",
    );
  }
  const [modalModeradores, setModalModeradores] = useState(false);
  const [salvandoModeradores, setSalvandoModeradores] = useState(false);

  function embaralhar<T>(lista: T[]): T[] {
    const copia = [...lista];
    for (let i = copia.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copia[i], copia[j]] = [copia[j], copia[i]];
    }
    return copia;
  }

  // Sorteio respeitando conflito de interesse (2026-11-04, pedido
  // explícito do usuário — "mantém o mesmo esquema de conflito, orientador
  // ou coorientador não pode ser o moderador do próprio trabalho"). Pra
  // cada sala (ordem embaralhada), pega o primeiro moderador ainda livre
  // sem conflito "certo" com nenhum trabalho alocado ali — sala sem
  // ninguém livre sem conflito fica sem moderador, pra quem administra
  // resolver na mão (ver atribuirModeradorManual).
  async function distribuirModeradoresAleatorio() {
    if (!eventoId) return;
    setSalvandoModeradores(true);
    try {
      const salasEmbaralhadas = embaralhar(salas);
      let restantes = embaralhar(moderadoresDoEvento);
      const novoMapa: Record<string, { uid: string; nome: string }> = {};
      for (const sala of salasEmbaralhadas) {
        const trabalhosDaSala = trabalhosPorSala.get(sala.id) ?? [];
        const idx = restantes.findIndex(
          (m) =>
            !trabalhosDaSala.some(
              (t) => conflitoDeInteresse({ uid: m.uid, nome: m.nome }, t)?.nivel === "certo",
            ),
        );
        if (idx === -1) continue;
        novoMapa[sala.id] = { uid: restantes[idx].uid, nome: restantes[idx].nome };
        restantes = restantes.filter((_, i) => i !== idx);
      }
      await updateDoc(doc(db, "eventos", eventoId), { moderadoresPorSala: novoMapa });
    } finally {
      setSalvandoModeradores(false);
    }
  }

  // Atribuição manual de 1 moderador a 1 sala (2026-11-04) — tira ele de
  // qualquer outra sala que já estivesse (nunca 2 salas ao mesmo tempo, é
  // gente de verdade presente fisicamente). salaId vazio = "Sem sala".
  async function atribuirModeradorManual(moderador: { uid: string; nome: string }, salaId: string) {
    if (!eventoId) return;
    // Trava de verdade (a opção já vem desabilitada no select): nunca na sala
    // de um trabalho que ele orienta/coorienta/é autor.
    if (salaId && trabalhosEmConflito(moderador, salaId).length > 0) return;
    setSalvandoModeradores(true);
    try {
      const novoMapa = { ...moderadoresPorSala };
      for (const key of Object.keys(novoMapa)) {
        if (novoMapa[key].uid === moderador.uid) delete novoMapa[key];
      }
      if (salaId) novoMapa[salaId] = moderador;
      await updateDoc(doc(db, "eventos", eventoId), { moderadoresPorSala: novoMapa });
    } finally {
      setSalvandoModeradores(false);
    }
  }

  const grupos = useMemo(() => {
    const mapa = new Map<string, Grupo>();
    for (const t of trabalhosDoEvento) {
      if (!t.modalidadeApresentacao) continue;
      const chave = `${t.areaTematica}::${t.modalidadeApresentacao}`;
      const atual = mapa.get(chave) ?? {
        area: t.areaTematica,
        modalidade: t.modalidadeApresentacao,
        trabalhos: [],
      };
      atual.trabalhos.push(t);
      mapa.set(chave, atual);
    }
    return Array.from(mapa.values()).sort(
      (a, b) => a.area.localeCompare(b.area) || a.modalidade.localeCompare(b.modalidade),
    );
  }, [trabalhosDoEvento]);

  // Geração automática da grade — first-fit decreasing, ver
  // src/lib/data/sessoes.ts. Substitui a grade inteira (com confirmação),
  // inclusive ajustes manuais feitos antes.
  const [confirmandoGeracao, setConfirmandoGeracao] = useState(false);
  const [gerando, setGerando] = useState(false);

  const podeGerar =
    configValidaPraSalvar &&
    !!evento?.apresentacaoInicio &&
    !!evento?.duracaoApresentacaoMinutos &&
    (!temRodaDeConversa || !!evento?.vagasBannerPorSala) &&
    salas.length > 0 &&
    grupos.length > 0;

  async function handleGerarGrade() {
    if (!evento?.apresentacaoInicio || !evento?.apresentacaoFim || !evento?.duracaoApresentacaoMinutos)
      return;
    setGerando(true);
    try {
      const gruposParaGrade: GrupoParaGrade[] = grupos.map((g) => ({
        areaTematica: g.area,
        modalidade: g.modalidade,
        trabalhoIds: g.trabalhos.map((t) => t.id),
      }));
      const { sessoesNovas } = montarGradeAutomatica({
        grupos: gruposParaGrade,
        salas: salas.map((s) => ({ id: s.id })),
        apresentacaoInicio: evento.apresentacaoInicio.toDate(),
        apresentacaoFim: evento.apresentacaoFim.toDate(),
        duracaoApresentacaoMinutos: evento.duracaoApresentacaoMinutos,
        vagasBannerPorSala: evento.vagasBannerPorSala ?? 0,
      });
      await substituirGradeDoEvento({
        eventoId,
        sessoesAntigas: sessoes.map((s) => ({ id: s.id })),
        trabalhosDoEvento: trabalhosDoEvento.map((t) => ({ id: t.id })),
        sessoesNovas,
      });
      setConfirmandoGeracao(false);
    } finally {
      setGerando(false);
    }
  }

  // Trabalhos elegíveis que não caíram em nenhuma sessão da grade atual —
  // ou porque a grade nunca foi gerada, ou porque a capacidade configurada
  // não foi suficiente (overflow do algoritmo).
  const naoAlocados = useMemo(
    () => trabalhosDoEvento.filter((t) => !sessoes.some((s) => s.trabalhoIds.includes(t.id))),
    [trabalhosDoEvento, sessoes],
  );

  // "Trabalhos por área × modalidade" recolhe sozinho quando a grade já
  // cobre todo mundo (2026-11-04, pedido explícito do usuário — depois de
  // gerada, essa lista vira redundante, só ocupa espaço), mas também dá pra
  // recolher/expandir na mão a qualquer momento (2026-11-05, pedido
  // explícito — "tem que ter um botão para recuar ela e ficar menor"), não
  // só quando tudo já foi alocado. `overrideDetalheGrupos` é null enquanto
  // ninguém mexeu (segue o automático); vira true/false assim que o botão é
  // clicado, prevalecendo sobre o automático nos dois sentidos.
  const tudoAlocado = sessoes.length > 0 && naoAlocados.length === 0;
  const [overrideDetalheGrupos, setOverrideDetalheGrupos] = useState<boolean | null>(null);
  const mostrarDetalheGrupos = overrideDetalheGrupos ?? !tudoAlocado;

  const sessoesOrdenadas = useMemo(
    () =>
      [...sessoes].sort(
        (a, b) =>
          a.areaTematica.localeCompare(b.areaTematica) ||
          a.modalidade.localeCompare(b.modalidade) ||
          a.horarioInicio.toMillis() - b.horarioInicio.toMillis(),
      ),
    [sessoes],
  );

  // Grade agrupada por sala — 1 linha por sala na tabela (2026-11-05,
  // corrigido: achado real do usuário — uma sala cheia (ex.: roda de
  // conversa com 6+1+1+1+5 = 14/15) compartilhada por várias áreas
  // temáticas aparecia como N linhas soltas espalhadas pela tabela (que era
  // ordenada por área), parecendo N salas quase vazias em vez de 1 sala
  // cheia. Pedido explícito depois de entender o motivo: "eu não quero essa
  // divisão por área temática, quero saber quantos trabalhos tem em cada
  // sala no total, não importa a área" — a área só aparece no modal de
  // detalhe, ao lado de cada trabalho.
  const salasComSessoesBase = useMemo(() => {
    const porSala = new Map<string, typeof sessoes>();
    for (const s of sessoes) {
      const lista = porSala.get(s.salaId) ?? [];
      lista.push(s);
      porSala.set(s.salaId, lista);
    }
    return Array.from(porSala.entries()).map(([salaId, sessoesDaSala]) => ({
      salaId,
      sessoesDaSala: [...sessoesDaSala].sort(
        (a, b) => a.horarioInicio.toMillis() - b.horarioInicio.toMillis(),
      ),
      total: sessoesDaSala.reduce((acc, s) => acc + s.trabalhoIds.length, 0),
      temEmpate: sessoesDaSala.some((s) => s.trabalhoIds.some((id) => idsEmpatados.has(id))),
    }));
  }, [sessoes, idsEmpatados]);
  // Nome depende de `salas` (não memoizado — vem de um `.filter()` simples a
  // cada render), então resolve/ordena fora do useMemo acima.
  const salasComSessoes = [...salasComSessoesBase]
    .map((grupo) => {
      const nomeSala = salas.find((sa) => sa.id === grupo.salaId)?.nome;
      return { ...grupo, nome: nomeSala ? `Sala - ${nomeSala}` : "—" };
    })
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR", { numeric: true }));

  const [erroMover, setErroMover] = useState<string | null>(null);

  // PDF do ensalamento pra postar nos grupos (2026-11-05, pedido explícito
  // do usuário — "preciso gerar para jogar nos grupos para os alunos
  // saberem as salas deles") — ver /api/ensalamento/pdf.
  const [gerandoPdf, setGerandoPdf] = useState(false);
  const [erroPdf, setErroPdf] = useState<string | null>(null);
  async function gerarPdfEnsalamento() {
    if (!user || !eventoId) return;
    setGerandoPdf(true);
    setErroPdf(null);
    const resultado = await baixarGradeEnsalamentoPdf(user, eventoId);
    if (!resultado.ok) setErroPdf(resultado.erro);
    setGerandoPdf(false);
  }

  // Consulta pública do ensalamento (2026-11-11, pedido explícito do
  // usuário — "uma tela fora do SIGMA... pra deixar com os moderadores e
  // espalhar como QR code"). Liga/desliga em eventos/{id}.consultaPublicaAtiva
  // — ver GET /api/ensalamento/consulta e /consulta/{eventoId}/page.tsx.
  const [modalConsultaPublica, setModalConsultaPublica] = useState(false);
  const [alternandoConsultaPublica, setAlternandoConsultaPublica] = useState(false);
  const [qrConsultaDataUrl, setQrConsultaDataUrl] = useState<string | null>(null);
  const [copiouLinkConsulta, setCopiouLinkConsulta] = useState(false);
  const urlConsultaPublica =
    typeof window !== "undefined" && eventoId
      ? `${window.location.origin}/consulta/${eventoId}`
      : "";

  useEffect(() => {
    if (!modalConsultaPublica || !urlConsultaPublica) {
      // Sincroniza com o modal (estado externo de UI) — limpa o QR
      // anterior assim que fecha, pra não gerar de novo sem precisar.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setQrConsultaDataUrl(null);
      return;
    }
    let cancelado = false;
    QRCode.toDataURL(urlConsultaPublica, { width: 280, margin: 1 }).then((dataUrl) => {
      if (!cancelado) setQrConsultaDataUrl(dataUrl);
    });
    return () => {
      cancelado = true;
    };
  }, [modalConsultaPublica, urlConsultaPublica]);

  async function alternarConsultaPublica(ativar: boolean) {
    if (!eventoId) return;
    setAlternandoConsultaPublica(true);
    try {
      await updateDoc(doc(db, "eventos", eventoId), { consultaPublicaAtiva: ativar });
    } finally {
      setAlternandoConsultaPublica(false);
    }
  }

  // Lista de trabalhos por SALA abre num modal (2026-11-04, corrigido —
  // achado real do usuário: "a grade tá muito feia, se clica ela expande,
  // confunde com a próxima, horrível". Antes expandia dentro da própria
  // linha da tabela — com várias sessões expandidas ao mesmo tempo, ficava
  // impossível ver onde uma linha terminava e a próxima começava.
  // 2026-11-05: a tabela virou 1 linha por sala (antes tinha 1 linha por
  // sessão/área, e o usuário achou que fosse fragmentação de novo quando na
  // real era só a mesma sala cheia dividida entre áreas — "eu não quero
  // essa divisão por área temática, quero saber quantos trabalhos tem em
  // cada sala no total, não importa a área"). O modal segue o mesmo
  // agrupamento: mostra TODOS os trabalhos daquela sala juntos, não só de
  // uma sessão, com a área de cada um ao lado do título pra quem precisar
  // saber.
  const [salaDetalheId, setSalaDetalheId] = useState<string | null>(null);

  async function handleMover(trabalhoId: string, deSessaoId: string, paraSessaoId: string) {
    if (!paraSessaoId || paraSessaoId === deSessaoId) return;
    if (!evento?.apresentacaoInicio || !evento?.apresentacaoFim || !evento?.duracaoApresentacaoMinutos)
      return;
    setErroMover(null);
    const resultado = await moverTrabalho({
      trabalhoId,
      deSessaoId,
      paraSessaoId,
      sessoes,
      duracaoApresentacaoMinutos: evento.duracaoApresentacaoMinutos,
      vagasBannerPorSala: evento.vagasBannerPorSala ?? 0,
      apresentacaoInicio: evento.apresentacaoInicio.toDate(),
      apresentacaoFim: evento.apresentacaoFim.toDate(),
    });
    if (!resultado.ok) setErroMover(resultado.erro);
  }

  if (carregando || !perfil) return null;

  return (
    <main className="flex flex-1 flex-col md:flex-row">
      <Sidebar
        navItems={NAV_ADMIN}
        activeHref="/ensalamento"
        userName={perfil.nome}
        userRoleLabel={perfil.papel === "admin" ? "Admin" : "Organização"}
        userInitials={(perfil.nome || "?").slice(0, 2).toUpperCase()}
      />

      <div className="flex flex-1 flex-col overflow-x-hidden md:h-screen md:overflow-y-auto">
        <header className="flex flex-col gap-4 border-b border-fatec-line bg-white px-6 py-5 md:flex-row md:items-center md:justify-between md:px-10">
          <div>
            <h1 className="text-xl font-bold tracking-[-0.01em] text-fatec-navy-900">
              Ensalamento
            </h1>
            <p className="text-sm text-fatec-muted">
              {evento?.tipo === "simples"
                ? "Confirmação de presença por QR — evento sem trabalho/ensalamento."
                : evento?.tipo === "tcc"
                  ? "Cruze a disponibilidade de avaliadores/orientadores por dia e monte a banca de cada defesa."
                  : "Monte a grade de apresentações automaticamente, por sala, horário, modalidade e área temática."}
            </p>
          </div>

          <div className="flex flex-col gap-2 md:flex-row md:items-center">
            {podeVerEncerrados && (
              <button
                type="button"
                onClick={() => {
                  // Esconder com um encerrado selecionado volta pro vazio,
                  // senão ele ficaria selecionado sem aparecer no dropdown.
                  if (mostrarEncerrados && evento?.encerrado) setEventoId("");
                  setMostrarEncerrados((v) => !v);
                }}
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
                onChange={(e) => setEventoId(e.target.value)}
                className="w-full appearance-none rounded-xl border border-fatec-line bg-white py-2.5 pl-4 pr-9 text-sm font-medium text-fatec-navy-900 outline-none focus:border-fatec-sky-600"
              >
                <option value="">Selecione o evento</option>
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
          {!eventoId && (
            <p className="rounded-2xl border border-dashed border-fatec-line bg-white px-6 py-10 text-center text-sm text-fatec-muted">
              Selecione um evento acima pra começar.
            </p>
          )}

          {eventoId && evento?.tipo === "simples" && (
            <ConfirmacaoPresencaView
              evento={evento}
              user={user}
              inscritos={inscritosSimples}
              somenteConsulta={!!evento.encerrado}
            />
          )}

          {eventoId && evento && evento.tipo === "tcc" && (
            <EnsalamentoBancaView
              evento={evento}
              trabalhos={trabalhos.filter((t) => t.eventoId === evento.id)}
            />
          )}

          {eventoId &&
            evento?.tipo !== "simples" &&
            evento?.tipo !== "tcc" &&
            modalidadesDoEvento.length === 0 && (
              <p className="rounded-2xl border border-dashed border-fatec-line bg-white px-6 py-10 text-center text-sm text-fatec-muted">
                Esse evento não tem etapa de apresentação configurada — ajuste
                em Eventos → Configurações (“Modalidades de apresentação”)
                antes de ensalar.
              </p>
            )}

          {eventoId && evento?.tipo !== "tcc" && modalidadesDoEvento.length > 0 && (
            <div className="flex flex-col gap-6">
              <div className="flex w-fit overflow-hidden rounded-xl border border-fatec-line">
                <button
                  type="button"
                  onClick={() => setAba("ensalamento")}
                  className={`px-5 py-2.5 text-sm font-semibold transition-colors ${
                    aba === "ensalamento"
                      ? "bg-fatec-orange-500 text-white"
                      : "bg-white text-fatec-navy-800 hover:bg-fatec-navy-50"
                  }`}
                >
                  Ensalamento
                </button>
                <button
                  type="button"
                  onClick={() => setAba("salas")}
                  className={`border-l border-fatec-line px-5 py-2.5 text-sm font-semibold transition-colors ${
                    aba === "salas"
                      ? "bg-fatec-orange-500 text-white"
                      : "bg-white text-fatec-navy-800 hover:bg-fatec-navy-50"
                  }`}
                >
                  Salas
                </button>
              </div>

              {aba === "salas" && (
                <section className="rounded-2xl border border-fatec-line bg-white p-5">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div>
                      <h2 className="font-semibold text-fatec-navy-900">Salas</h2>
                      <p className="mt-1 text-sm text-fatec-muted">
                        Catálogo único, compartilhado entre todos os eventos.
                        Marque abaixo quais salas valem pra este evento — a
                        grade automática distribui os trabalhos só entre as
                        marcadas.
                      </p>
                    </div>
                    <div className="flex flex-none gap-2">
                      <button
                        type="button"
                        onClick={selecionarTodasSalas}
                        disabled={catalogoSalas.length === 0}
                        className="rounded-xl border border-fatec-line bg-white px-3.5 py-1.5 text-xs font-semibold text-fatec-navy-800 transition-colors hover:border-fatec-orange-400 disabled:cursor-not-allowed disabled:text-fatec-muted"
                      >
                        Selecionar todas
                      </button>
                      <button
                        type="button"
                        onClick={limparSelecaoSalas}
                        disabled={salas.length === 0}
                        className="rounded-xl border border-fatec-line bg-white px-3.5 py-1.5 text-xs font-semibold text-fatec-navy-800 transition-colors hover:border-fatec-orange-400 disabled:cursor-not-allowed disabled:text-fatec-muted"
                      >
                        Limpar seleção
                      </button>
                    </div>
                  </div>

                  <div className="mt-4 flex flex-wrap gap-2">
                    {catalogoSalas.map((s) => {
                      const selecionada = salasIdsDoEvento.includes(s.id);
                      return (
                        <div
                          key={s.id}
                          className={`flex items-center gap-1.5 rounded-xl border py-1.5 pl-3.5 pr-1.5 text-sm font-semibold transition-colors ${
                            selecionada
                              ? "border-fatec-navy-900 bg-fatec-navy-900 text-white"
                              : "border-fatec-line bg-white text-fatec-navy-800 hover:border-fatec-orange-400"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => toggleSalaDoEvento(s.id, !selecionada)}
                            className="py-0.5"
                          >
                            {s.nome}
                          </button>
                          {perfil.papel === "admin" && (
                            <button
                              type="button"
                              aria-label={`Remover ${s.nome} do catálogo`}
                              onClick={() => setSalaParaRemover(s)}
                              className={`flex h-6 w-6 flex-none items-center justify-center rounded-lg transition-colors ${
                                selecionada
                                  ? "hover:bg-white/20"
                                  : "hover:bg-rose-50 hover:text-rose-600"
                              }`}
                            >
                              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                            </button>
                          )}
                        </div>
                      );
                    })}
                    {catalogoSalas.length === 0 && (
                      <p className="text-sm text-fatec-muted">
                        Nenhuma sala cadastrada ainda no catálogo.
                      </p>
                    )}
                  </div>

                  <p className="mt-3 text-xs text-fatec-muted">
                    {salas.length} sala(s) selecionada(s) pra este evento.
                  </p>

                  {perfil.papel === "admin" && (
                    <div className="mt-4 flex flex-col gap-2 border-t border-fatec-line pt-4 sm:flex-row">
                      <input
                        type="text"
                        value={nomeSalaForm}
                        onChange={(e) => setNomeSalaForm(e.target.value)}
                        placeholder="Nova sala pro catálogo (ex.: Sala 101, Auditório)"
                        className="flex-1 rounded-xl border border-fatec-line bg-white px-4 py-2.5 text-sm text-fatec-ink placeholder:text-fatec-muted/70 outline-none focus:border-fatec-sky-600"
                      />
                      <button
                        type="button"
                        onClick={handleCriarSala}
                        disabled={criandoSala || !nomeSalaForm.trim()}
                        className="flex items-center justify-center gap-1.5 rounded-xl bg-fatec-orange-500 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-fatec-orange-600 disabled:cursor-not-allowed disabled:bg-fatec-navy-100 disabled:text-fatec-muted"
                      >
                        <Plus className="h-4 w-4" strokeWidth={2} />
                        Adicionar ao catálogo
                      </button>
                    </div>
                  )}
                </section>
              )}

              {aba === "ensalamento" && (
                <>
                  {/* Configuração da grade */}
                  <section className="rounded-2xl border border-fatec-line bg-white p-5">
                    <h2 className="font-semibold text-fatec-navy-900">Configuração da grade</h2>
                    <p className="mt-1 text-sm text-fatec-muted">
                      Início e fim das apresentações{" "}
                      {temRodaDeConversa
                        ? "e como cada modalidade ocupa a sala: oral é fatiada por minuto, roda de conversa fica exposta o bloco inteiro, com vagas simultâneas por sala."
                        : "e a duração de cada uma — usados pra calcular quantos trabalhos cabem em cada sala."}
                    </p>
                    <div
                      className={`mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3 ${temRodaDeConversa ? "lg:grid-cols-4" : ""}`}
                    >
                      <label className="flex flex-col gap-1 text-xs font-medium text-fatec-muted">
                        Início das apresentações
                        <input
                          type="datetime-local"
                          value={configForm.inicio}
                          onChange={(e) => setConfigForm((f) => ({ ...f, inicio: e.target.value }))}
                          className="rounded-xl border border-fatec-line bg-white px-4 py-2.5 text-sm text-fatec-ink outline-none focus:border-fatec-sky-600"
                        />
                      </label>
                      <label className="flex flex-col gap-1 text-xs font-medium text-fatec-muted">
                        Fim das apresentações
                        <input
                          type="datetime-local"
                          value={configForm.fim}
                          onChange={(e) => setConfigForm((f) => ({ ...f, fim: e.target.value }))}
                          className="rounded-xl border border-fatec-line bg-white px-4 py-2.5 text-sm text-fatec-ink outline-none focus:border-fatec-sky-600"
                        />
                      </label>
                      <label className="flex flex-col gap-1 text-xs font-medium text-fatec-muted">
                        {temRodaDeConversa
                          ? "Duração de cada apresentação oral (minutos)"
                          : "Duração de cada apresentação (minutos)"}
                        <input
                          type="number"
                          min={1}
                          value={configForm.duracao}
                          onChange={(e) => setConfigForm((f) => ({ ...f, duracao: e.target.value }))}
                          className="rounded-xl border border-fatec-line bg-white px-4 py-2.5 text-sm text-fatec-ink outline-none focus:border-fatec-sky-600"
                        />
                      </label>
                      {temRodaDeConversa && (
                        <label className="flex flex-col gap-1 text-xs font-medium text-fatec-muted">
                          Vagas simultâneas por sala (roda de conversa)
                          <input
                            type="number"
                            min={1}
                            value={configForm.vagasBanner}
                            onChange={(e) =>
                              setConfigForm((f) => ({ ...f, vagasBanner: e.target.value }))
                            }
                            className="rounded-xl border border-fatec-line bg-white px-4 py-2.5 text-sm text-fatec-ink outline-none focus:border-fatec-sky-600"
                          />
                        </label>
                      )}
                    </div>
                    {configForm.inicio && configForm.fim && !datasValidas && (
                      <p className="mt-2 text-xs font-medium text-fatec-orange-600">
                        O fim precisa ser depois do início.
                      </p>
                    )}
                    <button
                      type="button"
                      onClick={salvarConfigGrade}
                      disabled={salvandoConfig || !configValidaPraSalvar}
                      className="mt-4 w-fit rounded-xl bg-fatec-navy-900 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-fatec-navy-800 disabled:cursor-not-allowed disabled:bg-fatec-navy-100 disabled:text-fatec-muted"
                    >
                      {salvandoConfig ? "Salvando..." : "Salvar configuração"}
                    </button>
                  </section>

                  {/* Trabalhos por área x modalidade */}
                  <section className="rounded-2xl border border-fatec-line bg-white p-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h2 className="font-semibold text-fatec-navy-900">
                          Trabalhos por área × modalidade
                        </h2>
                        <p className="mt-1 text-sm text-fatec-muted">
                          Todo trabalho do evento apresenta, menos quem ainda
                          não foi enviado pra avaliação ou foi recusado.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setOverrideDetalheGrupos(!mostrarDetalheGrupos)}
                        className="flex flex-none items-center gap-1.5 rounded-lg border border-fatec-line px-3 py-1.5 text-xs font-semibold text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50"
                      >
                        <ChevronDown
                          className={`h-3.5 w-3.5 transition-transform ${mostrarDetalheGrupos ? "" : "-rotate-90"}`}
                          strokeWidth={2}
                        />
                        {mostrarDetalheGrupos ? "Recolher" : "Expandir"}
                      </button>
                    </div>

                    {!mostrarDetalheGrupos ? (
                      tudoAlocado ? (
                        <p className="mt-4 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
                          <CheckCircle2 className="h-4 w-4 flex-none" strokeWidth={1.75} />
                          Nenhum trabalho pra alocar — a grade já cobre todo
                          mundo.
                        </p>
                      ) : (
                        <p className="mt-4 rounded-xl border border-fatec-line bg-fatec-navy-50 px-4 py-3 text-sm text-fatec-muted">
                          Seção recolhida — {grupos.length} área(s)/modalidade(s)
                          cadastrada(s).
                        </p>
                      )
                    ) : (
                      <div className="mt-4 flex flex-col gap-2">
                        {grupos.map((g) => (
                          <div
                            key={`${g.area}::${g.modalidade}`}
                            className="flex items-center justify-between gap-3 rounded-xl border border-fatec-line px-4 py-3"
                          >
                            <span className="text-sm font-medium text-fatec-navy-900">{g.area}</span>
                            <span className="text-xs text-fatec-muted">
                              {LABEL_MODALIDADE[g.modalidade]} · {g.trabalhos.length} trabalho(s)
                            </span>
                          </div>
                        ))}
                        {grupos.length === 0 && (
                          <p className="text-sm text-fatec-muted">
                            Nenhum trabalho enviado pra avaliação ainda nesse
                            evento.
                          </p>
                        )}
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => setConfirmandoGeracao(true)}
                      disabled={!podeGerar}
                      title={
                        !podeGerar
                          ? "Preencha a configuração da grade, selecione pelo menos 1 sala e tenha trabalhos elegíveis"
                          : undefined
                      }
                      className="mt-4 flex w-fit items-center gap-1.5 rounded-xl bg-fatec-orange-500 px-5 py-2.5 text-sm font-semibold text-white shadow-md shadow-fatec-orange-500/25 transition-colors hover:bg-fatec-orange-600 disabled:cursor-not-allowed disabled:bg-fatec-navy-100 disabled:text-fatec-muted disabled:shadow-none"
                    >
                      <Wand2 className="h-4 w-4" strokeWidth={1.75} />
                      Gerar grade automaticamente
                    </button>
                  </section>

                  {sessoes.length > 0 && naoAlocados.length > 0 && (
                    <section className="flex items-start gap-3 rounded-2xl border border-fatec-orange-200 bg-fatec-orange-50 p-5">
                      <AlertTriangle
                        className="mt-0.5 h-5 w-5 flex-none text-fatec-orange-600"
                        strokeWidth={1.75}
                      />
                      <div>
                        <p className="text-sm font-semibold text-fatec-orange-700">
                          {naoAlocados.length} trabalho(s) não couberam na grade atual
                        </p>
                        <p className="mt-1 text-sm text-fatec-orange-700/80">
                          A capacidade configurada (salas × tempo disponível)
                          não foi suficiente. Aumente o número de salas, o
                          período de apresentações ou gere a grade de novo
                          depois de ajustar.
                        </p>
                        <ul className="mt-2 list-inside list-disc text-sm text-fatec-orange-700/80">
                          {naoAlocados.map((t) => (
                            <li key={t.id}>{tituloExibicao(t.titulo)}</li>
                          ))}
                        </ul>
                      </div>
                    </section>
                  )}

                  {/* Grade montada */}
                  <section className="rounded-2xl border border-fatec-line bg-white p-5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <h2 className="font-semibold text-fatec-navy-900">Grade montada</h2>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={gerarPdfEnsalamento}
                          disabled={gerandoPdf}
                          className="flex items-center gap-1.5 rounded-lg border border-fatec-line px-3 py-1.5 text-xs font-semibold text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50 disabled:cursor-not-allowed disabled:text-fatec-muted"
                        >
                          <FileDown className="h-3.5 w-3.5" strokeWidth={1.75} />
                          {gerandoPdf ? "Gerando..." : "Gerar PDF"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setModalConsultaPublica(true)}
                          className="flex items-center gap-1.5 rounded-lg border border-fatec-line px-3 py-1.5 text-xs font-semibold text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50"
                        >
                          <QrCode className="h-3.5 w-3.5" strokeWidth={1.75} />
                          Consulta pública
                          {evento?.consultaPublicaAtiva && (
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => setModalModeradores(true)}
                          className="flex items-center gap-1.5 rounded-lg border border-fatec-line px-3 py-1.5 text-xs font-semibold text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50"
                        >
                          <Shuffle className="h-3.5 w-3.5" strokeWidth={1.75} />
                          Distribuir moderadores
                        </button>
                      </div>
                    </div>
                    {erroPdf && (
                      <p className="mt-3 rounded-xl bg-rose-50 px-4 py-2.5 text-sm text-rose-700">
                        {erroPdf}
                      </p>
                    )}
                    {erroMover && (
                      <p className="mt-3 rounded-xl bg-rose-50 px-4 py-2.5 text-sm text-rose-700">
                        {erroMover}
                      </p>
                    )}
                    <div className="mt-4 overflow-x-auto">
                      <table className="w-full min-w-[640px] text-left text-sm">
                        <thead>
                          <tr className="border-b border-fatec-line text-xs uppercase tracking-[-0.01em] text-fatec-muted">
                            <th className="px-3 py-2 font-semibold">Sala</th>
                            <th className="px-3 py-2 font-semibold">Moderador</th>
                            <th className="px-3 py-2 font-semibold">Horário</th>
                            <th className="px-3 py-2 font-semibold">Modalidade</th>
                            <th className="px-3 py-2 font-semibold">Trabalhos</th>
                          </tr>
                        </thead>
                        <tbody>
                          {salasComSessoes.map((grupo) => {
                            const modalidade = grupo.sessoesDaSala[0]?.modalidade;
                            const inicio = grupo.sessoesDaSala[0]?.horarioInicio.toDate();
                            const fim = grupo.sessoesDaSala.length
                              ? new Date(
                                  Math.max(...grupo.sessoesDaSala.map((s) => s.horarioFim.toMillis())),
                                )
                              : null;
                            return (
                              <tr key={grupo.salaId} className="border-b border-fatec-line last:border-0">
                                <td className="px-3 py-2.5 align-top font-medium text-fatec-navy-900">
                                  {grupo.nome}
                                  {/* Tag "tem empate" (2026-11-10, pedido
                                    * explícito do usuário) — só nessa tela
                                    * admin, NUNCA no PDF público (ver
                                    * comentário em idsEmpatados acima). */}
                                  {grupo.temEmpate && (
                                    <span
                                      className="ml-1.5 inline-flex items-center gap-1 rounded-full bg-fatec-orange-100 px-2 py-0.5 text-xs font-semibold text-fatec-orange-700"
                                      title="Tem trabalho empatado disputando pódio nessa sala"
                                    >
                                      <Scale className="h-3 w-3" strokeWidth={2} />
                                      Tem empate
                                    </span>
                                  )}
                                </td>
                                <td className="px-3 py-2.5 align-top text-fatec-ink">
                                  {/* Caixa alta (2026-11-05, pedido explícito
                                    * do usuário) — só exibição, CSS puro. */}
                                  {moderadoresPorSala[grupo.salaId]?.nome ? (
                                    <span className="uppercase">
                                      {moderadoresPorSala[grupo.salaId].nome}
                                    </span>
                                  ) : (
                                    <span className="text-fatec-muted">Sem moderador</span>
                                  )}
                                  {moderadoresPorSala[grupo.salaId] &&
                                    (() => {
                                      const emConflito = trabalhosEmConflito(
                                        moderadoresPorSala[grupo.salaId],
                                        grupo.salaId,
                                      );
                                      return emConflito.length > 0 ? (
                                        <span className="mt-1 block text-xs font-semibold text-rose-700">
                                          ⚠ Orienta/coorienta trabalho desta sala — troque o moderador:{" "}
                                          {emConflito.map((t) => t.titulo).join("; ")}
                                        </span>
                                      ) : null;
                                    })()}
                                </td>
                                <td className="px-3 py-2.5 align-top text-fatec-ink">
                                  {inicio && fim ? (
                                    <>
                                      {formatarHorario(inicio)} – {formatarHorario(fim)}
                                    </>
                                  ) : (
                                    <span className="text-fatec-muted">—</span>
                                  )}
                                </td>
                                <td className="px-3 py-2.5 align-top text-fatec-ink">
                                  {modalidade ? LABEL_MODALIDADE[modalidade] : "—"}
                                </td>
                                <td className="px-3 py-2.5 align-top text-fatec-ink">
                                  {grupo.total === 0 ? (
                                    <span className="text-fatec-muted">—</span>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setSalaDetalheId(grupo.salaId)}
                                      className="flex items-center gap-1 text-xs font-semibold text-fatec-sky-600 transition-colors hover:text-fatec-sky-700"
                                    >
                                      <ChevronDown className="h-3.5 w-3.5" strokeWidth={2} />
                                      {grupo.total} trabalho(s) — ver lista
                                    </button>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                          {salasComSessoes.length === 0 && (
                            <tr>
                              <td colSpan={5} className="px-3 py-8 text-center text-fatec-muted">
                                Nenhuma grade gerada ainda.
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </section>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      <Modal
        open={confirmandoGeracao}
        onClose={() => setConfirmandoGeracao(false)}
        title="Gerar grade automaticamente"
      >
        <p className="text-sm text-fatec-ink">
          Isso substitui a grade atual inteira — inclusive qualquer ajuste
          manual feito antes. Os {trabalhosDoEvento.length} trabalho(s)
          elegíveis serão redistribuídos do zero entre as {salas.length}{" "}
          sala(s) selecionadas. Continuar?
        </p>
        <div className="mt-6 flex gap-2">
          <button
            type="button"
            onClick={() => setConfirmandoGeracao(false)}
            className="rounded-xl border border-fatec-line px-5 py-2.5 text-sm font-semibold text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={handleGerarGrade}
            disabled={gerando}
            className="w-fit rounded-xl bg-fatec-orange-500 px-6 py-2.5 text-sm font-semibold text-white shadow-md shadow-fatec-orange-500/25 transition-colors hover:bg-fatec-orange-600 disabled:cursor-not-allowed disabled:bg-fatec-navy-100 disabled:text-fatec-muted disabled:shadow-none"
          >
            {gerando ? "Gerando..." : "Gerar grade"}
          </button>
        </div>
      </Modal>

      <Modal
        open={!!salaParaRemover}
        onClose={() => setSalaParaRemover(null)}
        title="Remover sala do catálogo"
      >
        <p className="text-sm text-fatec-ink">
          Isso apaga <strong>{salaParaRemover?.nome}</strong> do catálogo
          único — some da seleção de qualquer evento que estivesse usando
          essa sala, não só do evento atual. Continuar?
        </p>
        <div className="mt-6 flex gap-2">
          <button
            type="button"
            onClick={() => setSalaParaRemover(null)}
            className="rounded-xl border border-fatec-line px-5 py-2.5 text-sm font-semibold text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={confirmarRemoverSala}
            disabled={removendoSala}
            className="w-fit rounded-xl bg-rose-600 px-6 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-rose-700 disabled:cursor-not-allowed disabled:bg-fatec-navy-100 disabled:text-fatec-muted"
          >
            {removendoSala ? "Removendo..." : "Remover do catálogo"}
          </button>
        </div>
      </Modal>

      <Modal
        open={modalConsultaPublica}
        onClose={() => setModalConsultaPublica(false)}
        title="Consulta pública do ensalamento"
      >
        <p className="text-sm text-fatec-ink">
          Tela sem login, fora do SIGMA — qualquer pessoa com o link ou o
          QR code pode procurar pelo próprio nome ou pelo título do
          trabalho e descobrir a sala/horário. Nada de nota, status,
          e-mail ou CPF aparece ali, só o que já vai no PDF impresso.
        </p>

        <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-fatec-line px-4 py-3">
          <span className="flex items-center gap-2 text-sm font-medium text-fatec-navy-900">
            <span
              className={`h-2 w-2 rounded-full ${
                evento?.consultaPublicaAtiva ? "bg-emerald-500" : "bg-fatec-muted"
              }`}
            />
            {evento?.consultaPublicaAtiva ? "Ativa" : "Desativada"}
          </span>
          <button
            type="button"
            onClick={() => alternarConsultaPublica(!evento?.consultaPublicaAtiva)}
            disabled={alternandoConsultaPublica}
            className={`rounded-lg px-4 py-2 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
              evento?.consultaPublicaAtiva
                ? "border border-fatec-line text-fatec-navy-900 hover:bg-fatec-navy-50"
                : "bg-fatec-orange-500 text-white shadow-md shadow-fatec-orange-500/25 hover:bg-fatec-orange-600"
            }`}
          >
            {alternandoConsultaPublica
              ? "Salvando..."
              : evento?.consultaPublicaAtiva
                ? "Desativar"
                : "Ativar"}
          </button>
        </div>

        {evento?.consultaPublicaAtiva && (
          <div className="mt-4 flex flex-col items-center gap-4 rounded-xl border border-fatec-line bg-fatec-navy-50 px-4 py-5">
            {qrConsultaDataUrl && (
              // eslint-disable-next-line @next/next/no-img-element -- data URL gerado na hora, não é asset estático.
              <img src={qrConsultaDataUrl} alt="QR code da consulta pública" className="h-48 w-48" />
            )}
            <div className="flex w-full items-center gap-2">
              <input
                readOnly
                value={urlConsultaPublica}
                onFocus={(e) => e.currentTarget.select()}
                className="flex-1 truncate rounded-lg border border-fatec-line bg-white px-3 py-2 text-xs text-fatec-ink outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(urlConsultaPublica);
                  setCopiouLinkConsulta(true);
                  setTimeout(() => setCopiouLinkConsulta(false), 2000);
                }}
                className="flex-none rounded-lg border border-fatec-line bg-white px-3 py-2 text-xs font-semibold text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50"
              >
                {copiouLinkConsulta ? "Copiado!" : "Copiar"}
              </button>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={modalModeradores}
        onClose={() => setModalModeradores(false)}
        title="Distribuir moderadores"
        size="lg"
      >
        <p className="text-sm text-fatec-ink">
          Cada sala tem o próprio moderador — quando os trabalhos empatados
          forem liberados (aba Resultado de Trabalhos), vão direto pro
          moderador da sala onde o trabalho está, sem precisar enviar na
          mão. Orientador/coorientador nunca cai na sala do próprio
          trabalho.
        </p>

        <button
          type="button"
          onClick={distribuirModeradoresAleatorio}
          disabled={salvandoModeradores || moderadoresDoEvento.length === 0 || salas.length === 0}
          className="mt-4 flex items-center gap-1.5 rounded-xl bg-fatec-orange-500 px-5 py-2.5 text-sm font-semibold text-white shadow-md shadow-fatec-orange-500/25 transition-colors hover:bg-fatec-orange-600 disabled:cursor-not-allowed disabled:bg-fatec-navy-100 disabled:text-fatec-muted disabled:shadow-none"
        >
          <Shuffle className="h-4 w-4" strokeWidth={1.75} />
          {salvandoModeradores ? "Distribuindo..." : "Distribuir aleatório"}
        </button>

        {moderadoresDoEvento.length === 0 ? (
          <p className="mt-4 text-sm text-fatec-muted">
            Nenhum moderador cadastrado pra esse evento ainda (tela
            Usuários).
          </p>
        ) : (
          <div className="mt-4 flex flex-col gap-2">
            {moderadoresDoEvento.map((m) => {
              const salaAtualId =
                Object.entries(moderadoresPorSala).find(([, v]) => v.uid === m.uid)?.[0] ?? "";
              return (
                <div
                  key={m.uid}
                  className="flex items-center justify-between gap-3 rounded-xl border border-fatec-line px-4 py-2.5"
                >
                  <span className="truncate text-sm font-medium text-fatec-navy-900">
                    {m.nome}
                  </span>
                  <select
                    value={salaAtualId}
                    onChange={(e) =>
                      atribuirModeradorManual({ uid: m.uid, nome: m.nome }, e.target.value)
                    }
                    disabled={salvandoModeradores}
                    className="flex-none rounded-lg border border-fatec-line bg-white px-3 py-1.5 text-sm text-fatec-ink outline-none focus:border-fatec-sky-600"
                  >
                    <option value="">Sem sala</option>
                    {salas.map((s) => {
                      const conflito = trabalhosEmConflito({ uid: m.uid, nome: m.nome }, s.id).length > 0;
                      return (
                        <option key={s.id} value={s.id} disabled={conflito}>
                          {s.nome}
                          {conflito ? " (orienta trabalho desta sala)" : ""}
                        </option>
                      );
                    })}
                  </select>
                </div>
              );
            })}
          </div>
        )}
      </Modal>

      {(() => {
        const salaDetalhe = salasComSessoes.find((g) => g.salaId === salaDetalheId);
        if (!salaDetalhe) return null;
        const duracaoMin = evento?.duracaoApresentacaoMinutos ?? 0;
        const modalidadeDaSala = salaDetalhe.sessoesDaSala[0]?.modalidade;
        const inicio = salaDetalhe.sessoesDaSala[0]?.horarioInicio.toDate();
        const fim = new Date(
          Math.max(...salaDetalhe.sessoesDaSala.map((s) => s.horarioFim.toMillis())),
        );
        // Só entre sessões da MESMA modalidade — oral e roda de conversa
        // ocupam sala de jeitos incompatíveis (ver moverTrabalho).
        const outrasSessoes = sessoesOrdenadas.filter((o) => o.modalidade === modalidadeDaSala);
        return (
          <Modal
            open={!!salaDetalheId}
            onClose={() => setSalaDetalheId(null)}
            title={salaDetalhe.nome}
            size="lg"
          >
            {/* Cabeçalho maior (2026-11-05, pedido explícito — "no topo pode
              * ter grande o nome da sala... moderador... a data e o
              * horário"; a barra padrão do Modal é pequena demais pra isso). */}
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-fatec-line pb-5">
              <div className="min-w-0">
                <h3 className="text-2xl font-bold text-fatec-navy-900">{salaDetalhe.nome}</h3>
                <p className="mt-1 text-sm text-fatec-ink">
                  Moderador:{" "}
                  {moderadoresPorSala[salaDetalhe.salaId]?.nome ? (
                    <span className="uppercase">{moderadoresPorSala[salaDetalhe.salaId].nome}</span>
                  ) : (
                    <span className="text-fatec-muted">Sem moderador</span>
                  )}
                </p>
                {moderadoresPorSala[salaDetalhe.salaId] &&
                  (() => {
                    const emConflito = trabalhosEmConflito(
                      moderadoresPorSala[salaDetalhe.salaId],
                      salaDetalhe.salaId,
                    );
                    return emConflito.length > 0 ? (
                      <p className="mt-1 text-xs font-semibold text-rose-700">
                        ⚠ Orienta/coorienta trabalho desta sala — troque o moderador:{" "}
                        {emConflito.map((t) => t.titulo).join("; ")}
                      </p>
                    ) : null;
                  })()}
              </div>
              <div className="flex-none text-right">
                <p className="text-sm font-semibold capitalize text-fatec-navy-900">
                  {inicio && formatarDataLonga(inicio)}
                </p>
                <p className="mt-0.5 text-sm text-fatec-muted">
                  {inicio && formatarHoraCurta(inicio)} – {formatarHoraCurta(fim)}
                </p>
                <p className="mt-1 text-xs text-fatec-muted">
                  {modalidadeDaSala ? LABEL_MODALIDADE[modalidadeDaSala] : "—"} ·{" "}
                  {salaDetalhe.total} trabalho(s)
                </p>
              </div>
            </div>
            <ul className="mt-4 flex flex-col gap-2">
              {salaDetalhe.sessoesDaSala.flatMap((sessao) =>
                sessao.trabalhoIds.map((id, i) => {
                  const t = trabalhosDoEvento.find((tr) => tr.id === id);
                  // Roda de conversa não tem horário por trabalho — todos
                  // ficam expostos ao mesmo tempo, o bloco inteiro.
                  const horarioItem =
                    sessao.modalidade === "oral" && duracaoMin > 0
                      ? formatarHorario(
                          new Date(sessao.horarioInicio.toDate().getTime() + i * duracaoMin * 60000),
                        )
                      : null;
                  const empatado = idsEmpatados.has(id);
                  return (
                    <li
                      key={id}
                      className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-2.5 ${
                        empatado
                          ? "border-fatec-orange-300 bg-fatec-orange-50"
                          : "border-fatec-line"
                      }`}
                    >
                      <span className="min-w-0 text-sm text-fatec-ink">
                        {horarioItem && (
                          <span className="font-semibold text-fatec-sky-600">{horarioItem} — </span>
                        )}
                        {t ? tituloExibicao(t.titulo) : id}
                        <span className="text-fatec-muted"> · {sessao.areaTematica}</span>
                        {empatado && (
                          <span className="ml-1.5 inline-flex items-center gap-1 rounded-full bg-fatec-orange-100 px-2 py-0.5 text-xs font-semibold text-fatec-orange-700">
                            <Scale className="h-3 w-3" strokeWidth={2} />
                            Empatado
                          </span>
                        )}
                      </span>
                      <select
                        value=""
                        onChange={(e) => handleMover(id, sessao.id, e.target.value)}
                        className="flex-none rounded-lg border border-fatec-line bg-white px-2 py-1 text-xs text-fatec-muted outline-none focus:border-fatec-sky-600"
                      >
                        <option value="">Mover para...</option>
                        {outrasSessoes
                          .filter((o) => o.id !== sessao.id)
                          .map((o) => (
                            <option key={o.id} value={o.id}>
                              {salas.find((sa) => sa.id === o.salaId)?.nome ?? "—"} ·{" "}
                              {formatarHorario(o.horarioInicio.toDate())} · {o.areaTematica}
                            </option>
                          ))}
                      </select>
                    </li>
                  );
                }),
              )}
            </ul>
          </Modal>
        );
      })()}
    </main>
  );
}

/** Visão do monitor-aluno (2026-09-30) — só existe pra evento tipo "simples"
 * (monitor de evento completo continua sem nenhum acesso, é só um cargo pro
 * certificado). Bem mais enxuta que EnsalamentoAdminView de propósito: sem
 * abas Salas/grade, sem seletor de evento quando só monitora 1, e passa
 * `modoMonitor` pra ConfirmacaoPresencaView esconder horas + "Liberar
 * certificados" (decisão de admin/organização, não do monitor). */
function EnsalamentoMonitorView() {
  const { user, perfil, carregando } = useRequireAuth(["aluno"]);
  const eventosMonitorados = useMonitoriasSimplesDoAluno(user?.uid);

  const [eventoIdEscolhido, setEventoIdEscolhido] = useState("");
  const evento =
    eventosMonitorados.find((e) => e.id === eventoIdEscolhido) ?? eventosMonitorados[0];

  const [inscritos, setInscritos] = useState<InscricaoEvento[]>([]);

  useEffect(() => {
    if (!user || !evento) return;
    let cancelado = false;

    async function buscarPresencas() {
      try {
        const idToken = await user!.getIdToken();
        const res = await fetch(`/api/inscricoes/lista-presenca?eventoId=${evento!.id}`, {
          headers: { Authorization: `Bearer ${idToken}` },
        });
        const corpo = await res.json();
        if (!res.ok || cancelado) return;
        // Reconstrói Timestamp do client a partir do ISO string que a rota
        // devolve (Admin SDK não serializa Timestamp em JSON) — assim
        // ConfirmacaoPresencaView não precisa saber a diferença entre essa
        // fonte e o listener em tempo real que EnsalamentoAdminView usa.
        const lista = (
          corpo.inscritos as Array<Omit<InscricaoEvento, "presencasConfirmadas"> & {
            presencasConfirmadas?: Record<string, string>;
          }>
        ).map((i) => ({
          ...i,
          presencasConfirmadas: i.presencasConfirmadas
            ? Object.fromEntries(
                Object.entries(i.presencasConfirmadas).map(([dia, iso]) => [
                  dia,
                  Timestamp.fromDate(new Date(iso)),
                ]),
              )
            : undefined,
        })) as InscricaoEvento[];
        if (!cancelado) setInscritos(lista);
      } catch {
        // silencioso — o próximo poll (15s) tenta de novo
      }
    }

    buscarPresencas();
    const intervalo = setInterval(buscarPresencas, 15_000);
    return () => {
      cancelado = true;
      clearInterval(intervalo);
    };
  }, [user, evento]);

  if (carregando || !perfil) return null;

  return (
    <main className="flex flex-1 flex-col md:flex-row">
      <Sidebar
        navItems={navAlunoPara(perfil.vinculoFatec, false, eventosMonitorados.length > 0)}
        activeHref="/ensalamento"
        userName={perfil.nome}
        userRoleLabel="Monitor"
        userInitials={(perfil.nome || "?").slice(0, 2).toUpperCase()}
      />

      <div className="flex flex-1 flex-col overflow-x-hidden md:h-screen md:overflow-y-auto">
        <header className="flex flex-col gap-4 border-b border-fatec-line bg-white px-6 py-5 md:flex-row md:items-center md:justify-between md:px-10">
          <div>
            <h1 className="text-xl font-bold tracking-[-0.01em] text-fatec-navy-900">
              Ensalamento
            </h1>
            <p className="text-sm text-fatec-muted">
              Confirmação de presença por QR — ajude os inscritos a bater
              presença.
            </p>
          </div>

          {eventosMonitorados.length > 1 && (
            <div className="relative">
              <select
                value={evento?.id ?? ""}
                onChange={(e) => setEventoIdEscolhido(e.target.value)}
                className="w-full appearance-none rounded-xl border border-fatec-line bg-white py-2.5 pl-4 pr-9 text-sm font-medium text-fatec-navy-900 outline-none focus:border-fatec-sky-600"
              >
                {eventosMonitorados.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.nome}
                  </option>
                ))}
              </select>
              <ChevronDown
                className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fatec-muted"
                strokeWidth={1.75}
              />
            </div>
          )}
        </header>

        <div className="flex flex-1 flex-col gap-6 px-6 py-6 md:px-10">
          {evento ? (
            <ConfirmacaoPresencaView evento={evento} user={user} inscritos={inscritos} modoMonitor />
          ) : (
            <p className="rounded-2xl border border-dashed border-fatec-line bg-white px-6 py-10 text-center text-sm text-fatec-muted">
              Você não é monitor de nenhum evento no momento.
            </p>
          )}
        </div>
      </div>
    </main>
  );
}

/** Dispatcher (2026-09-30) — decide qual visão montar sem disparar nenhum
 * redirect por conta própria (só lê o perfil já carregado pelo
 * AuthProvider); cada visão chama seu próprio useRequireAuth com a lista de
 * papéis que ela realmente aceita, então quem não bate com nenhuma delas
 * ainda cai no redirect de sempre (via EnsalamentoAdminView, que é o
 * fallback — mesma rota que já existia antes disso tudo). */
export default function EnsalamentoPage() {
  const { perfil, carregando } = useAuth();
  if (carregando) return null;
  if (perfil?.papel === "aluno") return <EnsalamentoMonitorView />;
  return <EnsalamentoAdminView />;
}
