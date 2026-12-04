"use client";

import { useEffect, useState } from "react";
import {
  collection,
  doc,
  documentId,
  getDoc,
  onSnapshot,
  query,
  updateDoc,
  where,
  type Timestamp,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import type { PerfilUsuario } from "@/lib/auth";
import { useMinhasInscricoes } from "@/lib/data/inscricoes";
import type { RegraPrioridadeBanca, RegraSalaAvaliador, RegraDiaAvaliador } from "@/lib/data/bancas";

// Sub-área dentro de uma área temática "complexa" (2026-09-01) — ex.: dentro
// de "Projetos Integradores", cada curso/grupo de cursos vira uma sub-área
// própria ("Projetos Integradores – Ciências da Saúde"). descricao é livre,
// usada pra listar os cursos que caem ali (só informativo).
export type SubAreaTematica = { nome: string; descricao?: string };

// Área temática "complexa" — um grupo com várias sub-áreas dentro. Cada
// sub-área vira uma string própria em areasTematicas (formato
// "{nomeGrupo} – {subArea.nome}"), que é o que o resto do app já usa
// (submissão de trabalho, atribuição de avaliador, filtro em Trabalhos) —
// isso aqui é só o metadado que permite editar o grupo depois.
export type AreaTematicaComplexa = {
  id: string;
  nomeGrupo: string;
  subAreas: SubAreaTematica[];
};

export type Evento = {
  id: string;
  nome: string;
  descricao?: string;
  // Texto pronto pro badge "Inscrições: X" (nome histórico confuso — é
  // sobre INSCRIÇÃO/pagamento, não sobre enviar trabalho; não renomeado
  // porque já é lido em vários lugares do app, risco não vale a pena).
  periodoSubmissao?: string;
  // Período de ENVIO do trabalho em si (2026-09-09, pedido do coordenador)
  // — diferente de periodoSubmissao acima (que é sobre inscrição/pagamento).
  // Chamado de "envio" no código pra não colidir de nome com o campo
  // antigo, mas aparece como "Submissão" pro usuário. fimEnvioTrabalho
  // bloqueia ENVIAR um trabalho novo (ver dentroDoPrazoEnvio abaixo) — não
  // confundir com prazoEdicaoTrabalho, que trava EDITAR um já enviado.
  periodoEnvioTrabalho?: string;
  inicioEnvioTrabalho?: string;
  fimEnvioTrabalho?: string;
  // Datas "cruas" (ISO, 2026-09-09) por trás do texto de periodoSubmissao —
  // até aqui só existiam como estado local do formulário de criação, nunca
  // eram salvas, então não dava pra reabrir e editar depois (o texto pronto
  // não é "desmontável" de volta pra um <input type="date">). Guardadas
  // agora pra alimentar o modal de Configurações (editar nome/data depois
  // de criado). Eventos criados antes disso ficam sem esses campos — o
  // modal de Configurações trata isso como "nunca preenchido", o admin só
  // digita de novo uma vez.
  inicioInscricoes?: string;
  fimInscricoes?: string;
  destaque?: boolean;
  imagemDestaqueUrl?: string | null;
  // Lista "achatada" de todas as áreas selecionáveis desse evento — inclui
  // tanto as áreas simples (só um nome) quanto as strings geradas por cada
  // área complexa em areasTematicasComplexas. É essa lista que o resto do
  // app usa (formulário de submissão, atribuição de avaliador/moderador,
  // filtro em Trabalhos) — nunca ler areasTematicasComplexas diretamente
  // fora da tela de edição de áreas.
  areasTematicas?: string[];
  // Metadado das áreas complexas desse evento (2026-09-01) — só usado pra
  // poder reabrir e editar um grupo depois (ver AreaComplexaModal). As
  // strings geradas a partir daqui já estão espelhadas em areasTematicas.
  areasTematicasComplexas?: AreaTematicaComplexa[];
  // Se true, participantes externos (não-alunos da Fatec) podem se inscrever.
  // Padrão (ausente) = só alunos da Fatec, mantendo o comportamento anterior
  // a essa opção para eventos já cadastrados.
  aceitaExternos?: boolean;
  // Taxa de inscrição em reais (2026-08-26). Ausente/0 = evento gratuito,
  // fluxo de uma etapa só (comportamento anterior a essa feature).
  valorInscricao?: number;
  // Pasta do Google Drive com as fotos do evento (2026-11-12) — a galeria
  // pública /fotos/{eventoId} copia dela as fotos novas sozinha (ver
  // src/lib/galeriaFotos.ts). Precisa estar "qualquer pessoa com o link".
  galeriaDriveFolderId?: string;
  // Logo do evento no topo da galeria de fotos (caminho em /public ou URL).
  galeriaLogo?: string;
  // Dados pro certificado (2026-08-27) — data em que o evento acontece de
  // fato (diferente do período de inscrições/avaliação acima), carga
  // horária e os dois nomes que assinam o certificado de apresentação/
  // declaração. Sem esses quatro campos preenchidos, a geração do PDF é
  // bloqueada (ver /api/certificados) — o aviso pede pra completar aqui antes.
  dataRealizacao?: string;
  // Data de término (2026-09-30) — só preenchida pra evento "simples" de
  // mais de 1 dia (ex. Semana Acadêmica de Medicina, 08 a 10/10). Ausente/
  // igual a dataRealizacao = evento de 1 dia só, comportamento de sempre.
  // Substituiu um campo "Dias do evento" separado (número digitado à parte
  // — podia discordar da Data de realização, saía estranho no certificado:
  // "realizado em 08/10" com "16 horas" parecia 1 dia só de 16h). Com as
  // duas datas, o certificado imprime o período certo ("realizado de 08/10
  // a 10/10") e o número de dias é sempre derivado daqui — ver
  // diasDoEvento em src/lib/certificadoDias.ts, usado tanto pro cálculo de
  // horas proporcionais quanto pelo seletor de dia no Ensalamento.
  dataRealizacaoFim?: string;
  // Quantidade de janelas de presença (2026-10-08, pedido explícito do
  // usuário — Semana de Medicina tem 5 sessões: ontem à noite, hoje manhã+
  // tarde, amanhã manhã+tarde, mas só 3 dias de calendário). Sobrescreve
  // diasDoEvento() só pra contagem de presença/QR/horas proporcionais — ver
  // periodosDoEvento em src/lib/periodosPresenca.ts. Ausente = cada dia de
  // calendário é 1 janela só, comportamento de sempre. Escolha "Por dia"
  // vs. "Por período" no formulário de Eventos (criação e "Dados do
  // certificado") grava/limpa esses dois campos — não é mais só Firestore
  // direto (2026-10-08, formalizado depois do uso emergencial na Medicina).
  periodosPresenca?: number;
  // Mínimo de janelas confirmadas pra liberar o certificado (2026-10-08) —
  // ver presencaMinimaDoEvento em src/lib/periodosPresenca.ts. Ausente =
  // "pelo menos 1", comportamento de sempre.
  presencaMinimaPeriodos?: number;
  // Nome de cada período (2026-10-08, pedido explícito do usuário — "a
  // onde eu vou colocar o nome de cada período?"), índice 0 = período 1.
  // Opcional, por período: um ausente/vazio cai pro genérico "Dia N". Só
  // usado quando periodosPresenca está definido — aparece no seletor de QR
  // do Ensalamento e no gráfico de Relatórios no lugar de "Dia N".
  periodosPresencaLabels?: string[];
  // Carga horária: SEMPRE o total do evento, nunca muda de significado —
  // nem pra evento "simples" multi-dia. Pra qualquer papel que não seja
  // "participante" (aluno/avaliador/moderador/orientador/monitor), esse
  // total é só estampado direto na declaração. Horas proporcionais por dia
  // (só papel "participante"): ver cálculo em /api/certificados —
  // horasConcedidas = round(diasConfirmados / diasDoEvento(evento) ×
  // cargaHoraria), nunca passa do total (arredonda só no final, não por
  // dia, pra não acumular erro quando não divide exato como 16÷3).
  cargaHoraria?: number;
  // Quem assina o certificado desse evento (2026-10-05, substituiu
  // nomeDiretorAcademico/nomeCoordenadorPesquisa — 2 cargos fixos que
  // travaram de verdade quando precisou de um 3° cargo pra assinar, sem
  // onde encaixar). ids de src/lib/assinantesCertificado.ts (catálogo de
  // quem tem assinatura digitalizada cadastrada) — pelo menos 1 é exigido
  // (ver faltandoDadosEvento em src/app/api/certificados/route.ts).
  assinantesCertificadoIds?: string[];
  // Logo no cabeçalho da declaração, no lugar do texto "FATEC/IVP" padrão
  // (2026-10-06, pedido explícito do usuário pra Semana de Medicina — quis
  // a logo MEDFATEC só nesse evento, não em todos). Ausente = cabeçalho
  // padrão (a maioria dos eventos). id de um catálogo code-level em
  // src/lib/certificadosPdf.tsx (LOGO_CABECALHO) — cadastro manual, de
  // propósito, mesmo padrão dos assinantes de certificado; sem UI própria
  // ainda (só esse 1 evento usa até agora). Setado direto no Firestore.
  logoCertificadoId?: string;
  // Número do primeiro certificado desse evento no "REGISTRO SOB O N°" —
  // definido pela organização/comissão (documento próprio deles, fora do
  // sistema); os certificados seguintes desse evento saem em sequência a
  // partir daqui (ver obterNumeroRegistro em /api/certificados). Ausente =
  // começa em 1.
  numeroRegistroInicial?: number;
  // Código desse evento no sistema Edubox (2026-08-28) — usado pra lançar os
  // alunos participantes lá dentro (exigência legal do MEC). Preenchido à mão
  // pelo admin por enquanto: a busca automática desse código no banco do
  // Edubox depende do relay de IP fixo, ver /api/edubox/testar-conexao.
  codigoEdubox?: string;
  // Prazo de edição do trabalho pelo aluno (2026-09-04) — 23:55 do dia de
  // fim das inscrições (fimInscricoes na criação do evento), gravado como
  // Timestamp real pra dar pra comparar com "agora" tanto no client quanto
  // nas firestore.rules. Ausente = sem prazo definido, edição nunca trava
  // (eventos criados antes dessa feature, ou sem fimInscricoes preenchido).
  prazoEdicaoTrabalho?: Timestamp;
  // Prazo final pro AVALIADOR dar nota/pedir revisão/rejeitar um trabalho
  // (2026-11-03, pedido explícito do usuário — "precisamos colocar uma
  // data que fique exposto para os avaliadores até quando eles podem
  // avaliar"). Independente de prazoEdicaoTrabalho (aquele é do aluno) —
  // data+hora escolhida direto pelo admin em Configurações, sempre 23:59
  // do dia marcado. Ausente = sem prazo, avaliador nunca trava por data
  // (mesmo padrão "campo ausente = sem restrição" do resto do app). Só
  // vale pro papel avaliador — moderador (etapa Apresentação/desempate)
  // não tem prazo próprio ainda.
  prazoAvaliacao?: Timestamp;
  // Encerrar evento (2026-09-10, pedido do usuário) — botão do admin que
  // desliga TUDO de uma vez (banner de destaque, aceitar inscrição nova,
  // enviar trabalho), reversível ("clicar pra reabrir"), independente das
  // datas configuradas (é um interruptor manual por cima delas, não troca
  // as datas). Some da aba "Submissões" do aluno inteiramente — nem
  // aparece como card comum lá — mas continua visível em "Meus eventos"/
  // "Trabalhos" de quem já tinha se inscrito antes (é só descoberta de
  // evento NOVO que trava, não o histórico de quem já participava).
  encerrado?: boolean;
  encerradoEm?: Timestamp;
  // Modalidades de apresentação aceitas por esse evento (2026-09-17, pedido
  // da comissão — cada evento tem sua peculiaridade: a X MAC aceita as duas,
  // a MOPI só uma). Ausente/vazio = evento sem etapa de apresentação (não
  // ensala, aluno não escolhe modalidade na submissão). 1 item = só aquela
  // modalidade, auto-selecionada, sem pergunta pro aluno. 2 itens = escolha
  // livre, como era o comportamento único de antes dessa opção existir. Ver
  // SubmeterTrabalhoModal (filtra as opções) e /ensalamento (só ensala
  // trabalhos de eventos com isso preenchido).
  modalidadesApresentacao?: ("oral" | "roda_conversa")[];
  // Configuração da grade automática de ensalamento (2026-09-17) — preenchida
  // direto na aba Ensalamento (não no wizard/Configurações de Eventos, é
  // específico desse fluxo). Ausente = grade automática ainda não configurada,
  // botão "Gerar grade automaticamente" fica desabilitado. Mesmo padrão de
  // prazoEdicaoTrabalho (Timestamp.fromDate calculado no client). Ver
  // src/lib/data/sessoes.ts.
  apresentacaoInicio?: Timestamp;
  apresentacaoFim?: Timestamp;
  // Só se aplica a modalidade "oral" (fatiada por minuto). "roda_conversa"
  // usa vagasBannerPorSala abaixo — banner/pôster fica exposto o bloco
  // inteiro, não é fatiado por tempo (ver montarGradeAutomatica).
  duracaoApresentacaoMinutos?: number;
  // Quantos trabalhos cabem ao mesmo tempo numa sala de roda de conversa
  // (2026-09-28) — todos expostos juntos, o bloco inteiro
  // (apresentacaoInicio–apresentacaoFim), diferente da oral. Só relevante se
  // o evento aceita "roda_conversa" em modalidadesApresentacao.
  vagasBannerPorSala?: number;
  // Quais salas do catálogo único (coleção salas/, ver src/lib/data/salas.ts,
  // 2026-09-28) esse evento usa na grade automática — o catálogo é
  // compartilhado entre todos os eventos, cada um escolhe seu subconjunto
  // aqui. Ausente/vazio = nenhuma sala escolhida ainda, "Gerar grade" fica
  // desabilitado (mesmo espírito de apresentacaoInicio acima).
  salasIds?: string[];
  // Moderador responsável por cada sala no dia do evento (2026-11-04,
  // pedido explícito do usuário) — salaId -> quem modera ali. Guardado no
  // evento (não na sessão/grade) de propósito: "Gerar grade" apaga e recria
  // as sessões toda vez (ver substituirGradeDoEvento), então se isso
  // morasse lá, regenerar a grade perderia a distribuição de moderadores
  // junto. Como o evento é um bloco só de apresentação (sem múltiplos
  // horários por sala), 1 moderador cobre a sala inteira — não precisa de
  // granularidade por sessão/horário. Usado por "Liberar trabalhos para
  // moderadores" (aba Resultado de /trabalhos): trabalho empatado ->
  // sessaoId -> sessao.salaId -> moderadoresPorSala[salaId] -> quem recebe
  // o trabalho pra avaliar.
  moderadoresPorSala?: Record<string, { uid: string; nome: string }>;
  // Consulta pública do ensalamento (2026-11-11, pedido explícito do
  // usuário — tela sem login nenhum, pra divulgar por QR code pela
  // faculdade; "se não [ativa] a url morre"). Sem isso (ausente/false), a
  // rota pública (`/consulta/{eventoId}`, API em
  // `/api/ensalamento/consulta`) não devolve nenhum dado, só avisa que
  // está indisponível — nunca expõe nome/sala/horário de ninguém à toa.
  consultaPublicaAtiva?: boolean;
  // Mural público de certificados de apresentação/premiação (2026-11-13,
  // pedido explícito do usuário, decisão com o chefe da comissão — mesmo
  // espírito de consultaPublicaAtiva acima, mas pros certificados em grupo
  // (`/certificados/{eventoId}`, API em `/api/certificados/grupo/*`).
  // Declaração de participação individual (self-service de sempre, ver
  // /api/certificados) não depende disso — continua igual.
  certificadosGrupoPublicosAtivo?: boolean;
  // Premiados por área na home pública (2026-11-13, pedido explícito da
  // comissão, específico de eventos com premiação como a MAC — "no final
  // quando o evento acaba eu possa clicar em mostrar os premiados... pra
  // eles poderem ver e prestigiar"). Liga/desliga em Eventos → ⋮ Mais
  // opções → "Mostrar premiados na home". Sem isso (ausente/false), o
  // evento nem aparece na seção "Premiados" da home
  // (`/api/premiados/publico`) — some assim que desligado.
  premiadosPublicosAtivo?: boolean;
  // Modelo do evento (2026-09-22, pedido da comissão — nem todo evento tem
  // trabalho acadêmico, ex. palestra/curso/workshop). Ausente = modelo de
  // hoje (trabalho, avaliação, ensalamento — todos os campos acima),
  // chamado de "Evento MAC" na tela de criação (2026-11-16, renomeado de
  // "Acadêmico completo" — pedido explícito do usuário: "esse evento ficou
  // muito específico, não tem mais como usar ele pra outra coisa. Então
  // quando precisarmos de outro evento vamos criando tipos"). Continua sem
  // valor próprio no banco (só "simples" é um literal de verdade) — é só a
  // UI/wizard que chama esse "ausente" de "mac" (ver tipoForm em
  // eventos/page.tsx); o dia que precisar de um 3º modelo de evento, esse
  // union ganha mais um literal de verdade igual "simples". Nesse caso,
  // aluno só se inscreve/paga (fluxo já genérico de inscricoesEvento) e
  // recebe um certificado de participação — nenhum dos campos de trabalho
  // acima é preenchido. Ver /trabalhos (mostra lista de inscritos em vez das
  // abas de avaliação) e /api/certificados?papel=participante.
  // "tcc" (2026-11-16, pedido explícito do usuário) — Apresentação de TCC:
  // aluno se inscreve com título + orientador (usuário real, não texto
  // livre), sem área temática/modalidade/resumo. Etapas de Trabalhos
  // próprias (Inscrição/Avaliação/Resultado, ver STATUS_POR_ETAPA_TCC em
  // trabalhos/page.tsx) e ensalamento próprio — não é sala×horário, é banca
  // (2 avaliadores + o orientador) × dia, cruzando a disponibilidade que
  // cada um marca (ver src/lib/data/bancas.ts). Nenhum campo de
  // área/modalidade/sala/ensalamento acima é usado quando tipo === "tcc".
  tipo?: "simples" | "tcc";
  // Certificado de participação liberado manualmente pela organização
  // (2026-09-22) — só usado quando tipo === "simples". Mesmo espírito de
  // Trabalho.certificadoLiberado, só que por evento inteiro (aqui não tem
  // trabalho nenhum pra liberar um por um).
  certificadosLiberados?: boolean;
  // Curso(s) ao(s) qual(is) a inscrição desse evento fica restrita
  // (2026-11-16, pedido explícito do usuário — "a ideia é criar um evento
  // com o curso específico também pra outros cursos não se registrarem sem
  // querer"). Lista em vez de um curso só (2026-11-17, pedido explícito do
  // usuário — "tem casos de banca com Enfermagem e Fisioterapia porque aí
  // aproveita os professores, então deixe livre para mais de um curso").
  // Só usado quando tipo === "tcc" (ausente/vazio/outros tipos = sem
  // restrição de curso, comportamento de sempre). Checado tanto em
  // eventosParaAluno() (esconde o evento pra quem não é de nenhum dos
  // cursos) quanto no servidor, em /api/asaas/interesse (bloqueia a
  // inscrição mesmo se alguém tentar direto pela API).
  cursoRestrito?: string[];
  // Limite de bancas de TCC por dia (2026-11-17, pedido explícito do
  // usuário testando com 20 TCCs populados — "temos que pensar que não
  // pode ter 30 bancas no mesmo dia porque geralmente os professores estão
  // aqui 4h por dia só"). Só usado quando tipo === "tcc". `duracaoBancaMinutos`
  // é só informativo (ajuda a decidir quanto vale `maxBancasPorDia`, não
  // entra em conta nenhuma — diferente de duracaoApresentacaoMinutos do
  // Evento MAC, que divide uma janela de horário de verdade). `maxBancasPorDia`
  // é o teto de verdade: `montarBancaAutomatica` (src/lib/data/bancas.ts)
  // nunca agenda mais que isso no mesmo dia, somando todas as bancas (não é
  // por pessoa); o aviso na edição manual em /ensalamento usa o mesmo
  // número. Ausente = sem limite (comportamento de antes).
  duracaoBancaMinutos?: number;
  maxBancasPorDia?: number;
  // Número de salas simultâneas de banca (2026-11-24, pedido explícito do
  // usuário simulando o ensalamento com 42 TCCs de teste). NÃO entra no
  // algoritmo de `montarBancaAutomatica` (que continua agendando só por
  // dia, sem conflito de horário/pessoa entre salas — decisão deliberada,
  // igual a `maxBancasPorDia`, pra não reconstruir o motor sala×horário da
  // MAC). Serve só pra MONTAR a grade de exibição "Horário × Sala" em
  // /ensalamento: as bancas já agendadas num dia são repartidas em N
  // colunas (uma por sala), sem garantia de que ninguém fique em 2 salas
  // no mesmo horário — o admin ainda precisa olhar a grade e resolver um
  // choque raro na mão. `horarioInicioBanca` ("HH:mm") é o horário de
  // início do primeiro horário do dia, usado com `duracaoBancaMinutos`
  // pra rotular cada linha da grade com horário de relógio de verdade
  // (ausente = linhas só numeradas, sem horário).
  numeroSalasBanca?: number;
  horarioInicioBanca?: string;
  // Regras de prioridade pra geração automática de banca (2026-11-25, ver
  // RegraPrioridadeBanca em src/lib/data/bancas.ts) — admin monta antes de
  // clicar "Gerar banca automaticamente", ficam salvas aqui pra reaparecer
  // da próxima vez que abrir o modal (editáveis/removíveis).
  regrasPrioridadeBanca?: RegraPrioridadeBanca[];
  // Prioridade de sala POR PESSOA (2026-11-27, ver RegraSalaAvaliador em
  // src/lib/data/bancas.ts) — separada de regrasPrioridadeBanca porque
  // mira um avaliador/orientador, não um trabalho específico.
  regrasSalaPorAvaliador?: RegraSalaAvaliador[];
  // Prioridade de dia POR PESSOA (2026-11-27, ver RegraDiaAvaliador em
  // src/lib/data/bancas.ts) — mesmo espírito de regrasSalaPorAvaliador
  // acima, só que pro dia.
  regrasDiaPorAvaliador?: RegraDiaAvaliador[];
};

/** Lê eventos do Firestore, escopado por RN-15: admin vê tudo; organizacao/avaliador só os seus. */
export function useEventos(perfil: PerfilUsuario | null | undefined) {
  const [eventos, setEventos] = useState<Evento[]>([]);
  const [carregando, setCarregando] = useState(true);

  useEffect(() => {
    if (!perfil) return;

    const restrito = perfil.papel !== "admin";
    // Inclui também os eventos de uma elevação temporária (organizador
    // ativo, 2026-12-04, ver eventosOrganizadosAtivos em src/lib/auth.tsx) —
    // pessoa com papel "professor" cadastrada como organização da MAC
    // precisa ver o evento aqui igualzinho uma conta "organizacao" de
    // verdade veria.
    const idsPermitidos = [
      ...(perfil.eventosPermitidos ?? []),
      ...(perfil.eventosOrganizadosAtivos ?? []),
    ];
    if (restrito && idsPermitidos.length === 0) {
      Promise.resolve().then(() => {
        setEventos([]);
        setCarregando(false);
      });
      return;
    }

    const ref = collection(db, "eventos");
    const q = restrito
      ? query(ref, where(documentId(), "in", idsPermitidos.slice(0, 30)))
      : query(ref);

    return onSnapshot(q, (snap) => {
      setEventos(
        snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Evento),
      );
      setCarregando(false);
    });
  }, [perfil]);

  return { eventos, carregando };
}

/** Participante externo (sem vínculo com a Fatec) só vê/participa dos
 * eventos marcados aceitaExternos; aluno da Fatec vê todos. Centralizado
 * aqui (2026-09-04) — antes cada tela do aluno repetia esse filtro na mão.
 * Também esconde evento de TCC restrito a outro curso (2026-11-16, pedido
 * explícito do usuário) — aluno do curso certo nem percebe que o filtro
 * existe, aluno de outro curso simplesmente não vê o card. `curso` vem do
 * perfil do aluno (PerfilUsuario.curso) — ausente (conta sem curso
 * preenchido) não é bloqueado aqui, mesmo espírito de "campo ausente = sem
 * restrição" do resto do app; a trava de verdade é no servidor (ver
 * /api/asaas/interesse), isso aqui é só pra não nem mostrar o card. */
export function eventosParaAluno(
  eventos: Evento[],
  vinculoFatec: boolean | undefined,
  curso?: string,
) {
  return eventos
    .filter((e) => vinculoFatec !== false || e.aceitaExternos)
    .filter((e) => !e.cursoRestrito?.length || !curso || e.cursoRestrito.includes(curso));
}

/** Pode ENVIAR um trabalho novo agora? Dois motivos pra travar, checados
 * juntos (2026-09-10): (1) evento.encerrado — interruptor manual do admin,
 * vale na hora, independe de qualquer data configurada; (2) passou de
 * fimEnvioTrabalho (23:59 do dia de fim do período de envio, definido em
 * Configurações). Ausente = sem prazo, nunca trava por data (mesmo padrão
 * de "campo ausente = sem restrição" do resto do app). Não confundir com
 * dentroDoPrazoEdicao (em aluno/trabalhos/page.tsx) — aquele trava EDITAR
 * um trabalho já enviado, este trava ENVIAR um novo. */
export function dentroDoPrazoEnvio(evento: Evento | undefined): boolean {
  if (evento?.encerrado) return false;
  if (!evento?.fimEnvioTrabalho) return true;
  return new Date(`${evento.fimEnvioTrabalho}T23:59:59`).getTime() > Date.now();
}

/** Pode o AVALIADOR ainda dar nota/pedir revisão/rejeitar um trabalho desse
 * evento? Ausente prazoAvaliacao = sem prazo, nunca trava (mesmo padrão de
 * "campo ausente = sem restrição" do resto do app). Ver prazoAvaliacao em
 * Evento acima — é um Timestamp real (não string ISO como fimEnvioTrabalho),
 * já comparável direto com Date.now(). */
export function dentroDoPrazoAvaliacao(evento: Evento | undefined): boolean {
  if (!evento?.prazoAvaliacao) return true;
  return evento.prazoAvaliacao.toMillis() > Date.now();
}

/** Moderador só avalia (Apresentação/desempate) a partir do dia do evento
 * (2026-11-09, pedido explícito do usuário — manda os empatados com
 * antecedência pra montar o cronograma, mas o moderador não pode dar nota
 * antes do dia de verdade). `dataRealizacao` é string "AAAA-MM-DD" (input
 * type="date", sem hora) — meia-noite local do próprio dia já libera (ex.:
 * evento dia 11, 11/11 00:01 já pode avaliar). Evento sem essa data nunca
 * trava (mesmo "campo ausente = sem restrição" do resto do app). */
export function chegouODiaDoEvento(evento: Evento | undefined): boolean {
  if (!evento?.dataRealizacao) return true;
  return new Date(`${evento.dataRealizacao}T00:00:00`).getTime() <= Date.now();
}

/** Indicador do item "Eventos" no menu do aluno (2026-09-04): só acende se
 * existe algum evento visível pra ele (já filtrado por vinculoFatec) em que
 * ele ainda não tem NENHUMA inscricaoEvento — ou seja, ainda não clicou em
 * "Participar" nesse evento. Assim que ele se inscreve (mesmo sem ter
 * enviado trabalho ainda), o indicador some pra esse evento — pedido
 * explícito do usuário. Usado nas telas que não têm essa lista pronta na
 * mão (as que já têm — /aluno e /aluno/eventos — calculam isso na hora
 * pra não abrir mais um listener duplicado). */
export function useIndicadorEventos(perfil: PerfilUsuario | null | undefined, uid: string | undefined) {
  const { eventos: todosEventos } = useEventosPublicos();
  const { inscricoes } = useMinhasInscricoes(uid);
  const eventos = eventosParaAluno(todosEventos, perfil?.vinculoFatec, perfil?.curso);
  return eventos.some((e) => !inscricoes.has(e.id));
}

/** Lê todos os eventos, sem escopo — para o aluno, que não é restrito por
 * RN-15 (RN-15 só se aplica a organizacao/avaliador). Exige estar logado. */
export function useEventosPublicos() {
  const [eventos, setEventos] = useState<Evento[]>([]);
  const [carregando, setCarregando] = useState(true);

  useEffect(() => {
    return onSnapshot(collection(db, "eventos"), (snap) => {
      setEventos(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Evento));
      setCarregando(false);
    });
  }, []);

  return { eventos, carregando };
}

/** Tira uma pessoa de `moderadoresPorSala` de um evento, se ela estiver lá
 * (2026-11-05, achado real do usuário — "removi ela do evento da MAC na
 * tela Usuários mas ela continua como moderadora"). `moderadoresPorSala` é
 * um campo separado, só no evento (ver comentário no tipo acima), que
 * `atualizarAtribuicoesUsuario` nunca tocava — remover a atribuição no
 * usuário não tirava ela da sala no ensalamento. Sem-op se ela não estiver
 * em nenhuma sala desse evento. */
export async function removerModeradorDoEvento(eventoId: string, uid: string) {
  const ref = doc(db, "eventos", eventoId);
  const snap = await getDoc(ref);
  const moderadoresPorSala = (snap.data()?.moderadoresPorSala ?? {}) as Record<
    string,
    { uid: string; nome: string }
  >;
  const novoMapa = { ...moderadoresPorSala };
  let mudou = false;
  for (const salaId of Object.keys(novoMapa)) {
    if (novoMapa[salaId].uid === uid) {
      delete novoMapa[salaId];
      mudou = true;
    }
  }
  if (mudou) await updateDoc(ref, { moderadoresPorSala: novoMapa });
}
