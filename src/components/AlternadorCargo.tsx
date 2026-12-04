"use client";

import Link from "next/link";

type AlternadorCargoProps = {
  labelPrimario: string;
  hrefPrimario: string;
  hrefSecundario: string;
  ativo: "primario" | "secundario";
};

/** Toggle entre os 2 cargos de uma conta "cargo duplo" (2026-12-04, pedido
 * explícito do usuário — ver temCargoDuplo em src/lib/auth.tsx). Sempre
 * Admin/Professor ou Organização/Professor, nunca mais que 2 lados — largura
 * fixa (w-32) nos dois botões pra o highlight deslizar com um translate-x
 * exato, sem precisar calcular porcentagem de container. */
export function AlternadorCargo({
  labelPrimario,
  hrefPrimario,
  hrefSecundario,
  ativo,
}: AlternadorCargoProps) {
  return (
    <div className="relative mb-3 inline-flex self-start gap-1 rounded-full border border-fatec-line bg-fatec-navy-50 p-1 text-sm font-semibold">
      <span
        className={`absolute inset-y-1 left-1 w-32 rounded-full bg-white shadow-sm transition-transform duration-300 ease-out ${
          ativo === "secundario" ? "translate-x-[8.25rem]" : "translate-x-0"
        }`}
        aria-hidden
      />
      <Link
        href={hrefPrimario}
        className={`relative z-10 w-32 rounded-full py-1.5 text-center transition-colors ${
          ativo === "primario"
            ? "text-fatec-navy-900"
            : "text-fatec-muted hover:text-fatec-navy-700"
        }`}
      >
        {labelPrimario}
      </Link>
      <Link
        href={hrefSecundario}
        className={`relative z-10 w-32 rounded-full py-1.5 text-center transition-colors ${
          ativo === "secundario"
            ? "text-fatec-navy-900"
            : "text-fatec-muted hover:text-fatec-navy-700"
        }`}
      >
        Professor
      </Link>
    </div>
  );
}
