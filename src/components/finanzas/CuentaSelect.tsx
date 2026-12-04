import { CreditCard } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { listarCuentas } from '../../services/cuentas.service'
import type { CuentaBancaria } from '../../types/domain'
import { COMISION_POCKET, comisionPocket, netoPocket } from '../../utils/comisionTarjeta'
import { MONEDA_SIMBOLO } from '../../utils/money'

// `tarjeta`: el cliente pagó con tarjeta (Pocket). El cobro se registra completo, pero Pocket se
// queda su comisión: se anota sola como gasto para que la cuenta muestre lo que de verdad entró.
export type DestinoPago = { cuentaId: string | null; montoCuenta: number; tarjeta?: boolean }

// Selector de cuenta para los formularios de dinero. Con modo "suma" (por defecto) es
// "¿a qué cuenta entró?" (cobros/abonos) y suma a la tarjeta; con modo "resta" es "¿de qué
// cuenta salió?" (pagos a proveedor/gastos) y resta de la tarjeta. Al elegir una cuenta,
// propone el monto convertido a la moneda de la cuenta (córdobas redondeados a la decena) y
// deja corregirlo.
//
// `requerido`: cuando es true, cada movimiento DEBE caer en una cuenta (así la caja y las
// tarjetas nunca se desfasan). Se quita la opción "No asignar" y se autoselecciona la primera
// cuenta para que siempre haya un destino válido.
// En los cobros (proposito "recibir") sale la casilla "Pagó con tarjeta (Pocket)".
export function CuentaSelect({ montoUsd, tipoCambio, value, onChange, modo = 'suma', label, requerido = false, proposito }: { montoUsd: number; tipoCambio: number; value: DestinoPago; onChange: (destino: DestinoPago) => void; modo?: 'suma' | 'resta'; label?: string; requerido?: boolean; proposito?: 'comprar' | 'recibir' }) {
  const [todas, setTodas] = useState<CuentaBancaria[]>([])
  const editado = useRef(false)
  useEffect(() => { void listarCuentas(setTodas).then(setTodas).catch(() => undefined) }, [])
  const resta = modo === 'resta'
  const titulo = label ?? (resta ? '¿De qué cuenta salió?' : '¿A qué cuenta entró?')
  const conTarjeta = !resta && proposito === 'recibir'
  // Cada cambio conserva la marca de tarjeta (si no, al elegir otra cuenta se perdería).
  const cambiar = (cuentaId: string | null, montoCuenta: number) => onChange({ cuentaId, montoCuenta, ...(value.tarjeta ? { tarjeta: true } : {}) })

  // Filtra por propósito: en compras muestra las cuentas "para comprar" (+ las de "ambos"),
  // en cobros las "para recibir". Si el filtro deja la lista vacía (aún no dedicaste cuentas),
  // mostramos todas para no bloquear el formulario.
  // Los cobros con tarjeta (Pocket) entran SIEMPRE a la cuenta HAUSLINE en córdobas (Pocket
  // cobra en córdobas): se busca por nombre y moneda.
  const cuentaPocket = useMemo(() => todas.find((c) => c.moneda === 'NIO' && /hausline/i.test(c.nombre)) ?? null, [todas])
  const cuentas = useMemo(() => {
    const filtradas = proposito ? todas.filter((c) => (c.proposito ?? 'ambos') === proposito || (c.proposito ?? 'ambos') === 'ambos') : todas
    const lista = filtradas.length ? filtradas : todas
    return cuentaPocket && !lista.includes(cuentaPocket) ? [...lista, cuentaPocket] : lista
  }, [todas, proposito, cuentaPocket])

  const cuenta = cuentas.find((c) => c.id === value.cuentaId) ?? null
  const sugerido = (c: CuentaBancaria) => {
    const usd = Math.max(0, Number(montoUsd || 0))
    if (c.moneda === 'USD') return Math.round(usd * 100) / 100
    const tc = tipoCambio > 0 ? tipoCambio : 37
    return Math.ceil((usd * tc) / 10) * 10
  }

  // Mientras el monto no se haya tocado a mano, mantiene el sugerido al día con el monto del pago.
  useEffect(() => {
    if (cuenta && !editado.current) cambiar(cuenta.id, sugerido(cuenta))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [montoUsd, tipoCambio, value.cuentaId])

  // Obligatorio: si aún no hay cuenta elegida, autoselecciona la primera en cuanto cargan.
  useEffect(() => {
    if (requerido && !value.cuentaId && cuentas.length) { editado.current = false; cambiar(cuentas[0].id, sugerido(cuentas[0])) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requerido, cuentas])

  // Al marcar "Pagó con tarjeta" (o si el encargo ya venía con tarjeta) se elige sola la cuenta
  // HAUSLINE en córdobas, con el monto convertido.
  useEffect(() => {
    if (value.tarjeta && cuentaPocket && value.cuentaId !== cuentaPocket.id) { editado.current = false; onChange({ cuentaId: cuentaPocket.id, montoCuenta: sugerido(cuentaPocket), tarjeta: true }) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value.tarjeta, cuentaPocket])

  if (!cuentas.length) return null

  // Un toque por cuenta (chips). El monto en la moneda de la cuenta solo se pide cuando hace falta
  // convertir (cuenta en córdobas); en dólares es el mismo monto y no se muestra.
  const elegir = (c: CuentaBancaria | null) => { editado.current = false; cambiar(c?.id ?? null, c ? sugerido(c) : 0) }
  const chip = (activo: boolean) => `inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition ${activo ? 'border-accent bg-accent/15 text-white' : 'border-line text-muted hover:border-white/25 hover:text-white'}`
  const simbolo = cuenta ? MONEDA_SIMBOLO[cuenta.moneda] : 'US$'
  const bruto = cuenta ? Number(value.montoCuenta) || 0 : Math.max(0, Number(montoUsd) || 0)
  return <div className="form-field col-span-full">
    <span>{titulo}</span>
    <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={titulo}>
      {cuentas.map((c) => <button type="button" role="radio" aria-checked={value.cuentaId === c.id} key={c.id} className={chip(value.cuentaId === c.id)} onClick={() => elegir(c)}><span>{c.emoji}</span>{c.nombre}<span className="text-[10px] text-muted">{MONEDA_SIMBOLO[c.moneda]}</span></button>)}
      {!requerido && <button type="button" role="radio" aria-checked={!value.cuentaId} className={chip(!value.cuentaId)} onClick={() => elegir(null)}>{resta ? 'No descontar' : 'Ninguna'}</button>}
    </div>
    {cuenta && cuenta.moneda !== 'USD' && (
      <label className="mt-1.5 flex items-center gap-2 text-xs text-muted">
        <span className="shrink-0">{resta ? 'Salieron' : 'Entraron'} {MONEDA_SIMBOLO[cuenta.moneda]}</span>
        <input type="number" step=".01" className="w-32" value={value.montoCuenta} onChange={(e) => { editado.current = true; cambiar(cuenta.id, Number(e.target.value)) }} />
      </label>
    )}
    {conTarjeta && <label className={`mt-2 flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2 text-xs transition ${value.tarjeta ? 'border-violet-400/50 bg-violet-400/10' : 'border-line hover:border-white/25'}`}>
      <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-accent" checked={!!value.tarjeta} onChange={(e) => onChange({ cuentaId: value.cuentaId, montoCuenta: value.montoCuenta, ...(e.target.checked ? { tarjeta: true } : {}) })} />
      <span className="min-w-0">
        <span className="flex items-center gap-1.5 font-semibold"><CreditCard size={13} /> Pagó con tarjeta (Pocket se queda {COMISION_POCKET} %){cuentaPocket ? ` · entra a ${cuentaPocket.nombre}` : ''}</span>
        {value.tarjeta && bruto > 0 && <span className="mt-0.5 block text-muted">El cliente pagó {simbolo} {bruto.toFixed(2)} · Pocket se queda {simbolo} {comisionPocket(bruto).toFixed(2)} (se anota como gasto) · a la cuenta llegan <b className="text-white">{simbolo} {netoPocket(bruto).toFixed(2)}</b></span>}
      </span>
    </label>}
  </div>
}
