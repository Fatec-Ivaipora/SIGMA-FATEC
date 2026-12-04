/** Quem age como staff (admin/organização) de um evento específico, nas
 * rotas /api/* — centraliza o que antes era repetido igual em cada rota
 * (`chamador?.papel === "admin" || (chamador?.papel === "organizacao" &&
 * eventosPermitidos.includes(eventoId))`). Inclui a elevação temporária de
 * organizador ativo (2026-12-04, ver eventosOrganizadosAtivos em
 * src/lib/auth.tsx) — pessoa com outro papel (ex. "professor") cadastrada
 * como organização desse evento específico conta igual uma conta
 * "organizacao" de verdade, sem precisar mudar o papel da conta. */
export type ChamadorStaff =
  | { papel?: string; eventosPermitidos?: string[]; eventosOrganizadosAtivos?: string[] }
  | undefined;

export function ehStaffDoEvento(chamador: ChamadorStaff, eventoId: string): boolean {
  if (!chamador) return false;
  if (chamador.papel === "admin") return true;
  if (chamador.papel === "organizacao" && (chamador.eventosPermitidos ?? []).includes(eventoId)) {
    return true;
  }
  return (chamador.eventosOrganizadosAtivos ?? []).includes(eventoId);
}
