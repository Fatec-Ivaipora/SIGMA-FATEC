"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { onAuthStateChanged, signOut, type User } from "firebase/auth";
import { doc, onSnapshot } from "firebase/firestore";
import { auth, db } from "@/lib/firebase";

export type Papel =
  | "aluno"
  | "avaliador"
  | "organizacao"
  | "admin"
  | "orientador"
  | "moderador"
  // Cargo neutro (2026-11-27, pedido explícito do usuário — "cadastrar a
  // pessoa somente e aí ele cai em um cargo simples professor, esse cargo
  // não remete a nada, ele só está no sistema, neutro"): existe só pra
  // cadastrar alguém sem ainda vincular a nenhum evento/cargo de avaliação
  // — nunca concede nenhuma capacidade sozinho. A capacidade de verdade
  // continua vindo só de papeisAvaliacao (ver temPapel abaixo, que já lida
  // com isso igual lida com qualquer outro papel primário que não seja um
  // dos combináveis).
  | "professor";

// Só esses três se combinam entre si num mesmo usuário (2026-08-26) — ex.:
// avaliador+orientador, ou orientador+moderador. aluno/organizacao/admin
// continuam sendo um papel só, sem se misturar com os demais.
export const PAPEIS_AVALIACAO = ["avaliador", "orientador", "moderador"] as const;
export type PapelAvaliacao = (typeof PAPEIS_AVALIACAO)[number];

export type AtribuicaoEvento = {
  eventoId: string;
  // Um avaliador pode cobrir mais de uma área temática no mesmo evento
  // (2026-08-25) — usado também pra dividir o envio em lote entre os
  // avaliadores de uma área (ver src/app/trabalhos/page.tsx).
  areasTematicas?: string[];
};

export type PerfilUsuario = {
  nome: string;
  email: string;
  papel: Papel;
  atribuicoesEventos?: AtribuicaoEvento[];
  // Lista simples de eventoIds, espelhando atribuicoesEventos — existe só
  // porque as Firestore Security Rules não têm .map()/.filter() para extrair
  // eventoId de dentro de atribuicoesEventos. Manter em sincronia sempre que
  // atribuicoesEventos for editado (ver firestore.rules).
  eventosPermitidos?: string[];
  // Eventos em que a pessoa está cadastrada como organizadora (ver
  // src/lib/data/organizadores.ts) E o evento ainda não foi encerrado
  // (2026-12-04, pedido explícito do usuário: "o cargo organização ser
  // igual qualquer outro... a partir do momento que cadastro ele como
  // organização do evento o menu dele muda para organização... quando o
  // evento é encerrado eles volta somente a cargo de professor"). Dá, só
  // nesses eventos, o mesmo acesso de quem tem papel "organizacao" de
  // verdade — sem mudar o papel real da conta (ver souOrganizadorAtivo
  // abaixo, useRequireAuth e firestore.rules). Mantido em sincronia pelo
  // app (adicionarOrganizador/removerOrganizador e alternarEncerrado em
  // eventos/page.tsx) toda vez que a pessoa entra/sai da comissão ou o
  // evento encerra/reabre — mesmo espírito de eventosPermitidos acima.
  eventosOrganizadosAtivos?: string[];
  // Cargo duplo explícito (2026-12-04, pedido explícito do usuário — "não me
  // deu a opção de colocar a minha conta como professor"): dá acesso à aba
  // /professor pra uma conta admin/organizacao mesmo com papeisAvaliacao
  // vazio (sem precisar já ter evento/avaliação nenhuma atribuída) — ver
  // temCargoDuplo abaixo, que combina isso com papeisAvaliacao.
  acessoProfessor?: boolean;
  // Só relevante para papel "aluno". true (ou ausente, para contas antigas)
  // = aluno matriculado na Fatec, com RA validado, sem restrição de evento.
  // false = participante externo, só pode submeter em eventos com
  // aceitaExternos == true (ver firestore.rules e Evento.aceitaExternos).
  vinculoFatec?: boolean;
  ra?: string;
  curso?: string;
  // Coletado no cadastro desde 2026-09-03 (antes só existia pra quem pagou
  // inscrição via Asaas, que grava aqui também — ver /api/asaas/cobranca).
  // Precisa ser um CPF de verdade: é exigido pelo lançamento no Edubox
  // (MEC), que valida por dígito verificador e imprime no certificado.
  cpf?: string;
  // Idem — exigido pelo Edubox (trigger deles rejeita insert sem data de
  // nascimento válida). Formato ISO "AAAA-MM-DD". Contas criadas antes de
  // 2026-09-03 não têm isso preenchido; pedir pra completar em Configurações
  // antes de tentar lançar a pessoa no Edubox.
  dataNascimento?: string;
  // Conjunto completo de capacidades "de avaliação" da pessoa (2026-08-26)
  // — inclui o próprio `papel` primário quando ele já é um dos três de
  // PAPEIS_AVALIACAO. Ausente = conta antiga, equivale a [papel] se `papel`
  // for um desses três, senão []. Ver temPapel() abaixo — é ele que sabe ler
  // isso, nunca comparar papeisAvaliacao direto.
  papeisAvaliacao?: PapelAvaliacao[];
  // true só em contas criadas pelo admin (senha gerada na hora, nunca
  // escolhida pela pessoa) — força a troca no primeiro login, ver
  // SenhaTemporariaGate. Ausente/false = login normal.
  senhaTemporaria?: boolean;
};

// Mora em src/lib/rotaPorPapel.ts, não aqui (2026-10-07, achado real) —
// esse arquivo tem "use client" (por causa do useAuth() abaixo), e um
// valor exportado daqui vira uma referência opaca quando importado por uma
// rota de servidor (ROTA_POR_PAPEL[papel] virava undefined em silêncio nas
// rotas /api/*). Reexportado aqui só pra manter todo import client-side
// existente (`from "@/lib/auth"`) funcionando sem precisar trocar — rota de
// servidor deve importar direto de "@/lib/rotaPorPapel", nunca daqui.
export { ROTA_POR_PAPEL } from "@/lib/rotaPorPapel";

/** Único jeito correto de checar se alguém "tem" um papel — cobre tanto o
 * papel primário quanto os extras de papeisAvaliacao (avaliador/orientador/
 * moderador). Pra aluno/organizacao/admin é só a comparação direta mesmo. */
export function temPapel(perfil: PerfilUsuario | null | undefined, papel: Papel): boolean {
  if (!perfil) return false;
  if (perfil.papel === papel) return true;
  if (!PAPEIS_AVALIACAO.includes(papel as PapelAvaliacao)) return false;
  return !!perfil.papeisAvaliacao?.includes(papel as PapelAvaliacao);
}

/** Elevação temporária de acesso (2026-12-04) — true se a pessoa está
 * cadastrada como organizadora ativa de algum evento (ou, com `eventoId`,
 * daquele evento específico). Some sozinho quando o evento encerra ou ela é
 * removida da comissão, ver comentário de eventosOrganizadosAtivos acima.
 * Usado ao lado de temPapel(perfil, "organizacao") — nunca no lugar dele,
 * porque uma conta "organizacao" de verdade não depende de nenhum evento em
 * particular pra ter acesso ao menu admin. */
export function souOrganizadorAtivo(
  perfil: PerfilUsuario | null | undefined,
  eventoId?: string,
): boolean {
  const ativos = perfil?.eventosOrganizadosAtivos ?? [];
  return eventoId ? ativos.includes(eventoId) : ativos.length > 0;
}

/** Conta com 2 cargos (2026-12-04, pedido explícito do usuário — caso da
 * Mariana Sismeiro, que precisou de 2 contas: uma admin, outra avaliadora/
 * orientadora, porque não dava pra acumular isso numa conta só). Uma conta
 * "admin"/"organizacao" que também tem capacidade de avaliação atribuída
 * (papeisAvaliacao, ver PAPEIS_AVALIACAO acima — avaliador/orientador/
 * moderador "moram dentro" do cargo Professor) ganha uma segunda aba de
 * acesso, a de Professor (/professor), sem precisar de uma segunda conta.
 * É só navegação/menu (ver AlternadorCargo) — o acesso de verdade já existe
 * nos dois sentidos antes disso: temPapel já lê papeisAvaliacao não importa
 * qual seja o papel primário. */
export function temCargoDuplo(perfil: PerfilUsuario | null | undefined): boolean {
  return (
    (perfil?.papel === "admin" || perfil?.papel === "organizacao") &&
    ((perfil?.papeisAvaliacao?.length ?? 0) > 0 || !!perfil?.acessoProfessor)
  );
}

type AuthState = {
  user: User | null;
  perfil: PerfilUsuario | null;
  carregando: boolean;
};

const AuthContext = createContext<AuthState>({
  user: null,
  perfil: null,
  carregando: true,
});

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authPronto, setAuthPronto] = useState(false);
  // undefined = ainda não veio resposta do Firestore para este usuário
  const [perfil, setPerfil] = useState<PerfilUsuario | null | undefined>(
    undefined,
  );

  useEffect(() => {
    return onAuthStateChanged(auth, (u) => {
      setUser(u);
      setAuthPronto(true);
      if (!u) setPerfil(null);
    });
  }, []);

  useEffect(() => {
    if (!user) return;
    return onSnapshot(doc(db, "usuarios", user.uid), (snap) => {
      setPerfil(snap.exists() ? (snap.data() as PerfilUsuario) : null);
    });
  }, [user]);

  const carregando = !authPronto || (!!user && perfil === undefined);

  return (
    <AuthContext.Provider value={{ user, perfil: perfil ?? null, carregando }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}

export function sair() {
  return signOut(auth);
}
