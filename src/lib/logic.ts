export type Board = "portaria" | "fm";
export type Category = "azul" | "vermelha";
export type KeyStatus = "available" | "out";

export const BOARD_LABELS: Record<Board, string> = {
  portaria: "Portaria",
  fm: "Time de FM",
};

export function parseBoard(value: string | null | undefined): Board {
  return value === "fm" ? "fm" : "portaria";
}

/** Azul retira direto; vermelha nunca sai sem aprovação do gerenciador. */
export function canCheckoutDirectly(category: Category): boolean {
  return category === "azul";
}

export function validatePersonName(raw: string): string | null {
  const name = raw.trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 80) return null;
  return name;
}

export function validateKeyNumber(raw: string): number | null {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 9999) return null;
  return n;
}

export function nextFreeNumber(used: number[]): number {
  const set = new Set(used);
  let n = 1;
  while (set.has(n)) n += 1;
  return n;
}

const dateTimeFmt = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

const clockFmt = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  weekday: "short",
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return dateTimeFmt.format(d).replace(",", " às");
}

export function formatClock(now: Date): string {
  return clockFmt.format(now);
}
