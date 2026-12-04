"use client";

import { useMemo, useState } from "react";
import { Briefcase, Check, X } from "lucide-react";
import { Modal } from "@/components/Modal";
import { useUsuarios } from "@/lib/data/usuarios";
import {
  useOrganizadoresDoEvento,
  adicionarOrganizador,
  removerOrganizador,
  alternarLiberacaoOrganizador,
} from "@/lib/data/organizadores";

/** Gestão de quem faz parte da organização/comissão de um evento (2026-12-04,
 * pedido explícito do usuário — "na mac não tem o certificado/declaração da
 * organização do evento"). Diferente de Monitores (sempre aluno inscrito no
 * evento), quem organiza costuma já ter conta admin/organização/professor no
 * sistema — por isso busca em TODOS os usuários cadastrados, não só quem se
 * inscreveu no evento. */
export function OrganizadoresEventoModal({
  open,
  eventoId,
  eventoNome,
  onClose,
}: {
  open: boolean;
  eventoId: string;
  eventoNome: string;
  onClose: () => void;
}) {
  const { organizadores } = useOrganizadoresDoEvento(eventoId);
  const { usuarios } = useUsuarios();
  const [busca, setBusca] = useState("");
  const [adicionando, setAdicionando] = useState<string | null>(null);
  const [alternando, setAlternando] = useState<string | null>(null);

  const sugestoes = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    if (!termo) return [];
    const jaOrganizadores = new Set(organizadores.map((o) => o.uid));
    return usuarios
      .filter(
        (u) =>
          !jaOrganizadores.has(u.uid) &&
          (u.nome.toLowerCase().includes(termo) || u.email.toLowerCase().includes(termo)),
      )
      .slice(0, 5);
  }, [usuarios, busca, organizadores]);

  async function adicionar(pessoa: { uid: string; nome: string; email: string }) {
    setAdicionando(pessoa.uid);
    try {
      await adicionarOrganizador(eventoId, pessoa);
      setBusca("");
    } finally {
      setAdicionando(null);
    }
  }

  // Liberação manual, por pessoa (2026-12-04) — diferente de monitor (que só
  // libera junto do botão "Emitir certificados" da tela de Trabalhos),
  // organização existe em qualquer tipo de evento (inclusive "simples", que
  // nem passa por aquela tela), então precisa de um jeito próprio de liberar
  // que não dependa do tipo do evento.
  async function alternarLiberacao(uid: string, liberadoAtual: boolean) {
    setAlternando(uid);
    try {
      await alternarLiberacaoOrganizador(eventoId, uid, !liberadoAtual);
    } finally {
      setAlternando(null);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={`Organização — ${eventoNome}`}>
      <div className="flex flex-col gap-5">
        <p className="text-sm text-fatec-muted">
          Quem faz parte da comissão organizadora desse evento — não precisa
          submeter trabalho nem se inscrever, só já ter conta no sistema.
          Clique em &quot;Liberar&quot; pra pessoa poder baixar a própria
          declaração de organização.
        </p>

        <div className="relative">
          <input
            type="text"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Buscar pessoa por nome ou e-mail"
            className="w-full rounded-xl border border-fatec-line bg-white px-4 py-2.5 text-sm text-fatec-ink placeholder:text-fatec-muted/70 outline-none transition-colors focus:border-fatec-sky-600"
          />
          {sugestoes.length > 0 && (
            <div className="absolute inset-x-0 top-full z-10 mt-1 overflow-hidden rounded-xl border border-fatec-line bg-white shadow-lg">
              {sugestoes.map((u) => (
                <button
                  key={u.uid}
                  type="button"
                  disabled={adicionando === u.uid}
                  onClick={() => adicionar(u)}
                  className="flex w-full flex-col px-4 py-2.5 text-left transition-colors hover:bg-fatec-navy-50 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <span className="text-sm font-medium text-fatec-navy-900">{u.nome}</span>
                  <span className="text-xs text-fatec-muted">{u.email}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-col gap-2">
          <p className="text-sm font-semibold text-fatec-navy-900">
            Organização ({organizadores.length})
          </p>
          {organizadores.length === 0 ? (
            <p className="rounded-xl border border-dashed border-fatec-line px-4 py-6 text-center text-sm text-fatec-muted">
              Ninguém marcado como organização ainda.
            </p>
          ) : (
            <div className="flex flex-col divide-y divide-fatec-line overflow-hidden rounded-xl border border-fatec-line">
              {organizadores.map((o) => (
                <div key={o.uid} className="flex items-center gap-3 px-4 py-3">
                  <span className="flex h-8 w-8 flex-none items-center justify-center rounded-full bg-fatec-navy-800 text-white">
                    <Briefcase className="h-4 w-4" strokeWidth={1.75} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-fatec-navy-900">{o.nome}</p>
                    <p className="truncate text-xs text-fatec-muted">{o.email}</p>
                  </div>
                  <button
                    type="button"
                    disabled={alternando === o.uid}
                    onClick={() => alternarLiberacao(o.uid, !!o.certificadoLiberado)}
                    className={`flex flex-none items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                      o.certificadoLiberado
                        ? "bg-emerald-100 text-emerald-700 hover:bg-emerald-200"
                        : "bg-fatec-navy-50 text-fatec-muted hover:bg-fatec-navy-100"
                    }`}
                  >
                    {o.certificadoLiberado && <Check className="h-3 w-3" strokeWidth={2.5} />}
                    {o.certificadoLiberado ? "Liberado" : "Liberar"}
                  </button>
                  <button
                    type="button"
                    aria-label={`Remover ${o.nome}`}
                    onClick={() => removerOrganizador(eventoId, o.uid)}
                    className="flex h-7 w-7 flex-none items-center justify-center rounded-lg text-fatec-muted transition-colors hover:bg-rose-50 hover:text-rose-600"
                  >
                    <X className="h-4 w-4" strokeWidth={2} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
