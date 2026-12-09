import path from "node:path";
import fs from "node:fs";
import { Document, Page, Text, View, Image, StyleSheet } from "@react-pdf/renderer";
import type { Style } from "@react-pdf/types";
import type { AssinanteCertificado } from "@/lib/assinantesCertificado";
import {
  ROTULO_INSCRICAO,
  ROTULO_STATUS_TRABALHO,
  type RelatorioCurso,
} from "@/lib/relatorioCursos";
import { ROTULO_SITUACAO, type CursoTurmas } from "@/lib/relatorioTurmas";

const MESES = [
  "janeiro", "fevereiro", "março", "abril", "maio", "junho",
  "julho", "agosto", "setembro", "outubro", "novembro", "dezembro",
];

export function formatarDataExtenso(iso: string): string {
  const [ano, mes, dia] = iso.split("-").map(Number);
  return `${dia} de ${MESES[mes - 1]} de ${ano}`;
}

export function formatarDataNumerica(iso: string): string {
  const [ano, mes, dia] = iso.split("-");
  return `${dia}/${mes}/${ano}`;
}

/** Período no texto da Ata (2026-10-19) — fraseado diferente do certificado
 * de propósito, pra bater igualzinho com o modelo real usado pela
 * instituição (ver exemplo em Mateus/exemplos): "no dia X" (1 dia) ou "do
 * dia X e Y" (vários dias) — não "de X a Y" como formatarPeriodoRealizacao
 * acima, que é pro certificado, não pra ata. */
function periodoAta(inicio: string, fim?: string): string {
  if (!fim || fim === inicio) return `no dia ${formatarDataNumerica(inicio)}`;
  return `do dia ${formatarDataNumerica(inicio)} e ${formatarDataNumerica(fim)}`;
}

/** Texto do período de realização (2026-09-30) — "realizado em 08/10/2026"
 * pra evento de 1 dia (fim ausente/igual ao início, comportamento de
 * sempre), "realizado de 08/10/2026 a 10/10/2026" pra evento multi-dia. Ver
 * Evento.dataRealizacaoFim em src/lib/data/eventos.ts — achado pelo usuário
 * testando a Semana de Medicina: antes só a data de início aparecia no
 * certificado, mesmo pra um evento de 3 dias, o que ficava estranho ao lado
 * da carga horária total (16h parecia um evento de 1 dia só). */
export function formatarPeriodoRealizacao(inicio: string, fim?: string): string {
  if (!fim || fim === inicio) return `realizado em ${formatarDataNumerica(inicio)}`;
  return `realizado de ${formatarDataNumerica(inicio)} a ${formatarDataNumerica(fim)}`;
}

/** Lista humana com "e" antes do último item: ["A","B","C"] -> "A, B e C". */
export function juntarNomes(nomes: string[]): string {
  if (nomes.length <= 1) return nomes[0] ?? "";
  return `${nomes.slice(0, -1).join(", ")} e ${nomes[nomes.length - 1]}`;
}

// react-pdf tenta usar fetch() mesmo pra caminho local (e falha em file://
// no Windows/Node) — passar o buffer já lido evita isso por completo.
const FUNDO_APRESENTACAO = {
  data: fs.readFileSync(
    path.join(process.cwd(), "public", "certificados", "fundo-apresentacao.png"),
  ),
  format: "png" as const,
};

// Versão pra imprimir no PAPEL TIMBRADO (2026-11-04, pedido explícito do
// usuário — o papel já vem impresso com a faixa azul, o logo da FATEC e os
// pontinhos; imprimir o fundo de novo saía tudo duplicado/desencontrado). Sai
// só o texto/assinaturas + o logo da MAC, que o papel não tem, na MESMA
// posição em que ele aparece no fundo digital (medida no próprio
// fundo-apresentacao.png: x 3229–3808 / y 424–691 de 4000×2828 px).
const LOGO_MAC = {
  data: fs.readFileSync(path.join(process.cwd(), "public", "certificados", "logo-mac.png")),
  format: "png" as const,
};

// Assinaturas digitalizadas (2026-09-11) — só o rabisco, recortado da foto
// original (que também tinha linha + nome + cargo impressos junto) pra
// sobrepor a própria linha/nome/cargo que a gente já desenha embaixo, sem
// duplicar nada.
//
// id -> imagem (2026-10-05, generalizado — antes era um mapa por cargo fixo,
// "diretor"/"coordenador"; agora qualquer cargo cadastrado em
// ASSINANTES_CERTIFICADO, ver src/lib/assinantesCertificado.ts, pode ter uma
// entrada aqui). Um id sem entrada aqui (assinante cadastrado no catálogo
// mas sem arquivo de assinatura ainda) cai em `undefined`, e BlocoAssinatura
// sabe lidar com isso (mostra nome/cargo sem a imagem da assinatura, em vez
// de quebrar o PDF) — pra adicionar alguém novo, ver o comentário no topo de
// assinantesCertificado.ts.
const IMAGEM_POR_ASSINANTE: Record<string, { data: Buffer; format: "jpg" | "png" }> = {
  roni: {
    data: fs.readFileSync(
      path.join(process.cwd(), "public", "certificados", "assinatura-roni.jpg"),
    ),
    format: "jpg",
  },
  joao: {
    data: fs.readFileSync(
      path.join(process.cwd(), "public", "certificados", "assinatura-joao.jpg"),
    ),
    format: "jpg",
  },
  // .png, não .jpg (2026-10-06, pedido explícito do usuário) — tinta preta
  // (era azul) sobre fundo TRANSPARENTE (era a folha branca da foto
  // aparecendo, destacava feio sobre o fundo ilustrado do certificado de
  // apresentação) — .jpg não tem canal alpha, só .png segura isso.
  bruno: {
    data: fs.readFileSync(
      path.join(process.cwd(), "public", "certificados", "assinatura-bruno.png"),
    ),
    format: "png",
  },
  mariana: {
    data: fs.readFileSync(
      path.join(process.cwd(), "public", "certificados", "assinatura-mariana.png"),
    ),
    format: "png",
  },
  joana: {
    data: fs.readFileSync(
      path.join(process.cwd(), "public", "certificados", "assinatura-joana.png"),
    ),
    format: "png",
  },
};

/** Logo padrão do cabeçalho (2026-10-19, pedido explícito do usuário — a
 * versão anterior era só texto "FATEC"/"IVP" desenhado à mão, ficou muito
 * diferente da logo real; arquivo real fornecido pelo usuário). Usada em
 * DeclaracaoPDF e AtaRegistroPDF sempre que não há uma logo alternativa
 * por evento (ver LOGO_CABECALHO abaixo, ex.: MED FATEC). */
const LOGO_PADRAO: { data: Buffer; format: "png" } = {
  data: fs.readFileSync(path.join(process.cwd(), "public", "certificados", "logo-fatec-ivp.png")),
  format: "png",
};

/** Logo alternativa no cabeçalho da declaração, no lugar da logo padrão
 * acima (2026-10-06) — ver `logoCertificadoId` em
 * src/lib/data/eventos.ts. Catálogo code-level, mesmo espírito de
 * IMAGEM_POR_ASSINANTE (cadastro manual, sem UI própria ainda). Fundo
 * removido (era um cinza bem claro, #f7f7f7, da imagem original — contra o
 * fundo branco puro da página destacava como um retângulo). */
const LOGO_CABECALHO: Record<string, { data: Buffer; format: "png" }> = {
  medfatec: {
    data: fs.readFileSync(
      path.join(process.cwd(), "public", "certificados", "logo-medfatec.png"),
    ),
    format: "png",
  },
};

const cores = {
  navy900: "#0a2c47",
  navy800: "#0e3a5e",
  ink: "#142433",
  muted: "#5b6b78",
};

/** Bloco de uma assinatura (imagem + linha + nome + cargo) — compartilhado
 * entre CertificadoApresentacaoPDF e DeclaracaoPDF (2026-09-29, antes cada um
 * tinha o próprio JSX repetido). `imagem` é opcional (2026-09-30) — só fica
 * undefined se o id do assinante não bater com nenhum cadastrado em
 * IMAGEM_POR_ASSINANTE (assinante novo no catálogo sem o arquivo de
 * assinatura cadastrado ainda); nesse caso mostra só a linha/nome/cargo, sem
 * quebrar o PDF por causa de uma imagem ausente. */
function BlocoAssinatura({
  imagem,
  nome,
  cargo,
  estilos,
}: {
  imagem: { data: Buffer; format: "jpg" | "png" } | undefined;
  nome: string;
  cargo: string;
  estilos: {
    assinatura: Style;
    imagemAssinatura: Style;
    linhaAssinatura: Style;
    nomeAssinatura: Style;
    cargoAssinatura: Style;
  };
}) {
  return (
    <View style={estilos.assinatura}>
      {imagem && <Image src={imagem} style={estilos.imagemAssinatura} />}
      <View style={estilos.linhaAssinatura} />
      <Text style={estilos.nomeAssinatura}>{nome.toUpperCase()}</Text>
      <Text style={estilos.cargoAssinatura}>{cargo}</Text>
    </View>
  );
}

const estiloApresentacao = StyleSheet.create({
  page: {
    fontFamily: "Helvetica",
    position: "relative",
    // Sem altura fixa, o React-PDF encolhe a página pro tamanho do conteúdo
    // em vez de manter o A4 paisagem inteiro (841.89 x 595.28pt) — cortava o
    // fundo. Trava explicitamente aqui.
    width: 841.89,
    height: 595.28,
  },
  fundo: {
    position: "absolute",
    top: 0,
    left: 0,
    width: "100%",
    height: "100%",
  },
  logoMacImpressao: {
    position: "absolute",
    left: 679.6,
    top: 89.2,
    width: 121.9,
  },
  // Fluxo normal (não position:absolute) — evita um bug do React-PDF onde um
  // bloco absoluto dentro da Page é medido errado e o texto inteiro
  // transborda pra uma segunda página em branco, deixando o fundo sozinho
  // na primeira.
  conteudo: {
    paddingTop: 130,
    paddingHorizontal: 80,
    alignItems: "center",
  },
  rotulo: {
    fontSize: 15,
    fontFamily: "Helvetica-Bold",
    color: cores.navy900,
    marginBottom: 22,
  },
  nomes: {
    fontSize: 16,
    fontFamily: "Helvetica-Bold",
    color: cores.navy900,
    textAlign: "center",
    marginBottom: 24,
    lineHeight: 1.4,
  },
  corpo: {
    fontSize: 12,
    color: cores.ink,
    textAlign: "center",
    lineHeight: 1.6,
    marginBottom: 30,
  },
  negrito: {
    fontFamily: "Helvetica-Bold",
  },
  data: {
    fontSize: 12,
    color: cores.ink,
    marginBottom: 46,
  },
  // flexWrap (2026-10-05) — até 2 assinaturas cabem numa linha só com
  // width 290 cada (confortável, cargo mais longo não quebra); a partir de
  // 3 (catálogo deixou de ter só 2 cargos fixos, ver assinantesCertificado.ts)
  // pode não caber mais widths de 290 lado a lado na área útil da página —
  // em vez de estourar a margem, quebra pra uma segunda linha.
  assinaturas: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    gap: 50,
  },
  assinatura: {
    alignItems: "center",
    // Alargado (2026-09-11) — 220 era estreito demais pro cargo mais longo
    // ("Coordenador(a) da Pesquisa e Formação Científica"), quebrava em 2
    // linhas e desalinhava o par (o outro lado, "Diretor Acadêmico", cabe
    // numa linha só). 290 cabe os dois cargos numa linha, mantendo o par
    // nivelado.
    width: 290,
  },
  // Altura fixa, não largura (2026-09-11) — as duas assinaturas têm
  // proporções diferentes; travar a largura igual deixava alturas
  // diferentes, empurrando a linha de cada lado pra uma posição diferente
  // (o par ficava "torto"). Com a altura igual, a linha cai no mesmo lugar
  // nos dois lados, a largura de cada uma varia livre conforme a proporção.
  imagemAssinatura: {
    height: 48,
  },
  linhaAssinatura: {
    borderTopWidth: 1,
    borderTopColor: cores.ink,
    width: "100%",
    marginBottom: 6,
  },
  nomeAssinatura: {
    fontSize: 11,
    fontFamily: "Helvetica-Bold",
    color: cores.ink,
  },
  cargoAssinatura: {
    fontSize: 10,
    color: cores.muted,
  },
  registro: {
    position: "absolute",
    bottom: 40,
    right: 90,
    fontSize: 9,
    fontFamily: "Helvetica-Bold",
    color: cores.navy800,
  },
});

export type DadosCertificadoApresentacao = {
  nomes: string[];
  eventoNome: string;
  dataRealizacao: string;
  tituloTrabalho: string;
  registroNumero: number;
  // Quem assina esse evento (2026-10-05, era diretorNome?/coordenadorNome?
  // fixos — ver assinantesCertificado.ts) — pelo menos 1 é exigido antes de
  // chegar aqui (ver faltandoDadosEvento em src/app/api/certificados/route.ts).
  assinantes: AssinanteCertificado[];
  // Top 3 da área ganha CERTIFICADO ("certificamos", tom de reconhecimento,
  // edital 6.6); quem participou sem ficar entre os 3 primeiros ganha
  // DECLARAÇÃO ("declaramos", só comprova participação) — 2026-09-11, mesmo
  // PDF/estrutura pros dois, só muda essa palavra. Ver trabalho.premiado em
  // src/lib/data/trabalhos.ts.
  premiado: boolean;
};

export function CertificadoApresentacaoPDF(
  props: DadosCertificadoApresentacao & { paraImpressao?: boolean },
) {
  return (
    <Document>
      <PaginaApresentacao {...props} />
    </Document>
  );
}

/** Vários certificados num PDF só, uma página cada, pra imprimir no papel
 * timbrado (2026-11-04) — ver /api/certificados/impressao. */
export function CertificadosApresentacaoImpressaoPDF({
  certificados,
}: {
  certificados: DadosCertificadoApresentacao[];
}) {
  return (
    <Document>
      {certificados.map((c, i) => (
        <PaginaApresentacao key={i} {...c} paraImpressao />
      ))}
    </Document>
  );
}

/** Certificado de apresentação em grupo — mural público (2026-11-13, pedido
 * explícito do usuário, decisão da comissão: "as declarações de
 * participação... serão liberadas no sigma deles [individual, sem mudança
 * nenhuma — ver DeclaracaoPDF/CertificadoApresentacaoPDF acima]. já o
 * certificado de apresentação e de premiação serão feitos de forma
 * diferente... certificado pra o GRUPO de cada um desses"). Componente
 * próprio, SEPARADO de CertificadoApresentacaoPDF — nunca reaproveitado
 * direto pra não arriscar o fluxo individual já em produção.
 *
 * `registroNumero` (2026-11-16, corrigindo um erro nosso) — na época da
 * decisão acima ("ainda não tenho os números, por hora vamos só construir e
 * organizar") esse certificado saiu sem nenhuma linha de registro. Só que o
 * colega de equipe já tinha usado `GET /api/certificados/impressao`
 * ("liberar pra secretaria gerar", 2026-11-04) pra IMPRIMIR em papel
 * timbrado e ENTREGAR pros alunos da X MAC um certificado de apresentação
 * com número de registro de verdade (chave antiga `{trabalhoId}_aluno`,
 * `REGISTRO SOB O N° X, LIVRO N° 01`) — sem avisar que tinha feito isso.
 * Então "sem número" aqui virou uma mentira: quem já recebeu o papel com um
 * número e baixasse esse PDF digital via o mural público via em branco,
 * divergindo do que já tem na mão. Mesmo texto fixo de `PaginaApresentacao`
 * (`estiloApresentacao.registro`), pra bater exatamente igual ao que já foi
 * impresso — só aparece quando o trabalho já tinha mesmo um número
 * (`numeroRegistroExistente`, NUNCA cria um novo aqui: ver GET
 * /api/certificados/grupo/apresentacao).
 *
 * "Certificamos" em vez de "Declaramos" (2026-11-16, confirmado com a
 * secretaria) — regra: "Declaramos" fica só pra avaliador/moderador/monitor
 * (`DeclaracaoPDF`, papel individual, sem trabalho); apresentação e
 * premiação em grupo são sempre "Certificamos". */
type DadosCertificadoGrupoApresentacao = {
  nomes: string[];
  eventoNome: string;
  dataRealizacao: string;
  tituloTrabalho: string;
  assinantes: AssinanteCertificado[];
  registroNumero?: number;
};

// Extraído de CertificadoGrupoApresentacaoPDF (2026-12-09) pra poder desenhar
// várias dessas página num Document só (ver CertificadosGrupoApresentacaoLotePDF
// abaixo) — mesmo truque de PaginaApresentacao/CertificadosApresentacaoImpressaoPDF
// logo acima. Conteúdo idêntico ao de antes, só virou função separada.
function PaginaCertificadoGrupoApresentacao({
  nomes,
  eventoNome,
  dataRealizacao,
  tituloTrabalho,
  assinantes,
  registroNumero,
}: DadosCertificadoGrupoApresentacao) {
  const plural = nomes.length > 1;
  return (
    <Page size="A4" orientation="landscape" style={estiloApresentacao.page}>
      <Image fixed src={FUNDO_APRESENTACAO} style={estiloApresentacao.fundo} />
      <View style={estiloApresentacao.conteudo}>
        <Text style={estiloApresentacao.rotulo}>Certificamos que</Text>
        <Text style={estiloApresentacao.nomes}>{juntarNomes(nomes.map((n) => n.toUpperCase()))}</Text>
        <Text style={estiloApresentacao.corpo}>
          {plural ? "participaram" : "participou"} da{" "}
          <Text style={estiloApresentacao.negrito}>{eventoNome}</Text>, promovida
          pela FATEC - Faculdade de Tecnologia do Vale do Ivaí, realizada no
          dia {formatarDataExtenso(dataRealizacao)}, em Ivaiporã – PR,
          apresentando o trabalho intitulado{"\n"}“
          <Text style={estiloApresentacao.negrito}>{tituloTrabalho}</Text>”.
        </Text>
        <Text style={estiloApresentacao.data}>
          Ivaiporã, {formatarDataExtenso(dataRealizacao)}.
        </Text>
        <View style={estiloApresentacao.assinaturas}>
          {assinantes.map((a) => (
            <BlocoAssinatura
              key={a.id}
              imagem={IMAGEM_POR_ASSINANTE[a.id]}
              nome={a.nome}
              cargo={a.cargo}
              estilos={estiloApresentacao}
            />
          ))}
        </View>
      </View>
      {registroNumero !== undefined && (
        <Text fixed style={estiloApresentacao.registro}>
          REGISTRO SOB O N° {registroNumero}, LIVRO N° 01
        </Text>
      )}
    </Page>
  );
}

export function CertificadoGrupoApresentacaoPDF(props: DadosCertificadoGrupoApresentacao) {
  return (
    <Document>
      <PaginaCertificadoGrupoApresentacao {...props} />
    </Document>
  );
}

/** Vários certificados de apresentação (um por trabalho) num PDF só (2026-12-09,
 * pedido explícito do usuário — professor com várias orientações na MAC baixa
 * tudo junto). Antes isso era feito renderizando um PDF por trabalho e juntando
 * com pdf-lib; trocado por um Document só com várias páginas (mesmo padrão de
 * CertificadosApresentacaoImpressaoPDF) — mais rápido e evita o timeout da
 * Vercel que a versão anterior tava batendo com muitos trabalhos. */
export function CertificadosGrupoApresentacaoLotePDF({
  certificados,
}: {
  certificados: DadosCertificadoGrupoApresentacao[];
}) {
  return (
    <Document>
      {certificados.map((c, i) => (
        <PaginaCertificadoGrupoApresentacao key={i} {...c} />
      ))}
    </Document>
  );
}

/** Certificado de PREMIAÇÃO em grupo — mural público, mesmo contexto de
 * CertificadoGrupoApresentacaoPDF acima, mas achado real do usuário
 * (2026-11-13): "o de premiação é diferente do de apresentação" — não é só
 * trocar uma palavra (como premiado/não-premiado já fazia no certificado
 * individual antigo), é um certificado com identidade própria: título
 * "CERTIFICADO DE RECONHECIMENTO" e texto citando a POSIÇÃO e a ÁREA
 * TEMÁTICA, linguagem do edital 6.6 ("os três trabalhos mais bem
 * pontuados... em cada categoria, serão premiados com certificado de
 * reconhecimento").
 *
 * `registroNumero` (2026-11-16, pedido explícito do usuário — "preencher
 * os de premiação que tá sem número também"). Esse aqui nunca teve número
 * nenhum antes (diferente do de apresentação, que já tinha "número de ata"
 * de um print anterior) — por isso é numerado do zero, em lote, junto da
 * numeração individual (ver POST /api/certificados/numerar-trabalhos,
 * chave `{trabalhoId}_premiacao`), nunca na hora do download (mesma regra
 * de sempre: número vem de lote, GET .../premiacao só LÊ). */
export function CertificadoGrupoPremiacaoPDF({
  nomes,
  eventoNome,
  dataRealizacao,
  tituloTrabalho,
  areaTematica,
  posicao,
  assinantes,
  registroNumero,
}: {
  nomes: string[];
  eventoNome: string;
  dataRealizacao: string;
  tituloTrabalho: string;
  areaTematica: string;
  posicao: number;
  assinantes: AssinanteCertificado[];
  registroNumero?: number;
}) {
  const plural = nomes.length > 1;
  const RUBRICA_POSICAO: Record<number, string> = { 1: "1º lugar", 2: "2º lugar", 3: "3º lugar" };
  return (
    <Document>
      <Page size="A4" orientation="landscape" style={estiloApresentacao.page}>
        <Image fixed src={FUNDO_APRESENTACAO} style={estiloApresentacao.fundo} />
        <View style={estiloApresentacao.conteudo}>
          <Text style={estiloApresentacao.rotulo}>CERTIFICADO DE RECONHECIMENTO</Text>
          <Text style={estiloApresentacao.nomes}>{juntarNomes(nomes.map((n) => n.toUpperCase()))}</Text>
          <Text style={estiloApresentacao.corpo}>
            {plural ? "foram premiados" : "foi premiado(a)"} com o{" "}
            <Text style={estiloApresentacao.negrito}>
              {RUBRICA_POSICAO[posicao] ?? `${posicao}º lugar`}
            </Text>{" "}
            na categoria <Text style={estiloApresentacao.negrito}>{areaTematica.toLocaleUpperCase("pt-BR")}</Text>
            {" "}da <Text style={estiloApresentacao.negrito}>{eventoNome}</Text>, promovida pela FATEC
            - Faculdade de Tecnologia do Vale do Ivaí, realizada no dia{" "}
            {formatarDataExtenso(dataRealizacao)}, em Ivaiporã – PR, com o trabalho intitulado
            {"\n"}“<Text style={estiloApresentacao.negrito}>{tituloTrabalho}</Text>”.
          </Text>
          <Text style={estiloApresentacao.data}>
            Ivaiporã, {formatarDataExtenso(dataRealizacao)}.
          </Text>
          <View style={estiloApresentacao.assinaturas}>
            {assinantes.map((a) => (
              <BlocoAssinatura
                key={a.id}
                imagem={IMAGEM_POR_ASSINANTE[a.id]}
                nome={a.nome}
                cargo={a.cargo}
                estilos={estiloApresentacao}
              />
            ))}
          </View>
        </View>
        {registroNumero !== undefined && (
          <Text fixed style={estiloApresentacao.registro}>
            REGISTRO SOB O N° {registroNumero}, LIVRO N° 01
          </Text>
        )}
      </Page>
    </Document>
  );
}

function PaginaApresentacao({
  nomes,
  eventoNome,
  dataRealizacao,
  tituloTrabalho,
  registroNumero,
  assinantes,
  premiado,
  paraImpressao,
}: DadosCertificadoApresentacao & { paraImpressao?: boolean }) {
  const plural = nomes.length > 1;
  return (
      <Page size="A4" orientation="landscape" style={estiloApresentacao.page}>
        {paraImpressao ? (
          <Image fixed src={LOGO_MAC} style={estiloApresentacao.logoMacImpressao} />
        ) : (
          <Image fixed src={FUNDO_APRESENTACAO} style={estiloApresentacao.fundo} />
        )}
        <View style={estiloApresentacao.conteudo}>
          <Text style={estiloApresentacao.rotulo}>
            {premiado ? "Certificamos que" : "Declaramos que"}
          </Text>
          <Text style={estiloApresentacao.nomes}>{juntarNomes(nomes.map((n) => n.toUpperCase()))}</Text>
          <Text style={estiloApresentacao.corpo}>
            {plural ? "participaram" : "participou"} da{" "}
            <Text style={estiloApresentacao.negrito}>{eventoNome}</Text>, promovida
            pela FATEC - Faculdade de Tecnologia do Vale do Ivaí, realizada no
            dia {formatarDataExtenso(dataRealizacao)}, em Ivaiporã – PR,
            apresentando o trabalho intitulado{"\n"}“
            <Text style={estiloApresentacao.negrito}>{tituloTrabalho}</Text>”.
          </Text>
          <Text style={estiloApresentacao.data}>
            Ivaiporã, {formatarDataExtenso(dataRealizacao)}.
          </Text>
          <View style={estiloApresentacao.assinaturas}>
            {assinantes.map((a) => (
              <BlocoAssinatura
                key={a.id}
                imagem={IMAGEM_POR_ASSINANTE[a.id]}
                nome={a.nome}
                cargo={a.cargo}
                estilos={estiloApresentacao}
              />
            ))}
          </View>
        </View>
        <Text fixed style={estiloApresentacao.registro}>
          REGISTRO SOB O N° {registroNumero}, LIVRO N° 01
        </Text>
      </Page>
  );
}

const PAPEL_TEXTO: Record<
  | "avaliador"
  | "moderador"
  | "orientador"
  | "coorientador"
  | "monitor"
  | "organizador"
  | "participante"
  | "aluno",
  string
> = {
  avaliador: "avaliador(a) dos trabalhos",
  moderador: "moderador(a) dos trabalhos",
  orientador: "orientador(a) de projeto",
  // Coorientador (2026-10-27) — texto livre no trabalho, igual ao orientador.
  coorientador: "coorientador(a) de projeto",
  monitor: "monitor(a) de apoio ao evento",
  // Organização do evento (2026-12-04, pedido explícito do usuário — "na
  // mac não tem o certificado/declaração da organização do evento").
  organizador: "organizador(a) do evento",
  // Certificado de participação (2026-09-22) — evento "simples", sem
  // trabalho por trás, só a inscrição paga (ou gratuita) da pessoa.
  participante: "participante",
  // Aluno/autor de trabalho (2026-11-13, pedido explícito do usuário —
  // "emitir certificado teria que ser o certificado de participação do
  // evento com as horas que a pessoa ganhou... isso vai de cada pessoa que
  // pagou, esse é o certificado individual"). Antes usava
  // CertificadoApresentacaoPDF (cita o trabalho/título) pra isso — essa
  // parte virou exclusividade do mural público (CertificadoGrupoApresenta-
  // çãoPDF/CertificadoGrupoPremiacaoPDF), então o individual volta a ser
  // só participação + carga horária, igual qualquer outro papel aqui.
  aluno: "autor(a) de trabalho científico",
};

const estiloDeclaracao = StyleSheet.create({
  page: {
    fontFamily: "Helvetica",
    paddingTop: 50,
    paddingHorizontal: 55,
    paddingBottom: 40,
  },
  // `gap` baixo de propósito (2026-10-19, pedido explícito do usuário —
  // "empurre o texto pra esquerda", comparando com o modelo real: o texto
  // de credenciamento cola quase direto na logo, não fica solto no meio
  // da página).
  cabecalho: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderBottomWidth: 2,
    borderBottomColor: cores.navy800,
    paddingBottom: 12,
    marginBottom: 60,
  },
  // Duas alturas, não uma (2026-10-19, achado real do usuário: o
  // certificado da Medicina, que usa MED FATEC — ver logoCertificadoId —
  // saiu "gigante" depois do ajuste pra 80, porque as duas logos têm
  // proporção bem diferente: LOGO_PADRAO é quase quadrada (554×312), MED
  // FATEC é bem mais larga/achatada (1488×250, mais de 3x mais larga que
  // alta) — mesma altura nunca ia dar larguras parecidas.
  // 28, não 40 (2026-10-19, segundo achado real — 40 ainda quebrava linha
  // num certificado de verdade; MED FATEC precisa de bem menos altura que
  // LOGO_PADRAO exatamente por ser tão mais larga/achatada).
  // `logoCabecalho` é pra logo de EVENTO (override, ex.: MED FATEC).
  // `logoCabecalhoPadrao` é só pra LOGO_PADRAO (sem override) — ver
  // DeclaracaoPDF.
  logoCabecalho: {
    height: 28,
  },
  // 65, não 80 (2026-10-19, pedido explícito do usuário — achado real
  // comparando com um certificado de verdade: em 80 o texto de
  // credenciamento ao lado ficava espremido, quebrando palavra por
  // palavra em vez das 3 linhas limpas do modelo).
  logoCabecalhoPadrao: {
    height: 65,
  },
  textoCredenciamento: {
    flex: 1,
    fontSize: 8,
    fontFamily: "Helvetica-Bold",
    color: cores.navy800,
    lineHeight: 1.5,
  },
  titulo: {
    fontSize: 16,
    fontFamily: "Helvetica-Bold",
    textAlign: "center",
    textDecoration: "underline",
    color: cores.ink,
    marginBottom: 40,
  },
  corpo: {
    fontSize: 12,
    color: cores.ink,
    lineHeight: 1.8,
    marginBottom: 40,
  },
  negrito: {
    fontFamily: "Helvetica-Bold",
  },
  fechamento: {
    fontSize: 12,
    color: cores.ink,
    textAlign: "center",
    marginBottom: 90,
  },
  data: {
    fontSize: 12,
    color: cores.ink,
    textAlign: "center",
    marginBottom: 46,
  },
  // Linha com 1+ blocos, centralizada (2026-09-29 — antes só existia
  // "assinatura" singular, sempre 1 assinatura só). flexWrap (2026-10-05) —
  // mesmo motivo de estiloApresentacao.assinaturas, catálogo de assinantes
  // deixou de ter só 2 cargos fixos.
  // width 210, não mais 260 (2026-10-06) — 260×2+gap já passava da largura
  // útil da página (A4 retrato, paddingHorizontal 55 nos dois lados ≈ 485pt
  // disponíveis), e com 3 assinantes (catálogo deixou de ter só 2 cargos
  // fixos) quase sempre precisa quebrar pra uma 2ª linha mesmo — o
  // marginBottom abaixo garante respiro antes do rodapé nesse caso, achado
  // do usuário testando com 3 assinantes (cargo do Bruno colou no endereço).
  assinaturas: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    gap: 40,
    marginBottom: 24,
  },
  assinatura: {
    alignItems: "center",
    width: 210,
  },
  // Altura fixa, não largura (2026-09-11) — as duas assinaturas têm
  // proporções diferentes; travar a largura igual deixava alturas
  // diferentes, empurrando a linha de cada lado pra uma posição diferente
  // (o par ficava "torto"). Com a altura igual, a linha cai no mesmo lugar
  // nos dois lados, a largura de cada uma varia livre conforme a proporção.
  imagemAssinatura: {
    height: 48,
  },
  linhaAssinatura: {
    borderTopWidth: 1,
    borderTopColor: cores.ink,
    width: "100%",
    marginBottom: 6,
  },
  nomeAssinatura: {
    fontSize: 11,
    fontFamily: "Helvetica-Bold",
    color: cores.ink,
  },
  cargoAssinatura: {
    fontSize: 10,
    color: cores.muted,
  },
  rodape: {
    position: "absolute",
    bottom: 24,
    left: 0,
    right: 0,
    textAlign: "center",
    fontSize: 8,
    fontFamily: "Helvetica-Bold",
    color: cores.navy800,
  },
  // Só usado quando registroNumero vem preenchido (hoje, só participante).
  // Alinhado à direita, no fluxo normal da página — não mais rodapé fixo
  // (2026-10-19, pedido explícito do usuário, testado primeiro à esquerda)
  // — fica entre a data e o bloco de assinaturas.
  registro: {
    textAlign: "right",
    fontSize: 9,
    fontFamily: "Helvetica-Bold",
    color: cores.navy800,
    marginBottom: 16,
  },
});

export type DadosDeclaracao = {
  nome: string;
  papel:
    | "avaliador"
    | "moderador"
    | "orientador"
    | "coorientador"
    | "monitor"
    | "organizador"
    | "participante"
    | "aluno";
  eventoNome: string;
  dataRealizacao: string;
  // Opcional (2026-09-30) — só vem preenchido pra evento "simples" de mais
  // de 1 dia; ver formatarPeriodoRealizacao acima.
  dataRealizacaoFim?: string;
  cargaHoraria: number;
  // Mesmo espírito de CertificadoApresentacaoPDF (2026-10-05) — ver
  // assinantesCertificado.ts.
  assinantes: AssinanteCertificado[];
  dataAssinatura: string;
  // Logo no lugar do texto "FATEC/IVP" (2026-10-06) — ver
  // evento.logoCertificadoId em src/lib/data/eventos.ts. Sem id, ou id sem
  // entrada em LOGO_CABECALHO, cai no texto padrão (nunca quebra o PDF).
  logoCabecalhoId?: string;
  // Opcional (2026-10-19, pedido explícito do usuário — achado real:
  // participante de evento "simples" usa esse documento pra comprovar
  // hora complementar, e precisa do número de registro, diferente de
  // avaliador/moderador/orientador/monitor, que continuam sem — "não
  // aparece nos exemplos reais" pra esses papéis, ver route.ts). Ausente =
  // sem a linha de registro, exatamente como já era antes.
  registroNumero?: number;
  // Modelo visual (2026-12-02, corrigindo uma regressão real — ver
  // comentário em PaginaDeclaracao abaixo). Default `false`/ausente = papel
  // timbrado comum (logo por evento via logoCabecalhoId, igual sempre foi).
  // `true` = mesmo fundo ilustrado do certificado de apresentação — só faz
  // sentido pro evento que pediu isso (X MAC), nunca o padrão geral.
  modeloIlustrado?: boolean;
};

/** Página única da declaração — extraída do antigo corpo de `DeclaracaoPDF`
 * (2026-11-16) pra poder reaproveitar em `DeclaracoesEmLotePDF` (biblioteca
 * pública, pedido explícito do usuário: "tinha que ter sido igual o de
 * 2025, por grupo avaliador, e lá dentro todos os PDFs, aí a pessoa
 * encontra o dela" — 1 PDF por papel com todo mundo dentro, não 1 arquivo
 * por pessoa). Mesmo espírito de `PaginaApresentacao`/
 * `CertificadoApresentacaoPDF` logo acima. */
function PaginaDeclaracao({
  nome,
  papel,
  eventoNome,
  dataRealizacao,
  dataRealizacaoFim,
  cargaHoraria,
  assinantes,
  dataAssinatura,
  logoCabecalhoId,
  registroNumero,
  modeloIlustrado,
}: DadosDeclaracao) {
  // Dois modelos visuais, não um só (2026-12-02, corrigindo uma regressão
  // real — "você alterou os certificados dos outros eventos, fui baixar um
  // certificado do evento da semana de medicina e está com o modelo da
  // mac. cada evento tem seu próprio tipo de certificado e declaração").
  // Em 2026-11-30 (pedido explícito do usuário, mas só pensado pra X MAC —
  // "tem que ser no mesmo papel de apresentação só que participação")
  // esse componente passou a reaproveitar estiloApresentacao (fundo
  // ilustrado da MAC) incondicionalmente pra QUALQUER evento — quebrou o
  // logoCabecalhoId por evento (ex.: MED FATEC na Semana de Medicina), que
  // ficou morto em silêncio. `modeloIlustrado` (resolvido pelo chamador a
  // partir de evento.tipo, ver GET /api/certificados) restaura o padrão:
  // só o evento que pediu o visual de apresentação (ausente de `tipo`, ou
  // seja, X MAC) usa o fundo ilustrado; qualquer outro ("simples", "tcc")
  // volta pro papel timbrado comum, igual PaginaCertificadoBancaTCC abaixo
  // já usa pro certificado de banca de TCC.
  if (modeloIlustrado) {
    return (
      <Page size="A4" orientation="landscape" style={estiloApresentacao.page}>
        <Image fixed src={FUNDO_APRESENTACAO} style={estiloApresentacao.fundo} />
        <View style={estiloApresentacao.conteudo}>
          <Text style={estiloApresentacao.rotulo}>Declaramos que</Text>
          <Text style={estiloApresentacao.nomes}>{nome.toUpperCase()}</Text>
          <Text style={estiloApresentacao.corpo}>
            participou na qualidade de{" "}
            <Text style={estiloApresentacao.negrito}>{PAPEL_TEXTO[papel]}</Text> na{" "}
            <Text style={estiloApresentacao.negrito}>{eventoNome}</Text>, da
            Faculdade de Tecnologia do Vale do Ivaí – FATEC. O evento foi{" "}
            {formatarPeriodoRealizacao(dataRealizacao, dataRealizacaoFim)}, com
            carga horária de {String(cargaHoraria).padStart(2, "0")} horas.
          </Text>
          <Text style={estiloApresentacao.data}>
            Ivaiporã, {formatarDataExtenso(dataAssinatura)}.
          </Text>
          <View style={estiloApresentacao.assinaturas}>
            {assinantes.map((a) => (
              <BlocoAssinatura
                key={a.id}
                imagem={IMAGEM_POR_ASSINANTE[a.id]}
                nome={a.nome}
                cargo={a.cargo}
                estilos={estiloApresentacao}
              />
            ))}
          </View>
        </View>
        {registroNumero !== undefined && (
          <Text fixed style={estiloApresentacao.registro}>
            REGISTRO SOB O N° {registroNumero}, LIVRO N° 01
          </Text>
        )}
      </Page>
    );
  }

  const logoDoEvento = logoCabecalhoId ? LOGO_CABECALHO[logoCabecalhoId] : undefined;
  return (
    <Page size="A4" wrap={false} style={estiloDeclaracao.page}>
      <View style={estiloDeclaracao.cabecalho}>
        {logoDoEvento ? (
          <Image src={logoDoEvento} style={estiloDeclaracao.logoCabecalho} />
        ) : (
          <Image src={LOGO_PADRAO} style={estiloDeclaracao.logoCabecalhoPadrao} />
        )}
        <Text style={estiloDeclaracao.textoCredenciamento}>
          Mantida pela União de Ensino Superior do Vale do Ivaí Ltda -
          UNESVI{"\n"}
          Credenciamento EaD - Portaria n° 874 de 28 de novembro de 2025
          {"\n"}
          Recredenciamento - Portaria n° 878 de 28 de novembro de 2025
        </Text>
      </View>

      <Text style={estiloDeclaracao.titulo}>DECLARAÇÃO</Text>

      <Text style={estiloDeclaracao.corpo}>
        Declaramos para os devidos fins que{" "}
        <Text style={estiloDeclaracao.negrito}>{nome.toUpperCase()}</Text>, participou na
        qualidade de{" "}
        <Text style={estiloDeclaracao.negrito}>{PAPEL_TEXTO[papel]}</Text>{" "}
        na <Text style={estiloDeclaracao.negrito}>{eventoNome}</Text>, da
        Faculdade de Tecnologia do Vale do Ivaí – FATEC. O evento foi{" "}
        {formatarPeriodoRealizacao(dataRealizacao, dataRealizacaoFim)}, com
        carga horária de {String(cargaHoraria).padStart(2, "0")} horas.
      </Text>

      <Text style={estiloDeclaracao.fechamento}>
        Por ser expressão da verdade, firmamos a presente.
      </Text>

      <Text style={estiloDeclaracao.data}>
        Ivaiporã, {formatarDataExtenso(dataAssinatura)}
      </Text>

      {registroNumero !== undefined && (
        <Text style={estiloDeclaracao.registro}>
          REGISTRO SOB O N° {registroNumero}, LIVRO N° 01
        </Text>
      )}

      <View style={estiloDeclaracao.assinaturas}>
        {assinantes.map((a) => (
          <BlocoAssinatura
            key={a.id}
            imagem={IMAGEM_POR_ASSINANTE[a.id]}
            nome={a.nome}
            cargo={a.cargo}
            estilos={estiloDeclaracao}
          />
        ))}
      </View>

      <Text style={estiloDeclaracao.rodape}>
        Avenida Brasil, 45 - Fone (43) 3472-0201 - CEP 86870-000 - Ivaiporã
        /Paraná{"\n"}www.fatecivaipora.com.br
      </Text>
    </Page>
  );
}

export function DeclaracaoPDF(dados: DadosDeclaracao) {
  return (
    <Document>
      <PaginaDeclaracao {...dados} />
    </Document>
  );
}

/** PDF com várias declarações juntas num Document só, uma página por pessoa
 * — pra biblioteca pública de declarações (2026-11-16, pedido explícito do
 * usuário, ver comentário em `PaginaDeclaracao`). Usado pra gerar, por
 * exemplo, 1 arquivo "Avaliadores" com a declaração de todo mundo que
 * avaliou naquele evento, em vez de 1 arquivo por pessoa — a pessoa abre o
 * PDF e procura o próprio nome. */
export function DeclaracoesEmLotePDF({ declaracoes }: { declaracoes: DadosDeclaracao[] }) {
  return (
    <Document>
      {declaracoes.map((d, i) => (
        <PaginaDeclaracao key={i} {...d} />
      ))}
    </Document>
  );
}

export type DadosCertificadoBancaTCC = {
  // Os 3 membros da banca (orientador + 2 avaliadores), na ordem que devem
  // aparecer — a aplicação decide a ordem, esse componente só imprime.
  banca: { nome: string }[];
  tituloTrabalho: string;
  alunoNomes: string[];
  nomeOrientador: string;
  curso: string;
  assinantes: AssinanteCertificado[];
  dataAssinatura: string;
  logoCabecalhoId?: string;
};

/** Certificado de banca de TCC (2026-11-16, pedido explícito do usuário) —
 * redação copiada quase ao pé da letra do modelo real
 * (`Certificados 2026.pdf`, pasta de exemplos da Professora responsável):
 * "A Faculdade de Tecnologia do Vale do Ivaí certifica que os(as)
 * professores(as): [3 membros] – Membro da Banca Avaliadora / participaram
 * como membros da banca avaliadora do Trabalho de Conclusão de Curso (TCC)
 * intitulado: '[título]', apresentado por [aluno(s)], sob orientação de
 * [orientador] – Professor(a) Orientador(a), do Curso de Graduação em
 * [curso]." Reaproveita o MESMO visual de `estiloDeclaracao`/
 * `PaginaDeclaracao` acima (cabeçalho com logo + credenciamento, rodapé,
 * bloco de assinatura) — a redação do corpo é inteiramente própria, por
 * isso não reaproveita `DeclaracaoPDF` nem `PAPEL_TEXTO` (não existe um
 * papel "banca de TCC" genérico, é sempre os 3 nomes + a frase inteira). */
function PaginaCertificadoBancaTCC({
  banca,
  tituloTrabalho,
  alunoNomes,
  nomeOrientador,
  curso,
  assinantes,
  dataAssinatura,
  logoCabecalhoId,
}: DadosCertificadoBancaTCC) {
  const logoDoEvento = logoCabecalhoId ? LOGO_CABECALHO[logoCabecalhoId] : undefined;
  return (
    <Page size="A4" wrap={false} style={estiloDeclaracao.page}>
      <View style={estiloDeclaracao.cabecalho}>
        {logoDoEvento ? (
          <Image src={logoDoEvento} style={estiloDeclaracao.logoCabecalho} />
        ) : (
          <Image src={LOGO_PADRAO} style={estiloDeclaracao.logoCabecalhoPadrao} />
        )}
        <Text style={estiloDeclaracao.textoCredenciamento}>
          Mantida pela União de Ensino Superior do Vale do Ivaí Ltda -
          UNESVI{"\n"}
          Credenciamento EaD - Portaria n° 874 de 28 de novembro de 2025
          {"\n"}
          Recredenciamento - Portaria n° 878 de 28 de novembro de 2025
        </Text>
      </View>

      <Text style={estiloDeclaracao.titulo}>DECLARAÇÃO</Text>

      <Text style={estiloDeclaracao.corpo}>
        A Faculdade de Tecnologia do Vale do Ivaí certifica que os(as)
        professores(as):{"\n\n"}
        {banca
          .map((b) => `${b.nome.toUpperCase()} – Membro da Banca Avaliadora`)
          .join("\n")}
        {"\n\n"}
        participaram como membros da banca avaliadora do Trabalho de
        Conclusão de Curso (TCC) intitulado:{" "}
        <Text style={estiloDeclaracao.negrito}>“{tituloTrabalho}”</Text>,
        apresentado por{" "}
        <Text style={estiloDeclaracao.negrito}>
          {juntarNomes(alunoNomes.map((n) => n.toUpperCase()))}
        </Text>
        , sob orientação de{"\n"}
        <Text style={estiloDeclaracao.negrito}>
          {nomeOrientador.toUpperCase()}
        </Text>{" "}
        – Professor(a) Orientador(a), do Curso de Graduação em{" "}
        <Text style={estiloDeclaracao.negrito}>{curso.toLocaleUpperCase("pt-BR")}</Text>.
      </Text>

      <Text style={estiloDeclaracao.data}>
        Ivaiporã, {formatarDataExtenso(dataAssinatura)}.
      </Text>

      <View style={estiloDeclaracao.assinaturas}>
        {assinantes.map((a) => (
          <BlocoAssinatura
            key={a.id}
            imagem={IMAGEM_POR_ASSINANTE[a.id]}
            nome={a.nome}
            cargo={a.cargo}
            estilos={estiloDeclaracao}
          />
        ))}
      </View>

      <Text style={estiloDeclaracao.rodape}>
        Avenida Brasil, 45 - Fone (43) 3472-0201 - CEP 86870-000 - Ivaiporã
        /Paraná{"\n"}www.fatecivaipora.com.br
      </Text>
    </Page>
  );
}

export function CertificadoBancaTCCPDF(dados: DadosCertificadoBancaTCC) {
  return (
    <Document>
      <PaginaCertificadoBancaTCC {...dados} />
    </Document>
  );
}

/** Vários certificados de banca de TCC num PDF só (2026-12-09, pedido
 * explícito do usuário — "os da banca de tcc poderia ter ficado junto em um
 * único pdf em vez de vários"), mesmo espírito de
 * CertificadosGrupoApresentacaoLotePDF/DeclaracoesEmLotePDF: 1 Document com
 * várias páginas, sem pdf-lib. */
export function CertificadosBancaTCCLotePDF({ certificados }: { certificados: DadosCertificadoBancaTCC[] }) {
  return (
    <Document>
      {certificados.map((c, i) => (
        <PaginaCertificadoBancaTCC key={i} {...c} />
      ))}
    </Document>
  );
}

const estiloAta = StyleSheet.create({
  page: {
    fontFamily: "Helvetica",
    paddingTop: 50,
    paddingHorizontal: 55,
    paddingBottom: 60,
  },
  // Mesmo ajuste de estiloDeclaracao.cabecalho acima (2026-10-19).
  cabecalho: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderBottomWidth: 2,
    borderBottomColor: cores.navy800,
    paddingBottom: 12,
    marginBottom: 30,
  },
  // Mesmo ajuste de estiloDeclaracao.logoCabecalhoPadrao acima
  // (2026-10-19) — sempre LOGO_PADRAO aqui, nunca tem override por
  // evento como MED FATEC.
  logoCabecalho: {
    height: 65,
  },
  textoCredenciamento: {
    flex: 1,
    fontSize: 8,
    fontFamily: "Helvetica-Bold",
    color: cores.navy800,
    lineHeight: 1.5,
  },
  titulo: {
    fontSize: 12,
    color: cores.ink,
    marginBottom: 10,
  },
  evento: {
    fontSize: 12,
    color: cores.ink,
    marginBottom: 2,
  },
  participantes: {
    fontSize: 12,
    fontFamily: "Helvetica-Bold",
    color: cores.ink,
    marginBottom: 14,
  },
  corpo: {
    fontSize: 11,
    color: cores.ink,
    lineHeight: 1.5,
    textAlign: "justify",
    marginBottom: 18,
  },
  negrito: {
    fontFamily: "Helvetica-Bold",
  },
  tabela: {
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderColor: cores.ink,
  },
  linhaCabecalho: {
    flexDirection: "row",
  },
  linha: {
    flexDirection: "row",
  },
  celulaRegistroCabecalho: {
    width: 90,
    borderBottomWidth: 1,
    borderRightWidth: 1,
    borderColor: cores.ink,
    paddingVertical: 5,
    paddingHorizontal: 6,
    fontSize: 10,
    fontFamily: "Helvetica-Bold",
    textAlign: "center",
  },
  celulaNomeCabecalho: {
    flex: 1,
    borderBottomWidth: 1,
    borderRightWidth: 1,
    borderColor: cores.ink,
    paddingVertical: 5,
    paddingHorizontal: 6,
    fontSize: 10,
    fontFamily: "Helvetica-Bold",
    textAlign: "center",
  },
  celulaRegistro: {
    width: 90,
    borderBottomWidth: 1,
    borderRightWidth: 1,
    borderColor: cores.ink,
    paddingVertical: 4,
    paddingHorizontal: 6,
    fontSize: 10,
    textAlign: "center",
  },
  celulaNome: {
    flex: 1,
    borderBottomWidth: 1,
    borderRightWidth: 1,
    borderColor: cores.ink,
    paddingVertical: 4,
    paddingHorizontal: 6,
    fontSize: 10,
  },
  rodape: {
    position: "absolute",
    bottom: 24,
    left: 0,
    right: 0,
    textAlign: "center",
    fontSize: 8,
    fontFamily: "Helvetica-Bold",
    color: cores.navy800,
  },
});

/** Ata de Registro (2026-10-19, pedido explícito do usuário) — documento
 * obrigatório da instituição quando libera certificado: lista, do primeiro
 * ao último número usado NESSE evento, quem recebeu cada um (nome +
 * número), pra arquivar e saber onde continuar no próximo evento. Modelo
 * copiado de um exemplo real da instituição (ver Mateus/exemplos/ATA ...
 * .doc) — mesmo cabeçalho/rodapé dos certificados, mas layout próprio
 * (sem assinatura, com tabela). Número da própria ata ("Nº 563/2026",
 * "LIVRO 01") é digitado por quem gera, de propósito (2026-10-19, pedido
 * explícito do usuário) — já existe um controle desse número fora do
 * sistema, não dá pra arriscar o SIGMA divergir dele com um contador
 * próprio. `registros` já vem ordenado do menor pro maior número — ver
 * GET /api/certificados/ata, que lê `registrosCertificados` por eventoId. */
// "Livro" (2026-10-19) não aparece no corpo do documento — conferido no
// exemplo real (Mateus/exemplos/ATA ....doc): só existe no NOME do
// arquivo ("ATA 563 - 2026 - LIVRO 01 ..."), não no texto impresso. Por
// isso `AtaRegistroPDF` não recebe `livro` — só a rota
// (/api/certificados/ata) usa pra montar o nome do PDF baixado.
export function AtaRegistroPDF({
  numeroAta,
  ano,
  eventoNome,
  dataRealizacao,
  dataRealizacaoFim,
  diretorNome,
  registros,
}: {
  numeroAta: number;
  ano: number;
  eventoNome: string;
  dataRealizacao: string;
  dataRealizacaoFim?: string;
  diretorNome: string;
  registros: { numero: number; nome: string }[];
}) {
  return (
    <Document>
      <Page size="A4" style={estiloAta.page}>
        <View style={estiloAta.cabecalho}>
          <Image src={LOGO_PADRAO} style={estiloAta.logoCabecalho} />
          <Text style={estiloAta.textoCredenciamento}>
            Mantida pela União de Ensino Superior do Vale do Ivaí Ltda -
            UNESVI{"\n"}
            Credenciamento EaD - Portaria n° 874 de 28 de novembro de 2025
            {"\n"}
            Recredenciamento - Portaria n° 878 de 28 de novembro de 2025
          </Text>
        </View>

        <Text style={estiloAta.titulo}>
          Ata de Registro N° {numeroAta}/{ano}
        </Text>
        <Text style={estiloAta.evento}>Evento: {eventoNome.toUpperCase()}</Text>
        <Text style={estiloAta.participantes}>Participantes</Text>

        <Text style={estiloAta.corpo}>
          O Diretor Acadêmico da Faculdade de Tecnologia do Vale do Ivaí –
          Fatec, {diretorNome}, dentro das normas estabelecidas no
          Regimento Interno de Ensino, realiza os Registros do Certificado
          da{" "}
          <Text style={estiloAta.negrito}>{eventoNome.toUpperCase()}</Text>.
          Que aconteceu {periodoAta(dataRealizacao, dataRealizacaoFim)}.
          Conforme lista de presença abaixo nominada:
        </Text>

        <View style={estiloAta.tabela}>
          {/* fixed (2026-10-19, pedido explícito do usuário — "cada folha
              ser uma planilha, não uma só que passa de folha a folha") —
              repete "Registro | NOME" no topo de toda página nova que a
              tabela precisar, não só na primeira. wrap={false} em cada
              LINHA (abaixo) é o que resolve o problema relatado de
              verdade: sem isso, o react-pdf podia cortar uma linha no
              meio quando ela não cabia no fim da página — metade embaixo,
              metade no topo da próxima. Com wrap={false}, a linha inteira
              pula pra próxima página se não couber, nunca corta. */}
          <View style={estiloAta.linhaCabecalho} fixed>
            <Text style={estiloAta.celulaRegistroCabecalho}>Registro</Text>
            <Text style={estiloAta.celulaNomeCabecalho}>NOME</Text>
          </View>
          {registros.map((r) => (
            <View key={r.numero} style={estiloAta.linha} wrap={false}>
              <Text style={estiloAta.celulaRegistro}>{r.numero}</Text>
              <Text style={estiloAta.celulaNome}>{r.nome.toUpperCase()}</Text>
            </View>
          ))}
        </View>

        <Text fixed style={estiloAta.rodape}>
          Avenida Brasil, 45 - Fone (43) 3472-0201 - CEP 86870-000 - Ivaiporã
          /Paraná{"\n"}www.fatecivaipora.com.br
        </Text>
      </Page>
    </Document>
  );
}

/** Lista de presença por período (2026-10-21, pedido explícito do usuário —
 * "colocar a lista de presença por período, disponível pra baixar"). Mesmo
 * cabeçalho/rodapé/tabela da Ata acima, pra parecer documento da mesma
 * família. Uma lista por período: quem confirmou presença NAQUELE período
 * (QR ou manual), com o horário da confirmação. `presentes` já vem
 * ordenado por nome — ver GET /api/inscricoes/lista-presenca/pdf. */
export function ListaPresencaPDF({
  eventoNome,
  periodoRotulo,
  dataRealizacao,
  dataRealizacaoFim,
  presentes,
  totalInscritos,
}: {
  eventoNome: string;
  periodoRotulo: string;
  dataRealizacao?: string;
  dataRealizacaoFim?: string;
  presentes: { nome: string; curso: string; horario: string }[];
  totalInscritos: number;
}) {
  return (
    <Document>
      <Page size="A4" style={estiloAta.page}>
        <View style={estiloAta.cabecalho}>
          <Image src={LOGO_PADRAO} style={estiloAta.logoCabecalho} />
          <Text style={estiloAta.textoCredenciamento}>
            Mantida pela União de Ensino Superior do Vale do Ivaí Ltda -
            UNESVI{"\n"}
            Credenciamento EaD - Portaria n° 874 de 28 de novembro de 2025
            {"\n"}
            Recredenciamento - Portaria n° 878 de 28 de novembro de 2025
          </Text>
        </View>

        <Text style={estiloAta.titulo}>Lista de Presença — {periodoRotulo}</Text>
        <Text style={estiloAta.evento}>Evento: {eventoNome.toUpperCase()}</Text>
        {dataRealizacao && (
          <Text style={estiloAta.evento}>
            {formatarPeriodoRealizacao(dataRealizacao, dataRealizacaoFim).replace(/^r/, "R")}
          </Text>
        )}
        <Text style={estiloAta.participantes}>
          {presentes.length} presente{presentes.length === 1 ? "" : "s"} de {totalInscritos} inscrito
          {totalInscritos === 1 ? "" : "s"}
        </Text>

        <View style={estiloAta.tabela}>
          {/* Mesmo esquema da Ata: cabeçalho repete em toda página (fixed) e
              linha nunca é cortada no meio (wrap={false}). */}
          <View style={estiloAta.linhaCabecalho} fixed>
            <Text style={[estiloAta.celulaRegistroCabecalho, { width: 36 }]}>Nº</Text>
            <Text style={estiloAta.celulaNomeCabecalho}>NOME</Text>
            <Text style={[estiloAta.celulaRegistroCabecalho, { width: 120 }]}>CURSO</Text>
            <Text style={[estiloAta.celulaRegistroCabecalho, { width: 80 }]}>CHECK-IN</Text>
          </View>
          {presentes.map((p, i) => (
            <View key={`${i}-${p.nome}`} style={estiloAta.linha} wrap={false}>
              <Text style={[estiloAta.celulaRegistro, { width: 36 }]}>{i + 1}</Text>
              <Text style={estiloAta.celulaNome}>{p.nome.toUpperCase()}</Text>
              <Text style={[estiloAta.celulaRegistro, { width: 120, fontSize: 9 }]}>{p.curso}</Text>
              <Text style={[estiloAta.celulaRegistro, { width: 80, fontSize: 9 }]}>{p.horario}</Text>
            </View>
          ))}
        </View>

        <Text fixed style={estiloAta.rodape}>
          Avenida Brasil, 45 - Fone (43) 3472-0201 - CEP 86870-000 - Ivaiporã
          /Paraná{"\n"}www.fatecivaipora.com.br
        </Text>
      </Page>
    </Document>
  );
}

/** Recibo de pagamento da Inscrição extra (2026-11-11, pedido explícito do
 * usuário — "no pagamento extra, quando eu inscrever alguém, consegue gerar
 * um recibo de pagamento pra podermos entregar ao aluno?"). Documento
 * simples, sem assinatura (confirmado com o usuário) — só comprova o
 * recebimento de quem pagou por fora do sistema (dinheiro em mãos). Mesmo
 * cabeçalho/rodapé da Ata/Lista de Presença, pra parecer da mesma família.
 * Ver POST /api/asaas/manual, que já grava `valor`/`pagoEm` usados aqui. */
export function ReciboPagamentoPDF({
  alunoNome,
  eventoNome,
  cpf,
  valor,
  dataPagamento,
}: {
  alunoNome: string;
  eventoNome: string;
  // Opcional (2026-11-11, ampliado) — só mostra a linha se existir; nem
  // todo cadastro antigo tem CPF salvo (ver usuarios/{uid}.cpf).
  cpf?: string;
  valor: number;
  dataPagamento: Date;
}) {
  const valorFormatado = valor.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
  const dataFormatada = dataPagamento.toLocaleDateString("pt-BR", {
    timeZone: "America/Sao_Paulo",
  });
  return (
    <Document>
      <Page size="A4" style={estiloAta.page}>
        <View style={estiloAta.cabecalho}>
          <Image src={LOGO_PADRAO} style={estiloAta.logoCabecalho} />
          <Text style={estiloAta.textoCredenciamento}>
            Mantida pela União de Ensino Superior do Vale do Ivaí Ltda -
            UNESVI{"\n"}
            Credenciamento EaD - Portaria n° 874 de 28 de novembro de 2025
            {"\n"}
            Recredenciamento - Portaria n° 878 de 28 de novembro de 2025
          </Text>
        </View>

        <Text style={[estiloAta.titulo, { fontFamily: "Helvetica-Bold" }]}>
          {eventoNome.toUpperCase()}
        </Text>

        <View style={{ marginTop: 16, gap: 4 }}>
          <Text style={estiloAta.corpo}>
            <Text style={estiloAta.negrito}>Inscrito: </Text>
            {alunoNome.toUpperCase()}
          </Text>
          {cpf && (
            <Text style={estiloAta.corpo}>
              <Text style={estiloAta.negrito}>CPF: </Text>
              {cpf}
            </Text>
          )}
          <Text style={estiloAta.corpo}>
            <Text style={estiloAta.negrito}>Valor: </Text>
            {valorFormatado}
          </Text>
        </View>

        <Text style={[estiloAta.corpo, { marginTop: 10, fontSize: 9, color: cores.muted }]}>
          Pago em {dataFormatada}.
        </Text>

        <Text fixed style={estiloAta.rodape}>
          Avenida Brasil, 45 - Fone (43) 3472-0201 - CEP 86870-000 - Ivaiporã
          /Paraná{"\n"}www.fatecivaipora.com.br
        </Text>
      </Page>
    </Document>
  );
}

/** Relatório de participantes por curso (2026-10-28, pedido explícito do
 * usuário — entregar aos coordenadores). Uma página (ou mais) por curso:
 * resumo, grupos (trabalhos enviados com os integrantes) e a lista de
 * alunos inscritos, com quem ainda está sem trabalho. Mesmo cabeçalho e
 * rodapé da Ata. Dados já montados por montarRelatorioCursos
 * (src/lib/relatorioCursos.ts) — a tela e o PDF usam a mesma regra. */
export function RelatorioCursosPDF({
  eventoNome,
  geradoEm,
  cursos,
}: {
  eventoNome: string;
  geradoEm: string;
  cursos: RelatorioCurso[];
}) {
  const cel = (largura: number | undefined, extra: Style = {}): Style => ({
    ...estiloAta.celulaNome,
    ...(largura ? { width: largura, flex: undefined } : {}),
    fontSize: 8.5,
    ...extra,
  });
  const cab = (largura: number | undefined): Style => ({
    ...estiloAta.celulaNomeCabecalho,
    ...(largura ? { width: largura, flex: undefined } : {}),
    fontSize: 8.5,
    textAlign: "left",
  });
  return (
    <Document>
      {cursos.map((r) => (
        <Page key={r.curso} size="A4" style={estiloAta.page}>
          <View style={estiloAta.cabecalho} fixed>
            <Image src={LOGO_PADRAO} style={estiloAta.logoCabecalho} />
            <Text style={estiloAta.textoCredenciamento}>
              Mantida pela União de Ensino Superior do Vale do Ivaí Ltda -
              UNESVI{"\n"}
              Credenciamento EaD - Portaria n° 874 de 28 de novembro de 2025
              {"\n"}
              Recredenciamento - Portaria n° 878 de 28 de novembro de 2025
            </Text>
          </View>

          <Text style={estiloAta.titulo}>Relatório de participantes — {r.curso}</Text>
          <Text style={estiloAta.evento}>Evento: {eventoNome.toUpperCase()}</Text>
          <Text style={[estiloAta.evento, { fontSize: 9, color: cores.muted, marginBottom: 8 }]}>
            Gerado em {geradoEm} — situação no momento da geração.
          </Text>
          <Text style={estiloAta.participantes}>
            {r.resumo.inscritos} inscrito{r.resumo.inscritos === 1 ? "" : "s"} · {r.resumo.pagos} com inscrição
            paga · {r.resumo.comTrabalho} com trabalho · {r.resumo.semTrabalho} sem trabalho ·{" "}
            {r.resumo.trabalhos} trabalho{r.resumo.trabalhos === 1 ? "" : "s"} enviado
            {r.resumo.trabalhos === 1 ? "" : "s"}
          </Text>

          <Text style={[estiloAta.participantes, { fontSize: 11, marginBottom: 6 }]}>
            Trabalhos enviados (grupos)
          </Text>
          {r.grupos.length === 0 ? (
            <Text style={[estiloAta.corpo, { fontSize: 9.5 }]}>Nenhum trabalho enviado com aluno deste curso.</Text>
          ) : (
            <View style={[estiloAta.tabela, { marginBottom: 16 }]}>
              <View style={estiloAta.linhaCabecalho} fixed>
                <Text style={cab(150)}>TRABALHO</Text>
                <Text style={cab(undefined)}>INTEGRANTES</Text>
                <Text style={cab(95)}>ORIENTAÇÃO</Text>
                <Text style={cab(70)}>SITUAÇÃO</Text>
              </View>
              {r.grupos.map((g) => (
                <View key={g.id} style={estiloAta.linha} wrap={false}>
                  <Text style={cel(150, { fontFamily: "Helvetica-Bold" })}>{g.titulo.toUpperCase()}</Text>
                  <Text style={cel(undefined)}>
                    {g.membros
                      .map(
                        (m) =>
                          `${m.nome}${m.principal ? " (principal)" : ""}${m.convitePendente ? " (convite pendente)" : ""}${
                            m.curso !== r.curso ? ` — ${m.curso}` : ""
                          }`,
                      )
                      .join("\n")}
                  </Text>
                  <Text style={cel(95)}>
                    {[g.orientador, ...g.coorientadores.map((c) => `${c} (coorient.)`)].filter(Boolean).join("\n") || "—"}
                  </Text>
                  <Text style={cel(70)}>{ROTULO_STATUS_TRABALHO[g.status] ?? g.status}</Text>
                </View>
              ))}
            </View>
          )}

          <Text style={[estiloAta.participantes, { fontSize: 11, marginBottom: 6 }]}>Alunos inscritos</Text>
          <View style={estiloAta.tabela}>
            <View style={estiloAta.linhaCabecalho} fixed>
              <Text style={cab(26)}>Nº</Text>
              <Text style={cab(undefined)}>ALUNO</Text>
              <Text style={cab(80)}>INSCRIÇÃO</Text>
              <Text style={cab(170)}>TRABALHO</Text>
            </View>
            {r.alunos.map((a, i) => (
              <View key={a.uid} style={estiloAta.linha} wrap={false}>
                <Text style={cel(26, { textAlign: "center" })}>{i + 1}</Text>
                <Text style={cel(undefined)}>
                  {a.nome.toUpperCase()}
                  {a.email ? `\n${a.email}` : ""}
                </Text>
                <Text style={cel(80)}>{ROTULO_INSCRICAO[a.inscricao] ?? a.inscricao}</Text>
                <Text style={cel(170, a.trabalhos.length ? {} : { color: "#b45309", fontFamily: "Helvetica-Bold" })}>
                  {a.trabalhos.length
                    ? a.trabalhos.map((t) => `${t.titulo.toUpperCase()} (${t.papel.toLowerCase()})`).join("\n")
                    : "NENHUM TRABALHO ENVIADO"}
                </Text>
              </View>
            ))}
          </View>

          <Text fixed style={estiloAta.rodape}>
            Avenida Brasil, 45 - Fone (43) 3472-0201 - CEP 86870-000 - Ivaiporã
            /Paraná{"\n"}www.fatecivaipora.com.br
          </Text>
        </Page>
      ))}
    </Document>
  );
}

/** Relatório por TURMA do Edubox (2026-10-28, pedido explícito do usuário —
 * "bater com o Edubox, turmas e alunos ativos"). Um curso por página (ou
 * mais): cada turma ativa com todos os alunos de matrícula ativa e a situação
 * de cada um no evento (não se inscreveu / inscrito sem trabalho / com
 * trabalho). Dados de montarRelatorioTurmas (src/lib/relatorioTurmas.ts). */
export function RelatorioTurmasPDF({
  eventoNome,
  geradoEm,
  semestres,
  cursos,
}: {
  eventoNome: string;
  geradoEm: string;
  semestres: string[];
  cursos: CursoTurmas[];
}) {
  const cel = (largura: number | undefined, extra: Style = {}): Style => ({
    ...estiloAta.celulaNome,
    ...(largura ? { width: largura, flex: undefined } : {}),
    fontSize: 8.5,
    ...extra,
  });
  const cab = (largura: number | undefined): Style => ({
    ...estiloAta.celulaNomeCabecalho,
    ...(largura ? { width: largura, flex: undefined } : {}),
    fontSize: 8.5,
    textAlign: "left",
  });
  const corSituacao = { nao_inscrito: "#be123c", inscrito_sem_trabalho: "#b45309", com_trabalho: "#047857" } as const;
  return (
    <Document>
      {cursos.map((c) => (
        <Page key={c.curso} size="A4" style={estiloAta.page}>
          <View style={estiloAta.cabecalho} fixed>
            <Image src={LOGO_PADRAO} style={estiloAta.logoCabecalho} />
            <Text style={estiloAta.textoCredenciamento}>
              Mantida pela União de Ensino Superior do Vale do Ivaí Ltda -
              UNESVI{"\n"}
              Credenciamento EaD - Portaria n° 874 de 28 de novembro de 2025
              {"\n"}
              Recredenciamento - Portaria n° 878 de 28 de novembro de 2025
            </Text>
          </View>

          <Text style={estiloAta.titulo}>Participação por turma — {c.curso}</Text>
          <Text style={estiloAta.evento}>Evento: {eventoNome.toUpperCase()}</Text>
          <Text style={[estiloAta.evento, { fontSize: 9, color: cores.muted, marginBottom: 8 }]}>
            Gerado em {geradoEm} — alunos com matrícula ativa no Edubox ({semestres.join(", ")}).
          </Text>
          <Text style={estiloAta.participantes}>
            {c.resumo.ativos} aluno{c.resumo.ativos === 1 ? "" : "s"} ativo{c.resumo.ativos === 1 ? "" : "s"} ·{" "}
            {c.resumo.inscritos} inscrito{c.resumo.inscritos === 1 ? "" : "s"} · {c.resumo.comTrabalho} com trabalho ·{" "}
            {c.resumo.naoInscritos} não se inscreve{c.resumo.naoInscritos === 1 ? "u" : "ram"}
          </Text>

          {c.turmas.map((t) => (
            <View key={t.turma} style={{ marginBottom: 14 }}>
              <Text style={[estiloAta.participantes, { fontSize: 10.5, marginBottom: 5 }]} minPresenceAhead={60}>
                {t.nome}
                {t.periodo ? ` — ${t.periodo}º período` : ""} · {t.resumo.ativos} ativos · {t.resumo.inscritos} inscritos ·{" "}
                {t.resumo.comTrabalho} com trabalho
              </Text>
              <View style={estiloAta.tabela}>
                <View style={estiloAta.linhaCabecalho}>
                  <Text style={cab(26)}>Nº</Text>
                  <Text style={cab(undefined)}>ALUNO</Text>
                  <Text style={cab(118)}>SITUAÇÃO</Text>
                  <Text style={cab(150)}>TRABALHO</Text>
                </View>
                {t.alunos.map((a, i) => (
                  <View key={a.ra} style={estiloAta.linha} wrap={false}>
                    <Text style={cel(26, { textAlign: "center" })}>{i + 1}</Text>
                    <Text style={cel(undefined)}>
                      {a.nome.toUpperCase()}
                      {`\nRA ${a.ra}`}
                    </Text>
                    <Text style={cel(118, { color: corSituacao[a.situacao], fontFamily: "Helvetica-Bold" })}>
                      {ROTULO_SITUACAO[a.situacao]}
                    </Text>
                    <Text style={cel(150)}>
                      {a.trabalhos.length
                        ? a.trabalhos.map((tr) => `${tr.titulo.toUpperCase()} (${tr.papel.toLowerCase()})`).join("\n")
                        : "—"}
                    </Text>
                  </View>
                ))}
              </View>
            </View>
          ))}

          <Text fixed style={estiloAta.rodape}>
            Avenida Brasil, 45 - Fone (43) 3472-0201 - CEP 86870-000 - Ivaiporã
            /Paraná{"\n"}www.fatecivaipora.com.br
          </Text>
        </Page>
      ))}
    </Document>
  );
}

const estiloPodio = StyleSheet.create({
  page: {
    fontFamily: "Helvetica",
    paddingTop: 50,
    paddingHorizontal: 55,
    paddingBottom: 60,
  },
  cabecalho: estiloAta.cabecalho,
  logoCabecalho: estiloAta.logoCabecalho,
  textoCredenciamento: estiloAta.textoCredenciamento,
  titulo: {
    fontSize: 20,
    fontFamily: "Helvetica-Bold",
    color: cores.navy900,
    marginBottom: 2,
  },
  evento: {
    fontSize: 13,
    color: cores.muted,
    marginBottom: 20,
  },
  area: {
    marginBottom: 20,
  },
  areaNome: {
    fontSize: 14,
    fontFamily: "Helvetica-Bold",
    color: cores.navy900,
    backgroundColor: "#f0f5f8",
    paddingVertical: 6,
    paddingHorizontal: 10,
    marginBottom: 8,
  },
  linha: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    paddingVertical: 4,
    paddingHorizontal: 10,
  },
  posicao: {
    width: 70,
    fontSize: 13,
    fontFamily: "Helvetica-Bold",
  },
  posicao1: { color: "#8a6d00" },
  posicao2: { color: "#5b6b78" },
  posicao3: { color: "#974d1a" },
  colocadoTexto: { flex: 1 },
  colocadoTitulo: {
    fontSize: 13,
    fontFamily: "Helvetica-Bold",
    color: cores.ink,
    lineHeight: 1.3,
  },
  colocadoAutores: {
    fontSize: 10,
    color: cores.muted,
    marginTop: 1,
  },
  colocadoOrientador: {
    fontSize: 10,
    fontFamily: "Helvetica-Oblique",
    color: cores.muted,
    marginTop: 1,
  },
});

const RUBRICA_POSICAO: Record<number, string> = { 1: "1º LUGAR", 2: "2º LUGAR", 3: "3º LUGAR" };
const ESTILO_POSICAO: Record<number, Style> = {
  1: estiloPodio.posicao1,
  2: estiloPodio.posicao2,
  3: estiloPodio.posicao3,
};

/** Pódio por área temática, pra chamar no palco (2026-11-11, pedido
 * explícito do usuário — "no final do evento podermos imprimir e levar
 * lá na frente no palco e chamar os premiados de cada área"). 1º/2º/3º
 * de cada área, nome bem grande (lido em voz alta), nada de nota/status/
 * resumo — só o essencial pra anunciar. Dados já vêm prontos de
 * montarPodioPorArea (ver GET /api/trabalhos/podio), que reaproveita
 * analisarEmpatesPorArea — a MESMA regra de posição de sempre, nunca
 * recalculada diferente aqui. */
export function PodioPorAreaPDF({
  eventoNome,
  areas,
}: {
  eventoNome: string;
  areas: {
    areaTematica: string;
    colocados: { posicao: number; titulo: string; autores: string; orientacao?: string }[];
  }[];
}) {
  return (
    <Document>
      <Page size="A4" style={estiloPodio.page}>
        <View style={estiloPodio.cabecalho}>
          <Image src={LOGO_PADRAO} style={estiloPodio.logoCabecalho} />
          <Text style={estiloPodio.textoCredenciamento}>
            Mantida pela União de Ensino Superior do Vale do Ivaí Ltda -
            UNESVI{"\n"}
            Credenciamento EaD - Portaria n° 874 de 28 de novembro de 2025
            {"\n"}
            Recredenciamento - Portaria n° 878 de 28 de novembro de 2025
          </Text>
        </View>

        <Text style={estiloPodio.titulo}>Pódio por Área Temática</Text>
        <Text style={estiloPodio.evento}>{eventoNome}</Text>

        {areas.map((area) => (
          <View key={area.areaTematica} style={estiloPodio.area} wrap={false}>
            <Text style={estiloPodio.areaNome}>{area.areaTematica.toLocaleUpperCase("pt-BR")}</Text>
            {area.colocados.map((c) => (
              <View key={c.posicao} style={estiloPodio.linha}>
                <Text style={[estiloPodio.posicao, ESTILO_POSICAO[c.posicao] ?? {}]}>
                  {RUBRICA_POSICAO[c.posicao] ?? `${c.posicao}º LUGAR`}
                </Text>
                <View style={estiloPodio.colocadoTexto}>
                  <Text style={estiloPodio.colocadoTitulo}>{c.titulo.toLocaleUpperCase("pt-BR")}</Text>
                  <Text style={estiloPodio.colocadoAutores}>Autor(es): {c.autores}</Text>
                  {!!c.orientacao && (
                    <Text style={estiloPodio.colocadoOrientador}>Orientador(a): {c.orientacao}</Text>
                  )}
                </View>
              </View>
            ))}
          </View>
        ))}

        <Text
          fixed
          style={{
            position: "absolute",
            bottom: 24,
            left: 0,
            right: 0,
            textAlign: "center",
            fontSize: 8,
            fontFamily: "Helvetica-Bold",
            color: cores.navy800,
          }}
        >
          Avenida Brasil, 45 - Fone (43) 3472-0201 - CEP 86870-000 - Ivaiporã
          /Paraná{"\n"}www.fatecivaipora.com.br
        </Text>
      </Page>
    </Document>
  );
}
