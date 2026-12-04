"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import Link from "next/link";
import {
  type LucideIcon,
  CalendarDays,
  Plus,
  Star,
  GraduationCap,
  FileStack,
  Tag,
  Image as ImageIcon,
  Globe,
  Users,
  Send,
  CheckCircle2,
  XCircle,
  Loader2,
  Check,
  X,
  UserCog,
  Briefcase,
  Layers,
  Pencil,
  Ticket,
  AlertTriangle,
  Award,
  Settings,
  MoreVertical,
  Search,
  ChevronDown,
} from "lucide-react";
import {
  addDoc,
  collection,
  deleteField,
  doc,
  getDocs,
  query,
  serverTimestamp,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import { getDownloadURL, ref as storageRef, uploadBytes } from "firebase/storage";
import { db, storage } from "@/lib/firebase";
import { Sidebar } from "@/components/Sidebar";
import { Modal } from "@/components/Modal";
import { InscritosEventoModal } from "@/components/InscritosEventoModal";
import { InscricaoManualModal } from "@/components/InscricaoManualModal";
import { MonitoresEventoModal } from "@/components/MonitoresEventoModal";
import { OrganizadoresEventoModal } from "@/components/OrganizadoresEventoModal";
import { sincronizarOrganizadoresAoEncerrar } from "@/lib/data/organizadores";
import { SuplentesEventoModal } from "@/components/SuplentesEventoModal";
import { AreaComplexaModal } from "@/components/AreaComplexaModal";
import { BannerCropModal } from "@/components/BannerCropModal";
import { NAV_ADMIN } from "@/lib/navAdmin";
import { useRequireAuth } from "@/lib/useRequireAuth";
import { useEventos, type Evento, type AreaTematicaComplexa } from "@/lib/data/eventos";
import type { PerfilUsuario } from "@/lib/auth";
import { useTrabalhos } from "@/lib/data/trabalhos";
import { useInscritosDoEvento } from "@/lib/data/inscricoes";
import { recalcularAreasTematicas } from "@/lib/areasTematicas";
import { ASSINANTES_CERTIFICADO } from "@/lib/assinantesCertificado";
import { diasDoEvento } from "@/lib/certificadoDias";
import { baixarAta, baixarListaPresenca } from "@/lib/baixarCertificado";
import { periodosDoEvento, rotuloPeriodo } from "@/lib/periodosPresenca";
import { CURSOS_FATEC } from "@/lib/cursos";

function formatarData(iso: string): string {
  if (!iso) return "";
  return new Date(`${iso}T00:00:00`).toLocaleDateString("pt-BR", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

/** Mostra pro admin, ao lado do campo "Data de término", como a carga
 * horária TOTAL (nunca muda de significado, ver comentário em
 * src/lib/data/eventos.ts) se divide entre os dias do intervalo — o
 * gatilho pra essa feature foi a comissão perguntar "6h × 3 dias = 16h?"
 * (não bate: 16 ÷ 3 = 5,3.../dia, por isso o certificado calcula só no
 * final, não dia a dia — ver /api/certificados). null enquanto a carga
 * horária não está preenchida ou dá 1 dia só (nesse caso a conta é óbvia,
 * não precisa mostrar). */
function horasPorDiaAprox(cargaHorariaStr: string, dias: number): string | null {
  const total = Number(cargaHorariaStr);
  if (!total || dias <= 1) return null;
  return (total / dias).toLocaleString("pt-BR", { maximumFractionDigits: 1 });
}

const FASES_CRIAR = [
  { numero: 1, label: "Básico" },
  // Só evento MAC (2026-11-16: e não TCC, que não tem área temática nenhuma).
  { numero: 2, label: "Áreas temáticas" },
  { numero: 3, label: "Inscrições e submissão" },
  { numero: 4, label: "Certificado e valores" },
  // Só evento "simples" (2026-10-08, pedido explícito do usuário) — evento
  // MAC/TCC não tem Ensalamento de presença por QR aqui (MAC/TCC têm seus
  // próprios ensalamentos fora desse wizard, ver aba /ensalamento).
  { numero: 5, label: "Ensalamento" },
] as const;

/** Indicador de progresso do wizard "Criar evento" (2026-08-31, área
 * temática virou fase própria em 2026-09-01 por causa das áreas com
 * sub-área) — modal virou muito longo/bagunçado como formulário único;
 * quebrado em fases pra ficar mais dinâmico. Puramente visual, não
 * clicável — navegação é só pelos botões Voltar/Próximo no rodapé. */
function PassosCriarEvento({
  fase,
  tipoForm,
}: {
  fase: 1 | 2 | 3 | 4 | 5;
  tipoForm: "mac" | "simples" | "tcc" | null;
}) {
  // Evento simples pula "Áreas temáticas" mas ganha "Ensalamento"; evento
  // MAC é o oposto (2026-09-22, estendido em 2026-10-08); evento TCC
  // (2026-11-16) pula os dois — nem área temática (não existe no TCC) nem
  // esse Ensalamento de QR (TCC tem o próprio ensalamento de banca, fora do
  // wizard) — indicador visual acompanha, senão fica um passo sobrando que
  // nunca é visitado.
  const fasesVisiveis =
    tipoForm === "simples"
      ? FASES_CRIAR.filter((f) => f.numero !== 2)
      : tipoForm === "tcc"
        ? FASES_CRIAR.filter((f) => f.numero !== 2 && f.numero !== 5)
        : FASES_CRIAR.filter((f) => f.numero !== 5);
  return (
    <div className="mb-1 flex items-center gap-2">
      {fasesVisiveis.map((f) => (
        <div key={f.numero} className="flex flex-1 items-center gap-2">
          <div className="flex flex-1 flex-col gap-1.5">
            <span
              className={`h-1.5 w-full rounded-full transition-colors ${
                f.numero <= fase ? "bg-fatec-orange-500" : "bg-fatec-navy-100"
              }`}
            />
            <span
              className={`text-xs font-semibold ${
                f.numero === fase
                  ? "text-fatec-navy-900"
                  : f.numero < fase
                    ? "text-fatec-muted"
                    : "text-fatec-muted/60"
              }`}
            >
              {f.numero < fase ? (
                <span className="inline-flex items-center gap-1">
                  <Check className="h-3 w-3" strokeWidth={2.5} />
                  {f.label}
                </span>
              ) : (
                `${f.numero}. ${f.label}`
              )}
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}

// Cor única (navy, a mesma identidade usada no resto do app) pra todo ícone
// de ação — só "amber" foge disso, e por um motivo funcional (não visual):
// sinaliza "precisa configurar antes de funcionar", igual o amber já é usado
// em outros avisos de pendência pelo sistema.
const CORES_ACAO_EVENTO = {
  navy: "bg-fatec-navy-100 text-fatec-navy-800",
  amber: "bg-amber-100 text-amber-700",
} as const;

/** Botão de ação do card de evento (2026-09-01) — cada ação com o próprio
 * ícone (em vez de um bloco só de botões cinza sem ícone), mas com a mesma
 * cor de identidade do app — não um ícone de cor diferente por botão. */
function AcaoEvento({
  icone: Icone,
  cor,
  label,
  onClick,
  href,
}: {
  icone: LucideIcon;
  cor: keyof typeof CORES_ACAO_EVENTO;
  label: string;
  onClick?: () => void;
  href?: string;
}) {
  const conteudo = (
    <>
      <span
        className={`flex h-7 w-7 flex-none items-center justify-center rounded-lg ${CORES_ACAO_EVENTO[cor]}`}
      >
        <Icone className="h-3.5 w-3.5" strokeWidth={1.75} />
      </span>
      <span className="truncate text-xs font-semibold text-fatec-navy-900">{label}</span>
    </>
  );
  const className =
    "flex items-center gap-2 rounded-xl border border-fatec-line px-3 py-2 transition-colors hover:bg-fatec-navy-50 hover:border-fatec-navy-200";
  if (href) {
    return (
      <Link href={href} className={className}>
        {conteudo}
      </Link>
    );
  }
  return (
    <button type="button" onClick={onClick} className={className}>
      {conteudo}
    </button>
  );
}

type ItemMenuEvento = {
  icone: LucideIcon;
  cor: keyof typeof CORES_ACAO_EVENTO;
  label: string;
  onClick?: () => void;
  href?: string;
};

/** Menu "⋮ Mais opções" (2026-09-09) — o card de evento tinha até 9 botões
 * soltos num grid, ficando poluído (pedido explícito do usuário pra reduzir
 * isso). Fica só o que é usado com mais frequência solto no card (Banner,
 * Monitores); o resto (configurações, certificado, edubox etc.) mora aqui
 * dentro. `pendencia` acende um ponto laranja no próprio gatilho quando
 * algum item escondido precisa de atenção (certificado/Edubox ainda não
 * configurado) — sem isso, esconder o item também esconderia o aviso. */
function MenuAcoesEvento({ itens, pendencia }: { itens: ItemMenuEvento[]; pendencia?: boolean }) {
  const [aberto, setAberto] = useState(false);
  // Abre pra cima quando não há espaço embaixo (2026-11-17, pedido
  // explícito do usuário — testando com mais eventos na lista, "o evento da
  // mac desceu pra baixo... quando cliquei em mais opções ele ia pra baixo e
  // não dava pra ver as opções"). Mede depois de renderizar aberto pra
  // baixo (padrão); se o fundo do menu passar da viewport, vira pra cima —
  // sem isso o menu de um card perto do fim da lista ficava cortado/
  // invisível.
  const [abrirParaCima, setAbrirParaCima] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!aberto || !menuRef.current) return;
    const rect = menuRef.current.getBoundingClientRect();
    setAbrirParaCima(rect.bottom > window.innerHeight);
  }, [aberto]);

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setAberto((v) => !v)}
        className="relative flex items-center gap-2 rounded-xl border border-fatec-line px-3 py-2 transition-colors hover:bg-fatec-navy-50 hover:border-fatec-navy-200"
      >
        <span className="flex h-7 w-7 flex-none items-center justify-center rounded-lg bg-fatec-navy-100 text-fatec-navy-800">
          <MoreVertical className="h-3.5 w-3.5" strokeWidth={1.75} />
        </span>
        <span className="truncate text-xs font-semibold text-fatec-navy-900">Mais opções</span>
        {pendencia && (
          <span
            aria-hidden
            className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-amber-500 ring-2 ring-white"
          />
        )}
      </button>

      {aberto && (
        <>
          {/* Backdrop invisível só pra fechar ao clicar fora — não usa o
              Modal com fundo escuro/blur porque isso aqui é um menu leve,
              não um diálogo. */}
          <div aria-hidden onClick={() => setAberto(false)} className="fixed inset-0 z-10" />
          <div
            ref={menuRef}
            className={`absolute left-0 z-20 w-56 overflow-hidden rounded-xl border border-fatec-line bg-white py-1.5 shadow-lg ${
              abrirParaCima ? "bottom-full mb-1.5" : "top-full mt-1.5"
            }`}
          >
            {itens.map((item) => {
              const Icone = item.icone;
              const conteudo = (
                <>
                  <span
                    className={`flex h-6 w-6 flex-none items-center justify-center rounded-lg ${CORES_ACAO_EVENTO[item.cor]}`}
                  >
                    <Icone className="h-3.5 w-3.5" strokeWidth={1.75} />
                  </span>
                  <span className="truncate text-sm text-fatec-navy-900">{item.label}</span>
                </>
              );
              const className =
                "flex w-full items-center gap-2.5 px-3 py-2 text-left transition-colors hover:bg-fatec-navy-50";
              if (item.href) {
                return (
                  <Link
                    key={item.label}
                    href={item.href}
                    className={className}
                    onClick={() => setAberto(false)}
                  >
                    {conteudo}
                  </Link>
                );
              }
              return (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => {
                    setAberto(false);
                    item.onClick?.();
                  }}
                  className={className}
                >
                  {conteudo}
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

function CardEventoAdmin({
  evento,
  totalTrabalhos,
  onMarcarDestaque,
  onAlternarAceitaExternos,
  onAlternarPremiadosPublicos,
  onAbrirInscritos,
  onInscricaoExtra,
  onConfigurarEvento,
  onConfigurarCertificado,
  onAbrirEdubox,
  onAbrirMonitores,
  onAbrirSuplentes,
  onAbrirOrganizadores,
  onAbrirBanner,
  onEncerrarEvento,
  onAbrirAta,
  onAbrirListaPresenca,
}: {
  evento: Evento;
  totalTrabalhos: number;
  onMarcarDestaque: () => void;
  onAlternarAceitaExternos: () => void;
  onAlternarPremiadosPublicos: () => void;
  onAbrirInscritos: () => void;
  onInscricaoExtra: () => void;
  onConfigurarEvento: () => void;
  onConfigurarCertificado: () => void;
  onAbrirEdubox?: () => void;
  onAbrirMonitores: () => void;
  onAbrirSuplentes: () => void;
  onAbrirOrganizadores: () => void;
  onAbrirBanner: () => void;
  onEncerrarEvento: () => void;
  onAbrirAta: () => void;
  onAbrirListaPresenca: () => void;
}) {
  const temTaxa = !!evento.valorInscricao;
  const simples = evento.tipo === "simples";
  const tcc = evento.tipo === "tcc";
  const { inscritos } = useInscritosDoEvento(temTaxa || simples ? evento.id : undefined);
  const inscritosPagos = inscritos.filter((i) => i.status === "pago").length;

  // Duas linhas, uma embaixo da outra (2026-09-09, pedido do coordenador) —
  // "Inscrições" (pagamento/interesse) e "Submissão" (janela de ENVIAR o
  // trabalho em si) são coisas diferentes, precisam aparecer separadas, não
  // juntas com " · " como antes.
  const periodoInscricao = evento.periodoSubmissao && `Inscrições: ${evento.periodoSubmissao}`;
  const periodoEnvio = evento.periodoEnvioTrabalho && `Submissão: ${evento.periodoEnvioTrabalho}`;

  // Pelo menos 1 assinante escolhido, não os 2 cargos fixos de antes
  // (2026-10-05) — ver faltandoDadosEvento em src/app/api/certificados/route.ts.
  const certificadoConfigurado = !!(
    evento.dataRealizacao &&
    evento.cargaHoraria &&
    evento.assinantesCertificadoIds?.length
  );

  // Encerrado some "fechado" por padrão, feito "efeito sanfona" (2026-12-02,
  // pedido explícito do usuário — "os eventos encerrados ficam ali parados...
  // teria como eles por padrão ficarem fechados... só com o nome, o tipo do
  // evento, a data de encerramento, taxa e valor se tiver e aceita externo").
  // Lazy init (não reage a mudanças depois) de propósito — se alguém encerra
  // o evento enquanto está olhando pra ele, a tela não deve fechar sozinha
  // debaixo da mão da pessoa; só nasce fechado quando já chega encerrado.
  const [expandido, setExpandido] = useState(() => !evento.encerrado);

  return (
    <div className="flex flex-col gap-4 rounded-2xl border border-fatec-line bg-white p-6">
      <div className="flex items-start gap-3.5">
        <span className="flex h-10 w-10 flex-none items-center justify-center rounded-xl bg-fatec-navy-50 text-fatec-navy-800">
          <CalendarDays className="h-4.5 w-4.5" strokeWidth={1.75} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <p className="font-semibold text-fatec-navy-900">{evento.nome}</p>
            {/* Tipo do evento (2026-11-24, pedido explícito do usuário) — em
                todo evento, não só TCC, pra diferenciar MAC/Simples/TCC de
                relance no card. */}
            <span className="inline-flex items-center gap-1 rounded-full bg-fatec-navy-100 px-2.5 py-0.5 text-xs font-semibold text-fatec-navy-900">
              Evento: {tcc ? "Apresentação de TCC" : simples ? "Simples" : "MAC"}
            </span>
            {evento.encerrado && (
              <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2.5 py-0.5 text-xs font-semibold text-rose-700">
                Encerrado
                {evento.encerradoEm &&
                  ` em ${evento.encerradoEm.toDate().toLocaleDateString("pt-BR", { day: "numeric", month: "short", year: "numeric" })}`}
              </span>
            )}
            {expandido && evento.destaque && (
              <span className="inline-flex items-center gap-1 rounded-full bg-fatec-orange-100 px-2.5 py-0.5 text-xs font-semibold text-fatec-orange-600">
                <Star className="h-3 w-3" strokeWidth={2} />
                Destaque
              </span>
            )}
            {evento.aceitaExternos && (
              <span className="inline-flex items-center gap-1 rounded-full bg-fatec-sky-100 px-2.5 py-0.5 text-xs font-semibold text-fatec-sky-600">
                <Globe className="h-3 w-3" strokeWidth={2} />
                Externos
              </span>
            )}
            {temTaxa && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
                Taxa R${" "}
                {evento.valorInscricao!.toLocaleString("pt-BR", {
                  minimumFractionDigits: 2,
                })}
              </span>
            )}
            {/* Curso(s) restrito(s) do evento TCC (2026-11-24, pedido
                explícito do usuário) — mesmo padrão visual das outras tags
                (destaque/externos/taxa/encerrado), uma por curso marcado. */}
            {expandido &&
              tcc &&
              (evento.cursoRestrito ?? []).map((curso) => (
                <span
                  key={curso}
                  className="inline-flex items-center gap-1 rounded-full bg-fatec-navy-50 px-2.5 py-0.5 text-xs font-semibold text-fatec-navy-800"
                >
                  <GraduationCap className="h-3 w-3" strokeWidth={2} />
                  {curso}
                </span>
              ))}
          </div>
          {expandido && periodoInscricao && (
            <p className="text-sm text-fatec-muted">{periodoInscricao}</p>
          )}
          {expandido && periodoEnvio && <p className="text-sm text-fatec-muted">{periodoEnvio}</p>}
        </div>
        <div className="flex flex-none flex-col items-end gap-1.5">
          {/* Botão de recolher/expandir (2026-12-02) — só evento encerrado
              tem o que recolher; ativo sempre nasce expandido e nunca mostra
              esse botão. */}
          {evento.encerrado && (
            <button
              type="button"
              onClick={() => setExpandido((v) => !v)}
              aria-label={expandido ? "Recolher evento encerrado" : "Expandir evento encerrado"}
              className="flex-none rounded-lg p-1.5 text-fatec-muted transition-colors hover:bg-fatec-navy-50 hover:text-fatec-navy-900"
            >
              <ChevronDown
                className={`h-4 w-4 transition-transform ${expandido ? "rotate-180" : ""}`}
                strokeWidth={1.75}
              />
            </button>
          )}
          {expandido && (
            <>
              {/* Botão vermelho bem visível (2026-09-10, pedido do usuário) —
                  fora do grid de ações normais de propósito, é uma ação
                  importante (desliga banner de destaque, inscrição nova e
                  envio de trabalho de uma vez). Reversível — clicar de novo
                  reabre. */}
              <button
                type="button"
                onClick={onEncerrarEvento}
                className={`flex-none rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                  evento.encerrado
                    ? "border border-fatec-line text-fatec-navy-900 hover:bg-fatec-navy-50"
                    : "bg-rose-600 text-white hover:bg-rose-700"
                }`}
              >
                {evento.encerrado ? "Reabrir evento" : "Encerrar evento"}
              </button>
              {/* Gerar ata (2026-10-19, pedido explícito do usuário) — só
                  depois de encerrado; o modal checa se já tem certificado
                  emitido antes de deixar preencher o formulário (ver
                  statusAta). */}
              {evento.encerrado && (
                <button
                  type="button"
                  onClick={onAbrirAta}
                  className="flex-none rounded-lg border border-fatec-line px-3 py-1.5 text-xs font-semibold text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50"
                >
                  Gerar ata
                </button>
              )}
              {/* Lista de presença por período (2026-10-21, pedido explícito
                  do usuário) — evento "simples" é o que tem presença por QR;
                  aparece também encerrado (é quando mais se usa, junto da
                  ata). */}
              {simples && (
                <button
                  type="button"
                  onClick={onAbrirListaPresenca}
                  className="flex-none rounded-lg border border-fatec-line px-3 py-1.5 text-xs font-semibold text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50"
                >
                  Lista de presença
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {expandido && (
      <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-fatec-line pt-4 text-xs text-fatec-muted">
        {/* Evento simples (2026-09-24) não tem trabalho nem área temática —
            no lugar, mostra os inscritos mesmo sendo gratuito. */}
        {!simples && (
          <>
            <span className="inline-flex items-center gap-1.5">
              <FileStack className="h-3.5 w-3.5" strokeWidth={1.75} />
              {totalTrabalhos} trabalhos
            </span>
            {/* Área temática é exclusiva de evento MAC (2026-11-24) — TCC
                nunca tem área, o badge só mostraria "0 áreas" à toa. */}
            {!tcc && (
              <span className="inline-flex items-center gap-1.5">
                <Tag className="h-3.5 w-3.5" strokeWidth={1.75} />
                {(evento.areasTematicas ?? []).length} áreas
              </span>
            )}
          </>
        )}
        {(temTaxa || simples) && (
          <button
            type="button"
            onClick={onAbrirInscritos}
            className="inline-flex items-center gap-1.5 font-semibold text-fatec-sky-600 transition-colors hover:text-fatec-navy-800"
          >
            <Users className="h-3.5 w-3.5" strokeWidth={1.75} />
            {inscritos.length} inscritos{temTaxa && ` (${inscritosPagos} pagos)`}
          </button>
        )}
      </div>
      )}

      {expandido && (
      <div className="flex flex-wrap gap-2">
        <AcaoEvento
          icone={ImageIcon}
          cor="navy"
          label={evento.imagemDestaqueUrl ? "Trocar banner" : "Adicionar banner"}
          onClick={onAbrirBanner}
        />
        {/* TCC não tem monitor de operação (2026-11-27, pedido explícito
            do usuário — "em vez de monitores... podemos ter suplentes,
            professores que ficam ali esperando caso precise no dia")
            — troca o botão inteiro, nunca os dois juntos. */}
        {tcc ? (
          <AcaoEvento icone={UserCog} cor="navy" label="Suplentes" onClick={onAbrirSuplentes} />
        ) : (
          <AcaoEvento icone={UserCog} cor="navy" label="Monitores" onClick={onAbrirMonitores} />
        )}
        {/* Organização do evento (2026-12-04, pedido explícito do usuário —
            "na mac não tem o certificado/declaração da organização do
            evento"). Só evento sem `tipo` tem isso (2026-12-04, pedido
            explícito do usuário: "nem todo evento tem organização, por hora
            somente o tipo mac e o da semana de medicina" — e essa última
            também é um evento sem `tipo`, mesma categoria da MAC) —
            "simples"/"tcc" nunca mostram esse botão. */}
        {!simples && !tcc && (
          <AcaoEvento
            icone={Briefcase}
            cor="navy"
            label="Organização"
            onClick={onAbrirOrganizadores}
          />
        )}
        <AcaoEvento icone={Settings} cor="navy" label="Configurações" onClick={onConfigurarEvento} />
        <AcaoEvento
          icone={certificadoConfigurado ? Award : AlertTriangle}
          cor={certificadoConfigurado ? "navy" : "amber"}
          label={certificadoConfigurado ? "Certificado" : "Configurar certificado"}
          onClick={onConfigurarCertificado}
        />
        {temTaxa && (
          <AcaoEvento icone={Ticket} cor="navy" label="Inscrição extra" onClick={onInscricaoExtra} />
        )}
        <MenuAcoesEvento
          pendencia={!!onAbrirEdubox && !evento.codigoEdubox}
          itens={[
            {
              icone: Star,
              cor: "navy" as const,
              label: evento.destaque ? "Remover destaque" : "Marcar destaque",
              onClick: onMarcarDestaque,
            },
            {
              icone: Globe,
              cor: "navy",
              label: evento.aceitaExternos ? "Não aceitar externos" : "Aceitar externos",
              onClick: onAlternarAceitaExternos,
            },
            // Área temática e "premiados por área" são exclusivos de evento
            // MAC (2026-11-24, pedido explícito do usuário) — TCC nunca
            // teve área temática pra premiar por área, só "!simples" deixava
            // passar TCC aqui sem querer.
            ...(!simples && !tcc
              ? [
                  { icone: Tag, cor: "navy" as const, label: "Áreas temáticas", href: "/areas-tematicas" },
                  {
                    icone: Award,
                    cor: "navy" as const,
                    label: evento.premiadosPublicosAtivo
                      ? "Ocultar premiados na home"
                      : "Mostrar premiados na home",
                    onClick: onAlternarPremiadosPublicos,
                  },
                ]
              : []),
            ...(onAbrirEdubox
              ? [
                  {
                    icone: evento.codigoEdubox ? Send : AlertTriangle,
                    cor: evento.codigoEdubox ? ("navy" as const) : ("amber" as const),
                    label: evento.codigoEdubox ? "Edubox" : "Configurar Edubox",
                    onClick: onAbrirEdubox,
                  },
                ]
              : []),
          ]}
        />
      </div>
      )}
    </div>
  );
}

/** Quem assina o certificado desse evento (2026-10-05, substituiu os 2
 * selects fixos de Diretor/Coordenador — ver assinantesCertificado.ts). Lista
 * os já escolhidos, cada um removível, mais um select pra adicionar o
 * próximo do catálogo (some da lista de opções assim que escolhido, não tem
 * como adicionar o mesmo 2x). Usado tanto no wizard de criação quanto no
 * modal de editar certificado de um evento já existente — mesmo componente,
 * só muda o `ids`/`onChange` de fora. */
function SeletorAssinantes({
  ids,
  onChange,
}: {
  ids: string[];
  onChange: (ids: string[]) => void;
}) {
  const escolhidos = ids
    .map((id) => ASSINANTES_CERTIFICADO.find((a) => a.id === id))
    .filter((a): a is (typeof ASSINANTES_CERTIFICADO)[number] => !!a);
  const disponiveis = ASSINANTES_CERTIFICADO.filter((a) => !ids.includes(a.id));

  return (
    <div className="flex flex-col gap-2">
      {escolhidos.map((a) => (
        <div
          key={a.id}
          className="flex items-center justify-between gap-3 rounded-xl border border-fatec-line bg-white px-4 py-2.5"
        >
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-fatec-navy-900">{a.nome}</p>
            <p className="truncate text-xs text-fatec-muted">{a.cargo}</p>
          </div>
          <button
            type="button"
            aria-label={`Remover ${a.nome}`}
            onClick={() => onChange(ids.filter((id) => id !== a.id))}
            className="flex h-7 w-7 flex-none items-center justify-center rounded-lg text-fatec-muted transition-colors hover:bg-rose-50 hover:text-rose-600"
          >
            <X className="h-3.5 w-3.5" strokeWidth={1.75} />
          </button>
        </div>
      ))}
      {disponiveis.length > 0 && (
        <select
          value=""
          onChange={(e) => {
            if (e.target.value) onChange([...ids, e.target.value]);
          }}
          className="rounded-xl border border-dashed border-fatec-line bg-white px-4 py-2.5 text-sm text-fatec-muted outline-none transition-colors focus:border-fatec-sky-600"
        >
          <option value="">+ Adicionar assinante</option>
          {disponiveis.map((a) => (
            <option key={a.id} value={a.id}>
              {a.nome} — {a.cargo}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

/** Lista de períodos de presença (2026-10-08, reformulado depois do
 * usuário testar a 1ª versão e achar confuso — "não gostei de como é
 * feito a inscrição disso" — a versão anterior pedia uma QUANTIDADE num
 * campo numérico solto, que a pessoa tinha que depois contar visualmente
 * contra uma grade de caixas de texto sem numeração própria pra saber
 * onde parava. Aqui a quantidade é só o TAMANHO da lista — cada linha já
 * nasce numerada, sem campo numérico separado pra sincronizar; mesmo
 * padrão visual de SeletorAssinantes acima (linha com borda + X remover,
 * botão tracejado "+ Adicionar" no fim), que já era um componente
 * conhecido desse mesmo formulário. "Mínimo pro certificado" virou um
 * select travado ao tamanho atual da lista (nunca aceita um número maior
 * que a quantidade de períodos, nunca precisa digitar), lido como frase:
 * "Mínimo pra liberar certificado: 4 de 5 períodos". */
function SeletorPeriodos({
  labels,
  minimo,
  onChange,
}: {
  labels: string[];
  minimo: string;
  onChange: (labels: string[], minimo: string) => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        {labels.map((valor, idx) => (
          <div
            key={idx}
            className="flex items-center gap-2.5 rounded-xl border border-fatec-line bg-white px-3 py-1.5 transition-colors focus-within:border-fatec-sky-600"
          >
            <span className="flex h-6 w-6 flex-none items-center justify-center rounded-full bg-fatec-navy-50 text-xs font-semibold text-fatec-navy-800">
              {idx + 1}
            </span>
            <input
              type="text"
              value={valor}
              onChange={(e) => {
                const novos = [...labels];
                novos[idx] = e.target.value;
                onChange(novos, minimo);
              }}
              placeholder={`Ex.: ${idx === 0 ? "Hoje de manhã" : "Hoje à tarde"} (opcional)`}
              className="min-w-0 flex-1 border-0 bg-transparent px-0 py-1 text-sm text-fatec-ink placeholder:text-fatec-muted/70 outline-none"
            />
            {labels.length > 1 && (
              <button
                type="button"
                aria-label={`Remover período ${idx + 1}`}
                onClick={() => {
                  const novos = labels.filter((_, i) => i !== idx);
                  const novoMinimo = String(Math.min(Number(minimo) || novos.length, novos.length));
                  onChange(novos, novoMinimo);
                }}
                className="flex h-7 w-7 flex-none items-center justify-center rounded-lg text-fatec-muted transition-colors hover:bg-rose-50 hover:text-rose-600"
              >
                <X className="h-3.5 w-3.5" strokeWidth={1.75} />
              </button>
            )}
          </div>
        ))}
      </div>
      <button
        type="button"
        onClick={() => onChange([...labels, ""], minimo)}
        className="rounded-xl border border-dashed border-fatec-line bg-white px-4 py-2.5 text-left text-sm text-fatec-muted transition-colors hover:border-fatec-sky-600 hover:text-fatec-sky-600"
      >
        + Adicionar período
      </button>
      <label className="flex flex-wrap items-center gap-2 text-sm text-fatec-ink">
        <span className="font-medium text-fatec-navy-900">
          Mínimo pra liberar certificado:
        </span>
        <select
          value={Number(minimo) > 0 && Number(minimo) <= labels.length ? minimo : String(labels.length)}
          onChange={(e) => onChange(labels, e.target.value)}
          className="rounded-xl border border-fatec-line bg-white px-3 py-1.5 text-sm text-fatec-ink outline-none transition-colors focus:border-fatec-sky-600"
        >
          {Array.from({ length: labels.length }, (_, i) => i + 1).map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
        <span className="text-fatec-muted">
          de {labels.length} período{labels.length === 1 ? "" : "s"}
        </span>
      </label>
    </div>
  );
}

export default function EventosPage() {
  const { user, perfil, carregando } = useRequireAuth(["admin", "organizacao"]);
  const { eventos: todosEventos } = useEventos(perfil);
  const { trabalhos } = useTrabalhos(perfil, user?.uid);

  // Busca por nome + ativos sempre em cima, encerrados sempre embaixo
  // (2026-10-16, pedido explícito do usuário) — aqui é a ÚNICA tela que
  // continua listando encerrado (é a tela de gestão dos eventos, faz
  // sentido editar/reabrir um encerrado por engano); só a ordem muda,
  // pra não ficar misturado com o que está em andamento. `.filter` +
  // `.sort` em vez de 2 arrays concatenados pra manter a ordem relativa
  // original (mais recente primeiro, como já vinha do Firestore) dentro
  // de cada grupo — Array.prototype.sort é estável.
  const [buscaEvento, setBuscaEvento] = useState("");
  const eventos = useMemo(() => {
    const termo = buscaEvento.trim().toLowerCase();
    const filtrados = termo
      ? todosEventos.filter((e) => e.nome.toLowerCase().includes(termo))
      : todosEventos;
    return [...filtrados].sort((a, b) => Number(!!a.encerrado) - Number(!!b.encerrado));
  }, [todosEventos, buscaEvento]);

  const [modalCriar, setModalCriar] = useState(false);
  const [faseCriar, setFaseCriar] = useState<0 | 1 | 2 | 3 | 4 | 5>(0);
  // Tipo de evento (2026-09-22) — escolhido na fase 0, decide se o wizard
  // pula a fase "Áreas temáticas" (só existe pra trabalho acadêmico). null
  // só antes de escolher; o footer trata isso como "não avança" (mesma
  // ideia de nome vazio na fase 1).
  const [tipoForm, setTipoForm] = useState<"mac" | "simples" | "tcc" | null>(null);
  const [modalInscritosId, setModalInscritosId] = useState<string | null>(null);
  const [modalInscricaoExtraId, setModalInscricaoExtraId] = useState<string | null>(null);
  const [modalMonitoresId, setModalMonitoresId] = useState<string | null>(null);
  const [modalSuplentesId, setModalSuplentesId] = useState<string | null>(null);
  const [modalOrganizadoresId, setModalOrganizadoresId] = useState<string | null>(null);
  const [bannerEditEventoId, setBannerEditEventoId] = useState<string | null>(null);
  const [bannerEditParaCortar, setBannerEditParaCortar] = useState<File | null>(null);
  const [salvandoBannerEdit, setSalvandoBannerEdit] = useState(false);
  const [nome, setNome] = useState("");
  const [descricao, setDescricao] = useState("");
  const [banner, setBanner] = useState<Blob | null>(null);
  const [bannerPreviewUrl, setBannerPreviewUrl] = useState<string | null>(null);
  const [bannerParaCortar, setBannerParaCortar] = useState<File | null>(null);
  const [inicioInscricoes, setInicioInscricoes] = useState("");
  const [fimInscricoes, setFimInscricoes] = useState("");
  const [inicioEnvioTrabalho, setInicioEnvioTrabalho] = useState("");
  const [fimEnvioTrabalho, setFimEnvioTrabalho] = useState("");
  const [areasTematicasForm, setAreasTematicasForm] = useState<string[]>([]);
  const [novaAreaForm, setNovaAreaForm] = useState("");
  const [areasComplexasForm, setAreasComplexasForm] = useState<AreaTematicaComplexa[]>([]);
  const [modalAreaComplexa, setModalAreaComplexa] = useState<{
    aberto: boolean;
    grupo: AreaTematicaComplexa | null;
  }>({ aberto: false, grupo: null });
  const [destaqueNoForm, setDestaqueNoForm] = useState(false);
  const [aceitaExternosNoForm, setAceitaExternosNoForm] = useState(false);
  const [modalidadesApresentacaoForm, setModalidadesApresentacaoForm] = useState<
    ("oral" | "roda_conversa")[]
  >([]);
  const [valorInscricao, setValorInscricao] = useState("");
  const [eventoGratuito, setEventoGratuito] = useState(false);
  const [dataRealizacao, setDataRealizacao] = useState("");
  const [dataRealizacaoFim, setDataRealizacaoFim] = useState("");
  const [cargaHoraria, setCargaHoraria] = useState("");
  // Presença por dia vs. por período (2026-10-08, pedido explícito do
  // usuário — evento simples agora pode ter mais de 1 verificação de
  // presença no mesmo dia, ex.: Semana de Medicina com manhã+tarde). "dia"
  // (padrão) é o comportamento de sempre, 1 janela por dia de calendário —
  // serve pra palestra, evento de sessão única etc. "periodo" sobrescreve
  // quantas janelas existem (periodosPresenca) e o mínimo exigido pro
  // certificado (presencaMinimaPeriodos) — ver src/lib/periodosPresenca.ts.
  const [modoPresenca, setModoPresenca] = useState<"dia" | "periodo">("dia");
  const [minimoPeriodos, setMinimoPeriodos] = useState("");
  const [labelsPeriodos, setLabelsPeriodos] = useState<string[]>([]);
  const [assinantesCertificadoIds, setAssinantesCertificadoIds] = useState<string[]>([]);
  // Curso ao qual a inscrição do evento TCC fica restrita (2026-11-16,
  // pedido explícito do usuário) — só preenchido/exigido quando
  // tipoForm === "tcc" (ver criarEvento e o botão "Criar evento" abaixo).
  const [cursoRestritoForm, setCursoRestritoForm] = useState<string[]>([]);
  const [criando, setCriando] = useState(false);

  // Configurações do evento (2026-09-09) — editar nome/descrição/datas de
  // inscrição/avaliação depois que o evento já existe (o wizard de criação
  // só permite preencher uma vez, e às vezes sai errado ou precisa mudar).
  const [modalConfigId, setModalConfigId] = useState<string | null>(null);
  const configSimples = eventos.find((e) => e.id === modalConfigId)?.tipo === "simples";
  const configTcc = eventos.find((e) => e.id === modalConfigId)?.tipo === "tcc";
  const [nomeConfig, setNomeConfig] = useState("");
  const [descricaoConfig, setDescricaoConfig] = useState("");
  const [inicioInscricoesConfig, setInicioInscricoesConfig] = useState("");
  const [fimInscricoesConfig, setFimInscricoesConfig] = useState("");
  const [inicioEnvioTrabalhoConfig, setInicioEnvioTrabalhoConfig] = useState("");
  const [fimEnvioTrabalhoConfig, setFimEnvioTrabalhoConfig] = useState("");
  const [prazoAvaliacaoConfig, setPrazoAvaliacaoConfig] = useState("");
  const [cursoRestritoConfig, setCursoRestritoConfig] = useState<string[]>([]);
  // Início/fim das apresentações (banca de TCC) editável aqui também
  // (2026-11-24, pedido explícito do usuário — "não achei essa opção e é
  // importante para na hora de gerar a grade não gere em dias que não
  // existe"). Mesmo campo que "Configurar certificado" (dataRealizacaoCert/
  // dataRealizacaoFimCert) já edita — ensalamento (diasDoIntervalo) usa
  // exatamente esses dois pra montar a janela de dias da banca.
  const [dataRealizacaoConfig, setDataRealizacaoConfig] = useState("");
  const [dataRealizacaoFimConfig, setDataRealizacaoFimConfig] = useState("");
  const [modalidadesApresentacaoConfig, setModalidadesApresentacaoConfig] = useState<
    ("oral" | "roda_conversa")[]
  >([]);
  const [salvandoConfig, setSalvandoConfig] = useState(false);

  const [modalCertificadoId, setModalCertificadoId] = useState<string | null>(null);
  const eventoDoModalCertificado = eventos.find((e) => e.id === modalCertificadoId);
  const certSimples = eventoDoModalCertificado?.tipo === "simples";
  // Liberar/cancelar certificados de evento "simples" (2026-10-19, pedido
  // explícito do usuário — achado urgente: evento encerrado sumia do
  // seletor de Ensalamento, que era o único lugar com esse botão, e
  // travava quem precisava desligar por causa de um erro no certificado).
  // Mora aqui porque Eventos SEMPRE lista encerrado — é o lugar certo pra
  // mexer nisso depois que o evento já fechou. Toggle imediato, separado
  // do "Salvar" de baixo (que só grava os campos de configuração).
  const [alternandoCert, setAlternandoCert] = useState(false);
  const [erroAlternarCert, setErroAlternarCert] = useState<string | null>(null);
  async function alternarCertificadosLiberados() {
    if (!eventoDoModalCertificado || !user) return;
    setAlternandoCert(true);
    setErroAlternarCert(null);
    try {
      const ligando = !eventoDoModalCertificado.certificadosLiberados;
      if (ligando) {
        // Liga E já numera todo mundo elegível agora (2026-10-19, pedido
        // explícito do usuário) — ver /api/certificados/liberar. Pausar
        // (desligar) continua sendo só o campo, sem numeração nenhuma.
        const idToken = await user.getIdToken();
        const resposta = await fetch("/api/certificados/liberar", {
          method: "POST",
          headers: { Authorization: `Bearer ${idToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({ eventoId: eventoDoModalCertificado.id }),
        });
        const corpo = await resposta.json();
        if (!resposta.ok) throw new Error(corpo.erro ?? "Não foi possível liberar.");
      } else {
        await updateDoc(doc(db, "eventos", eventoDoModalCertificado.id), {
          certificadosLiberados: false,
        });
      }
    } catch (e) {
      setErroAlternarCert(e instanceof Error ? e.message : "Não foi possível salvar. Tenta de novo.");
    } finally {
      setAlternandoCert(false);
    }
  }
  // "Em que número ficou" (2026-10-19, pedido explícito do usuário —
  // precisa saber onde um evento parou pra decidir o número inicial do
  // PRÓXIMO, já que a sequência de registro não reinicia sozinha por
  // evento). Só leitura, busca de novo toda vez que o modal abre pra um
  // evento diferente (não é tempo real — abrir/fechar de novo já
  // resolve).
  const [proximoRegistro, setProximoRegistro] = useState<number | null | "carregando">(null);
  useEffect(() => {
    // Não reseta pra null aqui (2026-10-19, corrige lint
    // react-hooks/set-state-in-effect) — o modal só renderiza com
    // `modalCertificadoId` truthy, então o valor antigo nunca aparece
    // escondido; ao reabrir, o `setProximoRegistro("carregando")` logo
    // abaixo já troca a tela antes da busca terminar.
    if (!modalCertificadoId || !user) return;
    let cancelado = false;
    (async () => {
      setProximoRegistro("carregando");
      try {
        const idToken = await user.getIdToken();
        const res = await fetch(`/api/certificados/contador?eventoId=${modalCertificadoId}`, {
          headers: { Authorization: `Bearer ${idToken}` },
        });
        const corpo = await res.json();
        if (!cancelado) setProximoRegistro(res.ok ? (corpo.proximo as number | null) : null);
      } catch {
        if (!cancelado) setProximoRegistro(null);
      }
    })();
    return () => {
      cancelado = true;
    };
  }, [modalCertificadoId, user]);
  const [dataRealizacaoCert, setDataRealizacaoCert] = useState("");
  const [dataRealizacaoFimCert, setDataRealizacaoFimCert] = useState("");
  const [cargaHorariaCert, setCargaHorariaCert] = useState("");
  const [modoPresencaCert, setModoPresencaCert] = useState<"dia" | "periodo">("dia");
  const [minimoPeriodosCert, setMinimoPeriodosCert] = useState("");
  const [labelsPeriodosCert, setLabelsPeriodosCert] = useState<string[]>([]);
  const [assinantesCertificadoIdsCert, setAssinantesCertificadoIdsCert] = useState<string[]>([]);
  const [numeroRegistroInicialCert, setNumeroRegistroInicialCert] = useState("");
  const [salvandoCert, setSalvandoCert] = useState(false);

  const [modalEduboxId, setModalEduboxId] = useState<string | null>(null);
  const [codigoEduboxForm, setCodigoEduboxForm] = useState("");
  const [salvandoEdubox, setSalvandoEdubox] = useState(false);
  const [teste, setTeste] = useState<
    | { status: "idle" }
    | { status: "testando" }
    | { status: "ok"; mensagem: string }
    | { status: "erro"; mensagem: string; explicacao: string }
  >({ status: "idle" });
  type StatusEdubox = { total: number; prontos: number; pendentesDados: number; jaEnviados: number };
  const [statusEdubox, setStatusEdubox] = useState<
    | { status: "idle" }
    | { status: "carregando" }
    | { status: "ok"; dados: StatusEdubox }
    | { status: "erro"; mensagem: string }
  >({ status: "idle" });
  const [abaEdubox, setAbaEdubox] = useState<"enviar" | "logs">("enviar");
  type LogEdubox = {
    id: string;
    uid: string;
    nome: string | null;
    sucesso: boolean;
    mensagem?: string;
    codclEdubox?: number | null;
    codinsEdubox?: number | null;
    jaExistiaInscricao?: boolean;
    pagoEnviado?: boolean | null;
    chpinsEnviado?: number | null;
    enviadoEm?: Timestamp | null;
  };
  const [logsEdubox, setLogsEdubox] = useState<
    | { status: "idle" }
    | { status: "carregando" }
    | { status: "ok"; itens: LogEdubox[] }
    | { status: "erro"; mensagem: string }
  >({ status: "idle" });
  const [envio, setEnvio] = useState<
    | { status: "idle" }
    | { status: "enviando" }
    | { status: "ok"; enviadosAgora: number; pagamentosAtualizados: number; falharam: number }
    | { status: "erro"; mensagem: string }
  >({ status: "idle" });
  // Progresso do envio em andamento (2026-09-04) — populado conforme o NDJSON
  // do /api/edubox/lancar chega, pra tela mostrar uma barra de verdade em
  // envios longos (200+ pessoas) em vez de deixar o admin sem feedback.
  const [progressoEnvio, setProgressoEnvio] = useState<{ processados: number; total: number } | null>(
    null,
  );

  const valorValido = eventoGratuito || (valorInscricao.trim() !== "" && Number(valorInscricao) > 0);

  const trabalhosPorEvento = useMemo(() => {
    const mapa = new Map<string, number>();
    for (const t of trabalhos) mapa.set(t.eventoId, (mapa.get(t.eventoId) ?? 0) + 1);
    return mapa;
  }, [trabalhos]);

  function adicionarAreaForm() {
    const nome = novaAreaForm.trim();
    if (!nome || areasTematicasForm.includes(nome)) return;
    setAreasTematicasForm((prev) => [...prev, nome]);
    setNovaAreaForm("");
  }

  function removerAreaForm(area: string) {
    setAreasTematicasForm((prev) => prev.filter((a) => a !== area));
  }

  function salvarAreaComplexaForm(grupo: AreaTematicaComplexa) {
    const grupoAntigo = areasComplexasForm.find((g) => g.id === grupo.id) ?? null;
    setAreasTematicasForm((prev) => recalcularAreasTematicas(prev, grupoAntigo, grupo));
    setAreasComplexasForm((prev) =>
      grupoAntigo ? prev.map((g) => (g.id === grupo.id ? grupo : g)) : [...prev, grupo],
    );
    setModalAreaComplexa({ aberto: false, grupo: null });
  }

  function removerAreaComplexaForm(id: string) {
    const grupo = areasComplexasForm.find((g) => g.id === id) ?? null;
    setAreasTematicasForm((prev) => recalcularAreasTematicas(prev, grupo, null));
    setAreasComplexasForm((prev) => prev.filter((g) => g.id !== id));
    setModalAreaComplexa({ aberto: false, grupo: null });
  }

  function fecharCriar() {
    setModalCriar(false);
    setNome("");
    setDescricao("");
    setBanner(null);
    setBannerPreviewUrl((antigo) => {
      if (antigo) URL.revokeObjectURL(antigo);
      return null;
    });
    setBannerParaCortar(null);
    setInicioInscricoes("");
    setFimInscricoes("");
    setInicioEnvioTrabalho("");
    setFimEnvioTrabalho("");
    setAreasTematicasForm([]);
    setNovaAreaForm("");
    setAreasComplexasForm([]);
    setDestaqueNoForm(false);
    setAceitaExternosNoForm(false);
    setModalidadesApresentacaoForm([]);
    setValorInscricao("");
    setEventoGratuito(false);
    setDataRealizacao("");
    setCargaHoraria("");
    setModoPresenca("dia");
    setMinimoPeriodos("");
    setLabelsPeriodos([]);
    setAssinantesCertificadoIds([]);
    setCursoRestritoForm([]);
    setFaseCriar(0);
    setTipoForm(null);
  }

  function abrirModalConfig(evento: Evento) {
    setModalConfigId(evento.id);
    setNomeConfig(evento.nome);
    setDescricaoConfig(evento.descricao ?? "");
    setInicioInscricoesConfig(evento.inicioInscricoes ?? "");
    setFimInscricoesConfig(evento.fimInscricoes ?? "");
    setInicioEnvioTrabalhoConfig(evento.inicioEnvioTrabalho ?? "");
    setFimEnvioTrabalhoConfig(evento.fimEnvioTrabalho ?? "");
    // prazoAvaliacao é Timestamp (não string ISO como os campos acima) —
    // volta pro <input type="date"> pelas partes LOCAIS da data (não
    // toISOString, que é UTC e pode voltar um dia errado perto da
    // meia-noite, já que o campo é sempre gravado como 23:59 local).
    if (evento.prazoAvaliacao) {
      const d = evento.prazoAvaliacao.toDate();
      const yyyy = d.getFullYear();
      const mm = String(d.getMonth() + 1).padStart(2, "0");
      const dd = String(d.getDate()).padStart(2, "0");
      setPrazoAvaliacaoConfig(`${yyyy}-${mm}-${dd}`);
    } else {
      setPrazoAvaliacaoConfig("");
    }
    setModalidadesApresentacaoConfig(evento.modalidadesApresentacao ?? []);
    setCursoRestritoConfig(evento.cursoRestrito ?? []);
    setDataRealizacaoConfig(evento.dataRealizacao ?? "");
    setDataRealizacaoFimConfig(evento.dataRealizacaoFim ?? "");
  }

  async function salvarConfig() {
    if (!modalConfigId || !nomeConfig.trim() || (configTcc && cursoRestritoConfig.length === 0)) return;
    setSalvandoConfig(true);
    try {
      await updateDoc(doc(db, "eventos", modalConfigId), {
        nome: nomeConfig.trim(),
        descricao: descricaoConfig.trim(),
        periodoSubmissao:
          inicioInscricoesConfig && fimInscricoesConfig
            ? `${formatarData(inicioInscricoesConfig)} — ${formatarData(fimInscricoesConfig)}`
            : "",
        periodoEnvioTrabalho:
          inicioEnvioTrabalhoConfig && fimEnvioTrabalhoConfig
            ? `${formatarData(inicioEnvioTrabalhoConfig)} — ${formatarData(fimEnvioTrabalhoConfig)}`
            : "",
        inicioInscricoes: inicioInscricoesConfig || deleteField(),
        fimInscricoes: fimInscricoesConfig || deleteField(),
        inicioEnvioTrabalho: inicioEnvioTrabalhoConfig || deleteField(),
        fimEnvioTrabalho: fimEnvioTrabalhoConfig || deleteField(),
        // Reflete a mudança no prazo de edição do trabalho pelo aluno também
        // (mesma regra da criação: 23:55 do dia de fim das inscrições) — se
        // o admin corrigir a data de fim, o prazo de edição some/atualiza
        // junto, em vez de ficar preso na data antiga.
        prazoEdicaoTrabalho: fimInscricoesConfig
          ? Timestamp.fromDate(new Date(`${fimInscricoesConfig}T23:55:00`))
          : deleteField(),
        // Prazo final de avaliação (2026-11-03) — igual ao padrão acima,
        // sempre 23:59 do dia escolhido.
        prazoAvaliacao: prazoAvaliacaoConfig
          ? Timestamp.fromDate(new Date(`${prazoAvaliacaoConfig}T23:59:00`))
          : deleteField(),
        // Sempre grava a lista, mesmo vazia (2026-09-24) — campo ausente é
        // lido como "evento antigo, as duas modalidades" pelo
        // SubmeterTrabalhoModal, então apagar o campo fazia "nenhuma
        // marcada" virar "as duas" pro aluno. TCC nunca usa esse campo
        // (usa SubmeterTCCModal, sempre oral) — não grava nada pra ele,
        // mesmo guard da criação (criarEvento, tipoForm !== "tcc").
        ...(configTcc ? {} : { modalidadesApresentacao: modalidadesApresentacaoConfig }),
        // Curso(s) restrito(s) editável depois da criação (2026-11-24,
        // pedido explícito do usuário — só dava pra definir uma vez, na
        // criação do evento, sem jeito de corrigir depois).
        ...(configTcc ? { cursoRestrito: cursoRestritoConfig } : {}),
        // Início/fim das apresentações (2026-11-24, pedido explícito do
        // usuário) — é o que diasDoIntervalo (bancas.ts) usa pra saber em
        // quais dias a banca pode cair; sem isso editável aqui, só dava
        // pra corrigir via "Configurar certificado".
        ...(configTcc
          ? {
              dataRealizacao: dataRealizacaoConfig || deleteField(),
              dataRealizacaoFim: dataRealizacaoFimConfig || deleteField(),
            }
          : {}),
      });
      setModalConfigId(null);
    } finally {
      setSalvandoConfig(false);
    }
  }

  function abrirModalCertificado(evento: Evento) {
    setModalCertificadoId(evento.id);
    setErroAlternarCert(null);
    setDataRealizacaoCert(evento.dataRealizacao ?? "");
    setDataRealizacaoFimCert(evento.dataRealizacaoFim ?? "");
    setCargaHorariaCert(evento.cargaHoraria?.toString() ?? "");
    setModoPresencaCert(evento.periodosPresenca ? "periodo" : "dia");
    setMinimoPeriodosCert(evento.presencaMinimaPeriodos?.toString() ?? "");
    // Sem rótulos salvos ainda (ex.: Medicina, configurada via script antes
    // dessa UI existir) mas com periodosPresenca definido — preenche a
    // lista com linhas em branco do tamanho certo, não com lista vazia.
    setLabelsPeriodosCert(
      evento.periodosPresencaLabels ??
        (evento.periodosPresenca ? Array(evento.periodosPresenca).fill("") : []),
    );
    setAssinantesCertificadoIdsCert(evento.assinantesCertificadoIds ?? []);
    setNumeroRegistroInicialCert(evento.numeroRegistroInicial?.toString() ?? "");
  }

  async function salvarCertificado() {
    if (!modalCertificadoId) return;
    setSalvandoCert(true);
    try {
      await updateDoc(doc(db, "eventos", modalCertificadoId), {
        dataRealizacao: dataRealizacaoCert || null,
        dataRealizacaoFim: dataRealizacaoFimCert || null,
        cargaHoraria: cargaHorariaCert.trim() ? Number(cargaHorariaCert) : null,
        periodosPresenca:
          modoPresencaCert === "periodo" && labelsPeriodosCert.length > 0
            ? labelsPeriodosCert.length
            : null,
        presencaMinimaPeriodos:
          modoPresencaCert === "periodo" && minimoPeriodosCert.trim()
            ? Number(minimoPeriodosCert)
            : null,
        periodosPresencaLabels:
          modoPresencaCert === "periodo" && labelsPeriodosCert.some((l) => l.trim())
            ? labelsPeriodosCert.map((l) => l.trim())
            : null,
        assinantesCertificadoIds: assinantesCertificadoIdsCert,
        numeroRegistroInicial: numeroRegistroInicialCert.trim()
          ? Number(numeroRegistroInicialCert)
          : null,
      });
      setModalCertificadoId(null);
    } finally {
      setSalvandoCert(false);
    }
  }

  // Ata de Registro (2026-10-19, pedido explícito do usuário) — só depois
  // de encerrado E com pelo menos 1 certificado já emitido (ver
  // statusAta abaixo, reaproveita o mesmo /api/certificados/contador do
  // modal de Certificado). Número/ano/livro são digitados por quem gera —
  // de propósito, ver comentário em AtaRegistroPDF.
  const [modalAtaId, setModalAtaId] = useState<string | null>(null);
  // Lista de presença por período (2026-10-21) — um botão de PDF por
  // período, ver GET /api/inscricoes/lista-presenca/pdf.
  const [modalListaPresencaId, setModalListaPresencaId] = useState<string | null>(null);
  const eventoDoModalListaPresenca = eventos.find((e) => e.id === modalListaPresencaId);
  const [baixandoPeriodo, setBaixandoPeriodo] = useState<number | null>(null);
  const [erroListaPresenca, setErroListaPresenca] = useState<string | null>(null);

  async function baixarPeriodo(periodo: number) {
    if (!user || !modalListaPresencaId) return;
    setErroListaPresenca(null);
    setBaixandoPeriodo(periodo);
    const resultado = await baixarListaPresenca(user, { eventoId: modalListaPresencaId, periodo });
    if (!resultado.ok) setErroListaPresenca(resultado.erro);
    setBaixandoPeriodo(null);
  }
  const eventoDoModalAta = eventos.find((e) => e.id === modalAtaId);
  const [numeroAtaForm, setNumeroAtaForm] = useState("");
  const [anoAtaForm, setAnoAtaForm] = useState("");
  const [livroAtaForm, setLivroAtaForm] = useState("01");
  const [gerandoAta, setGerandoAta] = useState(false);
  const [erroAta, setErroAta] = useState<string | null>(null);
  const [statusAta, setStatusAta] = useState<number | null | "carregando">(null);
  // Ainda numerando (2026-10-19, pedido explícito do usuário, achado real:
  // ele gerou a ata enquanto "Liberar" ainda rodava em segundo plano —
  // 174 inscrições, uns 30s no total — e saiu uma ata OFICIAL faltando
  // mais da metade de quem devia estar nela). Avisa antes de deixar
  // preencher o formulário; o servidor confere de novo na hora de gerar
  // (ver GET /api/certificados/ata), nunca confia só nessa checagem.
  const [liberandoAta, setLiberandoAta] = useState(false);

  function abrirModalAta(eventoId: string) {
    setModalAtaId(eventoId);
    setNumeroAtaForm("");
    setAnoAtaForm(String(new Date().getFullYear()));
    setLivroAtaForm("01");
    setErroAta(null);
  }

  useEffect(() => {
    // Mesma correção de lint do efeito acima — modal só renderiza com
    // `modalAtaId` truthy, reset defensivo não é necessário.
    if (!modalAtaId || !user) return;
    let cancelado = false;
    (async () => {
      setStatusAta("carregando");
      try {
        const idToken = await user.getIdToken();
        const res = await fetch(`/api/certificados/contador?eventoId=${modalAtaId}`, {
          headers: { Authorization: `Bearer ${idToken}` },
        });
        const corpo = await res.json();
        if (!cancelado) {
          setStatusAta(res.ok ? (corpo.proximo as number | null) : null);
          setLiberandoAta(res.ok && corpo.liberando === true);
        }
      } catch {
        if (!cancelado) setStatusAta(null);
      }
    })();
    return () => {
      cancelado = true;
    };
  }, [modalAtaId, user]);

  async function gerarAta() {
    if (!modalAtaId || !user) return;
    setErroAta(null);
    setGerandoAta(true);
    const resultado = await baixarAta(user, {
      eventoId: modalAtaId,
      numeroAta: numeroAtaForm.trim(),
      ano: anoAtaForm.trim(),
      livro: livroAtaForm.trim(),
    });
    if (!resultado.ok) setErroAta(resultado.erro);
    else setModalAtaId(null);
    setGerandoAta(false);
  }

  async function buscarStatusEdubox(eventoId: string) {
    if (!user) return;
    setStatusEdubox({ status: "carregando" });
    try {
      const idToken = await user.getIdToken();
      const res = await fetch("/api/edubox/lancar", {
        method: "POST",
        headers: { Authorization: `Bearer ${idToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ eventoId, apenasStatus: true }),
      });
      const corpo = await res.json();
      if (!res.ok) {
        setStatusEdubox({ status: "erro", mensagem: corpo.erro ?? "Falha ao consultar." });
        return;
      }
      setStatusEdubox({ status: "ok", dados: corpo });
    } catch {
      setStatusEdubox({ status: "erro", mensagem: "Falha ao consultar." });
    }
  }

  async function abrirModalEdubox(evento: Evento) {
    setModalEduboxId(evento.id);
    setCodigoEduboxForm(evento.codigoEdubox ?? "");
    setTeste({ status: "idle" });
    setEnvio({ status: "idle" });
    setAbaEdubox("enviar");
    setLogsEdubox({ status: "idle" });
    void buscarStatusEdubox(evento.id);
  }

  async function carregarLogsEdubox(eventoId: string) {
    setLogsEdubox({ status: "carregando" });
    try {
      const snap = await getDocs(
        query(collection(db, "eduboxLancamentos"), where("eventoId", "==", eventoId)),
      );
      const itens: LogEdubox[] = snap.docs.map((d) => {
        const dados = d.data();
        return {
          id: d.id,
          uid: dados.uid,
          nome: dados.nome ?? null,
          sucesso: dados.sucesso,
          mensagem: dados.mensagem,
          codclEdubox: dados.codclEdubox ?? null,
          codinsEdubox: dados.codinsEdubox ?? null,
          jaExistiaInscricao: dados.jaExistiaInscricao ?? false,
          pagoEnviado: dados.pagoEnviado ?? null,
          chpinsEnviado: dados.chpinsEnviado ?? null,
          enviadoEm: dados.enviadoEm ?? null,
        };
      });
      itens.sort((a, b) => (b.enviadoEm?.toMillis() ?? 0) - (a.enviadoEm?.toMillis() ?? 0));
      setLogsEdubox({ status: "ok", itens });
    } catch {
      setLogsEdubox({ status: "erro", mensagem: "Não foi possível carregar os logs." });
    }
  }

  function abrirAbaLogs() {
    setAbaEdubox("logs");
    if (modalEduboxId && logsEdubox.status === "idle") void carregarLogsEdubox(modalEduboxId);
  }

  async function salvarCodigoEdubox() {
    if (!modalEduboxId) return;
    setSalvandoEdubox(true);
    try {
      await updateDoc(doc(db, "eventos", modalEduboxId), {
        codigoEdubox: codigoEduboxForm.trim() || null,
      });
    } finally {
      setSalvandoEdubox(false);
    }
  }

  async function testarConexaoEdubox() {
    if (!user) return;
    setTeste({ status: "testando" });
    try {
      const idToken = await user.getIdToken();
      const res = await fetch("/api/edubox/testar-conexao", {
        method: "POST",
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const corpo = await res.json();
      if (corpo.ok) {
        setTeste({ status: "ok", mensagem: corpo.mensagem });
      } else {
        setTeste({
          status: "erro",
          mensagem: corpo.mensagem ?? corpo.erro ?? "Falha desconhecida.",
          explicacao: corpo.explicacao ?? "",
        });
      }
    } catch {
      setTeste({
        status: "erro",
        mensagem: "Não foi possível chamar a rota de teste.",
        explicacao: "",
      });
    }
  }

  async function enviarParaEdubox() {
    if (!user || !modalEduboxId) return;
    setEnvio({ status: "enviando" });
    setProgressoEnvio(null);
    try {
      const idToken = await user.getIdToken();
      const res = await fetch("/api/edubox/lancar", {
        method: "POST",
        headers: { Authorization: `Bearer ${idToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ eventoId: modalEduboxId }),
      });

      // Erro antes de começar a processar (auth, evento sem código Edubox,
      // etc.) ainda vem como JSON único, não NDJSON.
      if (!res.ok || !res.body) {
        const corpo = await res.json().catch(() => ({}));
        setEnvio({ status: "erro", mensagem: corpo.erro ?? "Falha ao enviar." });
        return;
      }

      // Daqui em diante é NDJSON — uma linha por participante processado,
      // pra barra de progresso acompanhar em tempo real (2026-09-04).
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let concluido = false;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let quebra: number;
        while ((quebra = buffer.indexOf("\n")) !== -1) {
          const linha = buffer.slice(0, quebra).trim();
          buffer = buffer.slice(quebra + 1);
          if (!linha) continue;
          const evento = JSON.parse(linha);
          if (evento.tipo === "progresso") {
            setProgressoEnvio({ processados: evento.processados, total: evento.total });
          } else if (evento.tipo === "fim") {
            concluido = true;
            setEnvio({
              status: "ok",
              enviadosAgora: evento.enviadosAgora,
              pagamentosAtualizados: evento.pagamentosAtualizados,
              falharam: evento.falharam,
            });
            setStatusEdubox({
              status: "ok",
              dados: {
                total: evento.total,
                prontos: evento.prontos,
                pendentesDados: evento.pendentesDados,
                jaEnviados: evento.jaEnviados + evento.enviadosAgora,
              },
            });
            // Logs ficam desatualizados após um envio — força recarregar na
            // próxima vez que a aba for aberta (ou já recarrega se estiver
            // aberta agora).
            setLogsEdubox({ status: "idle" });
            if (abaEdubox === "logs" && modalEduboxId) void carregarLogsEdubox(modalEduboxId);
          } else if (evento.tipo === "erro") {
            concluido = true;
            setEnvio({ status: "erro", mensagem: evento.erro ?? "Falha ao enviar." });
          }
        }
      }

      if (!concluido) {
        setEnvio({ status: "erro", mensagem: "Conexão encerrada antes de terminar o envio." });
      }
    } catch {
      setEnvio({ status: "erro", mensagem: "Não foi possível chamar a rota de envio." });
    } finally {
      setProgressoEnvio(null);
    }
  }

  function selecionarBannerEdit(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0] ?? null;
    e.target.value = "";
    if (file) setBannerEditParaCortar(file);
  }

  async function confirmarCorteBannerEdit(blob: Blob) {
    if (!bannerEditEventoId) return;
    setSalvandoBannerEdit(true);
    try {
      const bannerRef = storageRef(storage, `eventos/${bannerEditEventoId}/banner`);
      await uploadBytes(bannerRef, blob);
      const imagemDestaqueUrl = await getDownloadURL(bannerRef);
      await updateDoc(doc(db, "eventos", bannerEditEventoId), { imagemDestaqueUrl });
      setBannerEditParaCortar(null);
      setBannerEditEventoId(null);
    } finally {
      setSalvandoBannerEdit(false);
    }
  }

  function selecionarBanner(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0] ?? null;
    e.target.value = "";
    if (file) setBannerParaCortar(file);
  }

  function confirmarCorteBanner(blob: Blob) {
    setBanner(blob);
    setBannerPreviewUrl((antigo) => {
      if (antigo) URL.revokeObjectURL(antigo);
      return URL.createObjectURL(blob);
    });
    setBannerParaCortar(null);
  }

  // Liga/desliga o destaque só desse evento (2026-09-24) — antes marcar um
  // desmarcava todos os outros (RN-10, um destaque por vez). Agora a home
  // mostra vários em carrossel, então cada evento tem o próprio interruptor.
  async function alternarDestaque(evento: Evento) {
    await updateDoc(doc(db, "eventos", evento.id), { destaque: !evento.destaque });
  }

  async function alternarAceitaExternos(eventoId: string, atual: boolean) {
    await updateDoc(doc(db, "eventos", eventoId), { aceitaExternos: !atual });
  }

  // Mostrar premiados por área na home pública (2026-11-13, pedido
  // explícito da comissão — "no final quando o evento acaba eu possa
  // clicar em mostrar os premiados... pra eles poderem ver e prestigiar").
  // Interruptor igual ao de destaque/certificados públicos: liga e já
  // aparece na home (ver /api/premiados/publico), desliga e some na hora.
  async function alternarPremiadosPublicos(evento: Evento) {
    await updateDoc(doc(db, "eventos", evento.id), {
      premiadosPublicosAtivo: !evento.premiadosPublicosAtivo,
    });
  }

  // Encerrar/reabrir evento (2026-09-10, pedido do usuário) — interruptor
  // manual reversível: desliga banner de destaque, inscrição nova (rota
  // /api/asaas/interesse) e envio de trabalho (firestore.rules) de uma vez,
  // e some da aba "Submissões" do aluno por completo. Reabrir só apaga
  // encerradoEm (não precisa reconfigurar nada, volta a valer as datas de
  // inscrição/submissão já cadastradas).
  async function alternarEncerrado(evento: Evento) {
    const encerrando = !evento.encerrado;
    await updateDoc(doc(db, "eventos", evento.id), {
      encerrado: encerrando,
      encerradoEm: evento.encerrado ? deleteField() : serverTimestamp(),
    });
    // Rebaixa avaliador/moderador pra "professor" neutro quem fica sem
    // NENHUM evento depois desse encerrar (2026-11-27, pedido explícito do
    // usuário — achado real: "tem um monte de gente como avaliador, mas
    // entra lá foi avaliador da mac que já tá encerrado"). Só ao encerrar
    // (nunca ao reabrir) e nunca toca em orientador — pedido específico do
    // usuário foi só avaliador/moderador.
    // Tentativa melhor-esforço (2026-11-27) — o resto do usuarios/page.tsx
    // já mostra que escrever noutra conta direto do cliente só é permitido
    // pelas firestore.rules pra admin (nunca organizacao, ver match
    // /usuarios/{uid}); sem esse catch, uma organizacao encerrando o PRÓPRIO
    // evento ficaria com erro não tratado, mesmo com o encerrar em si (acima)
    // já tendo funcionado.
    if (encerrando) {
      try {
        await rebaixarQuemFicouSemEvento(evento.id);
      } catch {
        // Silencioso de propósito — organizacao não tem permissão de editar
        // conta de outra pessoa; o evento já encerrou normalmente.
      }
    }
    // Elevação temporária de organizador (2026-12-04, ver
    // eventosOrganizadosAtivos em src/lib/auth.tsx) — reverte/reconcede pra
    // TODA a comissão desse evento de uma vez, nos dois sentidos (encerrar
    // tira, reabrir devolve). Passa por /api/organizadores (Admin SDK) em
    // vez de escrever direto, então funciona mesmo quando quem encerra não é
    // admin (ver comentário em sincronizarOrganizadoresAoEncerrar).
    try {
      await sincronizarOrganizadoresAoEncerrar(evento.id, encerrando);
    } catch {
      // Melhor-esforço, mesmo espírito do catch acima — o evento já
      // encerrou/reabriu normalmente mesmo se isso falhar.
    }
  }

  async function rebaixarQuemFicouSemEvento(eventoId: string) {
    const snap = await getDocs(
      query(collection(db, "usuarios"), where("eventosPermitidos", "array-contains", eventoId)),
    );
    if (snap.empty) return;
    const lote = writeBatch(db);
    for (const docSnap of snap.docs) {
      const perfil = docSnap.data() as PerfilUsuario;
      const atribuicoesRestantes = (perfil.atribuicoesEventos ?? []).filter(
        (a) => a.eventoId !== eventoId,
      );
      const eventosRestantes = atribuicoesRestantes.map((a) => a.eventoId);
      const atualizacao: Record<string, unknown> = {
        atribuicoesEventos: atribuicoesRestantes,
        eventosPermitidos: eventosRestantes,
      };
      if (eventosRestantes.length === 0) {
        // Sem evento nenhum sobrando: tira avaliador/moderador das
        // capacidades (mantém orientador, se tiver) e, se o papel
        // PRINCIPAL dela era avaliador/moderador, volta pra "professor".
        if ((perfil.papeisAvaliacao ?? []).length > 0) {
          atualizacao.papeisAvaliacao = perfil.papeisAvaliacao!.filter((p) => p === "orientador");
        }
        if (perfil.papel === "avaliador" || perfil.papel === "moderador") {
          atualizacao.papel = "professor";
        }
      }
      lote.update(docSnap.ref, atualizacao);
    }
    await lote.commit();
  }

  async function criarEvento() {
    if (
      !nome.trim() ||
      (tipoForm === "mac" && areasTematicasForm.length === 0) ||
      (tipoForm === "tcc" && cursoRestritoForm.length === 0) ||
      !valorValido
    )
      return;
    setCriando(true);
    try {
      const eventoRef = await addDoc(collection(db, "eventos"), {
        nome: nome.trim(),
        descricao: descricao.trim(),
        periodoSubmissao:
          inicioInscricoes && fimInscricoes
            ? `${formatarData(inicioInscricoes)} — ${formatarData(fimInscricoes)}`
            : "",
        periodoEnvioTrabalho:
          inicioEnvioTrabalho && fimEnvioTrabalho
            ? `${formatarData(inicioEnvioTrabalho)} — ${formatarData(fimEnvioTrabalho)}`
            : "",
        // Datas cruas por trás dos textos acima (2026-09-09) — sem isso não
        // dá pra reabrir e editar depois no modal de Configurações.
        ...(inicioInscricoes ? { inicioInscricoes } : {}),
        ...(fimInscricoes ? { fimInscricoes } : {}),
        ...(inicioEnvioTrabalho ? { inicioEnvioTrabalho } : {}),
        ...(fimEnvioTrabalho ? { fimEnvioTrabalho } : {}),
        destaque: destaqueNoForm,
        aceitaExternos: aceitaExternosNoForm,
        ...(tipoForm === "simples"
          ? { tipo: "simples" as const }
          : tipoForm === "tcc"
            ? { tipo: "tcc" as const, cursoRestrito: cursoRestritoForm }
            : {}),
        // Lista vazia gravada de propósito (2026-09-24) — ver o mesmo
        // comentário em salvarConfig: ausente = "as duas" (evento antigo).
        // TCC não tem modalidade de apresentação nenhuma (2026-11-16) — nem
        // esse campo existe pra esse tipo, por isso a guarda.
        ...(tipoForm !== "tcc" ? { modalidadesApresentacao: modalidadesApresentacaoForm } : {}),
        // areasTematicas fica de fora por completo pra evento simples/TCC
        // (2026-09-22, estendido 2026-11-16) — nenhum dos dois tem trabalho
        // com área temática.
        ...(tipoForm === "mac"
          ? {
              areasTematicas: areasTematicasForm,
              ...(areasComplexasForm.length > 0
                ? { areasTematicasComplexas: areasComplexasForm }
                : {}),
            }
          : {}),
        ...(!eventoGratuito ? { valorInscricao: Number(valorInscricao) } : {}),
        // Prazo de edição do trabalho pelo aluno (2026-09-04): 23:55 do dia
        // de fim das inscrições — depois disso o trabalho trava do jeito que
        // estiver (ver firestore.rules e o botão "Editar" em
        // src/app/aluno/trabalhos/page.tsx). Sem fimInscricoes definido, o
        // campo fica ausente e a edição nunca trava (mesmo padrão de
        // "campo ausente = sem restrição" usado no resto do arquivo).
        ...(fimInscricoes
          ? { prazoEdicaoTrabalho: Timestamp.fromDate(new Date(`${fimInscricoes}T23:55:00`)) }
          : {}),
        ...(dataRealizacao ? { dataRealizacao } : {}),
        ...((tipoForm === "simples" || tipoForm === "tcc") && dataRealizacaoFim
          ? { dataRealizacaoFim }
          : {}),
        ...(cargaHoraria.trim() ? { cargaHoraria: Number(cargaHoraria) } : {}),
        ...(tipoForm === "simples" && modoPresenca === "periodo" && labelsPeriodos.length > 0
          ? { periodosPresenca: labelsPeriodos.length }
          : {}),
        ...(tipoForm === "simples" && modoPresenca === "periodo" && minimoPeriodos.trim()
          ? { presencaMinimaPeriodos: Number(minimoPeriodos) }
          : {}),
        ...(tipoForm === "simples" &&
        modoPresenca === "periodo" &&
        labelsPeriodos.some((l) => l.trim())
          ? { periodosPresencaLabels: labelsPeriodos.map((l) => l.trim()) }
          : {}),
        ...(assinantesCertificadoIds.length ? { assinantesCertificadoIds } : {}),
      });

      if (banner) {
        const bannerRef = storageRef(storage, `eventos/${eventoRef.id}/banner`);
        await uploadBytes(bannerRef, banner);
        const imagemDestaqueUrl = await getDownloadURL(bannerRef);
        await updateDoc(eventoRef, { imagemDestaqueUrl });
      }

      fecharCriar();
    } finally {
      setCriando(false);
    }
  }

  if (carregando || !perfil) return null;

  return (
    <main className="flex flex-1 flex-col md:flex-row">
      <Sidebar
        navItems={NAV_ADMIN}
        activeHref="/eventos"
        userName={perfil.nome}
        userRoleLabel={perfil.papel === "admin" ? "Admin" : "Organização"}
        userInitials={(perfil.nome || "?").slice(0, 2).toUpperCase()}
      />

      <div className="flex flex-1 flex-col overflow-x-hidden md:h-screen md:overflow-y-auto">
        <header className="flex flex-col gap-4 border-b border-fatec-line bg-white px-6 py-5 md:flex-row md:items-center md:justify-between md:px-10">
          <div>
            <h1 className="text-xl font-bold tracking-[-0.01em] text-fatec-navy-900">
              Eventos
            </h1>
            <p className="text-sm text-fatec-muted">
              Cadastre eventos e escolha qual aparece em destaque na home.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <div className="relative min-w-[220px] flex-1 md:flex-none">
              <Search
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-fatec-muted"
                strokeWidth={1.75}
              />
              <input
                type="text"
                value={buscaEvento}
                onChange={(e) => setBuscaEvento(e.target.value)}
                placeholder="Buscar evento por nome"
                className="w-full rounded-xl border border-fatec-line bg-white py-2.5 pl-10 pr-4 text-sm text-fatec-ink placeholder:text-fatec-muted/70 outline-none transition-colors focus:border-fatec-sky-600"
              />
            </div>
            {perfil.papel === "admin" && (
              <button
                type="button"
                onClick={() => setModalCriar(true)}
                className="flex flex-none items-center justify-center gap-2 rounded-xl bg-fatec-orange-500 px-4 py-2.5 text-sm font-semibold text-white shadow-md shadow-fatec-orange-500/25 transition-colors hover:bg-fatec-orange-600"
              >
                <Plus className="h-4 w-4" strokeWidth={2} />
                Criar evento
              </button>
            )}
          </div>
        </header>

        <div className="flex-1 px-6 py-8 md:px-10">
          <div className="flex flex-col gap-3">
            {eventos.map((evento) => (
              <CardEventoAdmin
                key={evento.id}
                evento={evento}
                totalTrabalhos={trabalhosPorEvento.get(evento.id) ?? 0}
                onMarcarDestaque={() => alternarDestaque(evento)}
                onAlternarAceitaExternos={() =>
                  alternarAceitaExternos(evento.id, !!evento.aceitaExternos)
                }
                onAlternarPremiadosPublicos={() => alternarPremiadosPublicos(evento)}
                onAbrirInscritos={() => setModalInscritosId(evento.id)}
                onInscricaoExtra={() => setModalInscricaoExtraId(evento.id)}
                onConfigurarEvento={() => abrirModalConfig(evento)}
                onConfigurarCertificado={() => abrirModalCertificado(evento)}
                onAbrirEdubox={
                  perfil.papel === "admin" ? () => abrirModalEdubox(evento) : undefined
                }
                onAbrirMonitores={() => setModalMonitoresId(evento.id)}
                onAbrirSuplentes={() => setModalSuplentesId(evento.id)}
                onAbrirOrganizadores={() => setModalOrganizadoresId(evento.id)}
                onAbrirBanner={() => setBannerEditEventoId(evento.id)}
                onEncerrarEvento={() => alternarEncerrado(evento)}
                onAbrirAta={() => abrirModalAta(evento.id)}
                onAbrirListaPresenca={() => {
                  setErroListaPresenca(null);
                  setModalListaPresencaId(evento.id);
                }}
              />
            ))}

            {eventos.length === 0 && (
              <p className="rounded-2xl border border-dashed border-fatec-line bg-white px-6 py-10 text-center text-sm text-fatec-muted">
                {buscaEvento.trim()
                  ? "Nenhum evento encontrado com esse nome."
                  : "Nenhum evento cadastrado ainda."}
              </p>
            )}
          </div>
        </div>
      </div>

      <Modal open={modalCriar} onClose={fecharCriar} title="Criar evento" size="lg">
        <form className="flex flex-col gap-5">
          {faseCriar !== 0 && <PassosCriarEvento fase={faseCriar} tipoForm={tipoForm} />}

          {faseCriar === 0 && (
          <>
          <p className="text-sm text-fatec-muted">
            Que tipo de evento é esse?
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => {
                setTipoForm("mac");
                setFaseCriar(1);
              }}
              className="flex flex-col items-start gap-2 rounded-xl border border-fatec-line bg-white p-5 text-left transition-colors hover:border-fatec-sky-600 hover:bg-fatec-navy-50"
            >
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-fatec-navy-50 text-fatec-navy-800">
                <FileStack className="h-5 w-5" strokeWidth={1.75} />
              </span>
              <span className="font-semibold text-fatec-navy-900">Evento MAC</span>
              <span className="text-xs text-fatec-muted">
                Submissão de trabalho, avaliação, notas, ensalamento,
                apresentação e premiação — o modelo da Mostra Acadêmica
                Científica.
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTipoForm("simples");
                setFaseCriar(1);
              }}
              className="flex flex-col items-start gap-2 rounded-xl border border-fatec-line bg-white p-5 text-left transition-colors hover:border-fatec-sky-600 hover:bg-fatec-navy-50"
            >
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-fatec-navy-50 text-fatec-navy-800">
                <Ticket className="h-5 w-5" strokeWidth={1.75} />
              </span>
              <span className="font-semibold text-fatec-navy-900">Evento simples</span>
              <span className="text-xs text-fatec-muted">
                Só inscrição, pagamento e certificado de participação — pra
                palestra, curso ou workshop, sem trabalho acadêmico.
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTipoForm("tcc");
                setFaseCriar(1);
              }}
              className="flex flex-col items-start gap-2 rounded-xl border border-fatec-line bg-white p-5 text-left transition-colors hover:border-fatec-sky-600 hover:bg-fatec-navy-50 sm:col-span-2"
            >
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-fatec-navy-50 text-fatec-navy-800">
                <Award className="h-5 w-5" strokeWidth={1.75} />
              </span>
              <span className="font-semibold text-fatec-navy-900">Apresentação de TCC</span>
              <span className="text-xs text-fatec-muted">
                Aluno se inscreve com título e orientador, restrito a um
                curso; banca de defesa (orientador + 2 avaliadores) montada
                pela disponibilidade de dias de cada um — diferente do
                ensalamento por sala do Evento MAC.
              </span>
            </button>
          </div>
          </>
          )}

          {faseCriar === 1 && (
          <>
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-fatec-navy-900">
              Nome do evento
            </span>
            <input
              type="text"
              value={nome}
              onChange={(e) => setNome(e.target.value)}
              placeholder="Ex.: MAC 2027"
              className="rounded-xl border border-fatec-line bg-white px-4 py-2.5 text-sm text-fatec-ink placeholder:text-fatec-muted/70 outline-none transition-colors focus:border-fatec-sky-600"
            />
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-fatec-navy-900">
              Descrição do evento
            </span>
            <textarea
              rows={3}
              value={descricao}
              onChange={(e) => setDescricao(e.target.value)}
              placeholder="Do que se trata o evento, pra quem é, etc."
              className="resize-none rounded-xl border border-fatec-line bg-white px-4 py-2.5 text-sm text-fatec-ink placeholder:text-fatec-muted/70 outline-none transition-colors focus:border-fatec-sky-600"
            />
          </label>

          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-fatec-navy-900">
              Banner do evento
            </span>
            {bannerPreviewUrl ? (
              <div className="relative aspect-[12/5] overflow-hidden rounded-xl border border-fatec-line">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={bannerPreviewUrl}
                  alt=""
                  className="h-full w-full object-cover"
                />
                <div className="absolute right-2 top-2 flex gap-1.5">
                  <label className="cursor-pointer rounded-lg bg-black/60 px-2.5 py-1 text-xs font-semibold text-white transition-colors hover:bg-black/80">
                    Trocar
                    <input
                      type="file"
                      accept="image/*"
                      onChange={selecionarBanner}
                      className="hidden"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setBanner(null);
                      setBannerPreviewUrl((antigo) => {
                        if (antigo) URL.revokeObjectURL(antigo);
                        return null;
                      });
                    }}
                    className="rounded-lg bg-black/60 px-2.5 py-1 text-xs font-semibold text-white transition-colors hover:bg-black/80"
                  >
                    Remover
                  </button>
                </div>
              </div>
            ) : (
              <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-dashed border-fatec-line bg-fatec-navy-50 px-4 py-4 transition-colors hover:border-fatec-sky-600">
                <ImageIcon
                  className="h-5 w-5 flex-none text-fatec-muted"
                  strokeWidth={1.75}
                />
                <span className="flex flex-col">
                  <span className="text-sm text-fatec-muted">
                    Escolher imagem (usada no banner de destaque da home)
                  </span>
                  <span className="text-xs text-fatec-muted/70">
                    Recomendado: pelo menos 2560 × 1067px (proporção 12:5) — dá pra ajustar o enquadramento depois
                  </span>
                </span>
                <input
                  type="file"
                  accept="image/*"
                  onChange={selecionarBanner}
                  className="hidden"
                />
              </label>
            )}
          </div>
          </>
          )}

          {faseCriar === 2 && (
          <>
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-fatec-navy-900">
              Áreas temáticas <span className="text-fatec-orange-600">*</span>
            </span>
            <div className="flex flex-wrap gap-2">
              {areasTematicasForm
                .filter(
                  (area) => !areasComplexasForm.some((g) => area.startsWith(`${g.nomeGrupo} – `)),
                )
                .map((area) => (
                <span
                  key={area}
                  className="flex items-center gap-1.5 rounded-full bg-fatec-navy-50 py-1.5 pl-3.5 pr-2 text-sm font-medium text-fatec-navy-900"
                >
                  {area}
                  <button
                    type="button"
                    aria-label={`Remover ${area}`}
                    onClick={() => removerAreaForm(area)}
                    className="flex h-5 w-5 items-center justify-center rounded-full text-fatec-muted transition-colors hover:bg-fatec-navy-100 hover:text-fatec-navy-900"
                  >
                    <X className="h-3.5 w-3.5" strokeWidth={2} />
                  </button>
                </span>
              ))}
              {areasTematicasForm.length === 0 && (
                <p className="text-sm text-fatec-muted">
                  Nenhuma área adicionada ainda — obrigatório pelo menos uma.
                </p>
              )}
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={novaAreaForm}
                onChange={(e) => setNovaAreaForm(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    adicionarAreaForm();
                  }
                }}
                placeholder="Ex.: Ciências Exatas e da Terra"
                className="min-w-0 flex-1 rounded-xl border border-fatec-line bg-white px-4 py-2.5 text-sm text-fatec-ink placeholder:text-fatec-muted/70 outline-none transition-colors focus:border-fatec-sky-600"
              />
              <button
                type="button"
                onClick={adicionarAreaForm}
                className="flex flex-none items-center gap-1.5 rounded-xl border border-fatec-line px-4 py-2.5 text-sm font-semibold text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50"
              >
                <Plus className="h-4 w-4" strokeWidth={2} />
                Adicionar
              </button>
            </div>
            <span className="text-xs text-fatec-muted">
              Usadas na submissão do trabalho e pra distribuir entre
              avaliadores/moderadores — dá pra ajustar depois em Áreas
              temáticas.
            </span>
          </div>

          <div className="flex flex-col gap-2 border-t border-fatec-line pt-5">
            <span className="text-sm font-medium text-fatec-navy-900">
              Áreas com sub-áreas dentro
            </span>
            <span className="text-xs text-fatec-muted">
              Pra área que se divide em vários grupos por curso, tipo
              &quot;Projetos Integradores&quot; — cada sub-área vira uma área
              selecionável própria.
            </span>
            {areasComplexasForm.length > 0 && (
              <div className="flex flex-col gap-2">
                {areasComplexasForm.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => setModalAreaComplexa({ aberto: true, grupo: g })}
                    className="flex items-center justify-between gap-3 rounded-xl border border-fatec-line px-4 py-2.5 text-left transition-colors hover:bg-fatec-navy-50"
                  >
                    <span className="flex items-center gap-2 text-sm font-medium text-fatec-navy-900">
                      <Layers className="h-4 w-4 flex-none text-fatec-muted" strokeWidth={1.75} />
                      {g.nomeGrupo}
                      <span className="text-xs font-normal text-fatec-muted">
                        ({g.subAreas.length} sub-área{g.subAreas.length === 1 ? "" : "s"})
                      </span>
                    </span>
                    <Pencil className="h-3.5 w-3.5 flex-none text-fatec-muted" strokeWidth={1.75} />
                  </button>
                ))}
              </div>
            )}
            <button
              type="button"
              onClick={() => setModalAreaComplexa({ aberto: true, grupo: null })}
              className="flex w-fit items-center gap-1.5 rounded-lg border border-dashed border-fatec-line px-3 py-2 text-xs font-semibold text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50"
            >
              <Plus className="h-3.5 w-3.5" strokeWidth={2} />
              Adicionar área com sub-áreas
            </button>
          </div>
          </>
          )}

          {faseCriar === 3 && (
          <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-medium text-fatec-navy-900">
                Início das inscrições
              </span>
              <input
                type="date"
                value={inicioInscricoes}
                onChange={(e) => setInicioInscricoes(e.target.value)}
                className="rounded-xl border border-fatec-line bg-white px-4 py-2.5 text-sm text-fatec-ink outline-none transition-colors focus:border-fatec-sky-600"
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-medium text-fatec-navy-900">
                Fim das inscrições
              </span>
              <input
                type="date"
                value={fimInscricoes}
                onChange={(e) => setFimInscricoes(e.target.value)}
                className="rounded-xl border border-fatec-line bg-white px-4 py-2.5 text-sm text-fatec-ink outline-none transition-colors focus:border-fatec-sky-600"
              />
            </label>
          </div>

          {(tipoForm === "mac" || tipoForm === "tcc") && (
          <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-medium text-fatec-navy-900">
                Início da submissão de trabalho
              </span>
              <input
                type="date"
                value={inicioEnvioTrabalho}
                onChange={(e) => setInicioEnvioTrabalho(e.target.value)}
                className="rounded-xl border border-fatec-line bg-white px-4 py-2.5 text-sm text-fatec-ink outline-none transition-colors focus:border-fatec-sky-600"
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-medium text-fatec-navy-900">
                Fim da submissão de trabalho
              </span>
              <input
                type="date"
                value={fimEnvioTrabalho}
                onChange={(e) => setFimEnvioTrabalho(e.target.value)}
                className="rounded-xl border border-fatec-line bg-white px-4 py-2.5 text-sm text-fatec-ink outline-none transition-colors focus:border-fatec-sky-600"
              />
            </label>
            <span className="text-xs text-fatec-muted sm:col-span-2">
              Depois dessa data, o aluno não consegue mais enviar um trabalho
              novo pra esse evento.
            </span>
          </div>
          </>
          )}

          {tipoForm === "tcc" && (
          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium text-fatec-navy-900">
              Curso(s) restrito(s) <span className="text-fatec-orange-600">*</span>
            </span>
            <span className="text-xs text-fatec-muted">
              Só alunos de um desses cursos conseguem se inscrever nesse
              evento — os demais nem veem o card. Dá pra marcar mais de um
              (2026-11-17, pedido explícito do usuário — &quot;tem casos de
              banca com Enfermagem e Fisioterapia porque aí aproveita os
              professores&quot;).
            </span>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {CURSOS_FATEC.map((c) => (
                <label key={c} className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={cursoRestritoForm.includes(c)}
                    onChange={(e) =>
                      setCursoRestritoForm((prev) =>
                        e.target.checked ? [...prev, c] : prev.filter((curso) => curso !== c),
                      )
                    }
                    className="h-4 w-4 rounded border-fatec-line text-fatec-orange-500 focus:ring-fatec-orange-500"
                  />
                  <span className="text-sm text-fatec-navy-900">{c}</span>
                </label>
              ))}
            </div>
          </div>
          )}

          <label className="flex items-center gap-2.5">
            <input
              type="checkbox"
              checked={aceitaExternosNoForm}
              onChange={(e) => setAceitaExternosNoForm(e.target.checked)}
              className="h-4 w-4 rounded border-fatec-line text-fatec-orange-500 focus:ring-fatec-orange-500"
            />
            <span className="text-sm font-medium text-fatec-navy-900">
              Aceitar inscrição de participantes externos (não alunos da Fatec)
            </span>
          </label>

          {tipoForm === "mac" && (
          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium text-fatec-navy-900">
              Modalidades de apresentação
            </span>
            <span className="text-xs text-fatec-muted">
              Nenhuma marcada = evento sem etapa de apresentação (não ensala,
              aluno não escolhe modalidade). Só 1 marcada = ela é escolhida
              sozinha, sem perguntar pro aluno.
            </span>
            <div className="flex flex-col gap-2 sm:flex-row sm:gap-5">
              {(["oral", "roda_conversa"] as const).map((modalidade) => (
                <label key={modalidade} className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={modalidadesApresentacaoForm.includes(modalidade)}
                    onChange={(e) =>
                      setModalidadesApresentacaoForm((prev) =>
                        e.target.checked
                          ? [...prev, modalidade]
                          : prev.filter((m) => m !== modalidade),
                      )
                    }
                    className="h-4 w-4 rounded border-fatec-line text-fatec-orange-500 focus:ring-fatec-orange-500"
                  />
                  <span className="text-sm font-medium text-fatec-navy-900">
                    {modalidade === "oral" ? "Apresentação Oral" : "Roda de Conversa"}
                  </span>
                </label>
              ))}
            </div>
          </div>
          )}
          </>
          )}

          {faseCriar === 4 && (
          <>
          <label className="flex items-center gap-2.5">
            <input
              type="checkbox"
              checked={destaqueNoForm}
              onChange={(e) => setDestaqueNoForm(e.target.checked)}
              className="h-4 w-4 rounded border-fatec-line text-fatec-orange-500 focus:ring-fatec-orange-500"
            />
            <span className="text-sm font-medium text-fatec-navy-900">
              Marcar como evento em destaque na tela inicial
            </span>
          </label>

          <div className="flex flex-col gap-1.5">
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-medium text-fatec-navy-900">
                Valor da inscrição (R$) <span className="text-fatec-orange-600">*</span>
              </span>
              <input
                type="number"
                min="0"
                step="0.01"
                disabled={eventoGratuito}
                value={valorInscricao}
                onChange={(e) => setValorInscricao(e.target.value)}
                placeholder="Ex.: 25.00"
                className="rounded-xl border border-fatec-line bg-white px-4 py-2.5 text-sm text-fatec-ink placeholder:text-fatec-muted/70 outline-none transition-colors focus:border-fatec-sky-600 disabled:bg-fatec-navy-50 disabled:text-fatec-muted"
              />
              <span className="text-xs text-fatec-muted">
                Com valor definido, o aluno paga (via Asaas) antes de poder
                enviar o trabalho para este evento.
              </span>
            </label>
            <label className="mt-1 flex items-center gap-2.5">
              <input
                type="checkbox"
                checked={eventoGratuito}
                onChange={(e) => {
                  setEventoGratuito(e.target.checked);
                  if (e.target.checked) setValorInscricao("");
                }}
                className="h-4 w-4 rounded border-fatec-line text-fatec-orange-500 focus:ring-fatec-orange-500"
              />
              <span className="text-sm font-medium text-fatec-navy-900">
                Este evento é gratuito
              </span>
            </label>
          </div>

          <div className="flex flex-col gap-4 border-t border-fatec-line pt-5">
            <p className="text-sm font-semibold text-fatec-navy-900">
              Dados do certificado
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1.5">
                <span className="text-sm font-medium text-fatec-navy-900">
                  {tipoForm === "simples" || tipoForm === "tcc"
                    ? "Data de início"
                    : "Data de realização"}
                </span>
                <input
                  type="date"
                  value={dataRealizacao}
                  onChange={(e) => setDataRealizacao(e.target.value)}
                  className="rounded-xl border border-fatec-line bg-white px-4 py-2.5 text-sm text-fatec-ink outline-none transition-colors focus:border-fatec-sky-600"
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-sm font-medium text-fatec-navy-900">
                  Carga horária (horas)
                </span>
                <input
                  type="number"
                  min="0"
                  value={cargaHoraria}
                  onChange={(e) => setCargaHoraria(e.target.value)}
                  placeholder="Ex.: 4"
                  className="rounded-xl border border-fatec-line bg-white px-4 py-2.5 text-sm text-fatec-ink placeholder:text-fatec-muted/70 outline-none transition-colors focus:border-fatec-sky-600"
                />
              </label>
            </div>
            {(tipoForm === "simples" || tipoForm === "tcc") && (
              <label className="flex flex-col gap-1.5">
                <span className="text-sm font-medium text-fatec-navy-900">
                  Data de término (opcional)
                </span>
                <div className="flex items-center gap-2.5">
                  <input
                    type="date"
                    value={dataRealizacaoFim}
                    onChange={(e) => setDataRealizacaoFim(e.target.value)}
                    className="w-full max-w-[12rem] rounded-xl border border-fatec-line bg-white px-4 py-2.5 text-sm text-fatec-ink outline-none transition-colors focus:border-fatec-sky-600"
                  />
                  {horasPorDiaAprox(cargaHoraria, diasDoEvento({ dataRealizacao, dataRealizacaoFim })) && (
                    <span className="rounded-lg bg-fatec-navy-50 px-3 py-1.5 text-xs font-semibold text-fatec-navy-800">
                      {diasDoEvento({ dataRealizacao, dataRealizacaoFim })} dias · {cargaHoraria}h ÷{" "}
                      {diasDoEvento({ dataRealizacao, dataRealizacaoFim })} ≈{" "}
                      {horasPorDiaAprox(cargaHoraria, diasDoEvento({ dataRealizacao, dataRealizacaoFim }))}
                      h/dia
                    </span>
                  )}
                </div>
                <span className="text-xs text-fatec-muted">
                  {tipoForm === "tcc"
                    ? "Último dia das bancas (ex.: semana de defesas) — essa janela é a mesma usada pra cada avaliador/orientador marcar em que dias pode participar de banca, e pra \"Gerar banca\" no Ensalamento. Deixe em branco pra defesas de um dia só."
                    : "Evento de vários dias (ex.: uma semana acadêmica)? Preenche aqui o último dia — o certificado sai com o período certinho (\"realizado de X a Y\"). A carga horária acima continua sendo o TOTAL do evento — cada inscrito começa com 0h e ganha proporcionalmente conforme confirma presença dia a dia no Ensalamento (ex.: 16h em 3 dias, faltou 1 dia, recebe ~11h). Deixe em branco pra evento de um dia só."}
                </span>
              </label>
            )}
            <div className="flex flex-col gap-1.5">
              <span className="text-sm font-medium text-fatec-navy-900">
                Quem assina o certificado
              </span>
              <SeletorAssinantes
                ids={assinantesCertificadoIds}
                onChange={setAssinantesCertificadoIds}
              />
            </div>
            <p className="text-xs text-fatec-muted">
              Pode escolher 1 ou mais — o certificado sai com todo mundo que
              estiver na lista. Pode deixar sem ninguém e preencher depois,
              mas sem pelo menos 1 assinante os certificados desse evento
              não podem ser gerados. Só aparece pra escolher quem já tem
              assinatura digitalizada cadastrada — precisa de alguém novo?
              Fala com quem mantém o sistema pra cadastrar a assinatura
              antes.
            </p>
          </div>
          </>
          )}

          {/* Fase 5 (2026-10-08, pedido explícito do usuário — só evento
              "simples": "Básico, Inscrição, Certificado e Ensalamento").
              Virou passo próprio pra não ficar escondido dentro de "Dados
              do certificado" — é configuração de como o Ensalamento conta
              presença, não dado do certificado em si. */}
          {faseCriar === 5 && (
          <>
          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium text-fatec-navy-900">
              Como contar presença?
            </span>
            <div className="flex flex-col gap-2.5 rounded-xl border border-fatec-line bg-white px-4 py-3 sm:flex-row sm:gap-5">
              <label className="flex flex-1 items-start gap-2 text-sm text-fatec-ink">
                <input
                  type="radio"
                  name="modoPresenca"
                  checked={modoPresenca === "dia"}
                  onChange={() => setModoPresenca("dia")}
                  className="mt-0.5 h-4 w-4 text-fatec-orange-500 focus:ring-fatec-orange-500"
                />
                <span>
                  <span className="font-medium">Por dia</span> — 1
                  confirmação de presença por dia de calendário. Ex.:
                  palestra, evento de 1 sessão por dia.
                </span>
              </label>
              <label className="flex flex-1 items-start gap-2 text-sm text-fatec-ink">
                <input
                  type="radio"
                  name="modoPresenca"
                  checked={modoPresenca === "periodo"}
                  onChange={() => {
                    setModoPresenca("periodo");
                    if (labelsPeriodos.length === 0) {
                      setLabelsPeriodos(["", ""]);
                      setMinimoPeriodos("2");
                    }
                  }}
                  className="mt-0.5 h-4 w-4 text-fatec-orange-500 focus:ring-fatec-orange-500"
                />
                <span>
                  <span className="font-medium">Por período</span> — os
                  alunos confirmam mais de 1 vez no mesmo dia (ex.: manhã e
                  tarde).
                </span>
              </label>
            </div>
            {modoPresenca === "periodo" && (
              <SeletorPeriodos
                labels={labelsPeriodos}
                minimo={minimoPeriodos}
                onChange={(novosLabels, novoMinimo) => {
                  setLabelsPeriodos(novosLabels);
                  setMinimoPeriodos(novoMinimo);
                }}
              />
            )}
          </div>
          </>
          )}

          {/* Fase 0 (escolha de tipo) não tem footer — os dois cards já
              selecionam e avançam sozinhos. Fases 1-4/5 (2026-09-22,
              estendido em 2026-10-08): "Voltar"/"Próximo" pulam a fase 2
              (Áreas temáticas) quando o evento é simples, senão fica um
              passo vazio no meio do caminho; a última fase visitável
              também muda por tipo — simples ganha a fase 5 (Ensalamento),
              MAC pára na 4 (não tem Ensalamento de presença por
              QR). */}
          {faseCriar > 0 && (
          <div className="mt-1 flex items-center justify-between border-t border-fatec-line pt-5">
            {faseCriar > 1 ? (
              <button
                type="button"
                onClick={() =>
                  setFaseCriar((f) =>
                    (f === 3 && (tipoForm === "simples" || tipoForm === "tcc")
                      ? 1
                      : f - 1) as 0 | 1 | 2 | 3 | 4 | 5,
                  )
                }
                className="rounded-xl border border-fatec-line px-5 py-2.5 text-sm font-semibold text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50"
              >
                Voltar
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setFaseCriar(0)}
                className="rounded-xl border border-fatec-line px-5 py-2.5 text-sm font-semibold text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50"
              >
                Voltar
              </button>
            )}

            {faseCriar < (tipoForm === "simples" ? 5 : 4) ? (
              <button
                type="button"
                onClick={() =>
                  setFaseCriar((f) =>
                    (f === 1 && (tipoForm === "simples" || tipoForm === "tcc")
                      ? 3
                      : f + 1) as 0 | 1 | 2 | 3 | 4 | 5,
                  )
                }
                disabled={
                  (faseCriar === 1 && !nome.trim()) ||
                  (faseCriar === 2 && areasTematicasForm.length === 0)
                }
                className="w-fit rounded-xl bg-fatec-orange-500 px-6 py-2.5 text-sm font-semibold text-white shadow-md shadow-fatec-orange-500/25 transition-colors hover:bg-fatec-orange-600 disabled:cursor-not-allowed disabled:bg-fatec-navy-100 disabled:text-fatec-muted disabled:shadow-none"
              >
                Próximo
              </button>
            ) : (
              <button
                type="button"
                onClick={criarEvento}
                disabled={
                  !nome.trim() ||
                  (tipoForm === "mac" && areasTematicasForm.length === 0) ||
                  (tipoForm === "tcc" && cursoRestritoForm.length === 0) ||
                  !valorValido ||
                  criando
                }
                className="w-fit rounded-xl bg-fatec-orange-500 px-6 py-2.5 text-sm font-semibold text-white shadow-md shadow-fatec-orange-500/25 transition-colors hover:bg-fatec-orange-600 disabled:cursor-not-allowed disabled:bg-fatec-navy-100 disabled:text-fatec-muted disabled:shadow-none"
              >
                {criando ? "Criando..." : "Criar evento"}
              </button>
            )}
          </div>
          )}
        </form>
      </Modal>

      <BannerCropModal
        open={!!bannerParaCortar}
        arquivo={bannerParaCortar}
        onCancel={() => setBannerParaCortar(null)}
        onConfirmar={confirmarCorteBanner}
      />

      {bannerEditEventoId && !bannerEditParaCortar && (
        <Modal
          open
          onClose={() => setBannerEditEventoId(null)}
          title={
            eventos.find((e) => e.id === bannerEditEventoId)?.imagemDestaqueUrl
              ? "Trocar banner do evento"
              : "Adicionar banner do evento"
          }
        >
          <div className="flex flex-col gap-4">
            {eventos.find((e) => e.id === bannerEditEventoId)?.imagemDestaqueUrl && (
              <div className="aspect-[12/5] overflow-hidden rounded-xl border border-fatec-line">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={eventos.find((e) => e.id === bannerEditEventoId)!.imagemDestaqueUrl!}
                  alt=""
                  className="h-full w-full object-cover"
                />
              </div>
            )}
            <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-dashed border-fatec-line bg-fatec-navy-50 px-4 py-4 transition-colors hover:border-fatec-sky-600">
              <ImageIcon className="h-5 w-5 flex-none text-fatec-muted" strokeWidth={1.75} />
              <span className="flex flex-col">
                <span className="text-sm text-fatec-muted">Escolher nova imagem</span>
                <span className="text-xs text-fatec-muted/70">
                  Recomendado: pelo menos 2560 × 1067px (proporção 12:5) — dá pra ajustar o enquadramento depois
                </span>
              </span>
              <input
                type="file"
                accept="image/*"
                onChange={selecionarBannerEdit}
                className="hidden"
              />
            </label>
          </div>
        </Modal>
      )}

      <BannerCropModal
        open={!!bannerEditParaCortar}
        arquivo={bannerEditParaCortar}
        salvando={salvandoBannerEdit}
        onCancel={() => setBannerEditParaCortar(null)}
        onConfirmar={confirmarCorteBannerEdit}
      />

      <AreaComplexaModal
        open={modalAreaComplexa.aberto}
        grupoInicial={modalAreaComplexa.grupo}
        onClose={() => setModalAreaComplexa({ aberto: false, grupo: null })}
        onSalvar={salvarAreaComplexaForm}
        onRemover={
          modalAreaComplexa.grupo
            ? () => removerAreaComplexaForm(modalAreaComplexa.grupo!.id)
            : undefined
        }
      />

      {modalInscritosId && (
        <InscritosEventoModal
          open={!!modalInscritosId}
          eventoId={modalInscritosId}
          eventoNome={eventos.find((e) => e.id === modalInscritosId)?.nome ?? ""}
          onClose={() => setModalInscritosId(null)}
        />
      )}

      {modalInscricaoExtraId && (
        <InscricaoManualModal
          open={!!modalInscricaoExtraId}
          eventoId={modalInscricaoExtraId}
          eventoNome={eventos.find((e) => e.id === modalInscricaoExtraId)?.nome ?? ""}
          user={user}
          onClose={() => setModalInscricaoExtraId(null)}
        />
      )}

      {modalMonitoresId && (
        <MonitoresEventoModal
          open={!!modalMonitoresId}
          eventoId={modalMonitoresId}
          eventoNome={eventos.find((e) => e.id === modalMonitoresId)?.nome ?? ""}
          onClose={() => setModalMonitoresId(null)}
        />
      )}

      {modalSuplentesId && (
        <SuplentesEventoModal
          open={!!modalSuplentesId}
          eventoId={modalSuplentesId}
          eventoNome={eventos.find((e) => e.id === modalSuplentesId)?.nome ?? ""}
          onClose={() => setModalSuplentesId(null)}
        />
      )}

      {modalOrganizadoresId && (
        <OrganizadoresEventoModal
          open={!!modalOrganizadoresId}
          eventoId={modalOrganizadoresId}
          eventoNome={eventos.find((e) => e.id === modalOrganizadoresId)?.nome ?? ""}
          onClose={() => setModalOrganizadoresId(null)}
        />
      )}

      <Modal
        open={!!modalConfigId}
        onClose={() => setModalConfigId(null)}
        title="Configurações do evento"
      >
        <div className="flex flex-col gap-5">
          <p className="text-sm text-fatec-muted">
            {configSimples
              ? "Nome, descrição e período de inscrição"
              : "Nome, período de inscrição e período de submissão de trabalho"}{" "}
            — dá pra corrigir aqui a qualquer momento, mesmo depois do evento
            já criado.
          </p>
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-fatec-navy-900">
              Nome do evento
            </span>
            <input
              type="text"
              value={nomeConfig}
              onChange={(e) => setNomeConfig(e.target.value)}
              className="rounded-xl border border-fatec-line bg-white px-4 py-2.5 text-sm text-fatec-ink outline-none transition-colors focus:border-fatec-sky-600"
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-fatec-navy-900">
              Descrição
            </span>
            <textarea
              rows={3}
              value={descricaoConfig}
              onChange={(e) => setDescricaoConfig(e.target.value)}
              className="resize-none rounded-xl border border-fatec-line bg-white px-4 py-2.5 text-sm text-fatec-ink outline-none transition-colors focus:border-fatec-sky-600"
            />
          </label>
          <div className="grid grid-cols-1 gap-3 border-t border-fatec-line pt-4 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-medium text-fatec-navy-900">
                Início das inscrições
              </span>
              <input
                type="date"
                value={inicioInscricoesConfig}
                onChange={(e) => setInicioInscricoesConfig(e.target.value)}
                className="rounded-xl border border-fatec-line bg-white px-4 py-2.5 text-sm text-fatec-ink outline-none transition-colors focus:border-fatec-sky-600"
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-medium text-fatec-navy-900">
                Fim das inscrições
              </span>
              <input
                type="date"
                value={fimInscricoesConfig}
                onChange={(e) => setFimInscricoesConfig(e.target.value)}
                className="rounded-xl border border-fatec-line bg-white px-4 py-2.5 text-sm text-fatec-ink outline-none transition-colors focus:border-fatec-sky-600"
              />
            </label>
          </div>
          {/* Evento simples (2026-09-24) não tem trabalho — prazo de edição,
              submissão e modalidades de apresentação não se aplicam. */}
          {!configSimples && (
          <>
          <span className="-mt-3 text-xs text-fatec-muted">
            O prazo de edição do trabalho pelo aluno (23:55 do dia de fim das
            inscrições) é recalculado automaticamente ao salvar.
          </span>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-medium text-fatec-navy-900">
                Início da submissão de trabalho
              </span>
              <input
                type="date"
                value={inicioEnvioTrabalhoConfig}
                onChange={(e) => setInicioEnvioTrabalhoConfig(e.target.value)}
                className="rounded-xl border border-fatec-line bg-white px-4 py-2.5 text-sm text-fatec-ink outline-none transition-colors focus:border-fatec-sky-600"
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-medium text-fatec-navy-900">
                Fim da submissão de trabalho
              </span>
              <input
                type="date"
                value={fimEnvioTrabalhoConfig}
                onChange={(e) => setFimEnvioTrabalhoConfig(e.target.value)}
                className="rounded-xl border border-fatec-line bg-white px-4 py-2.5 text-sm text-fatec-ink outline-none transition-colors focus:border-fatec-sky-600"
              />
            </label>
          </div>
          <span className="-mt-3 text-xs text-fatec-muted">
            Depois dessa data, o aluno não consegue mais enviar um trabalho
            novo pra esse evento.
          </span>

          {!configTcc && (
          <>
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-fatec-navy-900">
              Prazo final de avaliação
            </span>
            <input
              type="date"
              value={prazoAvaliacaoConfig}
              onChange={(e) => setPrazoAvaliacaoConfig(e.target.value)}
              className="rounded-xl border border-fatec-line bg-white px-4 py-2.5 text-sm text-fatec-ink outline-none transition-colors focus:border-fatec-sky-600 sm:max-w-xs"
            />
          </label>
          <span className="-mt-3 text-xs text-fatec-muted">
            Até as 23:59 desse dia o avaliador consegue dar nota, pedir
            revisão ou rejeitar um trabalho. Depois, trava — mesmo tentando
            direto sem passar pela tela. Vazio = sem prazo.
          </span>
          </>
          )}

          {/* TCC não usa "prazo de avaliação" (a avaliação É a banca,
              agendada por dia) — no lugar, início/fim das apresentações,
              que é a janela de dias que diasDoIntervalo (bancas.ts) usa
              pra "Gerar banca automaticamente" nunca cair fora do evento
              (2026-11-24, pedido explícito do usuário). */}
          {configTcc && (
          <div className="grid grid-cols-1 gap-3 border-t border-fatec-line pt-4 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-medium text-fatec-navy-900">
                Início das apresentações
              </span>
              <input
                type="date"
                value={dataRealizacaoConfig}
                onChange={(e) => setDataRealizacaoConfig(e.target.value)}
                className="rounded-xl border border-fatec-line bg-white px-4 py-2.5 text-sm text-fatec-ink outline-none transition-colors focus:border-fatec-sky-600"
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-medium text-fatec-navy-900">
                Fim das apresentações
              </span>
              <input
                type="date"
                value={dataRealizacaoFimConfig}
                onChange={(e) => setDataRealizacaoFimConfig(e.target.value)}
                className="rounded-xl border border-fatec-line bg-white px-4 py-2.5 text-sm text-fatec-ink outline-none transition-colors focus:border-fatec-sky-600"
              />
            </label>
            <span className="text-xs text-fatec-muted sm:col-span-2">
              É a janela de dias da banca — orientador/avaliador/moderador marcam
              disponibilidade dentro dela, e &quot;Gerar banca automaticamente&quot;
              (em Ensalamento) nunca agenda fora desses dias.
            </span>
          </div>
          )}

          {/* Curso(s) restrito(s) editável depois da criação (2026-11-24,
              pedido explícito do usuário) — mesma UI do wizard de criação. */}
          {configTcc && (
          <div className="flex flex-col gap-2 border-t border-fatec-line pt-4">
            <span className="text-sm font-medium text-fatec-navy-900">
              Curso(s) restrito(s) <span className="text-fatec-orange-600">*</span>
            </span>
            <span className="text-xs text-fatec-muted">
              Só alunos de um desses cursos conseguem se inscrever nesse
              evento — os demais nem veem o card. Dá pra marcar mais de um.
            </span>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {CURSOS_FATEC.map((c) => (
                <label key={c} className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={cursoRestritoConfig.includes(c)}
                    onChange={(e) =>
                      setCursoRestritoConfig((prev) =>
                        e.target.checked ? [...prev, c] : prev.filter((curso) => curso !== c),
                      )
                    }
                    className="h-4 w-4 rounded border-fatec-line text-fatec-orange-500 focus:ring-fatec-orange-500"
                  />
                  <span className="text-sm text-fatec-navy-900">{c}</span>
                </label>
              ))}
            </div>
          </div>
          )}

          {/* TCC não tem modalidade de apresentação nenhuma (toda banca é
              oral) — mesmo guard do wizard de criação (tipoForm === "mac"). */}
          {!configTcc && (
          <div className="flex flex-col gap-2 border-t border-fatec-line pt-4">
            <span className="text-sm font-medium text-fatec-navy-900">
              Modalidades de apresentação
            </span>
            <span className="text-xs text-fatec-muted">
              Nenhuma marcada = evento sem etapa de apresentação (não entra em
              Ensalamento, aluno não escolhe modalidade). Só 1 marcada = ela é
              escolhida sozinha, sem perguntar pro aluno.
            </span>
            <div className="flex flex-col gap-2 sm:flex-row sm:gap-5">
              {(["oral", "roda_conversa"] as const).map((modalidade) => (
                <label key={modalidade} className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={modalidadesApresentacaoConfig.includes(modalidade)}
                    onChange={(e) =>
                      setModalidadesApresentacaoConfig((prev) =>
                        e.target.checked
                          ? [...prev, modalidade]
                          : prev.filter((m) => m !== modalidade),
                      )
                    }
                    className="h-4 w-4 rounded border-fatec-line text-fatec-orange-500 focus:ring-fatec-orange-500"
                  />
                  <span className="text-sm font-medium text-fatec-navy-900">
                    {modalidade === "oral" ? "Apresentação Oral" : "Roda de Conversa"}
                  </span>
                </label>
              ))}
            </div>
          </div>
          )}
          </>
          )}

          <button
            type="button"
            onClick={salvarConfig}
            disabled={salvandoConfig || !nomeConfig.trim() || (configTcc && cursoRestritoConfig.length === 0)}
            className="w-fit rounded-xl bg-fatec-orange-500 px-6 py-2.5 text-sm font-semibold text-white shadow-md shadow-fatec-orange-500/25 transition-colors hover:bg-fatec-orange-600 disabled:cursor-not-allowed disabled:bg-fatec-navy-100 disabled:text-fatec-muted disabled:shadow-none"
          >
            {salvandoConfig ? "Salvando..." : "Salvar"}
          </button>
        </div>
      </Modal>

      <Modal
        open={!!modalCertificadoId}
        onClose={() => setModalCertificadoId(null)}
        title="Dados do certificado"
      >
        <div className="flex flex-col gap-5">
          <p className="text-sm text-fatec-muted">
            Usados pra gerar o certificado de apresentação e as declarações de
            avaliador/moderador/orientador desse evento. Escolha quantos
            assinantes quiser — o certificado sai assinado só por quem
            estiver na lista.
          </p>

          {certSimples && eventoDoModalCertificado && (
            <div className="flex flex-col gap-3 rounded-2xl border border-fatec-line bg-white p-4 sm:flex-row sm:items-center">
              <span
                className={`flex h-10 w-10 flex-none items-center justify-center rounded-xl ${
                  eventoDoModalCertificado.certificadosLiberados
                    ? "bg-emerald-50 text-emerald-700"
                    : "bg-fatec-navy-50 text-fatec-navy-800"
                }`}
              >
                <Award className="h-5 w-5" strokeWidth={1.75} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-medium text-fatec-navy-900">
                  {eventoDoModalCertificado.certificadosLiberados
                    ? "Certificados de participação liberados"
                    : "Certificados de participação ainda não liberados"}
                </p>
                <p className="mt-0.5 text-xs text-fatec-muted">
                  Controla se quem confirmou presença (e pagou, se tiver taxa)
                  já pode baixar o certificado sozinho — ao liberar, já numera
                  de uma vez todo mundo elegível agora (do primeiro ao último,
                  pra Ata). Só depois que o evento for encerrado — assim
                  ninguém confirma presença nova depois da numeração.
                </p>
                {!eventoDoModalCertificado.certificadosLiberados &&
                  !eventoDoModalCertificado.encerrado && (
                    <p className="mt-1.5 text-xs font-medium text-fatec-orange-600">
                      Encerre o evento primeiro pra poder liberar.
                    </p>
                  )}
                {erroAlternarCert && (
                  <p className="mt-1.5 text-xs font-medium text-rose-600">{erroAlternarCert}</p>
                )}
              </div>
              <button
                type="button"
                onClick={alternarCertificadosLiberados}
                disabled={
                  alternandoCert ||
                  (!eventoDoModalCertificado.certificadosLiberados &&
                    !eventoDoModalCertificado.encerrado)
                }
                className={`flex w-full flex-none items-center justify-center gap-1.5 rounded-xl px-4 py-2.5 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto ${
                  eventoDoModalCertificado.certificadosLiberados
                    ? "border border-fatec-line text-fatec-navy-900 hover:bg-fatec-navy-50"
                    : "bg-fatec-orange-500 text-white hover:bg-fatec-orange-600"
                }`}
              >
                {eventoDoModalCertificado.certificadosLiberados ? (
                  <>
                    <X className="h-4 w-4" strokeWidth={2} />
                    Cancelar liberação
                  </>
                ) : (
                  <>
                    <Check className="h-4 w-4" strokeWidth={2} />
                    Liberar certificados
                  </>
                )}
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-medium text-fatec-navy-900">
                {certSimples ? "Data de início" : "Data de realização"}
              </span>
              <input
                type="date"
                value={dataRealizacaoCert}
                onChange={(e) => setDataRealizacaoCert(e.target.value)}
                className="rounded-xl border border-fatec-line bg-white px-4 py-2.5 text-sm text-fatec-ink outline-none transition-colors focus:border-fatec-sky-600"
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-medium text-fatec-navy-900">
                Carga horária (horas)
              </span>
              <input
                type="number"
                min="0"
                value={cargaHorariaCert}
                onChange={(e) => setCargaHorariaCert(e.target.value)}
                placeholder="Ex.: 4"
                className="rounded-xl border border-fatec-line bg-white px-4 py-2.5 text-sm text-fatec-ink placeholder:text-fatec-muted/70 outline-none transition-colors focus:border-fatec-sky-600"
              />
            </label>
          </div>
          {certSimples && (
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-medium text-fatec-navy-900">
                Data de término (opcional)
              </span>
              <div className="flex items-center gap-2.5">
                <input
                  type="date"
                  value={dataRealizacaoFimCert}
                  onChange={(e) => setDataRealizacaoFimCert(e.target.value)}
                  className="w-full max-w-[12rem] rounded-xl border border-fatec-line bg-white px-4 py-2.5 text-sm text-fatec-ink outline-none transition-colors focus:border-fatec-sky-600"
                />
                {horasPorDiaAprox(
                  cargaHorariaCert,
                  diasDoEvento({ dataRealizacao: dataRealizacaoCert, dataRealizacaoFim: dataRealizacaoFimCert }),
                ) && (
                  <span className="rounded-lg bg-fatec-navy-50 px-3 py-1.5 text-xs font-semibold text-fatec-navy-800">
                    {diasDoEvento({ dataRealizacao: dataRealizacaoCert, dataRealizacaoFim: dataRealizacaoFimCert })}{" "}
                    dias · {cargaHorariaCert}h ÷{" "}
                    {diasDoEvento({ dataRealizacao: dataRealizacaoCert, dataRealizacaoFim: dataRealizacaoFimCert })} ≈{" "}
                    {horasPorDiaAprox(
                      cargaHorariaCert,
                      diasDoEvento({ dataRealizacao: dataRealizacaoCert, dataRealizacaoFim: dataRealizacaoFimCert }),
                    )}
                    h/dia
                  </span>
                )}
              </div>
              <span className="text-xs text-fatec-muted">
                Evento de vários dias? Preenche aqui o último dia — o
                certificado sai com o período certinho (&quot;realizado de X
                a Y&quot;). A carga horária acima continua sendo o TOTAL do
                evento — cada inscrito começa com 0h e ganha
                proporcionalmente conforme confirma presença dia a dia no
                Ensalamento (ex.:
                16h em 3 dias, faltou 1 dia, recebe ~11h). Deixe em branco
                pra evento de um dia só.
              </span>
            </label>
          )}
          {certSimples && (
            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium text-fatec-navy-900">
                Como contar presença?
              </span>
              <div className="flex flex-col gap-2.5 rounded-xl border border-fatec-line bg-white px-4 py-3 sm:flex-row sm:gap-5">
                <label className="flex flex-1 items-start gap-2 text-sm text-fatec-ink">
                  <input
                    type="radio"
                    name="modoPresencaCert"
                    checked={modoPresencaCert === "dia"}
                    onChange={() => setModoPresencaCert("dia")}
                    className="mt-0.5 h-4 w-4 text-fatec-orange-500 focus:ring-fatec-orange-500"
                  />
                  <span>
                    <span className="font-medium">Por dia</span> — 1
                    confirmação de presença por dia de calendário. Ex.:
                    palestra, evento de 1 sessão por dia.
                  </span>
                </label>
                <label className="flex flex-1 items-start gap-2 text-sm text-fatec-ink">
                  <input
                    type="radio"
                    name="modoPresencaCert"
                    checked={modoPresencaCert === "periodo"}
                    onChange={() => {
                      setModoPresencaCert("periodo");
                      if (labelsPeriodosCert.length === 0) {
                        setLabelsPeriodosCert(["", ""]);
                        setMinimoPeriodosCert("2");
                      }
                    }}
                    className="mt-0.5 h-4 w-4 text-fatec-orange-500 focus:ring-fatec-orange-500"
                  />
                  <span>
                    <span className="font-medium">Por período</span> — os
                    alunos confirmam mais de 1 vez no mesmo dia (ex.: manhã
                    e tarde).
                  </span>
                </label>
              </div>
              {modoPresencaCert === "periodo" && (
                <SeletorPeriodos
                  labels={labelsPeriodosCert}
                  minimo={minimoPeriodosCert}
                  onChange={(novosLabels, novoMinimo) => {
                    setLabelsPeriodosCert(novosLabels);
                    setMinimoPeriodosCert(novoMinimo);
                  }}
                />
              )}
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-fatec-navy-900">
              Quem assina o certificado
            </span>
            <SeletorAssinantes
              ids={assinantesCertificadoIdsCert}
              onChange={setAssinantesCertificadoIdsCert}
            />
          </div>
          <label className="flex flex-col gap-1.5 border-t border-fatec-line pt-4">
            <span className="text-sm font-medium text-fatec-navy-900">
              Número inicial de registro
            </span>
            <input
              type="number"
              min="1"
              value={numeroRegistroInicialCert}
              onChange={(e) => setNumeroRegistroInicialCert(e.target.value)}
              placeholder="Ex.: 15520"
              className="rounded-xl border border-fatec-line bg-white px-4 py-2.5 text-sm text-fatec-ink placeholder:text-fatec-muted/70 outline-none transition-colors focus:border-fatec-sky-600"
            />
            <span className="text-xs text-fatec-muted">
              Número do primeiro certificado desse evento no &quot;REGISTRO
              SOB O N°&quot; — definido pela comissão. Os próximos saem em
              sequência a partir daqui. Só vale antes do primeiro certificado
              ser emitido; depois disso, mudar aqui não afeta os números já
              usados. Em branco, começa em 1.
            </span>
          </label>

          {proximoRegistro === "carregando" ? (
            <p className="text-xs text-fatec-muted">Consultando números já emitidos...</p>
          ) : proximoRegistro === null ? (
            <p className="rounded-lg bg-fatec-navy-50 px-3 py-2 text-xs text-fatec-muted">
              Nenhum certificado emitido ainda nesse evento.
            </p>
          ) : (
            <p className="rounded-lg bg-fatec-navy-50 px-3 py-2 text-xs text-fatec-navy-800">
              Já emitido até o N°{" "}
              <span className="font-semibold">{proximoRegistro - 1}</span> — o próximo sai no N°{" "}
              <span className="font-semibold">{proximoRegistro}</span>. Use isso pra decidir o
              número inicial do próximo evento.
            </p>
          )}

          <button
            type="button"
            onClick={salvarCertificado}
            disabled={salvandoCert}
            className="w-fit rounded-xl bg-fatec-orange-500 px-6 py-2.5 text-sm font-semibold text-white shadow-md shadow-fatec-orange-500/25 transition-colors hover:bg-fatec-orange-600 disabled:cursor-not-allowed disabled:bg-fatec-navy-100 disabled:text-fatec-muted disabled:shadow-none"
          >
            {salvandoCert ? "Salvando..." : "Salvar"}
          </button>
        </div>
      </Modal>

      <Modal
        open={!!modalAtaId}
        onClose={() => setModalAtaId(null)}
        title={`Gerar Ata de Registro${eventoDoModalAta ? ` — ${eventoDoModalAta.nome}` : ""}`}
      >
        <div className="flex flex-col gap-5">
          {statusAta === "carregando" ? (
            <p className="text-sm text-fatec-muted">Consultando números já emitidos...</p>
          ) : liberandoAta ? (
            <p className="rounded-xl bg-fatec-orange-50 px-4 py-3 text-sm text-fatec-orange-700">
              Ainda numerando os certificados — pode levar um tempo com
              muitos inscritos. Espera terminar antes de gerar a ata,
              senão sai incompleta.
            </p>
          ) : statusAta === null ? (
            <p className="rounded-xl bg-fatec-navy-50 px-4 py-3 text-sm text-fatec-ink">
              Nenhum certificado foi emitido ainda nesse evento — não tem o
              que colocar na ata. Gere pelo menos um (autoatendimento ou
              em Declarações) antes.
            </p>
          ) : (
            <>
              <p className="text-sm text-fatec-muted">
                Lista, do primeiro ao último número, todo mundo que já
                recebeu certificado desse evento (até o N° {statusAta - 1}).
                Preencha o número da própria ata, igual está anotado no
                livro físico.
              </p>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="flex flex-col gap-1.5">
                  <span className="text-sm font-medium text-fatec-navy-900">
                    Número da ata
                  </span>
                  <input
                    type="number"
                    min="1"
                    value={numeroAtaForm}
                    onChange={(e) => setNumeroAtaForm(e.target.value)}
                    placeholder="Ex.: 563"
                    className="rounded-xl border border-fatec-line bg-white px-4 py-2.5 text-sm text-fatec-ink placeholder:text-fatec-muted/70 outline-none transition-colors focus:border-fatec-sky-600"
                  />
                </label>
                <label className="flex flex-col gap-1.5">
                  <span className="text-sm font-medium text-fatec-navy-900">Ano</span>
                  <input
                    type="number"
                    min="2000"
                    value={anoAtaForm}
                    onChange={(e) => setAnoAtaForm(e.target.value)}
                    className="rounded-xl border border-fatec-line bg-white px-4 py-2.5 text-sm text-fatec-ink outline-none transition-colors focus:border-fatec-sky-600"
                  />
                </label>
                <label className="flex flex-col gap-1.5">
                  <span className="text-sm font-medium text-fatec-navy-900">Livro</span>
                  <input
                    type="text"
                    value={livroAtaForm}
                    onChange={(e) => setLivroAtaForm(e.target.value)}
                    placeholder="Ex.: 01"
                    className="rounded-xl border border-fatec-line bg-white px-4 py-2.5 text-sm text-fatec-ink placeholder:text-fatec-muted/70 outline-none transition-colors focus:border-fatec-sky-600"
                  />
                </label>
              </div>

              {erroAta && (
                <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{erroAta}</p>
              )}

              <button
                type="button"
                onClick={gerarAta}
                disabled={
                  gerandoAta || !numeroAtaForm.trim() || !anoAtaForm.trim() || !livroAtaForm.trim()
                }
                className="w-fit rounded-xl bg-fatec-orange-500 px-6 py-2.5 text-sm font-semibold text-white shadow-md shadow-fatec-orange-500/25 transition-colors hover:bg-fatec-orange-600 disabled:cursor-not-allowed disabled:bg-fatec-navy-100 disabled:text-fatec-muted disabled:shadow-none"
              >
                {gerandoAta ? "Gerando..." : "Baixar ata"}
              </button>
            </>
          )}
        </div>
      </Modal>

      <Modal
        open={!!modalListaPresencaId}
        onClose={() => setModalListaPresencaId(null)}
        title={`Lista de presença${eventoDoModalListaPresenca ? ` — ${eventoDoModalListaPresenca.nome}` : ""}`}
      >
        <div className="flex flex-col gap-3">
          <p className="text-sm text-fatec-muted">
            Uma lista por período, com quem confirmou presença (QR ou manual)
            naquele período e o horário da confirmação.
          </p>
          {eventoDoModalListaPresenca &&
            Array.from(
              { length: periodosDoEvento(eventoDoModalListaPresenca) },
              (_, k) => k + 1,
            ).map((periodo) => (
              <div
                key={periodo}
                className="flex items-center justify-between gap-3 rounded-xl border border-fatec-line px-4 py-3"
              >
                <span className="text-sm font-medium text-fatec-navy-900">
                  {rotuloPeriodo(eventoDoModalListaPresenca, periodo)}
                </span>
                <button
                  type="button"
                  onClick={() => baixarPeriodo(periodo)}
                  disabled={baixandoPeriodo !== null}
                  className="flex items-center gap-1.5 rounded-lg bg-fatec-orange-500 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-fatec-orange-600 disabled:cursor-not-allowed disabled:bg-fatec-navy-100 disabled:text-fatec-muted"
                >
                  {baixandoPeriodo === periodo ? "Gerando..." : "Baixar PDF"}
                </button>
              </div>
            ))}
          {erroListaPresenca && (
            <p className="rounded-xl bg-rose-50 px-4 py-2.5 text-sm text-rose-700">
              {erroListaPresenca}
            </p>
          )}
        </div>
      </Modal>

      <Modal
        open={!!modalEduboxId}
        onClose={() => setModalEduboxId(null)}
        title="Lançar alunos no Edubox"
      >
        <div className="flex flex-col gap-5">
          <p className="text-sm text-fatec-muted">
            Envia os participantes desse evento pro Edubox. Pode ser usado
            várias vezes durante o período de inscrição — quem já foi
            enviado não é duplicado, mas o status de pagamento é revisado a
            cada envio.
          </p>

          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-fatec-navy-900">
              Código do evento no Edubox
            </span>
            <div className="flex gap-2">
              <input
                type="text"
                value={codigoEduboxForm}
                onChange={(e) => setCodigoEduboxForm(e.target.value)}
                placeholder="Ex.: 2026047"
                className="flex-1 rounded-xl border border-fatec-line bg-white px-4 py-2.5 text-sm text-fatec-ink placeholder:text-fatec-muted/70 outline-none transition-colors focus:border-fatec-sky-600"
              />
              <button
                type="button"
                onClick={salvarCodigoEdubox}
                disabled={salvandoEdubox}
                className="flex-none rounded-xl border border-fatec-line px-4 py-2.5 text-sm font-semibold text-fatec-navy-900 transition-colors hover:bg-fatec-navy-50 disabled:cursor-not-allowed disabled:text-fatec-muted"
              >
                {salvandoEdubox ? "Salvando..." : "Salvar"}
              </button>
            </div>
          </label>

          <div className="flex gap-1 border-t border-fatec-line pt-4">
            <button
              type="button"
              onClick={() => setAbaEdubox("enviar")}
              className={`rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors ${
                abaEdubox === "enviar"
                  ? "bg-fatec-navy-900 text-white"
                  : "text-fatec-muted hover:bg-fatec-navy-50"
              }`}
            >
              Enviar
            </button>
            <button
              type="button"
              onClick={abrirAbaLogs}
              className={`rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors ${
                abaEdubox === "logs"
                  ? "bg-fatec-navy-900 text-white"
                  : "text-fatec-muted hover:bg-fatec-navy-50"
              }`}
            >
              Logs
            </button>
          </div>

          {abaEdubox === "enviar" && (
          <div className="flex flex-col gap-3">
            {statusEdubox.status === "carregando" && (
              <p className="flex items-center gap-2 text-sm text-fatec-muted">
                <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.75} />
                Consultando...
              </p>
            )}
            {statusEdubox.status === "erro" && (
              <p className="text-sm text-rose-700">{statusEdubox.mensagem}</p>
            )}
            {statusEdubox.status === "ok" && (
              <div className="flex gap-4">
                <div className="flex-1 rounded-xl border border-fatec-line px-4 py-3">
                  <p className="text-2xl font-bold text-fatec-navy-900">
                    {statusEdubox.dados.prontos - statusEdubox.dados.jaEnviados > 0
                      ? statusEdubox.dados.prontos - statusEdubox.dados.jaEnviados
                      : 0}
                  </p>
                  <p className="text-xs text-fatec-muted">prontos pra enviar</p>
                </div>
                <div className="flex-1 rounded-xl border border-fatec-line px-4 py-3">
                  <p className="text-2xl font-bold text-fatec-navy-900">
                    {statusEdubox.dados.jaEnviados}
                  </p>
                  <p className="text-xs text-fatec-muted">já enviados</p>
                </div>
                {statusEdubox.dados.pendentesDados > 0 && (
                  <div className="flex-1 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
                    <p className="text-2xl font-bold text-amber-800">
                      {statusEdubox.dados.pendentesDados}
                    </p>
                    <p className="text-xs text-amber-700">sem CPF/nascimento</p>
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={enviarParaEdubox}
              disabled={
                envio.status === "enviando" ||
                statusEdubox.status !== "ok" ||
                statusEdubox.dados.prontos <= 0
              }
              className="flex w-fit items-center gap-2 rounded-xl bg-fatec-orange-500 px-4 py-2.5 text-sm font-semibold text-white shadow-md shadow-fatec-orange-500/25 transition-colors hover:bg-fatec-orange-600 disabled:cursor-not-allowed disabled:bg-fatec-navy-100 disabled:text-fatec-muted disabled:shadow-none"
            >
              {envio.status === "enviando" && (
                <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.75} />
              )}
              Enviar ao Edubox
            </button>
            {envio.status === "enviando" && (
              <div className="space-y-1">
                <div className="h-2 w-full overflow-hidden rounded-full bg-fatec-navy-100">
                  <div
                    className="h-full rounded-full bg-fatec-orange-500 transition-all duration-300"
                    style={{
                      width: progressoEnvio
                        ? `${Math.round((progressoEnvio.processados / progressoEnvio.total) * 100)}%`
                        : "6%",
                    }}
                  />
                </div>
                <p className="text-xs text-fatec-muted">
                  {progressoEnvio
                    ? `Enviando... ${progressoEnvio.processados} de ${progressoEnvio.total}`
                    : "Conectando ao Edubox..."}
                </p>
              </div>
            )}
            {envio.status === "ok" && (
              <div className="space-y-1">
                <p className="flex items-center gap-1.5 text-sm text-emerald-700">
                  <CheckCircle2 className="h-4 w-4" strokeWidth={2} />
                  {envio.enviadosAgora} enviado{envio.enviadosAgora === 1 ? "" : "s"} agora.
                </p>
                <p className="flex items-center gap-1.5 text-sm text-emerald-700">
                  <CheckCircle2 className="h-4 w-4" strokeWidth={2} />
                  {envio.pagamentosAtualizados} pagamento
                  {envio.pagamentosAtualizados === 1 ? "" : "s"} atualizado
                  {envio.pagamentosAtualizados === 1 ? "" : "s"} (de não pago pra pago).
                </p>
                {envio.falharam > 0 && (
                  <p className="flex items-center gap-1.5 text-sm text-rose-700">
                    <XCircle className="h-4 w-4" strokeWidth={2} />
                    {envio.falharam} falharam. Veja o motivo na aba{" "}
                    <button type="button" onClick={abrirAbaLogs} className="font-semibold underline">
                      Logs
                    </button>
                    .
                  </p>
                )}
              </div>
            )}
            {envio.status === "erro" && (
              <p className="flex items-center gap-1.5 text-sm text-rose-700">
                <XCircle className="h-4 w-4" strokeWidth={2} />
                {envio.mensagem}
              </p>
            )}

          <div className="flex flex-col gap-2 border-t border-fatec-line pt-4">
            <p className="text-sm font-semibold text-fatec-navy-900">
              Conexão com o banco do Edubox
            </p>
            <button
              type="button"
              onClick={testarConexaoEdubox}
              disabled={teste.status === "testando"}
              className="flex w-fit items-center gap-2 rounded-xl bg-fatec-navy-900 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-fatec-navy-800 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {teste.status === "testando" && (
                <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.75} />
              )}
              Testar conexão
            </button>
            {teste.status === "ok" && (
              <p className="rounded-xl bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">
                ✓ {teste.mensagem}
              </p>
            )}
            {teste.status === "erro" && (
              <div className="flex flex-col gap-1.5 rounded-xl bg-rose-50 px-4 py-2.5 text-sm text-rose-800">
                <p className="font-medium">✗ {teste.mensagem}</p>
                {teste.explicacao && (
                  <p className="text-xs text-rose-700">{teste.explicacao}</p>
                )}
              </div>
            )}
          </div>
          </div>
          )}

          {abaEdubox === "logs" && (
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <p className="text-sm text-fatec-muted">
                Histórico de envios desse evento (mais recentes primeiro).
              </p>
              <button
                type="button"
                onClick={() => modalEduboxId && carregarLogsEdubox(modalEduboxId)}
                disabled={logsEdubox.status === "carregando"}
                className="text-xs font-semibold text-fatec-sky-600 hover:underline disabled:opacity-60"
              >
                Atualizar
              </button>
            </div>
            {logsEdubox.status === "carregando" && (
              <p className="flex items-center gap-2 text-sm text-fatec-muted">
                <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.75} />
                Carregando...
              </p>
            )}
            {logsEdubox.status === "erro" && (
              <p className="text-sm text-rose-700">{logsEdubox.mensagem}</p>
            )}
            {logsEdubox.status === "ok" && logsEdubox.itens.length === 0 && (
              <p className="text-sm text-fatec-muted">Ninguém foi enviado ainda.</p>
            )}
            {logsEdubox.status === "ok" && logsEdubox.itens.length > 0 && (
              <div className="flex max-h-96 flex-col gap-2 overflow-y-auto">
                {logsEdubox.itens.map((item) => (
                  <div
                    key={item.id}
                    className={`rounded-xl border px-4 py-2.5 text-sm ${
                      item.sucesso
                        ? "border-emerald-200 bg-emerald-50"
                        : "border-rose-200 bg-rose-50"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-medium text-fatec-navy-900">
                        {item.nome ?? item.uid}
                      </p>
                      <span
                        className={`flex-none text-xs font-semibold ${
                          item.sucesso ? "text-emerald-700" : "text-rose-700"
                        }`}
                      >
                        {item.sucesso ? "OK" : "Falhou"}
                      </span>
                    </div>
                    {item.enviadoEm && (
                      <p className="text-xs text-fatec-muted">
                        {item.enviadoEm.toDate().toLocaleString("pt-BR")}
                      </p>
                    )}
                    {item.sucesso ? (
                      <p className="mt-1 text-xs text-emerald-800">
                        {item.jaExistiaInscricao ? "Pagamento revisado" : "Inscrição criada"}
                        {" · pagamento: "}
                        {item.pagoEnviado === true ? "pago" : item.pagoEnviado === false ? "não pago" : "?"}
                        {" · carga horária: "}
                        {item.chpinsEnviado ?? "?"}
                      </p>
                    ) : (
                      <p className="mt-1 text-xs text-rose-800">{item.mensagem}</p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
          )}
        </div>
      </Modal>
    </main>
  );
}
