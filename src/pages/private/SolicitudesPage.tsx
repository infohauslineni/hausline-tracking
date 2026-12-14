import { AlertCircle, ArrowRight, Check, Clock3, Copy, Inbox, Mail, MapPin, MessageCircle, PackagePlus, Paperclip, Ticket, Trash2, Upload, X, Zap } from 'lucide-react'
import { registrarComisionTarjeta } from '../../services/comercial.service'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Modal } from '../../components/ui/Modal'
import { CompraDirectaModal } from '../../components/pedidos/CompraDirectaModal'
import { CuentaSelect, type DestinoPago } from '../../components/finanzas/CuentaSelect'
import { DEMO_SOLICITUDES } from '../../data/demoSolicitudes'
import { isSupabaseConfigured } from '../../lib/supabase'
import { archivarComprobanteDrive, archivarComprobantesCliente } from '../../services/archivos.service'
import { comprasConLinkPago, comprasEnCamino, convertirComprasEnCamino, convertirComprasInmediatas, emparejarEnCamino, confirmarSolicitud, confirmarSolicitudesGrupo, descartarSolicitud, descartarSolicitudes, eliminarSolicitud, listarSolicitudes, suscribirSolicitudes, urlComprobanteSolicitud, type Solicitud } from '../../services/solicitudes.service'
import { useAuth } from '../../contexts/AuthContext'
import { whatsappUrl } from '../../utils/whatsapp'
import { tallaProveedor, urlProveedor } from '../../utils/listaProveedor'
import { resolverImagenCatalogo } from '../../utils/catalogoImagen'
import { urlSeguimientoCliente } from '../../utils/seguimientoUrl'
import { calcularMargen, guardarMargenMinimo, obtenerDatosMargen, type DatosMargen } from '../../services/margen.service'

// Cuánto falta para que la solicitud se venza (color según urgencia). ≤3 h = crítico.
function tiempoRestante(venceAt: string): { texto: string; tono: 'ok' | 'warn' | 'crit'; vencida: boolean; horas: number } {
  const ms = new Date(venceAt).getTime() - Date.now()
  if (ms <= 0) return { texto: 'Vencida', tono: 'crit', vencida: true, horas: -1 }
  const horas = Math.floor(ms / 3_600_000)
  if (horas >= 1) return { texto: `${horas} h`, tono: horas <= 3 ? 'crit' : horas <= 8 ? 'warn' : 'ok', vencida: false, horas }
  const min = Math.max(1, Math.floor(ms / 60_000))
  return { texto: `${min} min`, tono: 'crit', vencida: false, horas: 0 }
}
const usd = (n: number) => `USD ${Number(n).toFixed(2)}`
const nio = (n: number | null) => (n != null ? `≈ C$${Number(n).toLocaleString('es-NI', { maximumFractionDigits: 0 })}` : '')
// Monto en dólares y su equivalente en córdobas (redondeado a la decena, como el resto
// de la app) para los recordatorios de WhatsApp: "USD 80.00 (≈ C$2,960)".
const usdNio = (monto: number, tipoCambio: number | null) => {
  const tc = tipoCambio && tipoCambio > 0 ? tipoCambio : 37
  const cordobas = Math.ceil((Number(monto) * tc) / 10) * 10
  return `USD ${Number(monto).toFixed(2)} (≈ C$${cordobas.toLocaleString('es-NI')})`
}
const fechaCorta = (iso: string) => new Intl.DateTimeFormat('es-NI', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso))

// Mensaje para EL PROVEEDOR con el código del pedido (HS####), el código de cada producto y
// la talla. Se manda al confirmar el pago para pedirle la mercadería al proveedor.
function mensajeProveedor(codigo: string, grupo: Solicitud[]): string {
  const bloques = grupo.map((s) => `🏷️ PRODUCT CODE: ${s.producto_codigo || s.producto || '—'}\n📏 SIZE: ${tallaProveedor(s.talla)}`)
  return `📦 ORDER CODE: ${codigo}\n${bloques.join('\n\n')}`
}

// Agrupa los encargos pendientes por cliente (teléfono normalizado: últimos 8 dígitos), así
// varios encargos del mismo cliente se pueden confirmar como UN solo pedido con la suma.
function claveCliente(s: Solicitud) {
  // Un carrito comparte grupo_codigo: agrupamos EXACTO por ese carrito. Los encargos viejos
  // (sin grupo) caen al agrupado por teléfono del cliente, como antes.
  if (s.grupo_codigo) return `g:${s.grupo_codigo}`
  const tel = (s.cliente_whatsapp ?? '').replace(/\D/g, '').slice(-8)
  return tel || `id:${s.id}`
}
function agruparPorCliente(items: Solicitud[]): Solicitud[][] {
  const mapa = new Map<string, Solicitud[]>()
  for (const s of items) { const arr = mapa.get(claveCliente(s)); if (arr) arr.push(s); else mapa.set(claveCliente(s), [s]) }
  return [...mapa.values()]
}

export function SolicitudesPage() {
  const [items, setItems] = useState<Solicitud[]>(isSupabaseConfigured ? [] : DEMO_SOLICITUDES)
  const [loading, setLoading] = useState(isSupabaseConfigured)
  const [busy, setBusy] = useState<string | null>(null)
  const [confirmando, setConfirmando] = useState<Solicitud[] | null>(null)
  const [compraDirecta, setCompraDirecta] = useState(false)
  const [resultado, setResultado] = useState<{ codigo: string; grupo: Solicitud[]; comprobante: boolean } | null>(null)
  // Compras libres que vienen en camino: un encargo del mismo producto y talla se convierte solo.
  const [enCamino, setEnCamino] = useState<Awaited<ReturnType<typeof comprasEnCamino>>>([])
  // Compras libres ya en Nicaragua a las que se les mandó link de pago (entrega inmediata).
  const [conLink, setConLink] = useState<Awaited<ReturnType<typeof comprasConLinkPago>>>([])

  const cargar = useCallback(async (silencioso = false) => {
    if (!isSupabaseConfigured) return
    try { setItems(await listarSolicitudes()) } catch { if (!silencioso) toast.error('No se pudieron cargar los encargos.') } finally { setLoading(false) }
    void comprasEnCamino().then(setEnCamino).catch(() => undefined)
    void comprasConLinkPago().then(setConLink).catch(() => undefined)
  }, [])

  useEffect(() => {
    if (!isSupabaseConfigured) return
    void cargar()
    const unsub = suscribirSolicitudes(() => void cargar(true))
    return () => unsub()
  }, [cargar])

  const pendientes = useMemo(() => items.filter((s) => s.estado === 'pendiente').sort((a, b) => new Date(a.vence_at).getTime() - new Date(b.vence_at).getTime()), [items])
  const vencidas = useMemo(() => items.filter((s) => s.estado === 'vencida'), [items])
  const porVencer = useMemo(() => pendientes.filter((s) => tiempoRestante(s.vence_at).tono === 'crit').length, [pendientes])
  // Encargos pendientes agrupados por cliente. El grupo más urgente (menor tiempo restante) primero.
  const grupos = useMemo(() => agruparPorCliente(pendientes).sort((a, b) => new Date(a[0].vence_at).getTime() - new Date(b[0].vence_at).getTime()), [pendientes])

  // Confirma con el MONTO REAL pagado (lo elige el admin en el modal). Si el admin subió
  // un comprobante, se archiva en la carpeta de Drive del pedido (best-effort: si falla,
  // el pedido igual queda creado).
  // Confirma un GRUPO de encargos del mismo cliente (o uno solo) como un único pedido. Con
  // varios usa el RPC en lote (suma total + un solo abono); con uno mantiene el flujo simple.
  const confirmar = async (grupo: Solicitud[], abono: number, comprobante: File | null, destino: DestinoPago, descuento: number) => {
    if (!grupo.length) return
    const c = grupo[0]
    setBusy(c.id)
    try {
      if (isSupabaseConfigured) {
        // Con descuento (o con varios productos) usa el RPC en lote, que sabe aplicar el
        // descuento al total; un solo encargo sin descuento mantiene el flujo simple.
        const codigo = grupo.length === 1 && descuento <= 0
          ? await confirmarSolicitud(c.id, abono, destino.cuentaId, destino.montoCuenta)
          : await confirmarSolicitudesGrupo(grupo.map((g) => g.id), abono, destino.cuentaId, destino.montoCuenta, descuento)
        // Cobro con tarjeta (Pocket): la comisión se anota como gasto del pedido.
        if (destino.tarjeta && abono > 0) { try { await registrarComisionTarjeta(abono, destino, { fecha: new Date().toISOString().slice(0, 10), pedidoCodigo: codigo, descripcion: codigo }) } catch { toast.error('El pedido se creó, pero no se pudo anotar la comisión de Pocket: anotala en Gastos.') } }
        if (comprobante) {
          try { await archivarComprobanteDrive(codigo, comprobante) }
          catch (e) { toast.error(`El pedido se creó, pero no se pudo archivar tu comprobante en Drive: ${e instanceof Error ? e.message : 'error'}`, { duration: 10000 }) }
        }
        // El que subió el cliente desde la web también va a la carpeta del pedido.
        if (grupo.some((g) => g.comprobante_url)) {
          try { await archivarComprobantesCliente(codigo) }
          catch (e) { toast.error(`El pedido se creó, pero no se pudo archivar el comprobante del cliente en Drive: ${e instanceof Error ? e.message : 'error'}. Usá "Archivar en Drive" en el pedido.`, { duration: 12000 }) }
        }
        // Apartado de un producto EN CAMINO: la compra libre pasa sola a este pedido.
        try {
          const n = await convertirComprasEnCamino(codigo, grupo)
          if (n) toast.success(`${n === 1 ? 'Era un producto en camino' : `${n} productos eran en camino`}: la compra libre pasó al pedido ${codigo} (en tránsito, con su costo y fotos).`, { duration: 8000 })
        } catch { toast.error('El pedido se creó, pero no se pudo pasar la compra en camino. Hacelo desde Compras libres → Apartar.') }
        // Compra INMEDIATA pagada con el link de pago: la compra libre pasa al pedido (queda Pagado).
        try {
          const n = await convertirComprasInmediatas(codigo, grupo)
          if (n) toast.success(`Entrega inmediata: la compra libre pasó al pedido ${codigo} (pagado, con su costo y fotos). Ya podés entregarlo.`, { duration: 8000 })
        } catch { toast.error('El pedido se creó, pero no se pudo pasar la compra libre. Marcala vendida desde Compras libres.') }
        // Modal con el pedido: mensaje para el PROVEEDOR (ORDER/PRODUCT/SIZE) y aviso al cliente.
        setResultado({ codigo, grupo, comprobante: !!comprobante })
        toast.success(`Pedido ${codigo} creado con ${grupo.length} ${grupo.length === 1 ? 'producto' : 'productos'}${comprobante ? ' y comprobante archivado' : ''}.`)
      } else { toast.success('Encargo confirmado (vista previa).') }
      const ids = new Set(grupo.map((g) => g.id))
      setItems((all) => all.map((x) => ids.has(x.id) ? { ...x, estado: 'confirmada' } : x))
      setConfirmando(null)
    } catch (error) {
      // El error de Supabase es un objeto (PostgrestError), no un Error: leemos message/code.
      const e = (error ?? {}) as { message?: unknown; code?: unknown }
      const msg = typeof e.message === 'string' && e.message ? e.message : 'No se pudo confirmar el encargo.'
      const faltaFuncion = e.code === 'PGRST202' || /function|does not exist|schema cache|no such function/i.test(msg)
      toast.error(faltaFuncion ? 'Falta aplicar la migración del descuento (202609070002) en Supabase, luego reintentá.' : msg)
    } finally { setBusy(null) }
  }
  // Descarta TODO el grupo de un cliente de una sola vez (saca todos sus encargos de la bandeja).
  const descartarGrupo = async (grupo: Solicitud[]) => {
    if (!grupo.length) return
    if (!window.confirm(`¿Descartar los ${grupo.length} encargos de ${grupo[0].cliente_nombre}? Se quitarán todos de la bandeja.`)) return
    setBusy(grupo[0].id)
    try {
      const ids = grupo.map((g) => g.id)
      if (isSupabaseConfigured) await descartarSolicitudes(ids)
      const set = new Set(ids)
      setItems((all) => all.filter((x) => !set.has(x.id)))
      toast.success(`${grupo.length} encargos descartados.`)
    } catch { toast.error('No se pudieron descartar los encargos.') } finally { setBusy(null) }
  }
  const descartar = async (s: Solicitud) => {
    if (!window.confirm(`¿Descartar el encargo de ${s.cliente_nombre}? Se quitará de la bandeja.`)) return
    setBusy(s.id)
    try {
      if (isSupabaseConfigured) await descartarSolicitud(s.id)
      setItems((all) => all.filter((x) => x.id !== s.id))
      toast.success('Encargo descartado.')
    } catch { toast.error('No se pudo descartar el encargo.') } finally { setBusy(null) }
  }
  const eliminar = async (s: Solicitud) => {
    setBusy(s.id)
    try {
      if (isSupabaseConfigured) await eliminarSolicitud(s.id)
      setItems((all) => all.filter((x) => x.id !== s.id))
      toast.success('Encargo eliminado.')
    } catch { toast.error('No se pudo eliminar.') } finally { setBusy(null) }
  }

  return <div>
    {!isSupabaseConfigured && <div className="preview-banner"><strong>Vista previa local:</strong> mostrando encargos de demostración.</div>}
    <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
      <div><p className="eyebrow">Encargos</p><h1 className="page-title">Encargos por confirmar</h1><p className="page-subtitle">Pedidos hechos desde la web. Verificá la transferencia y confirmá para crear el pedido real.</p></div>
      <button className="primary-button shrink-0 px-5" onClick={() => setCompraDirecta(true)} title="Le armás el pedido al cliente y le mandás el link para que solo transfiera"><Zap size={17} /> Compra directa</button>
    </div>
    {compraDirecta && <CompraDirectaModal open onClose={() => setCompraDirecta(false)} onCreada={() => void cargar(true)} />}

    <div className="mt-6 flex flex-wrap gap-3">
      <Count value={pendientes.length} label="Por confirmar" tone="accent" />
      <Count value={porVencer} label="Por vencer (≤3 h)" tone="amber" />
      {vencidas.length > 0 && <Count value={vencidas.length} label="Vencidas (sin pagar)" tone="muted" />}
    </div>

    {loading ? <div className="mt-5 h-64 animate-pulse rounded-2xl border border-line bg-panel" /> : pendientes.length === 0 ? <EmptyState /> : <div className="mt-6 space-y-3">
      {grupos.map((grupo) => grupo.length === 1
        ? <SolicitudCard key={grupo[0].id} s={grupo[0]} enCamino={emparejarEnCamino([grupo[0]], enCamino).size > 0} inmediata={emparejarEnCamino([grupo[0]], conLink).size > 0} busy={busy === grupo[0].id} onConfirm={() => setConfirmando(grupo)} onDiscard={() => void descartar(grupo[0])} />
        : <GrupoCard key={claveCliente(grupo[0])} grupo={grupo} busy={busy === grupo[0].id} onConfirm={() => setConfirmando(grupo)} onDiscard={(s) => void descartar(s)} onDiscardAll={() => void descartarGrupo(grupo)} />)}
    </div>}

    {confirmando && <ConfirmarModal grupo={confirmando} busy={busy === confirmando[0].id} onClose={() => setConfirmando(null)} onConfirm={(abono, comprobante, destino, descuento) => void confirmar(confirmando, abono, comprobante, destino, descuento)} />}

    {resultado && <ResultadoModal codigo={resultado.codigo} grupo={resultado.grupo} onClose={() => setResultado(null)} />}

    {vencidas.length > 0 && <div className="mt-8">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-muted"><Trash2 size={15} /> Vencidas · nunca pagaron (no gastaron código)</h2>
      <div className="mt-3 space-y-2">{vencidas.map((s) => <div key={s.id} className="flex items-center gap-3 rounded-xl border border-line bg-panel px-4 py-3 opacity-70"><span className="font-mono text-xs font-semibold">{s.codigo}</span><span className="text-xs text-muted">{s.cliente_nombre} · {s.producto}</span><button className="table-action table-action-danger ml-auto" onClick={() => void eliminar(s)} aria-label="Eliminar"><Trash2 size={16} /></button></div>)}</div>
    </div>}
  </div>
}

// Cuánto deja este encargo (venta − costo del catálogo − envío internacional aprox.). Avisa si
// queda debajo del mínimo o si al producto le falta el costo. Se recalcula con el descuento.
function AlertaMargen({ grupo, venta }: { grupo: Solicitud[]; venta: number }) {
  const [d, setD] = useState<DatosMargen | null>(null)
  useEffect(() => { let vivo = true; void obtenerDatosMargen().then((x) => { if (vivo) setD(x) }).catch(() => undefined); return () => { vivo = false } }, [])
  if (!d) return null
  const lineas = grupo.map((s) => { const codigo = (s.producto_codigo ?? '').trim().toUpperCase(); return { codigo, producto: s.producto, cantidad: Number(s.cantidad) || 1, costo: codigo && d.costos.has(codigo) ? d.costos.get(codigo) ?? null : null } })
  const m = calcularMargen(venta, lineas, d.envio)
  const sinCosto = m.sinCosto.length > 0
  const bajo = !sinCosto && m.porcentaje < d.minimo
  const cambiarMinimo = async () => {
    const v = window.prompt('Ganancia mínima por pedido (%)', String(d.minimo))
    const n = Number(v)
    if (!v || !(n > 0)) return
    try { await guardarMargenMinimo(n); setD({ ...d, minimo: Math.round(n) }); toast.success(`Mínimo de ganancia: ${Math.round(n)} %.`) } catch { toast.error('No se pudo guardar el mínimo.') }
  }
  return <div className={`mt-4 rounded-xl border p-3 text-xs ${bajo || sinCosto ? 'border-amber-400/40 bg-amber-400/[.07]' : 'border-line bg-white/[0.02]'}`}>
    <div className="flex items-baseline justify-between gap-3">
      <span className="font-semibold text-white">Ganancia de este pedido (aprox.)</span>
      <strong className={`font-mono text-sm ${sinCosto ? 'text-amber-200' : bajo ? 'text-amber-200' : 'text-[#62eaa0]'}`}>{sinCosto ? 'Sin costo' : `${usd(m.ganancia)} · ${m.porcentaje} %`}</strong>
    </div>
    <div className="mt-2 space-y-0.5 text-muted">
      <div className="flex justify-between gap-3"><span>Venta</span><span className="font-mono">{usd(venta)}</span></div>
      <div className="flex justify-between gap-3"><span>Costo del producto (catálogo)</span><span className="font-mono">− {usd(m.costo)}</span></div>
      <div className="flex justify-between gap-3"><span>Envío internacional aprox.</span><span className="font-mono">− {usd(m.envio)}</span></div>
    </div>
    {sinCosto && <p className="mt-2 flex items-start gap-1.5 text-amber-200"><AlertCircle size={13} className="mt-0.5 shrink-0" /><span>Falta el costo de {m.sinCosto.map((l) => l.codigo || l.producto).join(', ')}. Ponelo en Productos para saber cuánto deja antes de confirmar.</span></p>}
    {bajo && <p className="mt-2 flex items-start gap-1.5 text-amber-200"><AlertCircle size={13} className="mt-0.5 shrink-0" /><span>Deja solo <b>{m.porcentaje} %</b>, menos de tu mínimo de {d.minimo} %. {m.ganancia <= 0 ? 'Con esto perdés plata.' : 'Revisá el descuento o el precio antes de confirmar.'}</span></p>}
    <button type="button" onClick={() => void cambiarMinimo()} className="mt-2 text-[11px] text-muted underline-offset-2 hover:text-white hover:underline">Mínimo de ganancia: {d.minimo} % · cambiar</button>
  </div>
}

// Modal para confirmar el pago indicando el MONTO REAL que pagó el cliente. Acepta un grupo:
// con un solo encargo se comporta como antes; con varios muestra la lista de productos y usa
// el total sumado (y el 50% del total del grupo).
function ConfirmarModal({ grupo, busy, onClose, onConfirm }: { grupo: Solicitud[]; busy: boolean; onClose: () => void; onConfirm: (abono: number, comprobante: File | null, destino: DestinoPago, descuento: number) => void }) {
  const esGrupo = grupo.length > 1
  const c = grupo[0]
  const totalBruto = grupo.reduce((sum, s) => sum + Number(s.total), 0)
  const tipoCambio = Number(c.tipo_cambio) || 37
  const [descuentoStr, setDescuentoStr] = useState('0')
  const [monto, setMonto] = useState<string>((grupo.reduce((sum, s) => sum + (Number(s.abono) || 0), 0) || totalBruto).toFixed(2))
  const [comprobante, setComprobante] = useState<File | null>(null)
  // Encargo que el cliente eligió pagar con tarjeta: la casilla de Pocket viene marcada.
  const [destino, setDestino] = useState<DestinoPago>({ cuentaId: null, montoCuenta: 0, ...(grupo.some((s) => s.metodo_pago === 'tarjeta') ? { tarjeta: true } : {}) })
  // Comprobante que YA subió el cliente desde el checkout (si hay). Se muestra acá para
  // que el admin lo revise antes de confirmar; si existe, el subir uno propio es opcional.
  const clienteRuta = grupo.find((s) => s.comprobante_url)?.comprobante_url || null
  const clienteEsPdf = !!clienteRuta && /\.pdf$/i.test(clienteRuta)
  const [clienteUrl, setClienteUrl] = useState<string | null>(null)
  useEffect(() => { let vivo = true; if (clienteRuta) { urlComprobanteSolicitud(clienteRuta).then((u) => { if (vivo) setClienteUrl(u) }).catch(() => {}) } return () => { vivo = false } }, [clienteRuta])
  // Descuento (USD) que el admin aplica al total antes de confirmar; acota a [0, total].
  const descuento = Math.min(totalBruto, Math.max(0, Number(descuentoStr) || 0))
  const total = Math.max(0, totalBruto - descuento)
  const mitad = Math.round(total * 50) / 100
  const abono = Math.min(total, Math.max(0, Number(monto) || 0))
  const saldo = Math.max(0, total - abono)
  // El comprobante propio es obligatorio solo si hay abono Y el cliente NO subió el suyo.
  const requiereComp = abono > 0 && !clienteRuta
  return <Modal open title="Confirmar pago" description={esGrupo ? `${c.cliente_nombre} · ${grupo.length} productos en un solo pedido` : `${c.codigo} · ${c.cliente_nombre} · ${c.producto}`} onClose={onClose}>
    {esGrupo && <div className="mb-4 max-h-44 overflow-y-auto rounded-xl border border-line bg-white/[0.02] p-1.5">{grupo.map((s) => <div key={s.id} className="flex items-center justify-between gap-3 px-2 py-1.5 text-xs"><span className="min-w-0 truncate"><span className="font-mono text-muted">{s.codigo}</span> · {s.producto}</span><strong className="shrink-0 font-mono">{usd(s.total)}</strong></div>)}</div>}
    <div className="flex items-center justify-between rounded-xl border border-line bg-white/[0.02] p-4 text-sm"><span className="text-muted">{esGrupo ? `Total del pedido (${grupo.length} productos)` : 'Total del pedido'}</span><span className="text-right">{descuento > 0 && <span className="mr-2 font-mono text-muted line-through">{usd(totalBruto)}</span>}<strong className="font-mono">{usd(total)}</strong></span></div>
    <p className="mt-4 text-xs font-semibold text-muted">Descuento al total</p>
    <div className="mt-2 flex flex-wrap gap-2">
      {[10, 15, 20, 25, 30].map((pct) => { const monto = Math.round(totalBruto * pct) / 100; const activo = descuento > 0 && Math.abs(descuento - monto) < 0.01; return <button key={pct} type="button" onClick={() => setDescuentoStr(monto.toFixed(2))} className={`rounded-xl border px-3.5 py-2 text-sm font-bold transition ${activo ? 'border-accent bg-accent/[0.1] text-accent' : 'border-line text-muted hover:border-accent/50'}`}>{pct}%</button> })}
      <button type="button" onClick={() => setDescuentoStr('0')} className={`rounded-xl border px-3.5 py-2 text-sm font-semibold transition ${descuento <= 0 ? 'border-accent bg-accent/[0.1] text-accent' : 'border-line text-muted hover:border-accent/50'}`}>Sin descuento</button>
    </div>
    <label className="mt-2 flex items-center justify-between gap-3 rounded-xl border border-line bg-white/[0.02] p-3 text-sm">
      <span className="text-muted">O monto exacto (USD)</span>
      <input type="number" min="0" step="0.01" value={descuentoStr} onChange={(e) => setDescuentoStr(e.target.value)} className="simple-input w-28 text-right" placeholder="0.00" />
    </label>
    {descuento > 0 && <p className="mt-1.5 text-right text-[11px] font-semibold text-[#62eaa0]">Se aplica −{usd(descuento)} · nuevo total {usd(total)}</p>}
    {isSupabaseConfigured && <AlertaMargen grupo={grupo} venta={total} />}
    <p className="mt-5 text-xs font-semibold text-muted">¿Cuánto pagó el cliente ahora?</p>
    <div className="mt-2 grid grid-cols-2 gap-2">
      <button type="button" onClick={() => setMonto(total.toFixed(2))} className={`rounded-xl border p-3 text-left transition ${Math.abs(abono - total) < 0.01 ? 'border-accent bg-accent/[0.07]' : 'border-line hover:border-line'}`}><strong className="block text-sm">Pagó todo</strong><span className="text-xs text-muted">{usd(total)}</span></button>
      <button type="button" onClick={() => setMonto(mitad.toFixed(2))} className={`rounded-xl border p-3 text-left transition ${Math.abs(abono - mitad) < 0.01 ? 'border-accent bg-accent/[0.07]' : 'border-line'}`}><strong className="block text-sm">Abono 50%</strong><span className="text-xs text-muted">{usd(mitad)}</span></button>
    </div>
    <label className="mt-4 block"><span className="text-xs font-semibold text-muted">O escribí el monto exacto (USD)</span>
      <input type="number" min="0" step="0.01" value={monto} onChange={(e) => setMonto(e.target.value)} className="simple-input mt-1.5" />
    </label>
    <div className="mt-4 flex items-center justify-between rounded-xl border border-line bg-white/[0.02] p-3 text-sm"><span className="text-muted">Quedará como saldo pendiente</span><strong className={`font-mono ${saldo > 0.01 ? 'text-amber-300' : 'text-[#62eaa0]'}`}>{usd(saldo)}</strong></div>

    {abono > 0 && <div className="mt-4"><CuentaSelect montoUsd={abono} tipoCambio={tipoCambio} value={destino} onChange={setDestino} modo="suma" proposito="recibir" requerido label="¿A qué cuenta entró el abono?" /></div>}

    {clienteRuta && <div className="mt-5 rounded-xl border border-[#62eaa0]/30 bg-[#62eaa0]/[0.06] p-3">
      <p className="flex items-center gap-1.5 text-xs font-semibold text-[#62eaa0]"><Check size={14} /> El cliente subió su comprobante desde la web</p>
      {clienteUrl
        ? (clienteEsPdf
            ? <a href={clienteUrl} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-accent hover:underline"><Paperclip size={13} /> Abrir comprobante (PDF)</a>
            : <a href={clienteUrl} target="_blank" rel="noopener noreferrer" title="Ver en grande"><img src={clienteUrl} alt="Comprobante del cliente" className="mt-2 max-h-60 w-auto rounded-lg border border-line" /></a>)
        : <p className="mt-1.5 text-[11px] text-muted">Cargando comprobante…</p>}
    </div>}

    <p className="mt-5 text-xs font-semibold text-muted">{clienteRuta ? 'Adjuntar otro comprobante ' : 'Comprobante de pago '}{requiereComp ? <span className="font-normal text-accent">(obligatorio)</span> : <span className="font-normal">(opcional)</span>}</p>
    {comprobante
      ? <div className="mt-1.5 flex items-center gap-3 rounded-xl border border-accent/40 bg-accent/[0.06] p-2.5 text-sm">
          <img src={URL.createObjectURL(comprobante)} alt="Comprobante" className="size-11 shrink-0 rounded-lg object-cover" />
          <div className="min-w-0 flex-1"><p className="flex items-center gap-1 text-xs font-medium text-accent"><Check size={14} /> Comprobante listo</p><p className="truncate text-[11px] text-muted">{comprobante.name}</p></div>
          <button type="button" className="table-action" onClick={() => setComprobante(null)} aria-label="Quitar comprobante"><X size={16} /></button>
        </div>
      : <label className={`mt-1.5 flex cursor-pointer items-center gap-2.5 rounded-xl border border-dashed px-3 py-3 text-sm transition ${requiereComp ? 'border-accent/50 bg-accent/[0.04] hover:border-accent hover:bg-accent/[0.08]' : 'border-line bg-white/[0.02] hover:border-accent/40'}`}>
          <Upload size={17} className="shrink-0 text-accent" />
          <span className="min-w-0 flex-1 text-xs text-muted">Subir imagen del comprobante — se guarda en la carpeta de Drive del pedido</span>
          <input type="file" accept="image/*" className="hidden" onChange={(e) => setComprobante(e.target.files?.[0] ?? null)} />
        </label>}

    <div className="mt-6 flex justify-end gap-2">
      <button className="subtle-button" onClick={onClose}>Cancelar</button>
      <button className="primary-button px-5" disabled={busy || (requiereComp && !comprobante)} onClick={() => { if (requiereComp && !comprobante) return toast.error('Subí la foto del comprobante (o el cliente debe subirlo) para confirmar el encargo.'); onConfirm(abono, comprobante, destino, descuento) }}>{busy ? 'Creando…' : <><Check size={16} /> Confirmar y crear pedido</>}</button>
    </div>
  </Modal>
}

function Count({ value, label, tone }: { value: number; label: string; tone: 'accent' | 'amber' | 'muted' }) {
  const color = tone === 'accent' ? 'text-accent' : tone === 'amber' ? 'text-amber-300' : 'text-muted'
  return <div className="rounded-xl border border-line bg-panel px-4 py-3"><strong className={`font-display block text-2xl font-bold tracking-tight ${color}`}>{value}</strong><span className="text-[11px] text-muted">{label}</span></div>
}

// Chip "Ver comprobante": el cliente subió su comprobante desde el checkout. Al tocarlo,
// pide una URL firmada (bucket privado) y lo muestra en una galería dentro de la app.
function ComprobanteChip({ ruta }: { ruta: string | null | undefined }) {
  const [cargando, setCargando] = useState(false)
  const [vista, setVista] = useState<{ url: string; esPdf: boolean } | null>(null)
  if (!ruta) return null
  const abrir = async () => {
    setCargando(true)
    try {
      const url = await urlComprobanteSolicitud(ruta)
      if (url) setVista({ url, esPdf: /\.pdf(\?|$)/i.test(ruta) })
      else toast.error('No se pudo abrir el comprobante.')
    } catch { toast.error('No se pudo abrir el comprobante.') } finally { setCargando(false) }
  }
  return <>
    <button type="button" onClick={abrir} disabled={cargando} className="inline-flex items-center gap-1.5 rounded-full bg-[#62eaa0]/12 px-2.5 py-1 text-[11px] font-semibold text-[#62eaa0] hover:underline disabled:opacity-60"><Paperclip size={12} /> {cargando ? 'Abriendo…' : 'Ver comprobante'}</button>
    {vista && <ComprobanteLightbox url={vista.url} esPdf={vista.esPdf} onClose={() => setVista(null)} />}
  </>
}

// Galería a pantalla completa para ver el comprobante sin salir de la app; se cierra con la
// X, tocando fuera de la imagen, o con Escape.
function ComprobanteLightbox({ url, esPdf, onClose }: { url: string; esPdf: boolean; onClose: () => void }) {
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [onClose])
  return <div className="fixed inset-0 z-[70] grid place-items-center overflow-y-auto bg-black/90 p-3 backdrop-blur-md sm:p-6" role="dialog" aria-modal="true" aria-label="Comprobante de pago">
    <button className="absolute inset-0" aria-label="Cerrar comprobante" onClick={onClose} />
    <button type="button" className="fixed right-4 z-[90] grid size-12 place-items-center rounded-full border border-white/25 bg-black text-white shadow-2xl" style={{ top: 'calc(env(safe-area-inset-top) + 12px)' }} onClick={onClose} aria-label="Cerrar comprobante"><X size={23} /></button>
    <section className="relative w-full max-w-2xl overflow-hidden rounded-2xl border border-white/15 bg-[#080a08] shadow-2xl" style={{ maxHeight: 'min(92vh, 92dvh)' }}>
      {esPdf
        ? <iframe src={url} title="Comprobante de pago" className="h-[80vh] w-full bg-white" />
        : <img src={url} alt="Comprobante de pago" className="max-h-[88vh] w-full object-contain" />}
    </section>
  </div>
}

// Chip con el cupón/promo que usó el cliente en el checkout (los totales ya vienen netos).
function CuponChip({ grupo }: { grupo: Solicitud[] }) {
  const desc = grupo.reduce((sum, s) => sum + (Number(s.descuento) || 0), 0)
  if (desc <= 0.009) return null
  const codigos = [...new Set(grupo.map((s) => s.cupon_codigo).filter(Boolean))]
  return <span className="inline-flex items-center gap-1 rounded-full bg-accent/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-accent"><Ticket size={10} /> {codigos.length ? `Cupón ${codigos.join(', ')}` : 'Promo'} · −{usd(desc)}</span>
}

function SolicitudCard({ s, busy, onConfirm, onDiscard, enCamino, inmediata }: { s: Solicitud; busy: boolean; onConfirm: () => void; onDiscard: () => void; enCamino?: boolean; inmediata?: boolean }) {
  const { esAdmin } = useAuth()
  const t = tiempoRestante(s.vence_at)
  const urgente = t.tono === 'crit'
  const tonoTexto = t.tono === 'crit' ? 'text-red-300' : t.tono === 'warn' ? 'text-amber-300' : 'text-muted'
  const detalle = [s.marca, s.talla ? `Talla ${s.talla}` : '', s.color, `×${s.cantidad}`].filter(Boolean).join(' · ')
  const abono50 = s.pago_tipo === '50'
  const tarjeta = s.metodo_pago === 'tarjeta'
  const rapido = s.envio === 'rapido'
  // El mensaje de WhatsApp cambia según urgencia: por vencer vs pedir comprobante.
  const montoRecordar = usdNio(abono50 ? s.abono : s.total, s.tipo_cambio)
  // Con tarjeta (Pocket) el link se hace a mano: el mensaje ya trae dónde pegarlo.
  const mensaje = tarjeta
    ? `Hola ${s.cliente_nombre}, le saluda el equipo de HAUSLINE. 🛍️\n\nHemos recibido su encargo *${s.codigo}* — ${s.producto}, por un total de ${usd(abono50 ? s.abono : s.total)} con tarjeta.\n\nAquí tiene su link de pago seguro para pagar con tarjeta (Visa o Mastercard, crédito o débito):\n[pegue aquí el link de Pocket]\n\nApenas se acredite el pago, le confirmamos su pedido. ¡Muchas gracias por su compra!`
    : urgente
    ? `Hola ${s.cliente_nombre}, le saluda el equipo de HAUSLINE. 🛍️\n\nSu encargo *${s.codigo}* — ${s.producto} está próximo a vencer y no queremos que lo pierda. Para asegurarlo, por favor realice la transferencia de ${montoRecordar} y compártanos el comprobante por este mismo medio.\n\nQuedamos atentos para gestionar su pedido. ¡Muchas gracias por su preferencia!`
    : `Hola ${s.cliente_nombre}, le saluda el equipo de HAUSLINE. 🛍️\n\nHemos recibido su encargo *${s.codigo}* — ${s.producto}, por un total de ${montoRecordar}. Para confirmarlo y comenzar a gestionarlo, por favor compártanos el comprobante de su transferencia por este mismo medio.\n\nQuedamos atentos. ¡Muchas gracias por su compra!`
  return <article className={`panel-card ${urgente ? 'border-red-400/40' : ''}`}>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex items-start gap-3">
        <span className="grid size-14 shrink-0 place-items-center overflow-hidden rounded-xl bg-white/[0.04] text-muted">{resolverImagenCatalogo(s.imagen) ? <img src={resolverImagenCatalogo(s.imagen)} alt="" className="size-full object-cover" /> : <PackagePlus size={20} />}</span>
        <div>
          <div className="flex flex-wrap items-center gap-2"><span className="font-mono text-sm font-bold">{s.codigo}</span><span className="rounded-full bg-[#8ec5ff]/12 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#8ec5ff]">Web</span>{inmediata && <span className="rounded-full bg-accent/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-accent" title="Pagó con el link de pago: al confirmar, la compra libre pasa sola a este pedido y queda Pagado">Entrega inmediata · compra libre</span>}{enCamino && <span className="rounded-full bg-amber-300/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-200" title="Al confirmar, la compra libre en camino pasa sola a este pedido">En camino · compra libre</span>}{rapido && <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/12 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-300"><Zap size={10} /> Rápido</span>}{tarjeta && <span className="rounded-full bg-violet-400/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-violet-300" title="Eligió pagar con tarjeta: mándele el link de pago de Pocket por WhatsApp">💳 Tarjeta · enviar link</span>}{s.pago_reportado_at && <span className="rounded-full bg-emerald-400/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-300">💰 Reportó pago</span>}<CuponChip grupo={[s]} /></div>
          <p className="mt-1 text-sm font-semibold">{s.cliente_nombre}</p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted"><span className="inline-flex items-center gap-1"><MessageCircle size={11} /> {s.cliente_whatsapp}</span>{s.cliente_correo && <span className="inline-flex items-center gap-1"><Mail size={11} /> {s.cliente_correo}</span>}{s.cliente_ciudad && <span className="inline-flex items-center gap-1"><MapPin size={11} /> {s.cliente_ciudad}</span>}</p>
          <p className="mt-1 inline-flex items-center gap-1 text-[10px] text-muted"><Clock3 size={10} /> Recibido {fechaCorta(s.created_at)}</p>
        </div>
      </div>
      <div className="text-right"><div className={`flex items-center justify-end gap-1.5 font-mono text-sm font-bold ${tonoTexto}`}><Clock3 size={14} /> {t.texto}</div><span className="text-[10px] uppercase tracking-wide text-muted">{t.vencida ? 'sin pagar' : urgente ? '⚠ por vencer' : 'para vencer'}</span></div>
    </div>

    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-y border-line py-3">
      <div><strong className="text-sm">{s.producto}</strong><span className="mt-0.5 block text-xs text-muted">{detalle || 'Producto'}{s.producto_codigo ? ` · Cód. ${s.producto_codigo}` : ''}</span></div>
      <div className="text-right">
        <strong className="font-display block text-xl font-bold tracking-tight">{usd(s.total)}</strong>
        <span className="font-mono text-xs text-[#8ec5ff]">{nio(s.total_nio)}</span>
        {Number(s.envio_internacional) > 0 && <span className="mt-1 block text-[11px] font-semibold text-[#8ec5ff]">Incluye envío internacional{s.cliente_pais ? ` (${s.cliente_pais})` : ''}: {usd(Number(s.envio_internacional))}</span>}
        {abono50 && <span className="mt-1 block text-[11px] font-semibold text-amber-300">Abona 50%: {usd(s.abono)}</span>}
      </div>
    </div>

    <div className="mt-4 flex flex-wrap items-center gap-2">
      <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-400/10 px-2.5 py-1 text-[11px] font-semibold text-amber-200"><AlertCircle size={12} /> Verificá la transferencia antes de confirmar</span>
      <a href={whatsappUrl(s.cliente_whatsapp, mensaje)} target="_blank" rel="noopener noreferrer" className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg px-1 text-[11px] font-semibold hover:underline ${urgente ? 'text-red-300' : 'text-[#62eaa0]'}`}><MessageCircle size={13} /> {urgente ? 'Avisar que vence' : 'Recordar por WhatsApp'}</a>
      <ComprobanteChip ruta={s.comprobante_url} />
      <div className="ml-auto flex gap-2">
        {esAdmin ? <>
          <button className="subtle-button min-h-10" disabled={busy} onClick={onDiscard}><Trash2 size={15} /> Descartar</button>
          <button className="primary-button min-h-10 px-4" disabled={busy} onClick={onConfirm}>{busy ? 'Procesando…' : <><Check size={16} /> Confirmar pago <ArrowRight size={14} /></>}</button>
        </> : <span className="text-[11px] text-muted">El administrador confirma el pago.</span>}
      </div>
    </div>
  </article>
}

// Tarjeta de un CLIENTE con varios encargos web: lista todos sus productos, la suma del total
// y del 50%, y un botón que los confirma como UN solo pedido. Cada producto se puede descartar
// (por si no pagó ese) antes de confirmar el resto.
function GrupoCard({ grupo, busy, onConfirm, onDiscard, onDiscardAll }: { grupo: Solicitud[]; busy: boolean; onConfirm: () => void; onDiscard: (s: Solicitud) => void; onDiscardAll: () => void }) {
  const { esAdmin } = useAuth()
  const c = grupo[0]
  const total = grupo.reduce((sum, s) => sum + Number(s.total), 0)
  const totalNio = grupo.reduce((sum, s) => sum + (Number(s.total_nio) || 0), 0)
  const mitad = Math.round(total * 50) / 100
  // El encargo más urgente (menor tiempo restante) manda el reloj y el estilo de la tarjeta.
  const t = grupo.map((s) => tiempoRestante(s.vence_at)).sort((a, b) => a.horas - b.horas)[0]
  const urgente = t.tono === 'crit'
  const tonoTexto = t.tono === 'crit' ? 'text-red-300' : t.tono === 'warn' ? 'text-amber-300' : 'text-muted'
  const rapido = grupo.some((s) => s.envio === 'rapido')
  // El recordatorio de WhatsApp lista cada producto (talla/color/cantidad y su precio),
  // no solo "N productos", para que el cliente sepa exactamente qué está confirmando.
  const detalleLista = grupo.map((s) => {
    const extras = [s.talla ? `talla ${s.talla}` : '', s.color, Number(s.cantidad) > 1 ? `×${s.cantidad}` : ''].filter(Boolean).join(', ')
    return `• ${s.producto}${extras ? ` (${extras})` : ''} — ${usd(s.total)}`
  }).join('\n')
  const tarjetaGrupo = grupo.some((s) => s.metodo_pago === 'tarjeta')
  const mensaje = tarjetaGrupo
    ? `Hola ${c.cliente_nombre}, le saluda el equipo de HAUSLINE. 🛍️\n\nHemos recibido su encargo de ${grupo.length} productos, por un total de ${usd(total)} con tarjeta:\n${detalleLista}\n\nAquí tiene su link de pago seguro para pagar con tarjeta (Visa o Mastercard, crédito o débito):\n[pegue aquí el link de Pocket]\n\nApenas se acredite el pago, le confirmamos su pedido. ¡Muchas gracias por su compra!`
    : `Hola ${c.cliente_nombre}, le saluda el equipo de HAUSLINE. 🛍️\n\nHemos recibido su encargo de ${grupo.length} productos, por un total de ${usdNio(total, c.tipo_cambio)}:\n${detalleLista}\n\nPara confirmarlo y comenzar a gestionarlo, por favor compártanos el comprobante de su transferencia por este mismo medio.\n\nQuedamos atentos. ¡Muchas gracias por su compra!`
  return <article className={`panel-card ${urgente ? 'border-red-400/40' : ''}`}>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex items-start gap-3">
        <span className="grid size-14 shrink-0 place-items-center overflow-hidden rounded-xl bg-white/[0.04] text-muted">{resolverImagenCatalogo(c.imagen) ? <img src={resolverImagenCatalogo(c.imagen)} alt="" className="size-full object-cover" /> : <PackagePlus size={20} />}</span>
        <div>
          <div className="flex flex-wrap items-center gap-2"><span className="rounded-full bg-accent/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-accent">{grupo.length} productos</span><span className="rounded-full bg-[#8ec5ff]/12 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#8ec5ff]">Web</span>{tarjetaGrupo && <span className="rounded-full bg-violet-400/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-violet-300" title="Eligió pagar con tarjeta: mándele el link de pago de Pocket por WhatsApp">💳 Tarjeta · enviar link</span>}{rapido && <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/12 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-300"><Zap size={10} /> Rápido</span>}{grupo.some((s) => s.pago_reportado_at) && <span className="rounded-full bg-emerald-400/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-300">💰 Reportó pago</span>}<CuponChip grupo={grupo} /></div>
          <p className="mt-1 text-sm font-semibold">{c.cliente_nombre}</p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted"><span className="inline-flex items-center gap-1"><MessageCircle size={11} /> {c.cliente_whatsapp}</span>{c.cliente_correo && <span className="inline-flex items-center gap-1"><Mail size={11} /> {c.cliente_correo}</span>}{c.cliente_ciudad && <span className="inline-flex items-center gap-1"><MapPin size={11} /> {c.cliente_ciudad}</span>}</p>
        </div>
      </div>
      <div className="text-right"><div className={`flex items-center justify-end gap-1.5 font-mono text-sm font-bold ${tonoTexto}`}><Clock3 size={14} /> {t.texto}</div><span className="text-[10px] uppercase tracking-wide text-muted">{urgente ? '⚠ por vencer' : 'para vencer'}</span></div>
    </div>

    <div className="mt-4 divide-y divide-line border-y border-line">
      {grupo.map((s) => { const detalle = [s.marca, s.talla ? `Talla ${s.talla}` : '', s.color, `×${s.cantidad}`].filter(Boolean).join(' · '); return <div key={s.id} className="flex items-center gap-3 py-2.5">
        <span className="grid size-9 shrink-0 place-items-center overflow-hidden rounded-lg bg-white/[0.04] text-muted">{resolverImagenCatalogo(s.imagen) ? <img src={resolverImagenCatalogo(s.imagen)} alt="" className="size-full object-cover" /> : <PackagePlus size={14} />}</span>
        <div className="min-w-0 flex-1"><strong className="block truncate text-xs">{s.producto}</strong><span className="block truncate text-[11px] text-muted">{detalle || 'Producto'}{s.producto_codigo ? ` · ${s.producto_codigo}` : ''} · <span className="font-mono">{s.codigo}</span></span></div>
        <strong className="shrink-0 font-mono text-xs">{usd(s.total)}</strong>
        {esAdmin && <button className="table-action table-action-danger shrink-0" disabled={busy} onClick={() => onDiscard(s)} aria-label="Descartar este producto"><Trash2 size={15} /></button>}
      </div> })}
    </div>

    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm">
      <span className="text-muted">Total de los {grupo.length}</span>
      <span className="text-right"><strong className="font-display text-xl font-bold tracking-tight">{usd(total)}</strong> <span className="font-mono text-xs text-[#8ec5ff]">{nio(totalNio || null)}</span><span className="mt-0.5 block text-[11px] font-semibold text-amber-300">Abono 50%: {usd(mitad)}</span></span>
    </div>

    <div className="mt-4 flex flex-wrap items-center gap-2">
      <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-400/10 px-2.5 py-1 text-[11px] font-semibold text-amber-200"><AlertCircle size={12} /> Verificá la transferencia antes de confirmar</span>
      <a href={whatsappUrl(c.cliente_whatsapp, mensaje)} target="_blank" rel="noopener noreferrer" className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg px-1 text-[11px] font-semibold hover:underline ${urgente ? 'text-red-300' : 'text-[#62eaa0]'}`}><MessageCircle size={13} /> Recordar por WhatsApp</a>
      <ComprobanteChip ruta={grupo.find((s) => s.comprobante_url)?.comprobante_url} />
      <div className="ml-auto flex gap-2">
        {esAdmin
          ? <><button className="subtle-button min-h-10" disabled={busy} onClick={onDiscardAll}><Trash2 size={15} /> Descartar todo</button><button className="primary-button min-h-10 px-4" disabled={busy} onClick={onConfirm}>{busy ? 'Procesando…' : <><Check size={16} /> Confirmar pago ({grupo.length}) <ArrowRight size={14} /></>}</button></>
          : <span className="text-[11px] text-muted">El administrador confirma el pago.</span>}
      </div>
    </div>
  </article>
}

// Modal tras confirmar el pago: muestra el mensaje para EL PROVEEDOR (ORDER/PRODUCT/SIZE) con
// botón para enviarlo por WhatsApp + copiar, y el aviso al cliente.
function ResultadoModal({ codigo, grupo, onClose }: { codigo: string; grupo: Solicitud[]; onClose: () => void }) {
  const c = grupo[0]
  const msgProv = mensajeProveedor(codigo, grupo)
  const link = urlSeguimientoCliente(codigo)
  const msgCliente = `¡Hola ${c.cliente_nombre}! Confirmamos su pago ✅. Su pedido ya está en proceso.\n\nCódigo de pedido: ${codigo}\nPuede seguir su pedido aquí: ${link}\n\n¡Gracias por comprar en HAUSLINE!`
  const [prov, setProv] = useState(() => { try { return localStorage.getItem('hausline_proveedor_wa') || '' } catch { return '' } })
  const guardar = (v: string) => { setProv(v); try { localStorage.setItem('hausline_proveedor_wa', v) } catch { /* */ } }
  const copiar = () => { navigator.clipboard?.writeText(msgProv).catch(() => {}); toast.success('Mensaje del proveedor copiado.') }
  return <Modal open title={`Pedido ${codigo} creado`} description="Enviá el pedido al proveedor y avisá al cliente." onClose={onClose}>
    <div className="space-y-4">
      <div>
        <p className="mb-1.5 text-xs font-semibold text-muted">📦 Mensaje para el proveedor</p>
        <pre className="whitespace-pre-wrap rounded-xl border border-line bg-panel p-3 font-mono text-[13px] leading-relaxed text-white">{msgProv}</pre>
        <div className="mt-2 flex flex-wrap gap-2">
          <a href={urlProveedor(msgProv)} target="_blank" rel="noopener noreferrer" className="primary-button min-h-10 px-4"><MessageCircle size={16} /> Enviar al proveedor</a>
          <button className="subtle-button min-h-10" onClick={copiar}><Copy size={15} /> Copiar mensaje</button>
        </div>
        <label className="mt-2 block text-[11px] text-muted">Número del proveedor (se guarda en este equipo)
          <input value={prov} onChange={(e) => guardar(e.target.value)} placeholder="Ej. +86… (dejalo vacío para elegir el contacto)" className="mt-1 w-full rounded-lg border border-line bg-panel px-3 py-2 text-sm text-white" />
        </label>
      </div>
      <div className="border-t border-line pt-4">
        <p className="mb-1.5 text-xs font-semibold text-muted">Avisar al cliente</p>
        <a href={whatsappUrl(c.cliente_whatsapp, msgCliente)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 rounded-xl bg-[#25d366]/12 px-3 py-2 text-sm font-semibold text-[#62eaa0] hover:underline"><MessageCircle size={15} /> Enviar confirmación al cliente</a>
      </div>
      <button className="primary-button min-h-11 w-full" onClick={onClose}>Listo</button>
    </div>
  </Modal>
}

function EmptyState() {
  return <div className="mt-6 grid min-h-64 place-items-center rounded-2xl border border-dashed border-line text-center">
    <div><Inbox className="mx-auto text-muted" /><h2 className="mt-3 font-semibold">Sin encargos pendientes</h2><p className="mt-1 text-sm text-muted">Cuando un cliente encargue desde la web, aparecerá aquí.</p></div>
  </div>
}
