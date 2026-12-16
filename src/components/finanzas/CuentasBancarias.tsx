import { AlertTriangle, ArrowLeftRight, Banknote, Eye, Pencil, Plus, Trash2, Wallet } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { Modal } from '../ui/Modal'
import { cargarCuentasPagoClientes, eliminarCuenta, guardarCuenta, listarCuentas, mostrarCuentaAClientes, recibidoPorCuentaMes, transferirEntreCuentas, type CuentaInput } from '../../services/cuentas.service'
import { obtenerTipoCambio } from '../../services/comercial.service'
import { guardarMinimo, listarMinimos, type MinimosCuentas } from '../../services/minimosCuentas.service'
import type { CuentaBancaria, Moneda } from '../../types/domain'
import { MONEDA_SIMBOLO } from '../../utils/money'

// Formatea el saldo con separador de miles y el símbolo de la moneda de la cuenta.
const formatSaldo = (monto: number, moneda: Moneda) =>
  `${MONEDA_SIMBOLO[moneda]} ${new Intl.NumberFormat('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(monto || 0))}`

// Efectivo: se guarda como una cuenta más (banco = "Efectivo"), así suma al saldo total, se
// puede elegir al registrar un cobro o un gasto y se transfiere a un banco cuando se deposita.
// Nunca se muestra a los clientes (no tiene número de cuenta).
const esEfectivo = (cuenta: Pick<CuentaBancaria, 'banco'>) => (cuenta.banco ?? '').trim().toLowerCase() === 'efectivo'
const nombreEfectivo = (moneda: Moneda) => moneda === 'USD' ? 'Efectivo dólares' : 'Efectivo córdobas'

// Degradado tipo app del banco. BAC usa su rojo característico; el resto (LAFISE, etc.)
// va por moneda: dólares en verde→esmeralda, córdobas en azul→verde. Así se distinguen
// de un vistazo.
const gradiente = (cuenta: Pick<CuentaBancaria, 'banco' | 'moneda'>) => {
  const banco = (cuenta.banco ?? '').toUpperCase()
  if (esEfectivo(cuenta)) return 'linear-gradient(135deg, #14532d 0%, #4d7c0f 55%, #ca8a04 100%)'
  if (banco.includes('BAC')) return 'linear-gradient(135deg, #7f1d1d 0%, #dc2626 55%, #f87171 100%)'
  return cuenta.moneda === 'USD'
    ? 'linear-gradient(135deg, #065f46 0%, #0ea5e9 55%, #34d399 100%)'
    : 'linear-gradient(135deg, #1e3a8a 0%, #0891b2 55%, #34d399 100%)'
}

// Panel de tarjetas de cuentas bancarias con su saldo. Se puede agregar, editar y ajustar
// el saldo (para cuadrar con el banco). El saldo sube solo al registrar pagos hacia la cuenta.
// `refreshKey` sube cada vez que otra acción de la página (registrar/borrar un gasto, etc.)
// cambia el saldo de una cuenta; al cambiar, volvemos a leer los saldos sin recargar la web.
export function CuentasBancarias({ refreshKey = 0 }: { refreshKey?: number }) {
  const [cuentas, setCuentas] = useState<CuentaBancaria[]>([])
  const [recibidoMes, setRecibidoMes] = useState<Record<string, number>>({})
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState<CuentaBancaria | null>(null)
  const [creating, setCreating] = useState(false)
  const [creandoEfectivo, setCreandoEfectivo] = useState(false)
  const [transferOpen, setTransferOpen] = useState(false)
  const [tipoCambio, setTipoCambio] = useState(37)
  const [minimos, setMinimos] = useState<MinimosCuentas>({})

  const load = () => Promise.all([
    listarCuentas(setCuentas).then(setCuentas),
    listarMinimos().then(setMinimos).catch(() => undefined),
    recibidoPorCuentaMes(setRecibidoMes).then(setRecibidoMes),
  ]).catch(() => undefined).finally(() => setLoading(false))
  useEffect(() => { void load() }, [refreshKey])
  useEffect(() => { void obtenerTipoCambio().then(setTipoCambio).catch(() => undefined) }, [])

  // "Visible a clientes": cambia en UN toque las cuentas que ven los clientes en toda la
  // tienda (checkout, pago del encargo) y en los mensajes de WhatsApp del panel.
  const [cambiando, setCambiando] = useState<string | null>(null)
  const alternarVisible = async (cuenta: CuentaBancaria) => {
    const mostrar = !cuenta.mostrar_clientes
    if (mostrar && !(cuenta.numero ?? '').trim()) { toast.error('Poné el número de cuenta (Editar) antes de mostrarla a los clientes.'); return }
    setCambiando(cuenta.id)
    // Cambio al instante en pantalla (el interruptor se mueve ya); si la base falla, se revierte.
    setCuentas((lista) => lista.map((c) => c.id === cuenta.id ? { ...c, mostrar_clientes: mostrar } : c))
    try {
      await mostrarCuentaAClientes(cuenta.id, mostrar)
      toast.success(mostrar ? `Listo: los clientes ya ven ${cuenta.nombre} al pagar.` : `Listo: ${cuenta.nombre} ya no le sale a los clientes.`)
    } catch (error) {
      setCuentas((lista) => lista.map((c) => c.id === cuenta.id ? { ...c, mostrar_clientes: !mostrar } : c))
      toast.error(error instanceof Error ? error.message : 'No se pudo cambiar.')
    } finally { setCambiando(null) }
  }
  const visibles = cuentas.filter((c) => c.mostrar_clientes)
  const bancarias = cuentas.filter((c) => !esEfectivo(c))
  // El efectivo va primero en las tarjetas (en los selectores sigue al final, por su orden).
  const tarjetas = [...cuentas].sort((a, b) => Number(esEfectivo(b)) - Number(esEfectivo(a)))
  // Moneda en la que todavía no hay efectivo anotado (para el botón "Efectivo").
  const monedaSinEfectivo: Moneda | null = (['NIO', 'USD'] as Moneda[]).find((m) => !cuentas.some((c) => esEfectivo(c) && c.moneda === m)) ?? null

  const total = { USD: 0, NIO: 0 }
  for (const cuenta of cuentas) total[cuenta.moneda] += Number(cuenta.saldo || 0)

  return <section className="mt-4">
    <div className="flex items-center justify-between gap-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">Mis cuentas</p>
      <div className="flex gap-2">
        {cuentas.length >= 2 && <button className="subtle-button px-3 py-1.5 text-xs" onClick={() => setTransferOpen(true)}><ArrowLeftRight size={14} /> Transferir</button>}
        {!loading && monedaSinEfectivo && <button className="subtle-button px-3 py-1.5 text-xs" onClick={() => setCreandoEfectivo(true)}><Banknote size={14} /> Efectivo</button>}
        <button className="subtle-button px-3 py-1.5 text-xs" onClick={() => setCreating(true)}><Plus size={14} /> Agregar cuenta</button>
      </div>
    </div>

    {/* Vista previa: exactamente las cuentas que el cliente ve al pagar (checkout, pago del encargo y WhatsApp). */}
    {bancarias.length > 0 && <div className="mt-3 rounded-2xl border border-line bg-white/[.02] p-3.5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="grid size-7 place-items-center rounded-lg bg-emerald-400/15 text-emerald-300"><Eye size={15} /></span>
        <strong className="text-sm">Lo que ven los clientes al pagar</strong>
        <span className="rounded-full bg-white/[.06] px-2 py-0.5 text-[11px] text-muted">{visibles.length} de {bancarias.length} cuentas</span>
      </div>
      {visibles.length
        ? <div className="mt-3 flex flex-wrap gap-2">{visibles.map((c) => <span key={c.id} className="inline-flex items-center gap-2 rounded-xl border border-emerald-400/30 bg-emerald-400/[.07] py-1.5 pl-2 pr-3 text-xs">
            <span className="text-base leading-none">{c.emoji || '🏦'}</span>
            <span className="min-w-0"><b className="block leading-tight text-white">{c.nombre}</b><span className="block text-[10.5px] text-muted">{[c.banco, c.moneda === 'USD' ? 'Dólares' : 'Córdobas', c.numero].filter(Boolean).join(' · ')}</span></span>
          </span>)}</div>
        : <p className="mt-3 flex items-center gap-2 rounded-xl border border-amber-400/30 bg-amber-400/[.07] px-3 py-2 text-xs text-amber-200"><AlertTriangle size={14} className="shrink-0" /> No hay ninguna encendida: los clientes ven la lista fija de respaldo. Prendé al menos una.</p>}
      <p className="mt-2.5 text-[11px] leading-4 text-muted">Prendé o apagá el interruptor <b className="text-white/80">“Mostrar a clientes”</b> de cada tarjeta. El cambio se aplica al instante en la tienda y en los mensajes de WhatsApp.</p>
    </div>}

    <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {tarjetas.map((cuenta) => (
        <article key={cuenta.id} className={`relative overflow-hidden rounded-2xl p-4 text-white shadow-lg transition ${cuenta.mostrar_clientes ? 'ring-2 ring-emerald-300/80 ring-offset-2 ring-offset-[#0b0d0c]' : ''}`} style={{ background: gradiente(cuenta) }}>
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="grid size-10 place-items-center rounded-xl bg-white/20 text-xl backdrop-blur">{cuenta.emoji || '🏦'}</span>
              <div className="min-w-0">
                <strong className="block truncate text-sm leading-tight">{cuenta.nombre}</strong>
                <span className="block truncate text-[11px] text-white/80">{esEfectivo(cuenta) ? 'Efectivo en mano' : cuenta.banco || cuenta.numero || '—'}</span>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {cuenta.mostrar_clientes && <span className="inline-flex items-center gap-1 rounded-full bg-emerald-300 px-2 py-0.5 text-[9.5px] font-bold tracking-wide text-emerald-950"><span className="size-1.5 animate-pulse rounded-full bg-emerald-700" />EN CHECKOUT</span>}
              <button className="grid size-7 place-items-center rounded-lg bg-white/15 text-white/90 transition hover:bg-white/25" onClick={() => setEditing(cuenta)} aria-label="Editar cuenta" title="Editar / ajustar saldo"><Pencil size={14} /></button>
            </div>
          </div>
          {cuenta.proposito && cuenta.proposito !== 'ambos' && <span className="mt-2.5 inline-block rounded-full bg-white/20 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide backdrop-blur">{cuenta.proposito === 'recibir' ? 'Solo recibir' : 'Solo comprar'}</span>}
          <p className="mt-3 text-[11px] text-white/80">{esEfectivo(cuenta) ? 'Lo que andás en efectivo' : 'Saldo disponible'}</p>
          <strong className="block text-2xl font-bold tracking-tight">{formatSaldo(cuenta.saldo, cuenta.moneda)}</strong>
          {Number(minimos[cuenta.id] || 0) > 0 && (() => { const min = Number(minimos[cuenta.id]); const libre = Number(cuenta.saldo || 0) - min; return <span className={`mt-1 inline-block rounded-md px-2 py-0.5 text-[10.5px] font-semibold ${libre < 0 ? 'bg-black/35 text-amber-200' : 'bg-black/20 text-white/85'}`}>{libre < 0 ? `⚠ Debajo del mínimo (${formatSaldo(min, cuenta.moneda)}): faltan ${formatSaldo(-libre, cuenta.moneda)}` : `Mínimo ${formatSaldo(min, cuenta.moneda)} · libre ${formatSaldo(libre, cuenta.moneda)}`}</span> })()}
          {cuenta.limite != null && Number(cuenta.limite) > 0 && (() => {
            const recibido = Math.max(0, Number(recibidoMes[cuenta.id] || 0))
            const pct = Math.min(100, Math.round((recibido / Number(cuenta.limite)) * 100))
            const cerca = pct >= 90
            return <div className="mt-2">
              <div className="flex items-center justify-between gap-2 text-[10px] text-white/80"><span>Recibido este mes: <b className="text-white">{formatSaldo(recibido, cuenta.moneda)}</b> / {formatSaldo(cuenta.limite, cuenta.moneda)}</span><span className={cerca ? 'font-bold text-amber-200' : ''}>{pct}%</span></div>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-black/25"><div className={`h-full rounded-full ${cerca ? 'bg-amber-300' : 'bg-white/70'}`} style={{ width: `${pct}%` }} /></div>
              {cerca && <span className="mt-1 block text-[10px] font-semibold text-amber-200">⚠ Cerca del tope mensual de recepción</span>}
            </div>
          })()}
          {cuenta.numero && !esEfectivo(cuenta) && <span className="mt-1 block font-mono text-[11px] text-white/70">{cuenta.numero}{cuenta.titular ? ` · ${cuenta.titular}` : ''}</span>}
          {/* Efectivo: en vez del interruptor, un botón para anotar cuánto hay ahora. */}
          {esEfectivo(cuenta) && <button type="button" onClick={() => setEditing(cuenta)}
            className="mt-3 flex w-full items-center justify-between gap-3 rounded-xl bg-black/25 px-3 py-2 text-left transition hover:bg-black/35">
            <span className="min-w-0">
              <span className="block text-[12px] font-semibold">Actualizar cuánto tengo</span>
              <span className="block text-[10.5px] text-white/75">Contalo y anotá el monto · no lo ven los clientes</span>
            </span>
            <Pencil size={15} className="shrink-0" />
          </button>}
          {/* Interruptor "Mostrar a clientes": toda la franja es tocable. */}
          {!esEfectivo(cuenta) && <button type="button" role="switch" aria-checked={!!cuenta.mostrar_clientes} disabled={cambiando === cuenta.id} onClick={() => void alternarVisible(cuenta)}
            className="mt-3 flex w-full items-center justify-between gap-3 rounded-xl bg-black/25 px-3 py-2 text-left transition hover:bg-black/35 disabled:cursor-wait"
            title="Mostrar u ocultar esta cuenta en la tienda y en los mensajes al cliente">
            <span className="min-w-0">
              <span className="block text-[12px] font-semibold">Mostrar a clientes</span>
              <span className="block text-[10.5px] text-white/75">{cambiando === cuenta.id ? 'Guardando…' : cuenta.mostrar_clientes ? 'Sí · la ven al pagar y en WhatsApp' : 'No · los clientes no la ven'}</span>
            </span>
            <span className={`relative h-6 w-11 shrink-0 rounded-full transition-colors duration-200 ${cuenta.mostrar_clientes ? 'bg-emerald-400' : 'bg-white/25'}`}>
              <span className={`absolute top-0.5 size-5 rounded-full bg-white shadow transition-all duration-200 ${cuenta.mostrar_clientes ? 'left-[22px]' : 'left-0.5'}`} />
            </span>
          </button>}
        </article>
      ))}
      {!loading && !cuentas.length && (
        <button onClick={() => setCreating(true)} className="grid min-h-[8.5rem] place-items-center rounded-2xl border border-dashed border-line text-sm text-muted transition hover:border-accent hover:text-accent sm:col-span-2 xl:col-span-3">
          <span className="flex flex-col items-center gap-1"><Wallet size={22} /> Agrega tu primera cuenta</span>
        </button>
      )}
    </div>

    {(total.USD > 0 || total.NIO > 0) && (
      <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 px-1 text-xs text-muted">
        {total.NIO > 0 && <span>Total en córdobas: <strong className="text-white">{formatSaldo(total.NIO, 'NIO')}</strong></span>}
        {total.USD > 0 && <span>Total en dólares: <strong className="text-white">{formatSaldo(total.USD, 'USD')}</strong></span>}
      </div>
    )}

    <CuentaModal open={creating || creandoEfectivo || !!editing} cuenta={editing} efectivo={creandoEfectivo || (!!editing && esEfectivo(editing))} monedaEfectivo={monedaSinEfectivo ?? 'NIO'} onClose={() => { setCreating(false); setCreandoEfectivo(false); setEditing(null) }} onSaved={() => { setCreating(false); setCreandoEfectivo(false); setEditing(null); void load(); void cargarCuentasPagoClientes() }} />
    <TransferModal open={transferOpen} cuentas={cuentas} tipoCambio={tipoCambio} onClose={() => setTransferOpen(false)} onSaved={() => { setTransferOpen(false); void load() }} />
  </section>
}

// Convierte un monto de la moneda de una cuenta a la de otra (para proponer cuánto llega).
function convertir(monto: number, de: Moneda, a: Moneda, tc: number): number {
  const n = Number(monto) || 0
  if (de === a) return Math.round(n * 100) / 100
  const tasa = tc > 0 ? tc : 37
  // USD → NIO: redondea a la decena (como en el resto de la app). NIO → USD: 2 decimales.
  return a === 'NIO' ? Math.ceil((n * tasa) / 10) * 10 : Math.round((n / tasa) * 100) / 100
}

function TransferModal({ open, cuentas, tipoCambio, onClose, onSaved }: { open: boolean; cuentas: CuentaBancaria[]; tipoCambio: number; onClose: () => void; onSaved: () => void }) {
  const [origenId, setOrigenId] = useState('')
  const [destinoId, setDestinoId] = useState('')
  const [monto, setMonto] = useState(0)
  const [montoDestino, setMontoDestino] = useState(0)
  const [editadoDestino, setEditadoDestino] = useState(false)
  const [saving, setSaving] = useState(false)
  useEffect(() => { if (open) { setOrigenId(''); setDestinoId(''); setMonto(0); setMontoDestino(0); setEditadoDestino(false) } }, [open])

  const origen = cuentas.find((c) => c.id === origenId) ?? null
  const destino = cuentas.find((c) => c.id === destinoId) ?? null
  const distintaMoneda = !!origen && !!destino && origen.moneda !== destino.moneda
  // Mientras no se toque a mano, el monto que llega sigue al de origen (convertido si aplica).
  useEffect(() => {
    if (!editadoDestino && origen && destino) setMontoDestino(convertir(monto, origen.moneda, destino.moneda, tipoCambio))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monto, origenId, destinoId, tipoCambio])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setSaving(true)
    try {
      await transferirEntreCuentas(origenId, destinoId, monto, distintaMoneda ? montoDestino : monto)
      toast.success('Transferencia registrada. Los saldos se actualizaron.')
      onSaved()
    } catch (error) { toast.error(error instanceof Error ? error.message : 'No se pudo transferir.') } finally { setSaving(false) }
  }

  return <Modal open={open} onClose={onClose} title="Transferir entre cuentas" description="Mové dinero de una cuenta a otra. Baja el saldo de origen y sube el de destino (no afecta la caja).">
    <form onSubmit={(e) => void submit(e)} className="form-grid">
      <label className="form-field"><span>Desde</span><select value={origenId} onChange={(e) => setOriginAndReset(e.target.value)}><option value="">Cuenta de origen</option>{cuentas.map((c) => <option key={c.id} value={c.id} disabled={c.id === destinoId}>{c.emoji} {c.nombre} · {formatSaldo(c.saldo, c.moneda)}</option>)}</select></label>
      <label className="form-field"><span>Hacia</span><select value={destinoId} onChange={(e) => { setEditadoDestino(false); setDestinoId(e.target.value) }}><option value="">Cuenta de destino</option>{cuentas.map((c) => <option key={c.id} value={c.id} disabled={c.id === origenId}>{c.emoji} {c.nombre} ({MONEDA_SIMBOLO[c.moneda]})</option>)}</select></label>
      <label className="form-field"><span>Monto que sale{origen ? ` (${MONEDA_SIMBOLO[origen.moneda]})` : ''}</span><input type="number" min="0" step=".01" value={monto} onChange={(e) => { setMonto(Number(e.target.value)); setEditadoDestino(false) }} autoFocus /></label>
      {distintaMoneda && <label className="form-field"><span>Monto que llega ({MONEDA_SIMBOLO[destino!.moneda]})</span><input type="number" min="0" step=".01" value={montoDestino} onChange={(e) => { setEditadoDestino(true); setMontoDestino(Number(e.target.value)) }} /></label>}
      {origen && destino && monto > 0 && <div className="col-span-full rounded-xl border border-line bg-white/[.025] p-3 text-xs text-muted">De <strong className="text-red-300">−{formatSaldo(monto, origen.moneda)}</strong> ({origen.nombre}) a <strong className="text-green-300">+{formatSaldo(distintaMoneda ? montoDestino : monto, destino.moneda)}</strong> ({destino.nombre}).</div>}
      <div className="col-span-full flex justify-end gap-2"><button type="button" className="subtle-button" onClick={onClose}>Cancelar</button><button className="primary-button px-5" disabled={saving || !origenId || !destinoId || !(monto > 0)}>{saving ? 'Transfiriendo…' : 'Transferir'}</button></div>
    </form>
  </Modal>

  function setOriginAndReset(value: string) { setEditadoDestino(false); setOrigenId(value); if (value === destinoId) setDestinoId('') }
}

function CuentaModal({ open, cuenta, efectivo = false, monedaEfectivo = 'NIO', onClose, onSaved }: { open: boolean; cuenta: CuentaBancaria | null; efectivo?: boolean; monedaEfectivo?: Moneda; onClose: () => void; onSaved: () => void }) {
  const [minimo, setMinimo] = useState('')
  useEffect(() => { if (open) { setMinimo(''); if (cuenta) void listarMinimos().then((m) => setMinimo(m[cuenta.id] ? String(m[cuenta.id]) : '')).catch(() => undefined) } }, [open, cuenta])
  const vacio = (): CuentaInput => ({ nombre: '', banco: '', numero: '', titular: '', moneda: 'NIO', emoji: '🏦', saldo: 0, orden: 0, proposito: 'ambos', limite: null })
  const [form, setForm] = useState<CuentaInput>(vacio())
  const [saving, setSaving] = useState(false)
  // Efectivo nuevo: va al final de los selectores (orden alto) para que los cobros por
  // transferencia no caigan en efectivo por estar primero.
  useEffect(() => { if (open) setForm(cuenta ? { nombre: cuenta.nombre, banco: cuenta.banco ?? '', numero: cuenta.numero ?? '', titular: cuenta.titular ?? '', moneda: cuenta.moneda, emoji: cuenta.emoji || '🏦', saldo: Number(cuenta.saldo || 0), orden: cuenta.orden, proposito: cuenta.proposito ?? 'ambos', limite: cuenta.limite ?? null } : efectivo ? { nombre: nombreEfectivo(monedaEfectivo), banco: 'Efectivo', numero: null, titular: null, moneda: monedaEfectivo, emoji: '💵', saldo: 0, orden: 999, proposito: 'ambos', limite: null } : vacio()) }, [open, cuenta, efectivo, monedaEfectivo])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!form.nombre.trim()) return toast.error('Ponle un nombre a la cuenta.')
    setSaving(true)
    try {
      if (efectivo) {
        await guardarCuenta({ ...form, nombre: form.nombre.trim(), banco: 'Efectivo', numero: null, titular: null, emoji: form.emoji || '💵', saldo: Number(form.saldo || 0), proposito: 'ambos', limite: null }, cuenta?.id)
        toast.success('Efectivo actualizado.')
        onSaved()
        return
      }
      const guardada = await guardarCuenta({ ...form, nombre: form.nombre.trim(), banco: form.banco?.trim() || null, numero: form.numero?.trim() || null, titular: form.titular?.trim() || null, saldo: Number(form.saldo || 0), limite: Number(form.limite) > 0 ? Number(form.limite) : null }, cuenta?.id)
      await guardarMinimo(guardada.id, minimo.trim() === '' ? null : Number(minimo))
      toast.success(cuenta ? 'Cuenta actualizada.' : 'Cuenta agregada.')
      onSaved()
    } catch { toast.error('No se pudo guardar la cuenta.') } finally { setSaving(false) }
  }

  const borrar = async () => {
    if (!cuenta) return
    if (!window.confirm(`¿Quitar la cuenta "${cuenta.nombre}"? Ya no aparecerá en las tarjetas.`)) return
    try { await eliminarCuenta(cuenta.id); toast.success('Cuenta quitada.'); onSaved() }
    catch { toast.error('No se pudo quitar la cuenta.') }
  }

  if (efectivo) return <Modal open={open} onClose={onClose} title={cuenta ? 'Mi efectivo' : 'Agregar efectivo'} description="Anotá cuánto dinero en efectivo tenés ahora. Se suma al saldo total de tus cuentas y lo podés elegir al registrar un cobro, un gasto o una transferencia.">
    <form onSubmit={(event) => void submit(event)} className="form-grid">
      {!cuenta && <label className="form-field"><span>Moneda</span><select value={form.moneda} onChange={(e) => { const moneda = e.target.value as Moneda; setForm({ ...form, moneda, nombre: form.nombre === nombreEfectivo(form.moneda) ? nombreEfectivo(moneda) : form.nombre }) }}><option value="NIO">Córdobas (C$)</option><option value="USD">Dólares (US$)</option></select></label>}
      <label className="form-field"><span>¿Cuánto tenés en efectivo? ({MONEDA_SIMBOLO[form.moneda]})</span><input type="number" min="0" step=".01" inputMode="decimal" value={form.saldo || ''} onChange={(e) => setForm({ ...form, saldo: Number(e.target.value) })} placeholder="0.00" autoFocus /></label>
      <label className="form-field col-span-full"><span>Nombre</span><input value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} placeholder="Efectivo córdobas" /></label>
      <p className="col-span-full text-[11px] leading-4 text-muted">Si depositás el efectivo en el banco, usá <b className="text-white/80">Transferir</b> para pasarlo de Efectivo a la cuenta: así no se cuenta dos veces.</p>
      <div className="col-span-full flex items-center justify-between gap-2 pt-1">
        {cuenta ? <button type="button" className="inline-flex items-center gap-1.5 text-xs text-red-300 hover:text-red-200" onClick={() => void borrar()}><Trash2 size={14} /> Quitar</button> : <span />}
        <div className="flex gap-2"><button type="button" className="subtle-button" onClick={onClose}>Cancelar</button><button className="primary-button px-5" disabled={saving}>{saving ? 'Guardando…' : 'Guardar'}</button></div>
      </div>
    </form>
  </Modal>

  return <Modal open={open} onClose={onClose} title={cuenta ? 'Editar cuenta' : 'Agregar cuenta'} description={cuenta ? 'Corrige el saldo para cuadrarlo con lo que muestra el banco.' : 'La nueva cuenta aparecerá como tarjeta y podrás recibir pagos en ella.'}>
    <form onSubmit={(event) => void submit(event)} className="form-grid">
      <label className="form-field"><span>Ícono</span><input value={form.emoji} onChange={(e) => setForm({ ...form, emoji: e.target.value })} maxLength={4} placeholder="🏦" /></label>
      <label className="form-field"><span>Nombre</span><input value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} placeholder="Ej: Cuenta Digital" autoFocus /></label>
      <label className="form-field"><span>Banco</span><input value={form.banco ?? ''} onChange={(e) => setForm({ ...form, banco: e.target.value })} placeholder="Ej: LAFISE" /></label>
      <label className="form-field"><span>Número de cuenta</span><input value={form.numero ?? ''} onChange={(e) => setForm({ ...form, numero: e.target.value })} placeholder="Ej: 138038710" /></label>
      <label className="form-field"><span>Titular</span><input value={form.titular ?? ''} onChange={(e) => setForm({ ...form, titular: e.target.value })} placeholder="Nombre del titular" /></label>
      <label className="form-field"><span>Moneda</span><select value={form.moneda} onChange={(e) => setForm({ ...form, moneda: e.target.value as Moneda })}><option value="NIO">Córdobas (C$)</option><option value="USD">Dólares (US$)</option></select></label>
      <label className="form-field"><span>Saldo actual ({MONEDA_SIMBOLO[form.moneda]})</span><input type="number" step=".01" value={form.saldo} onChange={(e) => setForm({ ...form, saldo: Number(e.target.value) })} /></label>
      <label className="form-field"><span>¿Para qué la usás?</span><select value={form.proposito} onChange={(e) => setForm({ ...form, proposito: e.target.value as CuentaInput['proposito'] })}><option value="ambos">Comprar y recibir</option><option value="recibir">Solo recibir pagos</option><option value="comprar">Solo comprar / pagar</option></select></label>
      <label className="form-field"><span>Límite mensual de recepción ({MONEDA_SIMBOLO[form.moneda]}, opcional)</span><input type="number" min="0" step=".01" value={form.limite ?? ''} onChange={(e) => setForm({ ...form, limite: e.target.value === '' ? null : Number(e.target.value) })} placeholder="Ej: 1500" /></label>
      <label className="form-field col-span-full"><span>Mínimo que siempre dejo en esta cuenta ({MONEDA_SIMBOLO[form.moneda]}, opcional)</span><input type="number" min="0" step=".01" value={minimo} onChange={(e) => setMinimo(e.target.value)} placeholder={form.moneda === 'USD' ? 'Ej: 200' : 'Ej: 2500'} /><span className="text-[11px] font-normal text-muted">Ese dinero no se cuenta como libre: el fondo de gastos fijos y tu ganancia solo usan lo que está por encima.</span></label>
      <div className="col-span-full flex items-center justify-between gap-2 pt-1">
        {cuenta ? <button type="button" className="inline-flex items-center gap-1.5 text-xs text-red-300 hover:text-red-200" onClick={() => void borrar()}><Trash2 size={14} /> Quitar cuenta</button> : <span />}
        <div className="flex gap-2"><button type="button" className="subtle-button" onClick={onClose}>Cancelar</button><button className="primary-button px-5" disabled={saving}>{saving ? 'Guardando…' : 'Guardar'}</button></div>
      </div>
    </form>
  </Modal>
}
