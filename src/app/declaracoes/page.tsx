"use client";

import { useMemo, useState } from "react";
import {
  Check,
  Clock,
  Download,
  ExternalLink,
  FileCheck,
  Loader2,
  Plus,
  ScrollText,
  Search,
  Trash2,
  Upload,
} from "lucide-react";
import { ref as storageRef, uploadBytes, getDownloadURL } from "firebase/storage";
import { storage } from "@/lib/firebase";
import { Sidebar } from "@/components/Sidebar";
import { Modal } from "@/components/Modal";
import { SeletorEventoBusca } from "@/components/SeletorEventoBusca";
import { NAV_ADMIN } from "@/lib/navAdmin";
import { useRequireAuth } from "@/lib/useRequireAuth";
import { useEventos } from "@/lib/data/eventos";
import { useTrabalhos } from "@/lib/data/trabalhos";
import { useInscritosDoEvento, diasConfirmadosCount } from "@/lib/data/inscricoes";
import { useMonitoresDoEvento } from "@/lib/data/monitores";
import { useOrganizadoresDoEvento } from "@/lib/data/organizadores";
import {
  baixarCertificado,
  baixarCertificadoApresentacaoGrupo,
  baixarCertificadoBancaTCC,
  baixarRelatorioCargoEvento,
} from "@/lib/baixarCertificado";
import {
  useDeclaracoesAgrupadas,
  criarCategoriaDeclaracao,
  excluirCategoriaDeclaracao,
  criarDeclaracao,
  excluirDeclaracao,
  type CategoriaComDeclaracoes,
  type Declaracao,
} from "@/lib/data/declaracoes";
import { tituloExibicao } from "@/lib/tituloTrabalho";

// Buscar pessoa + emitir certificado/declaração (2026-09-11) — a coordenação
// não tinha como emitir o documento de ninguém além de si mesma: a rota
// pegava sempre o uid de quem chamava a API, então avaliador/moderador/
// monitor só conseguiam gerar o PRÓPRIO, e orientador (sem conta nenhuma no
// sistema, só texto livre no trabalho) não tinha rota nenhuma. Corrigido em
// /api/certificados (uidAlvo pra staff mirar outra pessoa; rota nova pra
// orientador usando o nome já salvo no trabalho, sem precisar de CPF).
// Checklist por candidato (2026-10-01, pedido explícito do usuário) — antes
// o botão "Baixar PDF" só ficava desabilitado enquanto baixava, nunca por
// faltar algum requisito de verdade (achado real: evento simples mostrava o
// botão ativo pra todo mundo que pagou, mesmo quem não tinha presença
// nenhuma confirmada — o backend barra isso certo, mas a tela não dava
// nenhuma pista visual de que ia falhar). `checks` espelha as mesmas regras
// não-staff de /api/certificados (o próprio admin bypassa elas lá, mas essa
// tela é uma "rede de proteção" pra verificar quem tá apto de verdade, não
// um atalho pra forçar sem os requisitos — por isso o botão desabilita
// igual ao autoatendimento normal, sem usar o bypass de staff). `tipo`
// (2026-10-09, pedido explícito do usuário — "filtros mais pontuais do que
// somente aluno e outros cargos pra facilitar a busca") identifica cada
// papel separadamente, em vez do agrupamento genérico "aluno"/"outros" de
// antes; "aluno" cobre tanto o aluno de trabalho quanto o participante de
// evento simples (os dois pagam/se inscrevem do mesmo jeito), os demais são
// 1 por papel. Os filtros na tela só mostram os tipos que de fato existem
// no evento selecionado, não a lista fixa dos 5 (ver tiposPresentes).
// "banca_tcc" (2026-12-02, pedido explícito do usuário — "todo evento
// precisamos ter uma forma de acessar todos os certificados... certificado
// com o nome do trabalho, o nome dos autores e o nome da banca, aí
// podemos buscar por qualquer informação") — 1 entrada por trabalho (não
// por pessoa, diferente dos outros tipos): é o MESMO documento pra
// orientador/avaliadores/aluno(s), então 1 "Baixar PDF" só já serve pra
// achar/reemitir pra qualquer um dos envolvidos.
type TipoCandidato =
  | "aluno"
  | "avaliador"
  | "moderador"
  | "monitor"
  | "organizador"
  | "orientador"
  | "banca_tcc";

type CandidatoDocumento = {
  chaveLista: string;
  nome: string;
  rotuloTipo: string;
  contexto?: string;
  textoBusca: string;
  tipo: TipoCandidato;
  checks: { label: string; ok: boolean }[];
  gerar: () => Promise<{ ok: true } | { ok: false; erro: string }>;
};

// "aluno" renomeado pra "Certificados de participação" (2026-11-28, pedido
// explícito do usuário, depois de eu ter entendido errado duas vezes: o
// "certificado de participação" que ele quer filtrar aqui é o EM GRUPO
// (nome de todos os autores + orientador + título, modelo horizontal —
// mesmo documento que já era chamado de "Certificado de apresentação" no
// PDF e em CARGOS_COM_RELATORIO). O individual com carga horária
// ("declaração de participação") é autoatendimento, nunca aparece aqui —
// cada pessoa baixa o próprio em /aluno/certificacoes se cumprir os
// requisitos; não tem entrada nenhuma pra ele nessa tela.
const ROTULO_TIPO_FILTRO: Record<TipoCandidato, string> = {
  aluno: "Certificados de participação",
  avaliador: "Avaliadores",
  moderador: "Moderadores",
  monitor: "Monitores",
  organizador: "Organização",
  orientador: "Orientadores",
  banca_tcc: "Bancas de TCC",
};

// Relatório por cargo pra anexar ao MEC (2026-11-25) — só existe pra esses
// 4 cargos, nunca pra "aluno" (ver ROTULO_TIPO_FILTRO acima).
type CargoRelatorio = "avaliador" | "orientador" | "moderador" | "monitor";
const CARGOS_COM_RELATORIO = new Set<TipoCandidato | "todos">([
  "avaliador",
  "orientador",
  "moderador",
  "monitor",
]);

function EmitirCertificado({
  perfil,
  user,
}: {
  perfil: import("@/lib/auth").PerfilUsuario;
  user: import("firebase/auth").User | null | undefined;
}) {
  const { eventos } = useEventos(perfil);
  const { trabalhos } = useTrabalhos(perfil, user?.uid);
  const [eventoId, setEventoId] = useState("");
  const [busca, setBusca] = useState("");
  const [baixandoChave, setBaixandoChave] = useState<string | null>(null);
  const [erro, setErro] = useState<{ chave: string; msg: string } | null>(null);
  // Alunos (aluno de trabalho + participante de evento simples) precisam de
  // todos os checks — pagamento, presença/liberação; os demais tipos
  // (monitor, avaliador, moderador, orientador) nunca pagam nem se
  // inscrevem, só são atribuídos por fora (2026-10-01, pedido explícito do
  // usuário). Filtro por tipo específico, não só "aluno"/"outros"
  // (2026-10-09, pedido explícito do usuário).
  const [filtroTipo, setFiltroTipo] = useState<"todos" | TipoCandidato>("todos");
  // Relatório de pessoas por cargo, pra anexar em prestação de contas ao
  // MEC (2026-11-25, pedido explícito do usuário) — nome do evento em cima,
  // cargo embaixo, sequência numerada só com o nome. Ver /api/relatorios/
  // cargo-evento.
  const [gerandoCargo, setGerandoCargo] = useState<string | null>(null);
  const [erroCargo, setErroCargo] = useState<string | null>(null);

  const evento = eventos.find((e) => e.id === eventoId);
  const { monitores } = useMonitoresDoEvento(eventoId || undefined);
  const { organizadores } = useOrganizadoresDoEvento(eventoId || undefined);
  // Precisa pra todo tipo de evento agora (2026-10-01) — não só pra checar
  // quem já pagou em evento simples, mas também pra olhar o pagamento do
  // aluno/evento completo (inscricoesEvento é a mesma coleção nos dois
  // casos) e a presença do monitor em evento simples.
  const { inscritos } = useInscritosDoEvento(eventoId || undefined);
  const inscritosPorUid = useMemo(
    () => new Map(inscritos.map((i) => [i.uid, i])),
    [inscritos],
  );

  const candidatos = useMemo<CandidatoDocumento[]>(() => {
    if (!eventoId || !user || !evento) return [];
    const lista: CandidatoDocumento[] = [];
    const temTaxa = !!evento.valorInscricao;

    // Evento "simples" (2026-10-01, achado faltando: essa tela nunca
    // mostrava os participantes desse tipo de evento, só monitores — não
    // tem trabalho nenhum aqui, a lista some de "trabalhos" inteira).
    // NÃO ampliar pra MAC (2026-11-28, pedido explícito do usuário, depois
    // de eu ter tentado isso e ter entendido errado): a DECLARAÇÃO de
    // participação individual (com carga horária, sem grupo/título) é
    // autoatendimento só — nunca aparece pra staff gerar em nome de
    // outro aqui, mesmo que o servidor (/api/certificados?papel=
    // participante) já aceite pra evento tipo MAC (ver /aluno/certificacoes,
    // onde ela de fato deve aparecer). O que o usuário quer filtrar AQUI é o
    // certificado EM GRUPO — ver tipo "aluno" abaixo, renomeado pra
    // "Certificados de participação" em ROTULO_TIPO_FILTRO.
    if (evento.tipo === "simples") {
      // Monitor é isento da taxa (2026-10-20) — também recebe o certificado
      // de participação, mesma regra de /api/certificados.
      const uidsMonitores = new Set(monitores.map((m) => m.uid));
      for (const i of inscritos) {
        const pagou = temTaxa ? i.status === "pago" || uidsMonitores.has(i.uid) : true;
        if (!pagou) continue;
        lista.push({
          chaveLista: `participante_${i.uid}`,
          nome: i.nome,
          rotuloTipo: "Certificado de participação",
          textoBusca: i.nome.toLowerCase(),
          tipo: "aluno",
          checks: [
            ...(temTaxa ? [{ label: "Pagamento", ok: pagou }] : []),
            { label: "Liberado pela organização", ok: !!evento.certificadosLiberados },
            { label: "Presença confirmada", ok: diasConfirmadosCount(i) > 0 },
          ],
          gerar: () =>
            baixarCertificado(user, { papel: "participante", eventoId, uidAlvo: i.uid }),
        });
      }
    }

    const trabalhosDoEvento = trabalhos.filter(
      (t) => t.eventoId === eventoId && t.status === "aceito",
    );

    for (const t of trabalhosDoEvento) {
      const nomes = [t.alunoNome, ...(t.participantesNomes ?? [])];
      if (t.nomeOrientador) nomes.push(t.nomeOrientador);
      // Mesma ordem do certificado (ver /api/certificados) — coorientadores
      // logo depois do orientador (2026-10-27).
      nomes.push(...(t.nomesCoorientadores ?? []));
      // Pagamento é checado só pelo aluno principal (2026-10-01) — um
      // trabalho em grupo sai num PDF só, com todos os nomes juntos (ver
      // CertificadoApresentacaoPDF), não tem como checar "o pagamento de
      // qual colega" individualmente aqui.
      const pagouAluno = temTaxa
        ? inscritosPorUid.get(t.alunoUid)?.status === "pago"
        : true;
      lista.push({
        chaveLista: `certificado_${t.id}`,
        nome: nomes.join(", "),
        rotuloTipo: "Certificado de apresentação",
        contexto: tituloExibicao(t.titulo),
        textoBusca: nomes.join(" ").toLowerCase(),
        tipo: "aluno",
        checks: [
          { label: "Resultado final aceito", ok: true },
          { label: "Liberado pela organização", ok: !!t.certificadoLiberado },
          ...(temTaxa ? [{ label: "Pagamento", ok: !!pagouAluno }] : []),
        ],
        // Em GRUPO (2026-11-28, achado real — "o de apresentação que
        // aparece em todos tá errado": chamava baixarCertificado({papel:
        // "aluno"}), que desde 2026-11-13 virou o certificado de
        // PARTICIPAÇÃO individual, sem título/grupo nenhum — ver
        // /api/certificados/apresentacao-grupo).
        gerar: () => baixarCertificadoApresentacaoGrupo(user, t.id),
      });

      if (t.nomeOrientador) {
        lista.push({
          chaveLista: `orientador_${t.id}`,
          nome: t.nomeOrientador,
          rotuloTipo: "Declaração de orientador(a)",
          contexto: tituloExibicao(t.titulo),
          textoBusca: t.nomeOrientador.toLowerCase(),
          tipo: "orientador",
          // Orientador não tem conta/inscrição — nada além do trabalho
          // aceito trava a declaração dele (ver /api/certificados).
          checks: [{ label: "Resultado final aceito", ok: true }],
          gerar: () => baixarCertificado(user, { papel: "orientador", trabalhoId: t.id }),
        });
      }

      // Uma declaração por coorientador (2026-10-27) — mesma regra do
      // orientador: texto livre no trabalho, sem conta, só o resultado final
      // aceito libera. Fica no mesmo filtro "Orientadores".
      (t.nomesCoorientadores ?? []).forEach((nomeCoorientador, indice) => {
        lista.push({
          chaveLista: `coorientador_${t.id}_${indice}`,
          nome: nomeCoorientador,
          rotuloTipo: "Declaração de coorientador(a)",
          contexto: tituloExibicao(t.titulo),
          textoBusca: nomeCoorientador.toLowerCase(),
          tipo: "orientador",
          checks: [{ label: "Resultado final aceito", ok: true }],
          gerar: () =>
            baixarCertificado(user, { papel: "orientador", trabalhoId: t.id, coorientador: indice }),
        });
      });
    }

    // Bancas de TCC (2026-12-02, pedido explícito do usuário) — 1 entrada
    // por trabalho, cobrindo o MESMO certificado que orientador, os 2
    // avaliadores e o(s) aluno(s) recebem (CertificadoBancaTCCPDF/GET
    // /api/certificados/banca-tcc). "Resultado aprovado"/"Liberado" aqui
    // refletem se ALGUM dos alunos confirmados já está aprovado/liberado
    // (numa dupla, cada um pode estar num estado diferente — a tela mostra
    // o resumo, não trava o preview por causa disso).
    if (evento.tipo === "tcc") {
      const trabalhosBancaTCC = trabalhos.filter(
        (t) =>
          t.eventoId === eventoId &&
          t.bancaAvaliadores &&
          t.bancaAvaliadores.length >= 2 &&
          !!t.nomeOrientador,
      );
      for (const t of trabalhosBancaTCC) {
        const autores = [t.alunoNome, ...(t.participantesNomes ?? [])].filter(Boolean);
        const banca = [t.nomeOrientador, ...t.bancaAvaliadores!.map((a) => a.nome)].filter(Boolean) as string[];
        const avaliacoes = t.avaliacoesBanca ?? [];
        lista.push({
          chaveLista: `banca_tcc_${t.id}`,
          nome: autores.join(", "),
          rotuloTipo: "Certificado de banca de TCC",
          contexto: `${tituloExibicao(t.titulo)} · Banca: ${banca.join(", ")}`,
          textoBusca: [tituloExibicao(t.titulo), ...autores, ...banca].join(" ").toLowerCase(),
          tipo: "banca_tcc",
          checks: [
            { label: "Resultado aprovado", ok: avaliacoes.some((a) => a.statusFinal === "tcc_aprovado") },
            { label: "Liberado pela organização", ok: avaliacoes.some((a) => a.certificadoLiberado) },
          ],
          gerar: () => baixarCertificadoBancaTCC(user, t.id),
        });
      }
    }

    const avaliadores = new Map<string, string>();
    const moderadores = new Map<string, string>();
    for (const t of trabalhosDoEvento) {
      if (t.avaliadorUid && t.avaliadorNome) avaliadores.set(t.avaliadorUid, t.avaliadorNome);
      if (t.moderadorUid && t.moderadorNome) moderadores.set(t.moderadorUid, t.moderadorNome);
    }
    // Liberado = pelo menos 1 trabalho que essa pessoa avaliou/moderou já
    // teve o certificado liberado (mesma regra do branch avaliador/
    // moderador em /api/certificados — not "todos", só "algum").
    for (const [uid, nome] of avaliadores) {
      const liberado = trabalhosDoEvento.some(
        (t) => t.avaliadorUid === uid && t.certificadoLiberado,
      );
      lista.push({
        chaveLista: `avaliador_${uid}`,
        nome,
        rotuloTipo: "Declaração de avaliador(a)",
        textoBusca: nome.toLowerCase(),
        tipo: "avaliador",
        checks: [{ label: "Liberado pela organização", ok: liberado }],
        gerar: () =>
          baixarCertificado(user, { papel: "avaliador", eventoId, uidAlvo: uid }),
      });
    }
    for (const [uid, nome] of moderadores) {
      const liberado = trabalhosDoEvento.some(
        (t) => t.moderadorUid === uid && t.certificadoLiberado,
      );
      lista.push({
        chaveLista: `moderador_${uid}`,
        nome,
        rotuloTipo: "Declaração de moderador(a)",
        textoBusca: nome.toLowerCase(),
        tipo: "moderador",
        checks: [{ label: "Liberado pela organização", ok: liberado }],
        gerar: () =>
          baixarCertificado(user, { papel: "moderador", eventoId, uidAlvo: uid }),
      });
    }
    // Monitor nunca paga, nos dois tipos de evento (2026-10-01) — evento
    // completo libera pelo monitor.certificadoLiberado próprio (ligado
    // junto com "Emitir certificados" em /trabalhos); evento simples usa o
    // mesmo evento.certificadosLiberados do participante + exige presença
    // (só dá pra provar que o monitor compareceu pelo QR, ver
    // /api/certificados).
    for (const m of monitores) {
      const simples = evento.tipo === "simples";
      lista.push({
        chaveLista: `monitor_${m.uid}`,
        nome: m.nome,
        rotuloTipo: "Declaração de monitor(a)",
        textoBusca: m.nome.toLowerCase(),
        tipo: "monitor",
        checks: simples
          ? [
              { label: "Liberado pela organização", ok: !!evento.certificadosLiberados },
              {
                label: "Presença confirmada",
                ok: diasConfirmadosCount(inscritosPorUid.get(m.uid)) > 0,
              },
            ]
          : [{ label: "Liberado pela organização", ok: !!m.certificadoLiberado }],
        gerar: () =>
          baixarCertificado(user, { papel: "monitor", eventoId, uidAlvo: m.uid }),
      });
    }

    // Organização do evento (2026-12-04, pedido explícito do usuário — "na
    // mac não tem o certificado/declaração da organização do evento") —
    // cargo atribuído por fora, igual monitor, mas sem exigir presença
    // (quem organiza não passa pelo QR do evento): só precisa da liberação.
    for (const o of organizadores) {
      lista.push({
        chaveLista: `organizador_${o.uid}`,
        nome: o.nome,
        rotuloTipo: "Declaração de organização",
        textoBusca: o.nome.toLowerCase(),
        tipo: "organizador",
        checks: [{ label: "Liberado pela organização", ok: !!o.certificadoLiberado }],
        gerar: () =>
          baixarCertificado(user, { papel: "organizador", eventoId, uidAlvo: o.uid }),
      });
    }

    return lista;
  }, [eventoId, evento, inscritos, inscritosPorUid, trabalhos, monitores, organizadores, user]);

  // Só mostra como opção de filtro os tipos que de fato existem no evento
  // selecionado (2026-10-09) — evento simples nunca tem avaliador/moderador/
  // orientador, por exemplo, então não teria sentido oferecer um filtro que
  // sempre dá lista vazia.
  const tiposPresentes = (
    ["aluno", "avaliador", "moderador", "monitor", "organizador", "orientador", "banca_tcc"] as const
  ).filter((tipo) => candidatos.some((c) => c.tipo === tipo));

  const termo = busca.trim().toLowerCase();
  const resultados = candidatos.filter(
    (c) =>
      (filtroTipo === "todos" || c.tipo === filtroTipo) &&
      (!termo || c.textoBusca.includes(termo)),
  );

  async function gerar(candidato: CandidatoDocumento) {
    setErro(null);
    setBaixandoChave(candidato.chaveLista);
    const resultado = await candidato.gerar();
    if (!resultado.ok) setErro({ chave: candidato.chaveLista, msg: resultado.erro });
    setBaixandoChave(null);
  }

  async function gerarRelatorioCargo(cargo: CargoRelatorio) {
    if (!eventoId || !user) return;
    setErroCargo(null);
    setGerandoCargo(cargo);
    const resultado = await baixarRelatorioCargoEvento(user, { eventoId, cargo });
    if (!resultado.ok) setErroCargo(resultado.erro);
    setGerandoCargo(null);
  }

  return (
    <div className="flex flex-col gap-5">
      <p className="max-w-2xl text-sm text-fatec-muted">
        Emite na hora o certificado/declaração de qualquer pessoa do evento —
        pra reenviar quando alguém perde o próprio, ou pra entregar pro
        orientador (que não tem conta no sistema, então nunca recebe
        automaticamente).
      </p>

      <div className="flex flex-wrap items-center gap-3">
        {/* Ativo e encerrado ficam juntos de propósito (2026-10-16, pedido
            explícito do usuário) — certificado pode ser pedido meses depois
            do evento ter encerrado, diferente das telas de trabalho em
            andamento (Trabalhos/Ensalamento), que escondem encerrado.
            Com busca em vez de dropdown plano porque essa lista só cresce
            (daqui 1 ano, 20-30 eventos). */}
        <SeletorEventoBusca
          eventos={eventos}
          value={eventoId}
          onChange={(id) => {
            setEventoId(id);
            setFiltroTipo("todos");
          }}
          className="min-w-[240px]"
          renderBadge={(ev) =>
            ev.encerrado && (
              <span className="flex-none rounded-full bg-fatec-navy-100 px-2 py-0.5 text-[11px] font-semibold text-fatec-muted">
                Encerrado
              </span>
            )
          }
        />

        <div className="relative min-w-[240px] flex-1">
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-fatec-muted"
            strokeWidth={1.75}
          />
          <input
            type="text"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            disabled={!eventoId}
            placeholder={
              evento?.tipo === "simples"
                ? "Buscar por nome — participante, monitor ou organização"
                : evento?.tipo === "tcc"
                  ? "Buscar por título, autor, orientador, avaliador ou organização"
                  : "Buscar por nome — aluno, avaliador, moderador, monitor, orientador ou organização"
            }
            className="w-full rounded-xl border border-fatec-line bg-white py-2.5 pl-10 pr-4 text-sm text-fatec-ink placeholder:text-fatec-muted/70 outline-none transition-colors focus:border-fatec-sky-600 disabled:cursor-not-allowed disabled:bg-fatec-navy-50"
          />
        </div>
      </div>

      {eventoId && tiposPresentes.length > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1 rounded-xl bg-fatec-navy-50 p-1">
            {(
              [
                { label: "Todos", valor: "todos" as const },
                ...tiposPresentes.map((tipo) => ({ label: ROTULO_TIPO_FILTRO[tipo], valor: tipo })),
              ]
            ).map((f) => (
              <button
                key={f.valor}
                type="button"
                onClick={() => setFiltroTipo(f.valor)}
                className={`rounded-lg px-3.5 py-1.5 text-sm font-semibold transition-colors ${
                  filtroTipo === f.valor
                    ? "bg-white text-fatec-navy-900 shadow-sm"
                    : "text-fatec-muted hover:text-fatec-navy-900"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
          {/* Relatório por cargo, pra anexar ao MEC (2026-11-25, pedido
              explícito do usuário — "se eu clicar em avaliadores aparece
              gerar relatório de avaliadores... conforme eu escolho o cargo
              ali em cima o botão muda"): reaproveita o mesmo filtro de tipo
              já usado pra filtrar a busca, em vez de um seletor separado —
              só aparece quando o filtro ativo é um dos 4 cargos com
              relatório (não existe pra "Todos"/"Alunos"). */}
          {CARGOS_COM_RELATORIO.has(filtroTipo as CargoRelatorio) && (
            <button
              type="button"
              onClick={() => gerarRelatorioCargo(filtroTipo as CargoRelatorio)}
              disabled={gerandoCargo !== null}
              className="inline-flex items-center gap-1.5 rounded-xl border border-fatec-line px-3.5 py-2 text-sm font-semibold text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50 disabled:cursor-not-allowed disabled:text-fatec-muted"
            >
              {gerandoCargo === filtroTipo ? (
                <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.75} />
              ) : (
                <Download className="h-4 w-4" strokeWidth={1.75} />
              )}
              Gerar relatório de {ROTULO_TIPO_FILTRO[filtroTipo as CargoRelatorio].toLowerCase()}
            </button>
          )}
        </div>
      )}
      {erroCargo && <p className="text-xs font-medium text-rose-600">{erroCargo}</p>}

      {!eventoId && (
        <p className="rounded-2xl border border-dashed border-fatec-line bg-white px-6 py-10 text-center text-sm text-fatec-muted">
          Selecione um evento pra começar a buscar.
        </p>
      )}

      {eventoId && (
        <div className="flex flex-col gap-2">
          {resultados.map((c) => {
            const apto = c.checks.every((chk) => chk.ok);
            return (
            <div
              key={c.chaveLista}
              className="flex flex-col gap-2 rounded-xl border border-fatec-line bg-white px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-fatec-orange-600">
                  <FileCheck className="h-3.5 w-3.5" strokeWidth={1.75} />
                  {c.rotuloTipo}
                </p>
                <p className="truncate text-sm font-medium text-fatec-navy-900">{c.nome}</p>
                {c.contexto && (
                  <p className="truncate text-xs text-fatec-muted">{c.contexto}</p>
                )}
                {c.checks.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {c.checks.map((chk) => (
                      <span
                        key={chk.label}
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          chk.ok
                            ? "bg-emerald-100 text-emerald-700"
                            : "bg-fatec-navy-50 text-fatec-muted"
                        }`}
                      >
                        {chk.ok ? (
                          <Check className="h-3 w-3" strokeWidth={2.5} />
                        ) : (
                          <Clock className="h-3 w-3" strokeWidth={2} />
                        )}
                        {chk.label}
                      </span>
                    ))}
                  </div>
                )}
                {erro?.chave === c.chaveLista && (
                  <p className="mt-1 text-xs text-red-600">{erro.msg}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => gerar(c)}
                disabled={!apto || baixandoChave === c.chaveLista}
                title={apto ? undefined : "Falta pelo menos um requisito — veja os selos acima"}
                className="flex flex-none items-center gap-1.5 rounded-lg border border-fatec-line px-3 py-2 text-xs font-semibold text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50 disabled:cursor-not-allowed disabled:text-fatec-muted"
              >
                {baixandoChave === c.chaveLista ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
                ) : (
                  <Download className="h-3.5 w-3.5" strokeWidth={1.75} />
                )}
                Baixar PDF
              </button>
            </div>
            );
          })}
          {resultados.length === 0 && (
            <p className="rounded-2xl border border-dashed border-fatec-line bg-white px-6 py-10 text-center text-sm text-fatec-muted">
              {candidatos.length === 0
                ? evento?.tipo === "simples"
                  ? "Ninguém apto a aparecer ainda — pra evento com taxa, precisa ter pelo menos 1 inscrição paga."
                  : "Nenhum trabalho aceito, monitor, avaliador/moderador ou organização designado nesse evento ainda."
                : "Nenhum resultado pra essa busca."}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function FormNovaDeclaracao({ categoriaId }: { categoriaId: string }) {
  const [nome, setNome] = useState("");
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  async function enviar() {
    if (!nome.trim() || !arquivo) return;
    setErro(null);
    setEnviando(true);
    try {
      const caminho = `declaracoes/${categoriaId}/${Date.now()}_${arquivo.name}`;
      const ref = storageRef(storage, caminho);
      await uploadBytes(ref, arquivo);
      const arquivoUrl = await getDownloadURL(ref);
      await criarDeclaracao({ categoriaId, nome: nome.trim(), arquivoUrl, arquivoNome: arquivo.name });
      setNome("");
      setArquivo(null);
    } catch {
      setErro("Não foi possível enviar. Tente de novo.");
    } finally {
      setEnviando(false);
    }
  }

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-dashed border-fatec-line bg-fatec-navy-50/50 p-3 sm:flex-row sm:items-center">
      <input
        type="text"
        value={nome}
        onChange={(e) => setNome(e.target.value)}
        placeholder="Ex.: Moderadores - Avaliadores"
        className="flex-1 rounded-lg border border-fatec-line bg-white px-3 py-2 text-sm text-fatec-ink placeholder:text-fatec-muted/70 outline-none focus:border-fatec-sky-600"
      />
      <input
        type="file"
        accept="application/pdf"
        onChange={(e) => setArquivo(e.target.files?.[0] ?? null)}
        className="flex-1 text-xs text-fatec-muted file:mr-2 file:rounded-lg file:border-0 file:bg-fatec-navy-100 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-fatec-navy-900"
      />
      <button
        type="button"
        onClick={enviar}
        disabled={!nome.trim() || !arquivo || enviando}
        className="flex flex-none items-center justify-center gap-1.5 rounded-lg bg-fatec-orange-500 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-fatec-orange-600 disabled:cursor-not-allowed disabled:bg-fatec-navy-100 disabled:text-fatec-muted"
      >
        {enviando ? <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} /> : <Upload className="h-3.5 w-3.5" strokeWidth={2} />}
        Adicionar
      </button>
      {erro && <p className="text-xs text-red-600">{erro}</p>}
    </div>
  );
}

function CardCategoria({
  categoria,
  onExcluirCategoria,
  onExcluirDeclaracao,
}: {
  categoria: CategoriaComDeclaracoes;
  onExcluirCategoria: (categoria: CategoriaComDeclaracoes) => void;
  onExcluirDeclaracao: (declaracao: Declaracao) => void;
}) {
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-fatec-line bg-white p-5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 flex-none items-center justify-center rounded-lg bg-fatec-navy-50 text-fatec-navy-800">
            <ScrollText className="h-4.5 w-4.5" strokeWidth={1.75} />
          </span>
          <p className="font-semibold text-fatec-navy-900">{categoria.nome}</p>
        </div>
        <button
          type="button"
          onClick={() => onExcluirCategoria(categoria)}
          aria-label={`Excluir categoria ${categoria.nome}`}
          className="flex h-8 w-8 items-center justify-center rounded-lg text-fatec-muted transition-colors hover:bg-red-50 hover:text-red-600"
        >
          <Trash2 className="h-4 w-4" strokeWidth={1.75} />
        </button>
      </div>

      <div className="flex flex-col gap-2 border-t border-fatec-line pt-3">
        {categoria.itens.map((item) => (
          <div
            key={item.id}
            className="flex items-center justify-between gap-2 rounded-lg bg-fatec-navy-50/50 px-3 py-2"
          >
            <a
              href={item.arquivoUrl}
              target="_blank"
              rel="noreferrer"
              className="flex min-w-0 items-center gap-1.5 text-sm font-medium text-fatec-navy-900 hover:text-fatec-sky-600"
            >
              <ExternalLink className="h-3.5 w-3.5 flex-none" strokeWidth={2} />
              <span className="truncate">{item.nome}</span>
            </a>
            <button
              type="button"
              onClick={() => onExcluirDeclaracao(item)}
              aria-label={`Excluir ${item.nome}`}
              className="flex h-7 w-7 flex-none items-center justify-center rounded-lg text-fatec-muted transition-colors hover:bg-red-50 hover:text-red-600"
            >
              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>
          </div>
        ))}
        {categoria.itens.length === 0 && (
          <p className="text-xs text-fatec-muted">Nenhuma declaração nessa categoria ainda.</p>
        )}
      </div>

      <FormNovaDeclaracao categoriaId={categoria.id} />
    </div>
  );
}

export default function DeclaracoesAdminPage() {
  // Organização ganhou acesso aqui em 2026-09-11 (antes era só admin) — a
  // aba nova "Emitir certificado" faz sentido pra ela também (mesmo escopo
  // por evento que já tem no resto do app); a biblioteca de upload manual
  // (aba antiga) passa a ficar visível pra organização também, sem problema
  // nenhum — é só um repositório de PDF, não expõe nada sensível.
  const { user, perfil, carregando } = useRequireAuth(["admin", "organizacao"]);
  const [aba, setAba] = useState<"biblioteca" | "emitir">("biblioteca");
  const categorias = useDeclaracoesAgrupadas();
  const [novaCategoria, setNovaCategoria] = useState("");
  const [criando, setCriando] = useState(false);
  const [excluindoCategoria, setExcluindoCategoria] = useState<CategoriaComDeclaracoes | null>(null);
  const [excluindoDeclaracao, setExcluindoDeclaracao] = useState<Declaracao | null>(null);

  async function criarCategoria() {
    if (!novaCategoria.trim()) return;
    setCriando(true);
    try {
      await criarCategoriaDeclaracao(novaCategoria.trim());
      setNovaCategoria("");
    } finally {
      setCriando(false);
    }
  }

  async function confirmarExclusaoCategoria() {
    if (!excluindoCategoria) return;
    await excluirCategoriaDeclaracao(
      excluindoCategoria.id,
      excluindoCategoria.itens.map((i) => i.id),
    );
    setExcluindoCategoria(null);
  }

  async function confirmarExclusaoDeclaracao() {
    if (!excluindoDeclaracao) return;
    await excluirDeclaracao(excluindoDeclaracao.id);
    setExcluindoDeclaracao(null);
  }

  if (carregando || !perfil) return null;

  return (
    <main className="flex flex-1 flex-col md:flex-row">
      <Sidebar
        navItems={NAV_ADMIN}
        activeHref="/declaracoes"
        userName={perfil.nome}
        userRoleLabel={perfil.papel === "admin" ? "Admin" : "Organização"}
        userInitials={(perfil.nome || "?").slice(0, 2).toUpperCase()}
      />

      <div className="flex flex-1 flex-col overflow-x-hidden md:h-screen md:overflow-y-auto">
        <header className="border-b border-fatec-line bg-white px-6 py-5 md:px-10">
          <h1 className="text-xl font-bold tracking-[-0.01em] text-fatec-navy-900">
            Declarações
          </h1>
          <p className="text-sm text-fatec-muted">
            {aba === "biblioteca"
              ? "Biblioteca de declarações antigas, organizada por categoria (ex.: um ano) — aparece como menu na home pública, sem precisar de login."
              : "Emite na hora o certificado/declaração de qualquer pessoa do evento, em nome dela."}
          </p>
          <div className="mt-4 flex gap-2">
            <button
              type="button"
              onClick={() => setAba("biblioteca")}
              className={`rounded-full px-4 py-1.5 text-sm font-semibold transition-colors ${
                aba === "biblioteca"
                  ? "bg-fatec-navy-900 text-white"
                  : "bg-fatec-navy-50 text-fatec-muted hover:text-fatec-navy-900"
              }`}
            >
              Biblioteca
            </button>
            <button
              type="button"
              onClick={() => setAba("emitir")}
              className={`rounded-full px-4 py-1.5 text-sm font-semibold transition-colors ${
                aba === "emitir"
                  ? "bg-fatec-navy-900 text-white"
                  : "bg-fatec-navy-50 text-fatec-muted hover:text-fatec-navy-900"
              }`}
            >
              Emitir certificado
            </button>
          </div>
        </header>

        <div className="flex-1 px-6 py-8 md:px-10">
          {aba === "biblioteca" ? (
            <>
              <div className="mb-6 flex max-w-md gap-2">
                <input
                  type="text"
                  value={novaCategoria}
                  onChange={(e) => setNovaCategoria(e.target.value)}
                  placeholder="Nova categoria — ex.: 2025"
                  className="flex-1 rounded-xl border border-fatec-line bg-white px-4 py-2.5 text-sm text-fatec-ink placeholder:text-fatec-muted/70 outline-none focus:border-fatec-sky-600"
                />
                <button
                  type="button"
                  onClick={criarCategoria}
                  disabled={!novaCategoria.trim() || criando}
                  className="flex flex-none items-center gap-1.5 rounded-xl bg-fatec-navy-900 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-fatec-navy-800 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <Plus className="h-4 w-4" strokeWidth={2} />
                  Categoria
                </button>
              </div>

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {categorias.map((categoria) => (
                  <CardCategoria
                    key={categoria.id}
                    categoria={categoria}
                    onExcluirCategoria={setExcluindoCategoria}
                    onExcluirDeclaracao={setExcluindoDeclaracao}
                  />
                ))}
                {categorias.length === 0 && (
                  <p className="rounded-2xl border border-dashed border-fatec-line bg-white px-6 py-10 text-center text-sm text-fatec-muted lg:col-span-2">
                    Nenhuma categoria criada ainda.
                  </p>
                )}
              </div>
            </>
          ) : (
            <EmitirCertificado perfil={perfil} user={user} />
          )}
        </div>
      </div>

      <Modal
        open={!!excluindoCategoria}
        onClose={() => setExcluindoCategoria(null)}
        title="Excluir categoria"
      >
        <p className="text-sm text-fatec-ink">
          Excluir a categoria{" "}
          <span className="font-semibold">{excluindoCategoria?.nome}</span>?
          {(excluindoCategoria?.itens.length ?? 0) > 0 && (
            <>
              {" "}
              As {excluindoCategoria?.itens.length} declarações dentro dela
              também serão removidas.
            </>
          )}{" "}
          Essa ação não pode ser desfeita.
        </p>
        <div className="mt-6 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setExcluindoCategoria(null)}
            className="rounded-lg border border-fatec-line px-4 py-2 text-sm font-semibold text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={confirmarExclusaoCategoria}
            className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-700"
          >
            Excluir
          </button>
        </div>
      </Modal>

      <Modal
        open={!!excluindoDeclaracao}
        onClose={() => setExcluindoDeclaracao(null)}
        title="Excluir declaração"
      >
        <p className="text-sm text-fatec-ink">
          Excluir <span className="font-semibold">{excluindoDeclaracao?.nome}</span>?
          Essa ação não pode ser desfeita.
        </p>
        <div className="mt-6 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setExcluindoDeclaracao(null)}
            className="rounded-lg border border-fatec-line px-4 py-2 text-sm font-semibold text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={confirmarExclusaoDeclaracao}
            className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-700"
          >
            Excluir
          </button>
        </div>
      </Modal>
    </main>
  );
}
