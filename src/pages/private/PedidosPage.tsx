import { ArrowUpRight, BadgeCheck, Ban, Boxes, CalendarDays, CheckCircle2, ChevronDown, CircleDollarSign, ClipboardList, Download, FileClock, Package, Plus, Search, Trash2, Truck, XCircle } from 'lucide-react'
import { resolverImagenCatalogo } from '../../utils/catalogoImagen'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useEstadoVista } from '../../hooks/useEstadoVista'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { ESTADOS_PEDIDO, estadoLabel, estadoTone, etapaBase } from '../../constants/orders'
import { DEMO_PEDIDOS } from '../../data/demo'
import { isSupabaseConfigured } from '../../lib/supabase'
import { eliminarPedido, esLineaEnvio, listarPedidos, recargarPedidos, suscribirPedidos } from '../../services/pedidos.service'
import { CancelarPedidoModal } from '../../components/pedidos/CancelarPedidoModal'
import { ListaCompraModal } from '../../components/pedidos/ListaCompraModal'
import { PagoProveedorLoteModal } from '../../components/pedidos/PagoProveedorLoteModal'
import { RepartirEnvioPedidosModal } from '../../components/pedidos/RepartirEnvioPedidosModal'
import { BorradoresModal } from '../../components/pedidos/BorradoresModal'
import { listarBorradores, type BorradorPedido } from '../../services/borradoresPedido.service'
import { yaEnListaProveedor } from '../../utils/listaProveedor'
import { useAuth } from '../../contexts/AuthContext'
import type { EstadoPedido, Pedido } from '../../types/domain'

export function PedidosPage() {
  const { esAdmin } = useAuth()
  const [pedidos, setPedidos] = useState<Pedido[]>(isSupabaseConfigured ? [] : DEMO_PEDIDOS)
  const [loading, setLoading] = useState(isSupabaseConfigured)
  const [search, setSearch] = useEstadoVista('pedidos.busqueda', '')
  const [estado, setEstado] = useEstadoVista<EstadoPedido | 'todos'>('pedidos.estado', 'todos')
  const [orden, setOrden] = useEstadoVista<Orden>('pedidos.orden', 'recientes')
  const [soloSaldo, setSoloSaldo] = useEstadoVista('pedidos.saldo', false)
  const [cancelando, setCancelando] = useState<Pedido | null>(null)
  // Lista de compra: pedidos confirmados que todavía no se le han pedido al proveedor.
  const [listaOpen, setListaOpen] = useState(false)
  // Pagar al proveedor varios productos juntos (comisión de PayPal repartida por precio).
  // Desde Compras libres ("Pagar con pedidos") se llega con ?pagar=proveedor: abre la ventana directo.
  const [pagoOpen, setPagoOpen] = useState(() => new URLSearchParams(window.location.search).get('pagar') === 'proveedor')
  // Pedidos en borrador (esperando el depósito): no son pedidos todavía, van aparte.
  const [borradores, setBorradores] = useState<BorradorPedido[]>([])
  const [borradoresOpen, setBorradoresOpen] = useState(false)
  const cargarBorradores = useCallback(() => { void listarBorradores().then(setBorradores).catch(() => undefined) }, [])
  useEffect(() => { cargarBorradores() }, [cargarBorradores])
  const [envioOpen, setEnvioOpen] = useState(false)
  const porPedir = pedidos.filter((p) => p.estado === 'pedido_confirmado' && !yaEnListaProveedor(p)).length
  useEffect(() => { if (isSupabaseConfigured) void listarPedidos(setPedidos).then(setPedidos).catch(() => toast.error('No se pudieron cargar los pedidos.')).finally(() => setLoading(false)) }, [])
  // Realtime: si se confirma un encargo (o cambia cualquier pedido) mientras esta pantalla
  // está abierta, la lista se refresca sola sin recargar la web.
  const refrescar = useCallback(() => { void recargarPedidos(setPedidos).then(setPedidos).catch(() => undefined) }, [])
  useEffect(() => {
    if (!isSupabaseConfigured) return
    const unsub = suscribirPedidos(refrescar)
    return () => unsub()
  }, [refrescar])

  // Por defecto abrimos en "Pendientes": TODOS los pedidos activos, sin importar el mes, para
  // no tener que cambiar el filtro cada vez. El selector de mes sigue disponible para revisar
  // un mes concreto (incluye entregados/cancelados de ese mes).
  const [mes, setMes] = useEstadoVista('pedidos.mes', 'pendientes')
  const enPendientes = mes === 'pendientes'
  // Meses que tienen pedidos, del más nuevo al más viejo; siempre incluye el mes actual.
  const meses = useMemo(() => { const s = new Set(pedidos.map(mesDe).filter(Boolean)); s.add(mesActual()); return [...s].sort().reverse() }, [pedidos])
  // Alcance: en "Pendientes" es todo el historial; con un mes elegido, solo ese mes.
  const delMes = useMemo(() => enPendientes ? pedidos : pedidos.filter((p) => mesDe(p) === mes), [pedidos, mes, enPendientes])

  // Lista principal. En la vista "Todos" ocultamos los terminales (entregado/cancelado)
  // para que solo se vean pedidos activos; los cancelados tienen su apartado abajo. Pero
  // si el usuario elige un estado en el filtro, mostramos EXACTAMENTE ese estado, incluidos
  // "Entregado" y "Cancelado" (antes el filtro Entregado salía vacío por la exclusión fija).
  const filtered = useMemo(() => {
    const term = search.toLowerCase().trim()
    return delMes.filter((p) => {
      if (!coincide(p, term)) return false
      if (soloSaldo && !(Number(p.saldo) > 0.01)) return false
      if (estado !== 'todos') return etapaBase(p.estado) === estado
      return p.estado !== 'entregado' && p.estado !== 'cancelado'
    }).sort(ORDENES[orden].fn)
  }, [estado, delMes, search, soloSaldo, orden])
  // Cuántos hay en cada etapa (con la búsqueda aplicada), para las pestañas.
  const porEtapa = useMemo(() => {
    const term = search.toLowerCase().trim()
    const m = new Map<string, number>()
    for (const p of delMes) if (coincide(p, term) && (!soloSaldo || Number(p.saldo) > 0.01)) { const e = etapaBase(p.estado); m.set(e, (m.get(e) ?? 0) + 1) }
    return m
  }, [delMes, search, soloSaldo])
  const activosN = [...porEtapa.entries()].filter(([e]) => e !== 'entregado' && e !== 'cancelado').reduce((s, [, n]) => s + n, 0)

  // Cancelados del mes: van en su propio apartado, abajo (fuera de la lista principal).
  const cancelados = useMemo(() => {
    const term = search.toLowerCase().trim()
    return delMes.filter((p) => p.estado === 'cancelado' && coincide(p, term))
  }, [delMes, search])

  const remove = async (pedido: Pedido) => {
    if (!window.confirm(`¿Eliminar el pedido ${pedido.codigo}? Se borrarán sus productos, tracking, eventos e imágenes. Esta acción no se puede deshacer.`)) return
    try {
      if (isSupabaseConfigured) await eliminarPedido(pedido.id)
      setPedidos((current) => current.filter((item) => item.id !== pedido.id))
      toast.success('Pedido eliminado.')
    } catch { toast.error('No se pudo eliminar el pedido.') }
  }

  // Abre el modal de cancelación (con motivo y, si aplica, devolución del dinero). No borra
  // nada ni avisa al cliente automáticamente; se puede reactivar desde el detalle.
  const cancelar = (pedido: Pedido) => setCancelando(pedido)

  return <div>
    {!isSupabaseConfigured && <div className="preview-banner"><strong>Vista previa local:</strong> mostrando los pedidos de demostración de Hausline.</div>}
    <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between"><div><p className="eyebrow">Operaciones</p><h1 className="page-title">Pedidos</h1><p className="page-subtitle">Gestiona todos tus pedidos en un solo lugar.</p></div><div className="flex flex-wrap gap-2">{esAdmin && borradores.length > 0 && <button type="button" className="subtle-button px-4 text-amber-200!" onClick={() => setBorradoresOpen(true)}><FileClock size={16} /> Borradores ({borradores.length})</button>}<button type="button" className="subtle-button px-4" onClick={() => setListaOpen(true)}><ClipboardList size={16} /> Lista de compra{porPedir ? ` (${porPedir})` : ''}</button>{esAdmin && <button type="button" className="subtle-button px-4" onClick={() => setPagoOpen(true)}><CircleDollarSign size={16} /> Pagar al proveedor</button>}{esAdmin && <button type="button" className="subtle-button px-4" onClick={() => setEnvioOpen(true)}><Truck size={16} /> Repartir envío</button>}<button type="button" className="subtle-button px-4" onClick={() => exportarCSV(filtered)}><Download size={16} /> Exportar</button>{esAdmin && <Link to="/pedidos/nuevo?original=1" className="subtle-button px-4"><BadgeCheck size={16} /> Pedido original</Link>}{esAdmin && <Link to="/pedidos/nuevo" className="primary-button px-5"><Plus size={18} /> Nuevo pedido</Link>}</div></div>
    <section className="mt-7 grid grid-cols-2 gap-3 sm:grid-cols-4">{enPendientes ? <>
        <MiniMetric label="Pendientes" value={delMes.filter((p) => !['entregado','cancelado'].includes(p.estado)).length} icon={Boxes} tone="blue" />
        <MiniMetric label="Con saldo" value={delMes.filter((p) => !['entregado','cancelado'].includes(p.estado) && p.saldo > 0).length} icon={CircleDollarSign} tone="danger" />
        <MiniMetric label="Pagados sin entregar" value={delMes.filter((p) => !['entregado','cancelado'].includes(p.estado) && p.saldo <= 0).length} icon={CheckCircle2} tone="emerald" />
        <MiniMetric label="Total (histórico)" value={delMes.length} icon={CalendarDays} />
      </> : <>
        <MiniMetric label="Total del mes" value={delMes.length} icon={Boxes} />
        <MiniMetric label="Activos" value={delMes.filter((p) => !['entregado','cancelado'].includes(p.estado)).length} icon={CalendarDays} tone="blue" />
        <MiniMetric label="Completados" value={delMes.filter((p) => p.estado === 'entregado').length} icon={CheckCircle2} tone="emerald" />
        <MiniMetric label="Cancelados" value={delMes.filter((p) => p.estado === 'cancelado').length} icon={XCircle} tone="danger" />
      </>}</section>
    <div className="mt-6 flex flex-col gap-3 sm:flex-row"><div className="relative max-w-lg flex-1"><Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" size={18} /><input className="search-input" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Código, cliente, WhatsApp o producto" /></div><select className="select-input sm:w-52!" value={mes} onChange={(e) => setMes(e.target.value)} aria-label="Filtro de pedidos"><option value="pendientes">🕐 Pendientes · todos los meses</option>{meses.map((m) => <option key={m} value={m}>{capitalizar(mesLabel(m))}</option>)}</select><select className="select-input sm:w-48!" value={orden} onChange={(e) => setOrden(e.target.value as Orden)} aria-label="Ordenar pedidos">{(Object.keys(ORDENES) as Orden[]).map((o) => <option key={o} value={o}>{ORDENES[o].label}</option>)}</select></div>
    <div className="sin-barra -mx-1 mt-3 flex gap-1 overflow-x-auto px-1 pb-1 lg:flex-wrap" role="tablist" aria-label="Filtrar por estado">
      <Pestana activa={estado === 'todos'} onClick={() => setEstado('todos')} texto="Activos" n={activosN} />
      {[...ESTADOS_PEDIDO, { value: 'incidencia' as EstadoPedido, label: 'Requiere atención' }, { value: 'cancelado' as EstadoPedido, label: 'Cancelados' }].filter((item) => (porEtapa.get(item.value) ?? 0) > 0 || estado === item.value).map((item) => <Pestana key={item.value} activa={estado === item.value} onClick={() => setEstado(item.value)} texto={item.label} n={porEtapa.get(item.value) ?? 0} alerta={item.value === 'incidencia'} />)}
      <span className="mx-1 w-px shrink-0 bg-line" />
      <Pestana activa={soloSaldo} onClick={() => setSoloSaldo(!soloSaldo)} texto="Con saldo" icono />
    </div>
    {esAdmin && <BorradoresModal open={borradoresOpen} borradores={borradores} onClose={() => setBorradoresOpen(false)} onCambio={cargarBorradores} />}
    {esAdmin && <PagoProveedorLoteModal open={pagoOpen} pedidos={pedidos} onClose={() => setPagoOpen(false)} onPagado={refrescar} />}
    {esAdmin && <RepartirEnvioPedidosModal open={envioOpen} pedidos={pedidos} onClose={() => setEnvioOpen(false)} onListo={refrescar} />}
    <ListaCompraModal open={listaOpen} pedidos={pedidos} onClose={() => setListaOpen(false)} onMarcados={(ids, notas) => setPedidos((all) => all.map((p) => ids.includes(p.id) ? { ...p, notas_internas: notas.get(p.id) ?? `[EN_LISTA_PROVEEDOR] ${p.notas_internas ?? ''}`.trim() } : p))} />
    {loading ? <div className="mt-5 h-80 animate-pulse rounded-2xl border border-line bg-panel" /> : <>
      {filtered.length === 0 ? <div className="mt-6 grid min-h-64 place-items-center rounded-2xl border border-dashed border-line text-center"><div><Boxes className="mx-auto text-muted" /><h2 className="mt-3 font-semibold">{enPendientes ? 'No tienes pedidos pendientes' : `Sin pedidos en ${capitalizar(mesLabel(mes))}`}</h2><p className="mt-1 text-sm text-muted">{enPendientes ? 'Todo entregado 🎉 Elige un mes para ver el historial.' : 'Prueba otro mes, término o filtro.'}</p></div></div> : <>
        <div className="mt-5 grid gap-3 md:hidden">{filtered.map((pedido) => <OrderCard pedido={pedido} onDelete={() => void remove(pedido)} onCancel={() => void cancelar(pedido)} key={pedido.id} />)}</div>
        <div className="mt-5 hidden overflow-hidden rounded-2xl border border-line bg-panel md:block"><table className="data-table"><thead><tr><th>Pedido</th><th>Cliente</th><th>Estado</th><th>Total / saldo</th><th>Recuento</th><th>Acciones</th></tr></thead><tbody>{filtered.map((pedido) => <PedidoRow pedido={pedido} onDelete={() => void remove(pedido)} onCancel={() => void cancelar(pedido)} key={pedido.id} />)}</tbody></table></div>
      </>}
      {estado === 'todos' && !enPendientes && cancelados.length > 0 && <details className="group mt-6 rounded-2xl border border-line bg-panel/60">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3.5 text-sm font-semibold"><span className="flex items-center gap-2 text-muted"><Ban size={16} className="text-red-300" /> Cancelados de {capitalizar(mesLabel(mes))} <span className="rounded-full bg-white/[0.06] px-2 py-0.5 text-xs">{cancelados.length}</span></span><ChevronDown size={16} className="text-muted transition group-open:rotate-180" /></summary>
        <div className="border-t border-line p-3">
          <div className="grid gap-3 md:hidden">{cancelados.map((pedido) => <OrderCard pedido={pedido} onDelete={() => void remove(pedido)} onCancel={() => void cancelar(pedido)} key={pedido.id} />)}</div>
          <div className="hidden overflow-hidden rounded-xl border border-line md:block"><table className="data-table"><tbody>{cancelados.map((pedido) => <PedidoRow pedido={pedido} onDelete={() => void remove(pedido)} onCancel={() => void cancelar(pedido)} key={pedido.id} />)}</tbody></table></div>
        </div>
      </details>}
    </>}
    {cancelando && <CancelarPedidoModal pedido={cancelando} open onClose={() => setCancelando(null)} onDone={(updated) => setPedidos((current) => current.map((item) => item.id === updated.id ? { ...item, ...updated } : item))} />}
  </div>
}

const MINI_TONE = { blue: 'text-sky-300', emerald: 'text-emerald-300', danger: 'text-red-300' } as const
function MiniMetric({ label, value, icon: Icon, tone }: { label: string; value: number; icon: typeof Boxes; tone?: keyof typeof MINI_TONE }) { return <div className="flex items-center gap-3 rounded-xl border border-line bg-panel p-3 sm:p-4"><span className={`grid size-9 shrink-0 place-items-center rounded-lg bg-white/[0.04] ${tone ? MINI_TONE[tone] : 'text-muted'}`}><Icon size={18} /></span><div><strong className="block text-xl">{value}</strong><span className="text-[11px] text-muted">{label}</span></div></div> }

// Primer producto del pedido y su nombre para la lista (con "+N" si hay varios).
// Solo productos reales: el envío rápido / delivery es un cargo, no cuenta como producto (+1).
const productosDe = (p: Pedido) => (p.pedido_items ?? []).filter((i) => !esLineaEnvio(i))
const primerItem = (p: Pedido) => productosDe(p)[0]
const nombreProducto = (p: Pedido) => { const items = productosDe(p); if (!items.length) return 'Sin productos'; return items.length > 1 ? `${items[0].producto} +${items.length - 1}` : items[0].producto }

// Mes (YYYY-MM) al que pertenece el pedido (por fecha del pedido) y utilidades para el selector.
const mesDe = (p: Pedido) => String(p.fecha_pedido || p.created_at || '').slice(0, 7)
const mesActual = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` }
const mesLabel = (ym: string) => { const [y, m] = ym.split('-').map(Number); if (!y || !m) return ym; return new Intl.DateTimeFormat('es-NI', { month: 'long', year: 'numeric' }).format(new Date(y, m - 1, 1)) }
const capitalizar = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
// ¿El pedido coincide con el término de búsqueda? (código, cliente, WhatsApp o producto)
const coincide = (p: Pedido, term: string) => !term || [p.codigo, p.clientes?.nombre, p.clientes?.whatsapp, ...(p.pedido_items?.flatMap((i) => [i.producto, i.codigo_producto, i.marca, i.talla]) ?? [])].some((v) => v?.toLowerCase().includes(term)) || (term.replace(/D/g, '').length >= 4 && (p.clientes?.whatsapp ?? '').replace(/D/g, '').includes(term.replace(/D/g, '')))

// Orden de la lista (se recuerda al volver).
const fechaDe = (p: Pedido) => String(p.fecha_pedido || p.created_at || '')
const ORDENES = {
  recientes: { label: 'Más recientes', fn: (a: Pedido, b: Pedido) => fechaDe(b).localeCompare(fechaDe(a)) },
  antiguos: { label: 'Más antiguos', fn: (a: Pedido, b: Pedido) => fechaDe(a).localeCompare(fechaDe(b)) },
  llegada: { label: 'Llegan antes', fn: (a: Pedido, b: Pedido) => String(a.fecha_estimada || '9999').localeCompare(String(b.fecha_estimada || '9999')) },
  saldo: { label: 'Mayor saldo', fn: (a: Pedido, b: Pedido) => Number(b.saldo) - Number(a.saldo) },
  cliente: { label: 'Cliente A → Z', fn: (a: Pedido, b: Pedido) => (a.clientes?.nombre ?? '').localeCompare(b.clientes?.nombre ?? '', 'es') },
} as const
type Orden = keyof typeof ORDENES
function Pestana({ activa, onClick, texto, n, alerta, icono }: { activa: boolean; onClick: () => void; texto: string; n?: number; alerta?: boolean; icono?: boolean }) {
  return <button type="button" role="tab" aria-selected={activa} onClick={onClick} className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${activa ? 'border-accent bg-accent text-app' : alerta ? 'border-red-400/40 text-red-200 hover:bg-red-400/10' : 'border-line text-muted hover:border-white/25 hover:text-white'}`}>{icono && <CircleDollarSign size={13} />}{texto}{n != null && <span className={`rounded-full px-1.5 text-[10px] ${activa ? 'bg-black/15' : 'bg-white/[.06]'}`}>{n}</span>}</button>
}

// Recuento del pedido: cuántos días lleva desde que se hizo, cuándo llega aprox. y cuántos faltan
// (o cuánto se pasó). La barrita = días que lleva sobre el total estimado.
const diaLocal = (v: string) => { const [y, m, d] = v.slice(0, 10).split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1) }
const difDias = (a: Date, b: Date) => Math.round((b.getTime() - a.getTime()) / 86400000)
const plural = (n: number) => n + (n === 1 ? ' día' : ' días')
const YA_AQUI: EstadoPedido[] = ['disponible_entrega', 'pagado', 'empaquetado']
function recuentoDe(pedido: Pedido): { titulo: string; detalle: string; tono: string; pct: number | null } {
  const hoy = new Date(); hoy.setHours(0, 0, 0, 0)
  const inicio = diaLocal(String(pedido.fecha_pedido || pedido.created_at || ''))
  const lleva = Math.max(0, difDias(inicio, hoy))
  const titulo = 'Lleva ' + plural(lleva)
  if (pedido.estado === 'cancelado') return { titulo: 'Cancelado', detalle: 'Duró ' + plural(lleva), tono: 'var(--tono-neutro)', pct: null }
  if (pedido.estado === 'entregado') { const fin = new Date(pedido.updated_at); fin.setHours(0, 0, 0, 0); return { titulo: 'Entregado', detalle: 'Tomó ' + plural(Math.max(0, difDias(inicio, fin))), tono: 'var(--tono-ok)', pct: 100 } }
  if (YA_AQUI.includes(pedido.estado)) return { titulo, detalle: 'Ya llegó · listo para entregar', tono: 'var(--tono-ok)', pct: 100 }
  if (!pedido.fecha_estimada) return { titulo, detalle: 'Sin fecha estimada', tono: 'var(--tono-neutro)', pct: null }
  const est = diaLocal(pedido.fecha_estimada)
  const faltan = difDias(hoy, est)
  const total = Math.max(1, difDias(inicio, est))
  const fecha = new Intl.DateTimeFormat('es-NI', { day: 'numeric', month: 'short' }).format(est)
  if (faltan < 0) return { titulo, detalle: 'Se pasó ' + plural(-faltan) + ' (' + fecha + ')', tono: 'var(--tono-tarde)', pct: 100 }
  return { titulo, detalle: faltan === 0 ? 'Llega hoy aprox.' : 'Faltan ' + plural(faltan) + ' · ' + fecha, tono: faltan <= 3 ? 'var(--tono-pronto)' : 'var(--tono-info)', pct: Math.min(100, Math.round((lleva / total) * 100)) }
}
// Con <div> y estilos en línea: los <span> de .data-table traen color/tamaño propios.
function Recuento({ pedido, derecha = false }: { pedido: Pedido; derecha?: boolean }) {
  const r = recuentoDe(pedido)
  return <div style={{ minWidth: 140, textAlign: derecha ? 'right' : 'left' }}>
    <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-white)' }}>{r.titulo}</div>
    <div style={{ fontSize: 11, color: r.tono, marginTop: 2 }}>{r.detalle}</div>
    {r.pct != null && <div style={{ marginTop: 6, marginLeft: derecha ? 'auto' : 0, height: 4, borderRadius: 4, background: 'var(--color-line)', overflow: 'hidden', maxWidth: 150 }}><div style={{ width: Math.max(4, r.pct) + '%', height: '100%', borderRadius: 4, background: r.tono }} /></div>}
  </div>
}

// Fila de la tabla de pedidos (se reutiliza en la lista principal y en el apartado de cancelados).
function PedidoRow({ pedido, onDelete, onCancel }: { pedido: Pedido; onDelete: () => void; onCancel: () => void }) {
  const { esAdmin } = useAuth()
  return <tr><td><div className="flex items-center gap-3"><ProductThumb pedido={pedido} /><div className="min-w-0"><strong>{pedido.codigo}{pedido.es_original && <OriginalTag />}</strong><span>{nombreProducto(pedido)}</span>{primerItem(pedido)?.talla && <span>Talla: {primerItem(pedido)?.talla}</span>}</div></div></td><td><strong>{pedido.clientes?.nombre ?? 'Sin cliente'}</strong><span>{pedido.clientes?.whatsapp}</span></td><td><Status estado={pedido.estado} /></td><td><strong>${Number(pedido.total).toFixed(2)}</strong><span className={pedido.saldo > 0 ? 'text-amber-300!' : 'text-[#62eaa0]!'}>{pedido.saldo > 0 ? `Saldo $${Number(pedido.saldo).toFixed(2)}` : 'Pagado'}</span></td><td><Recuento pedido={pedido} /></td><td><div className="flex justify-end gap-1.5"><Link to={`/pedidos/${pedido.id}`} className="table-action table-action-open" aria-label="Abrir pedido"><ArrowUpRight size={17} /></Link>{esAdmin && pedido.estado !== 'cancelado' && <button className="table-action" onClick={onCancel} aria-label="Cancelar pedido" title="Cancelar pedido"><Ban size={17} /></button>}{esAdmin && <button className="table-action table-action-danger" onClick={onDelete} aria-label="Eliminar pedido"><Trash2 size={17} /></button>}</div></td></tr>
}

// Exporta los pedidos que se están viendo (ya filtrados) a un CSV descargable.
function exportarCSV(pedidos: Pedido[]) {
  if (!pedidos.length) return
  const filas = [['Codigo', 'Cliente', 'WhatsApp', 'Estado', 'Total', 'Saldo', 'Actualizado'],
    ...pedidos.map((p) => [p.codigo, p.clientes?.nombre ?? '', p.clientes?.whatsapp ?? '', estadoLabel(p.estado), Number(p.total).toFixed(2), Number(p.saldo).toFixed(2), new Date(p.updated_at).toISOString().slice(0, 10)])]
  const csv = filas.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\r\n')
  const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a'); a.href = url; a.download = `pedidos-${new Date().toISOString().slice(0, 10)}.csv`; a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
export function Status({ estado }: { estado: EstadoPedido }) { return <span className={`status-badge status-${estadoTone(estado)}`}>{estadoLabel(estado)}</span> }
// Miniatura del primer producto con foto (del catálogo); si no hay, muestra un ícono.
function ProductThumb({ pedido, size = 44 }: { pedido: Pedido; size?: number }) {
  const item = productosDe(pedido).find((i) => i.imagen) ?? productosDe(pedido)[0]
  const cantidad = pedido.pedido_items?.reduce((sum, i) => sum + Number(i.cantidad || 1), 0) ?? 0
  const style = { width: size, height: size }
  const foto = resolverImagenCatalogo(item?.imagen)
  if (foto) return <div className="relative shrink-0 overflow-hidden rounded-xl bg-white/[0.04]" style={style}><img src={foto} alt="" loading="lazy" className="size-full object-cover" />{cantidad > 1 && <span className="absolute bottom-0 right-0 rounded-tl-md bg-app/85 px-1 text-[10px] font-semibold leading-tight text-white">{cantidad}</span>}</div>
  return <div className="grid shrink-0 place-items-center rounded-xl bg-white/[0.04] text-muted" style={style}><Package size={Math.round(size * 0.42)} /></div>
}
// Marca de pedido de producto ORIGINAL (comprado en una tienda en línea, sin control de calidad).
function OriginalTag() { return <span className="ml-2 inline-block rounded-full border border-accent/40 px-1.5 py-px align-middle text-[10px] font-semibold tracking-normal text-accent">Original</span> }
function OrderCard({ pedido, onDelete, onCancel }: { pedido: Pedido; onDelete: () => void; onCancel: () => void }) { const { esAdmin } = useAuth(); return <article className="rounded-2xl border border-line bg-panel p-4"><div className="flex items-start justify-between gap-3"><Link to={`/pedidos/${pedido.id}`} className="flex min-w-0 flex-1 items-center gap-3"><ProductThumb pedido={pedido} size={40} /><div className="min-w-0"><strong className="text-sm tracking-wide">{pedido.codigo}{pedido.es_original && <OriginalTag />}</strong><p className="mt-1 truncate text-xs text-muted">{pedido.clientes?.nombre}</p></div></Link><div className="flex gap-1.5"><Link to={`/pedidos/${pedido.id}`} className="table-action table-action-open" aria-label="Abrir pedido"><ArrowUpRight size={17} /></Link>{esAdmin && pedido.estado !== 'cancelado' && <button className="table-action" onClick={onCancel} aria-label="Cancelar pedido" title="Cancelar pedido"><Ban size={17} /></button>}{esAdmin && <button className="table-action table-action-danger" onClick={onDelete} aria-label="Eliminar pedido"><Trash2 size={17} /></button>}</div></div><Link to={`/pedidos/${pedido.id}`} className="block"><div className="mt-4 flex items-start justify-between gap-3"><Status estado={pedido.estado} /><Recuento pedido={pedido} derecha /></div><div className="mt-4"><p className="truncate text-xs text-white/90">{nombreProducto(pedido)}</p>{primerItem(pedido)?.talla && <p className="mt-0.5 text-[11px] text-muted">Talla: {primerItem(pedido)?.talla}</p>}</div><div className="mt-3 flex items-end justify-between border-t border-line pt-3"><div><span className="block text-[10px] uppercase tracking-wider text-muted">Total</span><strong>${Number(pedido.total).toFixed(2)}</strong></div><div className="text-right"><span className="block text-[10px] uppercase tracking-wider text-muted">Saldo</span><strong className={pedido.saldo > 0 ? 'text-amber-300' : 'text-[#62eaa0]'}>${Number(pedido.saldo).toFixed(2)}</strong></div></div></Link></article> }
