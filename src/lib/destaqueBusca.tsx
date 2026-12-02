import type { ReactNode } from "react";

/** Compara ignorando acento e caixa (2026-12-02, pedido explícito do
 * usuário — buscas por orientador/avaliador "não achava" porque o termo
 * digitado vinha sem acento e o nome guardado tinha acento). NFD decompõe
 * cada letra acentuada em base+acento; removendo só o acento sobra o MESMO
 * nº de caracteres do texto original, então dá pra usar o índice achado
 * aqui direto no texto original sem perder a posição (ver
 * TextoComDestaque abaixo). */
export function normalizarBusca(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

/** Grifa em laranja o trecho que bate com o termo buscado (2026-12-02,
 * pedido explícito do usuário — "poderia grifar em laranja o nome que eu
 * estou escrevendo"). Usado nas telas de Ensalamento e Trabalhos (TCC),
 * onde a busca já filtra por título/aluno/orientador/avaliador. */
export function TextoComDestaque({
  texto,
  termo,
}: {
  texto: string;
  termo: string;
}): ReactNode {
  const termoNormalizado = normalizarBusca(termo.trim());
  if (!termoNormalizado) return texto;
  const indice = normalizarBusca(texto).indexOf(termoNormalizado);
  if (indice === -1) return texto;
  return (
    <>
      {texto.slice(0, indice)}
      <span className="font-semibold text-fatec-orange-600">
        {texto.slice(indice, indice + termoNormalizado.length)}
      </span>
      {texto.slice(indice + termoNormalizado.length)}
    </>
  );
}
