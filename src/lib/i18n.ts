/** Interface text in both languages. The language comes from the user's settings row. */
export type Lang = 'es' | 'en';

const dict = {
  appName: { es: 'Finanzas', en: 'Finances' },
  navAccounts: { es: 'Cuentas', en: 'Accounts' },
  navImport: { es: 'Importar', en: 'Import' },
  navSettings: { es: 'Preferencias', en: 'Preferences' },
  signOut: { es: 'Salir', en: 'Sign out' },

  signInTitle: { es: 'Iniciar sesión', en: 'Sign in' },
  signUpTitle: { es: 'Crear cuenta', en: 'Create account' },
  email: { es: 'Correo', en: 'Email' },
  password: { es: 'Contraseña', en: 'Password' },
  passwordHint: { es: 'Mínimo 10 caracteres', en: 'At least 10 characters' },
  signInButton: { es: 'Entrar', en: 'Sign in' },
  signUpButton: { es: 'Crear cuenta', en: 'Create account' },
  noAccountYet: { es: '¿No tienes cuenta? Crear una', en: 'No account yet? Create one' },
  haveAccount: { es: '¿Ya tienes cuenta? Entrar', en: 'Already have an account? Sign in' },

  accountsTitle: { es: 'Cuentas', en: 'Accounts' },
  accountsEmpty: { es: 'Aún no hay cuentas. Agrega la primera abajo.', en: 'No accounts yet. Add the first one below.' },
  addAccount: { es: 'Agregar cuenta', en: 'Add account' },
  bank: { es: 'Banco', en: 'Bank' },
  type: { es: 'Tipo', en: 'Type' },
  currency: { es: 'Moneda', en: 'Currency' },
  last4: { es: 'Últimos 4 dígitos', en: 'Last 4 digits' },
  last4Hint: { es: 'Del número de cuenta, sin guiones. 029-0150102-3 → 1023', en: 'Of the account number, ignoring dashes. 029-0150102-3 → 1023' },
  alias: { es: 'Nombre', en: 'Name' },
  balance: { es: 'Saldo', en: 'Balance' },
  dataThrough: { es: 'Datos hasta', en: 'Data through' },
  since: { es: 'Desde', en: 'Since' },
  noData: { es: 'Sin datos', en: 'No data' },
  save: { es: 'Guardar', en: 'Save' },
  checking: { es: 'Monetaria', en: 'Checking' },
  savings: { es: 'Ahorro', en: 'Savings' },
  credit_card: { es: 'Tarjeta de crédito', en: 'Credit card' },
  cash: { es: 'Efectivo', en: 'Cash' },
  importsTitle: { es: 'Archivos importados', en: 'Imported files' },
  period: { es: 'Periodo', en: 'Period' },
  rows: { es: 'Filas', en: 'Rows' },
  added: { es: 'Nuevas', en: 'Added' },
  duplicates: { es: 'Repetidas', en: 'Duplicates' },
  held: { es: 'Retenidas', en: 'Held' },
  status: { es: 'Estado', en: 'Status' },
  status_ok: { es: 'Cuadra', en: 'Reconciles' },
  status_needs_review: { es: 'Revisar', en: 'Needs review' },
  status_unverified: { es: 'Sin verificar', en: 'Unverified' },

  importTitle: { es: 'Importar estado de cuenta', en: 'Import a statement' },
  importIntro: {
    es: 'El archivo se lee en este dispositivo. Solo las filas estándar se guardan; el PDF nunca se sube.',
    en: 'The file is read on this device. Only the standard rows are saved; the PDF is never uploaded.',
  },
  chooseFile: { es: 'Elegir PDF', en: 'Choose PDF' },
  pdfPassword: { es: 'Contraseña del PDF (si tiene)', en: 'PDF password (if any)' },
  reading: { es: 'Leyendo…', en: 'Reading…' },
  unknownLayout: { es: 'Ningún formato conocido reconoce este archivo.', en: 'No known layout recognizes this file.' },
  detected: { es: 'Formato', en: 'Layout' },
  account: { es: 'Cuenta', en: 'Account' },
  noMatchingAccount: {
    es: 'Ninguna cuenta tuya termina en estos 4 dígitos con esta moneda. Créala en Cuentas.',
    en: 'None of your accounts ends in these 4 digits with this currency. Create it in Accounts.',
  },
  checks: { es: 'Verificaciones', en: 'Checks' },
  reconciles: { es: 'Cuadra al centavo', en: 'Reconciles to the cent' },
  doesNotReconcile: { es: 'No cuadra: se guardará como "Revisar" y quedará fuera del análisis', en: 'Does not reconcile: it will be saved as "Needs review" and kept out of analysis' },
  difference: { es: 'Diferencia', en: 'Difference' },
  opening: { es: 'Saldo inicial', en: 'Opening balance' },
  closing: { es: 'Saldo final', en: 'Closing balance' },
  credits: { es: 'Créditos', en: 'Credits' },
  debits: { es: 'Débitos', en: 'Debits' },
  date: { es: 'Fecha', en: 'Date' },
  description: { es: 'Descripción', en: 'Description' },
  reference: { es: 'Referencia', en: 'Reference' },
  amount: { es: 'Monto', en: 'Amount' },
  saveImport: { es: 'Guardar en el libro', en: 'Save to the ledger' },
  saving: { es: 'Guardando…', en: 'Saving…' },
  resultOk: { es: 'Guardado', en: 'Saved' },
  resultDuplicateFile: { es: 'Este archivo ya estaba importado. No se agregó nada.', en: 'This file was already imported. Nothing was added.' },
  resultNeedsReview: { es: 'Guardado como "Revisar"', en: 'Saved as "Needs review"' },
  importAnother: { es: 'Importar otro', en: 'Import another' },
  warnings: { es: 'Avisos del lector', en: 'Reader warnings' },

  postingDate: { es: 'Fecha de operación', en: 'Posting date' },
  payInFull: { es: 'Pago contado', en: 'Pay in full' },
  dueDate: { es: 'Fecha máxima de pago', en: 'Due date' },
  waivableCharge: { es: 'Cargos bonificables', en: 'Waivable charge' },
  partSkipped: { es: 'no se guardó: no hay cuenta para esta moneda', en: 'not saved: no account for this currency' },
  ratesUnavailable: {
    es: 'No se pudo obtener el tipo de cambio de Banguat; los montos en moneda base quedarán pendientes',
    en: 'Could not get the Banguat exchange rate; base-currency amounts stay pending',
  },

  navReview: { es: 'Revisión', en: 'Review' },
  reviewTitle: { es: 'Por revisar', en: 'To review' },
  reviewIntro: {
    es: 'Movimientos que la app no puede clasificar con seguridad. No cuentan en ningún total hasta que los respondas.',
    en: 'Movements the app cannot classify with confidence. They count in no total until you answer.',
  },
  reviewEmpty: { es: 'Nada por revisar.', en: 'Nothing to review.' },
  reason_unknown_ach: { es: 'DEBITO ACH sin destinatario: ¿a dónde fue?', en: 'DEBITO ACH with no payee: where did it go?' },
  reason_possible_cash: { es: '¿Es un retiro de efectivo?', en: 'Is this a cash withdrawal?' },
  reason_unpaired_transfer: { es: 'Transferencia sin su contraparte en tus otras cuentas', en: 'Transfer with no counterpart in your other accounts' },
  reason_near_miss: { es: 'Parece repetida de otro archivo (fecha distinta)', en: 'Looks like a repeat from another file (different date)' },
  reason_unexpected_debit: { es: 'Débito inesperado', en: 'Unexpected debit' },
  reason_unmatched_manual: { es: 'Entrada manual sin confirmar', en: 'Unconfirmed manual entry' },
  choice_cash_withdrawal: { es: 'Retiro de efectivo', en: 'Cash withdrawal' },
  choice_between_accounts: { es: 'A otra cuenta mía', en: 'To another account of mine' },
  choice_payment_person: { es: 'Pago a una persona', en: 'Payment to a person' },
  choice_expense: { es: 'Gasto', en: 'Expense' },
  choice_same: { es: 'Es la misma: descartar', en: 'Same one: discard' },
  choice_different: { es: 'Es otra: agregar', en: 'A different one: add' },
  remember: { es: 'Recordar para', en: 'Remember for' },

  ownNames: { es: 'Tu nombre en transferencias', en: 'Your name in transfers' },
  ownNamesHint: {
    es: 'Uno por línea, como aparece en los créditos de tus propias cuentas (p. ej. SALVADORSALVADORCEDR). Un crédito con tu nombre se empareja primero con tus otras cuentas; si no empareja, es salario.',
    en: 'One per line, as it appears on credits from your own accounts (e.g. SALVADORSALVADORCEDR). A credit with your name is paired with your other accounts first; if it does not pair, it is salary.',
  },
  settingsTitle: { es: 'Preferencias', en: 'Preferences' },
  language: { es: 'Idioma', en: 'Language' },
  baseCurrency: { es: 'Moneda base', en: 'Base currency' },
  baseCurrencyHint: {
    es: 'Los reportes suman en esta moneda. Cambiarla recalcula todas las transacciones.',
    en: 'Reports add up in this currency. Changing it recalculates every transaction.',
  },
  saved: { es: 'Guardado', en: 'Saved' },
} as const;

export type Key = keyof typeof dict;

export function t(lang: Lang, key: Key): string {
  return dict[key][lang];
}

export function translator(lang: Lang) {
  return (key: Key) => dict[key][lang];
}
