import fs from "node:fs";
import path from "node:path";
import { Document, Page, Text, View, Image, StyleSheet } from "@react-pdf/renderer";

// Mesmo truque do resto dos PDFs do sistema (ver certificadosPdf.tsx) —
// react-pdf tenta usar fetch() mesmo pra caminho local e falha em file://
// no Windows/Node, por isso o buffer já lido na mão.
const LOGO_FATEC = {
  data: fs.readFileSync(path.join(process.cwd(), "public", "certificados", "logo-fatec-ivp.png")),
  format: "png" as const,
};

const cores = {
  navy900: "#0a2c47",
  navy800: "#0e3a5e",
  ink: "#142433",
  muted: "#5b6b78",
  linhaClara: "#e3e9ee",
  faixaClara: "#f4f7f9",
};

const estilos = StyleSheet.create({
  page: {
    fontFamily: "Helvetica",
    paddingTop: 70,
    paddingHorizontal: 40,
    paddingBottom: 46,
    backgroundColor: "#ffffff",
  },
  cabecalho: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderBottomWidth: 2,
    borderBottomColor: cores.navy800,
    paddingTop: 16,
    paddingBottom: 10,
    paddingHorizontal: 40,
  },
  logo: { height: 38 },
  headerCentro: { alignItems: "center", flex: 1 },
  headerTitulo: {
    fontSize: 12,
    fontFamily: "Helvetica-Bold",
    color: cores.navy900,
    letterSpacing: 1,
  },
  tituloEvento: {
    fontSize: 18,
    fontFamily: "Helvetica-Bold",
    color: cores.navy900,
    textAlign: "center",
    marginBottom: 20,
  },
  curso: {
    fontSize: 13,
    fontFamily: "Helvetica-Bold",
    color: cores.navy800,
    marginTop: 14,
    marginBottom: 6,
  },
  linha: {
    flexDirection: "row",
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderBottomWidth: 1,
    borderBottomColor: cores.linhaClara,
  },
  linhaZebra: { backgroundColor: cores.faixaClara },
  colNumero: { width: 28, fontSize: 10, fontFamily: "Helvetica-Bold", color: cores.muted },
  colNome: { flex: 1, fontSize: 11, color: cores.ink },
  colNota: { width: 70, fontSize: 11, fontFamily: "Helvetica-Bold", color: cores.ink, textAlign: "right" },
  rodape: {
    position: "absolute",
    bottom: 18,
    left: 0,
    right: 0,
    flexDirection: "row",
    justifyContent: "space-between",
    paddingHorizontal: 40,
    fontSize: 7.5,
    color: cores.muted,
  },
});

/** Relatório de notas finais de TCC, dividido por curso (2026-12-09, pedido
 * explícito do usuário — "um relatório com o nome de cada aluno e a média
 * final, dividido em enfermagem e biomedicina"). Nome do curso em destaque,
 * depois a lista numerada de aluno + média, nessa ordem — cada grupo é um
 * array já pronto (ordenado e filtrado) vindo da rota, essa função só
 * desenha. */
export function RelatorioNotasTccPDF({
  eventoNome,
  geradoEm,
  grupos,
}: {
  eventoNome: string;
  geradoEm: string;
  grupos: { curso: string; alunos: { nome: string; notaFinal: number }[] }[];
}) {
  return (
    <Document>
      <Page size="A4" style={estilos.page} wrap>
        <View style={estilos.cabecalho} fixed>
          <Image src={LOGO_FATEC} style={estilos.logo} />
          <View style={estilos.headerCentro}>
            <Text style={estilos.headerTitulo}>RELATÓRIO DE NOTAS FINAIS</Text>
          </View>
        </View>

        <Text style={estilos.tituloEvento}>{eventoNome}</Text>

        {grupos.length === 0 ? (
          <Text style={{ fontSize: 11, color: cores.muted, textAlign: "center" }}>
            Nenhum aluno com resultado lançado ainda.
          </Text>
        ) : (
          grupos.map((grupo) => (
            // SEM wrap={false} aqui (2026-12-09, corrigindo um erro nosso) —
            // com uma lista de alunos mais longa que o espaço restante da
            // página, isso forçava o bloco inteiro a não quebrar e o
            // react-pdf desenhava tudo encavalado, um nome em cima do outro.
            // Sem essa trava o grupo flui normalmente pra página seguinte.
            <View key={grupo.curso}>
              <Text style={estilos.curso}>{grupo.curso}</Text>
              {grupo.alunos.map((aluno, i) => (
                <View
                  key={`${grupo.curso}-${i}-${aluno.nome}`}
                  style={i % 2 === 1 ? [estilos.linha, estilos.linhaZebra] : estilos.linha}
                >
                  <Text style={estilos.colNumero}>{i + 1}.</Text>
                  <Text style={estilos.colNome}>{aluno.nome}</Text>
                  <Text style={estilos.colNota}>{aluno.notaFinal.toFixed(1)}</Text>
                </View>
              ))}
            </View>
          ))
        )}

        <View style={estilos.rodape} fixed>
          <Text>Gerado em {geradoEm} · SIGMA — Fatec Ivaiporã</Text>
          <Text render={({ pageNumber, totalPages }) => `Página ${pageNumber} de ${totalPages}`} />
        </View>
      </Page>
    </Document>
  );
}
