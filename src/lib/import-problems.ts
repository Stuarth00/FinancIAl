/**
 * Plain-language explanations of why the database held a file for review (import_statement's
 * problems). Unknown messages are shown as they are.
 */
type Lang = 'es' | 'en';

const RULES: { re: RegExp; es: (m: RegExpMatchArray) => string; en: (m: RegExpMatchArray) => string }[] = [
  {
    re: /^Gap: the ledger runs through (\S+), this file starts (\S+)/,
    es: (m) => `Hay un hueco: tus datos de esta cuenta llegan al ${m[1]} y este archivo empieza el ${m[2]}. Importa primero el periodo que falta.`,
    en: (m) => `There is a gap: this account's data runs through ${m[1]} and this file starts ${m[2]}. Import the missing period first.`,
  },
  {
    re: /^Gap: this file ends (\S+), the ledger starts (\S+)/,
    es: (m) => `Este archivo termina el ${m[1]}, pero tus datos empiezan el ${m[2]}: falta el periodo entre ambos.`,
    en: (m) => `This file ends ${m[1]}, but your data starts ${m[2]}: the period in between is missing.`,
  },
  {
    re: /^(\d+) rows are dated outside the statement period/,
    es: (m) => `${m[1]} filas tienen fechas fuera del periodo del archivo.`,
    en: (m) => `${m[1]} rows are dated outside the file's period.`,
  },
  {
    re: /^Rows do not reconcile: opening (\S+) \+ rows (\S+) = (\S+), closing is (\S+)/,
    es: (m) => `Las filas no cuadran: saldo inicial ${m[1]} + movimientos ${m[2]} = ${m[3]}, pero el saldo final es ${m[4]}.`,
    en: (m) => `The rows do not reconcile: opening ${m[1]} + movements ${m[2]} = ${m[3]}, but the closing balance is ${m[4]}.`,
  },
  {
    re: /^Running balance breaks on (\d+) rows/,
    es: (m) => `El saldo corrido no cuadra en ${m[1]} filas.`,
    en: (m) => `The running balance breaks on ${m[1]} rows.`,
  },
  {
    re: /^This file opens at (\S+) but the ledger holds (\S+) on (\S+)/,
    es: (m) => `El archivo empieza con ${m[1]}, pero tu libro tiene ${m[2]} al ${m[3]}.`,
    en: (m) => `The file opens at ${m[1]}, but your ledger holds ${m[2]} on ${m[3]}.`,
  },
  {
    re: /^This file closes at (\S+) but the ledger starts (\S+) at (\S+)/,
    es: (m) => `El archivo cierra en ${m[1]}, pero tus datos empiezan el ${m[2]} con ${m[3]}.`,
    en: (m) => `The file closes at ${m[1]}, but your data starts ${m[2]} at ${m[3]}.`,
  },
  {
    re: /^This file starts before the ledger \((\S+)\) and overlaps it/,
    es: (m) => `El archivo empieza antes que tus datos (${m[1]}) y se superpone con ellos.`,
    en: (m) => `The file starts before your data (${m[1]}) and overlaps it.`,
  },
];

export function explainImportProblem(problem: string, lang: Lang): string {
  for (const r of RULES) {
    const m = problem.match(r.re);
    if (m) return r[lang](m);
  }
  return problem;
}
