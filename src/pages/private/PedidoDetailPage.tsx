import { RefreshCw, AlertTriangle, Ban, Banknote, Boxes, CalendarDays, Check, CheckCircle2, Clipboard, FileText, FolderUp, ImageUp, MessageCircle, Package, PackageCheck, Pencil, PiggyBank, Share2, Ticket, Truck, UserRound, Wallet, MapPin, X, Zap, BadgeCheck } from 'lucide-react'
import { esManagua } from '../../constants/nicaragua'
import { costoEleccion, envioSugerido, type EleccionEnvio } from '../../constants/cargotrans'
import { SelectorEnvioDepartamento } from '../../components/pedidos/SelectorEnvioDepartamento'
import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { PedidoArchivos } from '../../components/pedidos/PedidoArchivos'
import { EditarPedidoModal } from '../../components/pedidos/EditarPedidoModal'
import { FacturaModal } from '../../components/pedidos/FacturaModal'
import { DatosEntregaModal } from '../../components/pedidos/DatosEntregaCliente'
import { HistoriaModal } from '../../components/pedidos/HistoriaModal'
import { HistoriaOrdenModal } from '../../components/pedidos/HistoriaOrdenModal'
import { fraseSegunEstado, productosDeOrden } from '../../services/historiaOrden.service'
import { PedidoLogistica } from '../../components/pedidos/PedidoLogistica'
import { CuentaSelect, type DestinoPago } from '../../components/finanzas/CuentaSelect'
import { GananciaPedidoModal } from '../../components/finanzas/GananciaPedidoModal'
import { Volver } from '../../components/layout/Navegacion'
import { DireccionFichaCard } from '../../components/clientes/DireccionFichaCard'
import { IngresoEnCuenta, INGRESO_VACIO, type Ingreso } from '../../components/finanzas/IngresoEnCuenta'
import { Modal } from '../../components/ui/Modal'
import { ESTADOS_ITEM, estadoLabelPedido, estadosDelPedido, etapaBase, mensajeWhatsAppEstado, mensajeWhatsAppReaparicion, motivoCancelacionLabel } from '../../constants/orders'
import { CancelarPedidoModal } from '../../components/pedidos/CancelarPedidoModal'
import { DEMO_PEDIDOS } from '../../data/demo'
import { isSupabaseConfigured } from '../../lib/supabase'
import { cambioGarantiaDe, idPedidoPorCodigo, actualizarEstadoItem, actualizarEstadoPedido, anotarUltimoHistorial, actualizarPedidoCompleto, agregarEnvioPedido, cobrarPedido, esLineaEnvio, esLineaEnvioRapido, esPagaAlRecibir, marcarPagaAlRecibir, esRetiroTienda, marcarRetiroTienda, RETIRO_TIENDA, obtenerDisponibleDesde, obtenerPedido, pagarProveedorPedido, pasarPedidoAStock, sugerirCostoPedido, type CostoSugerido, type PagoProveedorInput, actualizarImagenItem, guardarOriginalPedido, limpiarDatosOriginal, type DatosOriginal } from '../../services/pedidos.service'
import { useAuth } from '../../contexts/AuthContext'
import type { FacturaData } from '../../services/factura.service'
import { obtenerTipoCambio, registrarGasto } from '../../services/comercial.service'
import { ComprobanteSaldoCard } from '../../components/pedidos/ComprobanteSaldoCard'
import { archivarComprobanteDrive, archivarPedidoDrive } from '../../services/archivos.service'
import { subirImagenCatalogo } from '../../services/catalogoImagenes.service'
import { MoneyField } from '../../components/ui/MoneyField'
import { aUsd } from '../../utils/money'
import type { EstadoItem, EstadoPedido, Moneda, Pedido, PedidoItem } from '../../types/domain'
import { costoRealPedido, envioClientePasaLargo } from '../../utils/pedidoCosto'
import { resolverImagenCatalogo } from '../../utils/catalogoImagen'
import { whatsappUrl } from '../../utils/whatsapp'
import { CARGO_BODEGA_DIARIO, DIAS_GRACIA_BODEGA, calcularCargoBodega, type CargoBodega } from '../../utils/bodega'
import { Status } from './PedidosPage'
import { urlSeguimientoCliente } from '../../utils/seguimientoUrl'
import { DireccionesClienteCard } from '../../components/clientes/DireccionesClienteCard'
import { haceCuanto, marcarAvisoDisponible } from '../../services/entregas.service'
import { costoEnvioPedido, direccionesDeCliente, tarifasDelivery, type DireccionCliente, type TarifaDelivery } from '../../services/direccionesCliente.service'

// Arma las líneas de la factura desde los ítems del pedido. Si el TOTAL del pedido es
// mayor que la suma de los ítems (típico en encargos web con envío rápido: el recargo va
// en el total pero no como línea), agrega una línea "Envío rápido" por la diferencia para
// que la factura cuadre y muestre el envío.
function facturaItemsDePedido(pedido: Pedido): FacturaData['items'] {
  const items = (pedido.pedido_items ?? []).map((item) => ({ producto: item.producto, detalle: [item.marca, item.talla, item.color].filter(Boolean).join(' · ') || undefined, cantidad: Number(item.cantidad || 1), precio: Number(item.precio_unitario || 0), codigo: item.codigo_producto, imagen: item.imagen }))
  const suma = items.reduce((total, item) => total + item.precio * item.cantidad, 0)
  // El total del pedido ya viene NETO del cupón/descuento: se suma de vuelta para que la
  // diferencia (envío rápido) no se confunda, y el descuento sale como su propia línea.
  const descuento = Math.round(Number(pedido.descuento || 0) * 100) / 100
  const diferencia = Math.round((Number(pedido.total || 0) + descuento - suma) * 100) / 100
  const yaTieneEnvio = items.some((item) => /env[íi]o r[áa]pido/i.test(item.producto))
  if (diferencia > 0.01 && !yaTieneEnvio) items.push({ producto: 'Envío rápido (15–20 días)', detalle: undefined, cantidad: 1, precio: diferencia, codigo: undefined, imagen: null })
  if (descuento > 0) items.push({ producto: pedido.cupon_codigo ? `Cupón ${pedido.cupon_codigo}` : 'Descuento', detalle: undefined, cantidad: 1, precio: -descuento, codigo: undefined, imagen: null })
  return items
}

export function PedidoDetailPage() {
  const { esAdmin } = useAuth()
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const cobroAbierto = useRef(false)
  const [pedido, setPedido] = useState<Pedido | null>(DEMO_PEDIDOS.find((item) => item.id === id) ?? DEMO_PEDIDOS[0])
  const [loading, setLoading] = useState(isSupabaseConfigured)
  const [estadoSeleccionado, setEstadoSeleccionado] = useState<EstadoPedido>(pedido?.estado ?? 'pedido_confirmado')
  const [notaEtapa, setNotaEtapa] = useState('')
  const [notaInternaEtapa, setNotaInternaEtapa] = useState('')
  const [savingStatus, setSavingStatus] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [paymentOpen, setPaymentOpen] = useState(false)
  const [paymentMethod, setPaymentMethod] = useState('Transferencia')
  const [comprobante, setComprobante] = useState<File | null>(null)
  const [archivandoDrive, setArchivandoDrive] = useState(false)
  // Datos de entrega del cliente: se abre solo al marcar "Disponible para entrega".
  const [datosEntregaOpen, setDatosEntregaOpen] = useState(false)
  const [preguntaPagoOpen, setPreguntaPagoOpen] = useState(false)
  // Ganancia del pedido: se muestra al registrar el pago o la entrega (después del comprobante).
  const [gananciaOpen, setGananciaOpen] = useState(false)
  const gananciaTrasFactura = useRef(false)
  // Direcciones de Mi cuenta + tarifas: para el costo de envío del aviso de disponible.
  const [envioDatos, setEnvioDatos] = useState<{ direcciones: DireccionCliente[]; tarifas: TarifaDelivery[]; cargado: boolean }>({ direcciones: [], tarifas: [], cargado: false })
  const [recargaEnvio, setRecargaEnvio] = useState(0)
  // Cobro: la cuenta manda la moneda (el cliente transfiere en C$ o US$). `montoUsd` es lo
  // que reduce el saldo del pedido (siempre en dólares); `montoCuenta` es lo que entró a la tarjeta.
  const [ingresoCobro, setIngresoCobro] = useState<Ingreso>(INGRESO_VACIO)
  const [factura, setFactura] = useState<FacturaData | null>(null)
  const [qualityPhotosReady, setQualityPhotosReady] = useState(false)
  const [tipoCambio, setTipoCambio] = useState(37)
  const [disponibleDesde, setDisponibleDesde] = useState<string | null>(null)
  const [cobrarBodega, setCobrarBodega] = useState(true)
  const [cobrarDestino, setCobrarDestino] = useState<EstadoPedido>('pagado')
  const [envioOpen, setEnvioOpen] = useState(false)
  const [envioMonto, setEnvioMonto] = useState('')
  const [envioNota, setEnvioNota] = useState('')
  // Cargotrans / Bus / Sin envío para clientes de departamento (llena el monto y el detalle solo).
  const [eleccionEnvio, setEleccionEnvio] = useState<EleccionEnvio | null>(null)
  const [cancelOpen, setCancelOpen] = useState(false)
  const [stockSaving, setStockSaving] = useState(false)
  const [verFactura, setVerFactura] = useState<FacturaData | null>(null)
  const [historiaOpen, setHistoriaOpen] = useState(false)
  const [historiaOrdenOpen, setHistoriaOrdenOpen] = useState(false)
  const [gastoOpen, setGastoOpen] = useState(false)
  const [proveedorOpen, setProveedorOpen] = useState(false)
  useEffect(() => { if (isSupabaseConfigured) void obtenerPedido(id).then(setPedido).catch(() => toast.error('No se pudo cargar el pedido.')).finally(() => setLoading(false)) }, [id])
  useEffect(() => { if (isSupabaseConfigured) void obtenerTipoCambio().then(setTipoCambio).catch(() => undefined) }, [])
  useEffect(() => { if (pedido) setEstadoSeleccionado(pedido.estado) }, [pedido])
  // Desde la pantalla Entregas ("Entregar y cobrar"): /pedidos/:id?cobrar=entregado abre el cobro de una vez.
  useEffect(() => {
    const destino = searchParams.get('cobrar')
    if (!pedido || loading || cobroAbierto.current || (destino !== 'entregado' && destino !== 'pagado')) return
    cobroAbierto.current = true
    setSearchParams({}, { replace: true })
    if (!esAdmin || pedido.estado === 'entregado' || pedido.estado === 'cancelado') return
    void (async () => {
      const desde = pedido.estado === 'disponible_entrega' && isSupabaseConfigured ? await obtenerDisponibleDesde(pedido.id).catch(() => null) : null
      const c = esPagaAlRecibir(pedido) ? 0 : calcularCargoBodega(desde)?.cargo ?? 0
      const totalUsd = Math.max(0, Math.max(0, Number(pedido.saldo)) + c)
      setCobrarDestino(destino); setCobrarBodega(c > 0); setIngresoCobro({ cuentaId: null, moneda: 'USD', montoUsd: totalUsd, montoCuenta: totalUsd }); setComprobante(null); setPaymentOpen(true)
    })()
  }, [pedido, loading, searchParams, setSearchParams, esAdmin])
  // Desde Entregas ("Ver ganancia" al marcar entregado): /pedidos/:id?ganancia=1
  useEffect(() => {
    if (!pedido || loading || !esAdmin || searchParams.get('ganancia') !== '1') return
    void Promise.resolve().then(() => { setSearchParams({}, { replace: true }); setGananciaOpen(true) })
  }, [pedido, loading, searchParams, setSearchParams, esAdmin])
  useEffect(() => {
    if (!isSupabaseConfigured || !pedido?.cliente_id) return
    let vivo = true
    void Promise.all([direccionesDeCliente(pedido.cliente_id).then((r) => r.direcciones).catch(() => []), tarifasDelivery().catch(() => [])])
      .then(([direcciones, tarifas]) => { if (vivo) setEnvioDatos({ direcciones, tarifas, cargado: true }) })
    return () => { vivo = false }
  }, [pedido?.cliente_id, recargaEnvio])
  // Solo mientras el pedido está disponible para entrega tiene sentido el cargo por
  // bodega: buscamos en el historial desde cuándo lo está para calcular lo acumulado.
  useEffect(() => { if (isSupabaseConfigured && pedido?.estado === 'disponible_entrega') void obtenerDisponibleDesde(pedido.id).then(setDisponibleDesde).catch(() => undefined); else setDisponibleDesde(null) }, [pedido?.id, pedido?.estado])
  if (loading) return <div className="h-96 animate-pulse rounded-2xl border border-line bg-panel" />
  if (!pedido) return <div className="grid min-h-96 place-items-center text-muted">Pedido no encontrado.</div>
  // "Paga al recibir": ya confirmó la entrega → sin cargo por bodega ni correos de saldo.
  const alRecibir = esPagaAlRecibir(pedido)
  const bodegaPedido = () => alRecibir ? null : calcularCargoBodega(disponibleDesde)
  const cambiarPagaAlRecibir = async (activo: boolean) => {
    try {
      const notas = isSupabaseConfigured ? await marcarPagaAlRecibir(pedido, activo) : activo ? '[PAGA_AL_RECIBIR]' : null
      setPedido((current) => current ? { ...current, notas_internas: notas } : current)
      toast.success(activo ? 'Paga al recibir: ya no le llegan correos de saldo ni de bodega.' : 'Listo: vuelven los recordatorios de saldo.')
      return true
    } catch { toast.error('No se pudo guardar.'); return false }
  }
  const retiro = esRetiroTienda(pedido)
  const cambiarRetiro = async (activo: boolean) => {
    if (!isSupabaseConfigured) return
    try {
      setPedido(await marcarRetiroTienda(pedido.id, activo, pedido.clientes?.nombre ?? 'Cliente'))
      toast.success(activo ? 'Retira en Plaza Puntaldía: sin envío.' : 'Quitado el retiro en tienda.')
    } catch (error) { toast.error(error instanceof Error ? error.message : 'No se pudo guardar.') }
  }
  // "Ya le avisé": al tocar Avisar disponibilidad queda anotado cuándo se le escribió.
  const anotarAviso = () => {
    if (!isSupabaseConfigured || pedido.estado !== 'disponible_entrega') return
    void marcarAvisoDisponible(pedido.id).then((cuando) => setPedido((current) => current ? { ...current, aviso_disponible_at: cuando } : current)).catch(() => undefined)
  }
  const copy = async (text: string, message: string) => { await navigator.clipboard.writeText(text); toast.success(message) }
  // Lo que se cobra en dólares (reduce el saldo). Sale del bloque de cuenta del cobro.
  const paymentAmount = ingresoCobro.montoUsd
  // Fija el monto del cobro por su valor en dólares (al abrir el modal y al sumar/quitar la
  // bodega), reconvirtiéndolo a la moneda de la cuenta ya elegida para que el campo cuadre.
  const fijarCobroUsd = (usd: number) => setIngresoCobro((cur) => {
    const tc = tipoCambio > 0 ? tipoCambio : 37
    const montoCuenta = cur.moneda === 'NIO' ? Math.ceil((usd * tc) / 10) * 10 : Math.round(usd * 100) / 100
    return { ...cur, montoUsd: Math.round(usd * 100) / 100, montoCuenta }
  })
  // Abre la pantalla de cobro (subir comprobante + elegir cuenta) para un destino dado.
  // 'pagado' registra el pago y congela la bodega SIN entregar todavía (para cuando el cliente
  // ya pagó pero la entrega es después); 'entregado' cobra al momento de entregar. Suma al
  // saldo el cargo por bodega acumulado.
  const iniciarCobro = (destino: 'pagado' | 'entregado') => {
    const c = bodegaPedido()?.cargo ?? 0
    const totalUsd = Math.max(0, Math.max(0, Number(pedido.saldo)) + c)
    setCobrarDestino(destino); setCobrarBodega(c > 0); setIngresoCobro({ cuentaId: null, moneda: 'USD', montoUsd: totalUsd, montoCuenta: totalUsd }); setComprobante(null); setPaymentOpen(true)
  }
  // forzar = ya se respondió la pregunta "¿ya pagó?" de Disponible para entrega.
  const updateStatus = async (forzar = false) => {
    if (estadoSeleccionado === pedido.estado) return toast.info('Selecciona una etapa diferente.')
    // El cobro y la entrega registran dinero (pagos/caja): solo el administrador. El operador
    // mueve las etapas operativas hasta "disponible para entrega".
    if (!esAdmin && (estadoSeleccionado === 'pagado' || estadoSeleccionado === 'entregado')) {
      return toast.error('El pago y la entrega los registra el administrador.')
    }
    // "Pagado" (o "Entregado" con saldo pendiente) abre la pantalla de cobro: suma el
    // cargo por bodega y el envío al saldo. "Pagado" además congela la bodega.
    if (estadoSeleccionado === 'pagado' || estadoSeleccionado === 'entregado') {
      const c = bodegaPedido()?.cargo ?? 0
      const saldoPend = Math.max(0, Number(pedido.saldo))
      if (!(estadoSeleccionado === 'entregado' && saldoPend <= 0.01 && c <= 0.01)) {
        iniciarCobro(estadoSeleccionado); return
      }
    }
    // "Disponible para entrega" con saldo: antes se pregunta si ya pagó. Si pagó, se registra el
    // pago (pasa a "Pagado" y le llega la factura PAGADA al instante); si no, se marca disponible y
    // en 1 hora le llega el correo con la factura del SALDO PENDIENTE.
    if (esAdmin && !forzar && estadoSeleccionado === 'disponible_entrega' && Number(pedido.saldo || 0) > 0.01) { setPreguntaPagoOpen(true); return }
    // "En preparación" es cuando se le compra al proveedor: el administrador registra cuánto
    // costó y de qué cuenta sale, para que se descuente de la caja. El operador solo mueve la
    // etapa (no ve ni registra finanzas).
    if (esAdmin && estadoSeleccionado === 'en_preparacion') { setProveedorOpen(true); return }
    setSavingStatus(true)
    try {
      const updated = isSupabaseConfigured ? await actualizarEstadoPedido(pedido.id, estadoSeleccionado) : { ...pedido, estado: estadoSeleccionado, updated_at: new Date().toISOString() }
      if (isSupabaseConfigured) await anotarUltimoHistorial(pedido.id, { nota: notaEtapa, notaInterna: notaInternaEtapa }).catch(() => toast.error('La etapa cambió, pero no se guardaron las notas.'))
      setNotaEtapa(''); setNotaInternaEtapa('')
      setPedido((current) => current ? { ...current, ...updated } : updated)
      if (estadoSeleccionado === 'disponible_entrega') setDatosEntregaOpen(true)
      if (esAdmin && estadoSeleccionado === 'entregado') setGananciaOpen(true)
      toast.success(estadoSeleccionado === 'disponible_entrega' ? (esPagaAlRecibir(updated) ? 'Pedido disponible. Paga al recibir: no le llegan correos de saldo.' : Number(updated.saldo ?? pedido.saldo ?? 0) > 0.01 ? 'Pedido disponible. En 1 hora le llega el correo con su factura de saldo pendiente.' : 'Pedido disponible. En 1 hora le llega el correo con su factura pagada.') : estadoSeleccionado === 'control_calidad' && qualityPhotosReady ? 'Control de calidad actualizado. El mensaje de WhatsApp está listo.' : 'Etapa del pedido actualizada.')
    } catch { toast.error('No se pudo actualizar la etapa.') }
    finally { setSavingStatus(false) }
  }
  const archivarEnDrive = async () => {
    if (!pedido) return
    setArchivandoDrive(true)
    try {
      const r = await archivarPedidoDrive(pedido.codigo)
      toast.success(`Archivado en Drive: ${r.archivos.join(' y ')}`, { description: r.carpeta, duration: 9000 })
    } catch (err) { toast.error(`No se pudo archivar en Drive: ${err instanceof Error ? err.message : 'error desconocido'}`, { duration: 15000 }) }
    finally { setArchivandoDrive(false) }
  }
  const confirmarCobro = async () => {
    if (paymentAmount > 0 && !ingresoCobro.cuentaId) return toast.error('Elegí a qué cuenta entra el pago.')
    if (paymentAmount > 0 && !comprobante) return toast.error('Subí la foto del comprobante de la transferencia para registrar el pago.')
    setSavingStatus(true)
    try {
      const info = bodegaPedido()
      const cargo = cobrarBodega ? info?.cargo ?? 0 : 0
      // El monto en córdobas entra tal cual a la tarjeta. Pero lo que CANCELA el saldo (en
      // dólares) lo ajustamos al pendiente exacto cuando la diferencia es solo el redondeo de
      // córdobas (< US$0.50), para que el saldo quede en cero y no se invente una línea de
      // "delivery" por unos centavos. Si recibiste claramente de más, se respeta como delivery.
      const pendiente = Math.round((Math.max(0, Number(pedido.saldo)) + cargo) * 100) / 100
      const montoUsdCobro = Math.abs(paymentAmount - pendiente) < 0.5 ? pendiente : paymentAmount
      await cobrarPedido(pedido.id, montoUsdCobro, paymentMethod, cobrarDestino, cargo, info?.diasCobrados ?? 0, { cuentaId: ingresoCobro.cuentaId, montoCuenta: ingresoCobro.montoCuenta })
      const refreshed = await obtenerPedido(pedido.id)
      setPedido(refreshed)
      setEstadoSeleccionado(cobrarDestino)
      setPaymentOpen(false)
      toast.success(cobrarDestino === 'pagado' ? 'Pago registrado. El cargo por bodega quedó congelado.' : 'Pedido entregado y pago registrado.')
      // Archiva el comprobante de la transferencia en la carpeta de Drive del pedido
      // (junto a la factura). Best-effort: si falla, el pago ya quedó registrado igual.
      if (comprobante) {
        try { await archivarComprobanteDrive(refreshed.codigo, comprobante, refreshed.fecha_pedido); toast.success('Comprobante archivado en Drive.') }
        catch (err) { toast.error(`El pago se registró, pero no se pudo archivar el comprobante en Drive: ${err instanceof Error ? err.message : 'error desconocido'}`, { duration: 12000 }) }
        setComprobante(null)
      }
      gananciaTrasFactura.current = true
      setFactura({
        codigo: refreshed.codigo,
        cliente: refreshed.clientes?.nombre ?? 'Cliente',
        whatsapp: refreshed.clientes?.whatsapp ?? null,
        fecha: new Date().toISOString().slice(0, 10),
        items: facturaItemsDePedido(refreshed),
        total: Number(refreshed.total || 0),
        abono: Number(refreshed.abono || 0),
        saldo: Number(refreshed.saldo || 0),
        variante: 'pago',
        metodoPago: paymentMethod || null,
      })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'No se pudo registrar el cobro.')
    } finally { setSavingStatus(false) }
  }
  // Abre "Agregar envío" ya lleno con el costo de la dirección del cliente (Mi cuenta). Si es
  // "a cotizar", queda vacío para escribirlo. El admin confirma antes de sumarlo al pedido.
  const usarEnvio = (costoUsd: number | null, detalle: string) => {
    // Sin tarifa y cliente de departamento: se propone Cargotrans según su dirección (editable).
    const cli = pedido?.clientes
    const sugerido = costoUsd == null && cli && (cli.departamento || cli.ciudad) && !esManagua(cli.departamento, cli.ciudad)
      ? costoEleccion(envioSugerido(cli.ciudad, cli.departamento), (cli.ciudad || cli.departamento || '').trim(), tipoCambio) : null
    setEleccionEnvio(null)
    setEnvioMonto(costoUsd != null ? String(costoUsd) : sugerido ? String(sugerido.usd) : '')
    setEnvioNota((sugerido ? sugerido.detalle : detalle).slice(0, 120))
    setEnvioOpen(true)
    if (costoUsd == null && !sugerido) toast.info('Esta dirección no tiene tarifa: escribí el costo del envío.')
  }
  const guardarEnvio = async () => {
    setSavingStatus(true)
    try {
      const refreshed = await agregarEnvioPedido(pedido.id, Number(envioMonto) || 0, envioNota)
      setPedido(refreshed)
      setEnvioOpen(false)
      toast.success(Number(envioMonto) > 0 ? 'Envío agregado al pedido. Ya aparece en el total y la factura.' : 'Envío quitado del pedido.')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'No se pudo agregar el envío.')
    } finally { setSavingStatus(false) }
  }
  // Tras registrar (u omitir) el pago al proveedor, avanza el pedido a "En preparación" y
  // refresca para que se vean el nuevo gasto y el costo real actualizados.
  const finalizarEnPreparacion = async () => {
    setProveedorOpen(false)
    setSavingStatus(true)
    try {
      if (isSupabaseConfigured) {
        await actualizarEstadoPedido(pedido.id, 'en_preparacion')
        const refreshed = await obtenerPedido(pedido.id)
        setPedido(refreshed)
      } else {
        setPedido((current) => current ? { ...current, estado: 'en_preparacion', updated_at: new Date().toISOString() } : current)
      }
      toast.success('Etapa actualizada a En preparación.')
    } catch { toast.error('No se pudo actualizar la etapa.') }
    finally { setSavingStatus(false) }
  }
  // Cambia la etapa de un producto (seguimiento por producto). Optimista: actualiza la vista
  // al instante y persiste en segundo plano.
  const cambiarEstadoItem = async (itemId: string, estado: EstadoItem) => {
    setPedido((current) => current ? { ...current, pedido_items: current.pedido_items?.map((it) => it.id === itemId ? { ...it, estado_item: estado } : it) } : current)
    try { if (isSupabaseConfigured) await actualizarEstadoItem(itemId, estado) }
    catch { toast.error('No se pudo actualizar el producto.') }
  }
  const pasarAStock = async () => {
    if (!window.confirm(`¿Pasar los productos de ${pedido.codigo} al inventario / stock? Quedarán disponibles para venta directa.`)) return
    setStockSaving(true)
    try { const n = await pasarPedidoAStock(pedido.id); toast.success(`${n} ${n === 1 ? 'producto pasó' : 'productos pasaron'} a stock. Los ves en Inventario.`) }
    catch (error) { toast.error(error instanceof Error ? error.message : 'No se pudo pasar a stock.') }
    finally { setStockSaving(false) }
  }
  // Abre la MISMA factura/comprobante que se le envía al cliente, para descargarla o
  // reenviarla desde el panel cuando haga falta (no solo al momento de cobrar).
  // comoPagado = imprimir por adelantado el comprobante YA pagado (total = pago recibido,
  // saldo 0), aunque el pedido todavía tenga saldo pendiente, para tenerlo listo antes.
  const abrirFactura = (comoPagado = false) => {
    const total = Number(pedido.total || 0)
    const pagado = comoPagado || Number(pedido.saldo || 0) <= 0.01
    setVerFactura({
      codigo: pedido.codigo,
      cliente: pedido.clientes?.nombre ?? 'Cliente',
      whatsapp: pedido.clientes?.whatsapp ?? null,
      fecha: pedido.fecha_pedido || new Date().toISOString().slice(0, 10),
      items: facturaItemsDePedido(pedido),
      total,
      abono: comoPagado ? total : Number(pedido.abono || 0),
      saldo: comoPagado ? 0 : Number(pedido.saldo || 0),
      variante: pagado ? 'pago' : 'compra',
      metodoPago: pedido.metodo_pago ?? null,
    })
  }
  const publicUrl = urlSeguimientoCliente(pedido.codigo)
  const qualityMessageReady = pedido.estado === 'control_calidad' && qualityPhotosReady
  // Costo del envío para el aviso de disponible (línea del pedido > tienda > dirección > ficha > zona).
  const envioAviso = costoEnvioPedido(pedido, envioDatos.direcciones, envioDatos.tarifas, tipoCambio)
  const whatsappMessage = mensajeWhatsAppEstado(pedido.estado, { nombre: pedido.clientes?.nombre, codigo: pedido.codigo, url: publicUrl, saldo: Number(pedido.saldo), fotosCalidad: qualityMessageReady, tipoCambio, departamento: pedido.entrega_direccion?.departamento || pedido.clientes?.departamento, ciudad: pedido.entrega_direccion?.ciudad || pedido.clientes?.ciudad, envio: envioAviso, pagaAlRecibir: alRecibir, original: pedido.es_original ? { tienda: pedido.tienda_original, pedidoTienda: pedido.pedido_tienda, rastreo: pedido.rastreo_tienda, url: pedido.url_rastreo_tienda } : null })
  const costoReal = costoRealPedido(pedido)
  // El envío que paga el cliente no es ganancia (se le entrega al mensajero): se descuenta.
  const envioCliente = envioClientePasaLargo(pedido)
  const gananciaEstimada = pedido.total - costoReal - envioCliente
  const cargoBodega = bodegaPedido()
  const cordobasBodega = cargoBodega ? Math.ceil((cargoBodega.cargo * (tipoCambio > 0 ? tipoCambio : 37)) / 10) * 10 : 0
  const recordatorioBodega = cargoBodega?.activo
    ? `Hola${pedido.clientes?.nombre ? `, ${pedido.clientes.nombre}` : ''}. Le recordamos que su pedido ${pedido.codigo} está *disponible para entrega* desde hace ${cargoBodega.dias} días. Como superó los ${DIAS_GRACIA_BODEGA} días de gracia, se acumula un cargo por bodega de *US$ ${cargoBodega.cargo.toFixed(2)} (≈ C$ ${cordobasBodega})* — US$ ${CARGO_BODEGA_DIARIO} por cada día extra que sigue en bodega. Coordinemos su entrega y pago para que no siga subiendo. Puede rastrear su pedido aquí: ${publicUrl}`
    : ''
  // Productos "de verdad" para el seguimiento por producto: se excluyen las líneas de
  // envío/delivery (son un cargo, no algo que se rastree por etapa). El selector y la barra
  // por producto solo tienen sentido con >1 producto real.
  const productosSeguibles = (pedido.pedido_items ?? []).filter((it) => !esLineaEnvio(it))
  const seguimientoPorProducto = productosSeguibles.length > 1
  return <div>
    <Volver destino="/pedidos" />
    <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
      <div><div className="flex flex-wrap items-center gap-3"><h1 className="text-3xl font-semibold tracking-tight">{pedido.codigo}</h1><Status estado={pedido.estado} />{pedido.envio_rapido && <span className="inline-flex items-center gap-1 rounded-full bg-accent/15 px-2.5 py-1 text-[11px] font-semibold text-accent"><Zap size={12} /> Envío rápido</span>}{pedido.es_original && <span className="inline-flex items-center gap-1 rounded-full border border-accent/40 px-2.5 py-1 text-[11px] font-semibold text-accent"><BadgeCheck size={12} /> Original</span>}</div><p className="mt-2 text-sm text-muted">Creado el {new Intl.DateTimeFormat('es-NI', { dateStyle: 'long' }).format(new Date(pedido.fecha_pedido + 'T12:00:00'))}</p></div>
      <div className="flex flex-wrap gap-2"><button className="subtle-button" onClick={() => void copy(pedido.codigo, 'Código copiado.')}><Clipboard size={16} /> Copiar código</button><button className="subtle-button" onClick={() => void copy(publicUrl, 'Enlace público copiado.')}><Check size={16} /> Copiar enlace</button><button className={['disponible_entrega', 'pagado', 'empaquetado'].includes(pedido.estado) ? 'primary-button px-4' : 'subtle-button px-4'} onClick={() => setDatosEntregaOpen(true)}><MapPin size={16} /> Datos de entrega</button>{pedido.clientes?.whatsapp && <a className="primary-button px-4" href={whatsappUrl(pedido.clientes.whatsapp, whatsappMessage)} target="_blank" rel="noreferrer" onClick={anotarAviso} title={pedido.aviso_disponible_at ? `Ya le avisaste ${haceCuanto(pedido.aviso_disponible_at)}` : undefined}><MessageCircle size={17} /> {pedido.estado === 'disponible_entrega' ? (pedido.aviso_disponible_at ? `Volver a avisar · avisado ${haceCuanto(pedido.aviso_disponible_at)}` : 'Avisar disponibilidad') : qualityMessageReady ? 'Avisar control de calidad' : 'WhatsApp'}</a>}{pedido.estado === 'entregado' && <button className="subtle-button px-4" onClick={() => setHistoriaOpen(true)}><Share2 size={16} /> Compartir en historia</button>}{pedido.estado !== 'cancelado' && <button className="subtle-button px-4" onClick={() => setHistoriaOrdenOpen(true)}><Share2 size={16} /> Historia de la orden</button>}{esAdmin && pedido.estado !== 'cancelado' && pedido.estado !== 'entregado' && <button className="subtle-button px-4 text-red-300 hover:text-red-200" onClick={() => setCancelOpen(true)}><Ban size={16} /> Cancelar</button>}</div>
    </div>
    {pedido.estado === 'cancelado' && <ReaparicionPanel pedido={pedido} whatsapp={pedido.clientes?.whatsapp} stockSaving={stockSaving} onStock={() => void pasarAStock()} />}
    {pedido.estado === 'disponible_entrega' && cargoBodega && <BodegaAviso info={cargoBodega} cordobas={cordobasBodega} whatsapp={pedido.clientes?.whatsapp} mensaje={recordatorioBodega} />}
    <div className="mt-7 grid gap-5 xl:grid-cols-[1.5fr_.75fr]">
      <div className="min-w-0 space-y-5">
        <section className="form-section"><div><h2 className="flex items-center gap-2 font-semibold"><CheckCircle2 size={18} className="text-accent" /> Actualizar etapa</h2><p className="mt-2 text-xs leading-5 text-muted">Toca una etapa para seleccionarla y confirma el cambio. Las etapas de transporte también pueden avanzar desde Logística.</p></div>
          <EtapaTracker actual={pedido.estado} seleccionado={estadoSeleccionado} onSelect={setEstadoSeleccionado} original={pedido.es_original} />
          {estadoSeleccionado !== pedido.estado && estadoSeleccionado !== 'pagado' && estadoSeleccionado !== 'entregado' && estadoSeleccionado !== 'en_preparacion' && <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <label className="form-field"><span>Nota para el cliente (opcional)</span><input value={notaEtapa} maxLength={300} onChange={(e) => setNotaEtapa(e.target.value)} placeholder="La ve en Mi cuenta" /></label>
            <label className="form-field"><span>Nota interna (opcional)</span><input value={notaInternaEtapa} maxLength={500} onChange={(e) => setNotaInternaEtapa(e.target.value)} placeholder="Solo la ve el equipo" /></label>
          </div>}
          <div className="mt-5 flex flex-col gap-3 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-muted">{estadoSeleccionado === pedido.estado ? 'Selecciona una etapa diferente para actualizar.' : <>Cambiarás de <strong className="text-white">{estadoLabelPedido(pedido.estado, pedido.es_original)}</strong> a <strong className="text-accent">{estadoLabelPedido(estadoSeleccionado, pedido.es_original)}</strong>.</>}</p>
            <button className="primary-button px-5" onClick={() => void updateStatus()} disabled={savingStatus || estadoSeleccionado === pedido.estado}>{savingStatus ? 'Guardando…' : estadoSeleccionado === 'pagado' ? 'Registrar pago' : estadoSeleccionado === 'entregado' ? 'Confirmar entrega' : 'Confirmar etapa'}</button>
          </div>
        </section>
        <CompraOriginalCard key={`${pedido.id}-${pedido.updated_at}`} pedido={pedido} onSaved={(updated) => { setPedido((current) => current ? { ...current, ...updated } : updated); if (updated.es_original && estadoSeleccionado === 'control_calidad') setEstadoSeleccionado(updated.estado) }} />
        <section className="form-section"><div className="flex items-center justify-between"><h2 className="flex items-center gap-2 font-semibold"><Package size={18} className="text-accent" /> Productos{seguimientoPorProducto && <span className="text-xs font-normal text-muted">({productosSeguibles.length})</span>}</h2>{esAdmin && <button className="table-action" aria-label="Editar pedido" onClick={() => setEditOpen(true)}><Pencil size={16} /></button>}</div>
          {seguimientoPorProducto && <ItemsProgreso items={productosSeguibles} />}
          <div className="mt-4 divide-y divide-line">{pedido.pedido_items?.filter((item) => !esLineaEnvio(item)).map((item, index) => <div className="flex flex-wrap items-start gap-3 py-4" key={`${item.producto}-${index}`}><ProductoThumb key={item.imagen ?? ''} imagen={item.imagen} cantidad={item.cantidad} alt={item.producto} /><div className="min-w-0 flex-1"><strong className="block text-sm">{item.producto}</strong>{item.marca && <span className="mt-0.5 block text-xs text-muted">{item.marca}</span>}<DetalleProducto talla={item.talla} color={item.color} esLinea={esLineaEnvio(item)} />{item.codigo_producto && <span className="mt-1.5 block font-mono text-[11px] text-accent">Cód. {item.codigo_producto}</span>}{esAdmin && pedido.es_original && item.id && <div className="mt-2"><FotoProductoOriginal itemId={item.id} imagen={item.imagen} onSubida={(url) => setPedido((current) => current ? { ...current, pedido_items: (current.pedido_items ?? []).map((i) => i.id === item.id ? { ...i, imagen: url } : i) } : current)} /></div>}</div><strong className="text-sm">${(item.cantidad * item.precio_unitario).toFixed(2)}</strong>{esAdmin && item.id && seguimientoPorProducto && !esLineaEnvio(item) && <select value={item.estado_item ?? 'pendiente'} onChange={(e) => void cambiarEstadoItem(item.id!, e.target.value as EstadoItem)} className="w-full shrink-0 rounded-lg border border-line bg-white/[0.02] px-2 py-1.5 text-xs sm:w-auto">{ESTADOS_ITEM.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</select>}</div>)}</div>
          {(pedido.pedido_items ?? []).some((item) => esLineaEnvio(item)) && <div className="mt-2 rounded-xl border border-line bg-white/[0.02] px-3 py-2"><span className="text-[10px] font-semibold uppercase tracking-wider text-muted">Cargos del pedido</span>{(pedido.pedido_items ?? []).filter((item) => esLineaEnvio(item)).map((item, index) => <div key={`cargo-${index}`} className="flex items-center justify-between gap-3 py-1.5 text-sm"><span className="flex min-w-0 items-center gap-2 text-white/85"><Truck size={15} className="shrink-0 text-accent" /><span className="truncate">{item.producto}{item.talla && !esLineaEnvioRapido(item) ? ` · ${item.talla}` : ''}</span></span><strong>${(item.cantidad * item.precio_unitario).toFixed(2)}</strong></div>)}</div>}</section>
        <PedidoArchivos key={pedido.es_original ? 'original' : 'normal'} original={Boolean(pedido.es_original)} pedidoId={pedido.id} codigo={pedido.codigo} estadoPedido={pedido.estado} items={pedido.pedido_items ?? []} qcGeneralEnviadoAt={pedido.qc_general_enviado_at} onQualityReady={setQualityPhotosReady} onEstadoAvanzado={(updated) => setPedido((current) => current ? { ...current, ...updated } : updated)} />
        <PedidoLogistica pedidoId={pedido.id} />
        <section className="form-section"><h2 className="flex items-center gap-2 font-semibold"><CalendarDays size={18} className="text-accent" /> Fechas</h2><div className="mt-5 grid gap-4 sm:grid-cols-3"><Info label="Pedido" value={pedido.fecha_pedido} /><Info label="Llegada estimada" value={pedido.fecha_estimada ?? 'Sin definir'} /><Info label="Actualización" value={new Intl.DateTimeFormat('es-NI').format(new Date(pedido.updated_at))} /></div></section>
      </div>
      <aside className="min-w-0 space-y-5"><section className="form-section"><h2 className="flex items-center gap-2 font-semibold"><UserRound size={18} className="text-accent" /> Cliente</h2><div className="mt-4"><strong>{pedido.clientes?.nombre}</strong><p className="mt-1 text-sm text-muted">{pedido.clientes?.whatsapp}</p></div></section>{pedido.comprobante_saldo_url && <ComprobanteSaldoCard pedido={pedido} admin={esAdmin} onQuitar={() => setPedido((current) => current ? { ...current, comprobante_saldo_url: null, comprobante_saldo_at: null } : current)} />}{pedido.entrega_solicitada_at && pedido.entrega_direccion && <section className="form-section"><h2 className="flex items-center gap-2 font-semibold"><Truck size={18} className="text-accent" /> Envío solicitado por el cliente</h2><p className="mt-1 text-xs text-muted">{new Intl.DateTimeFormat('es-NI', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(pedido.entrega_solicitada_at))}</p><div className="mt-3 text-sm"><strong>{pedido.entrega_direccion.nombre}</strong><p className="mt-1 text-muted">{pedido.entrega_direccion.direccion}{pedido.entrega_direccion.referencia ? ` · ${pedido.entrega_direccion.referencia}` : ''}</p><p className="text-muted">{[pedido.entrega_direccion.ciudad, pedido.entrega_direccion.departamento, pedido.entrega_direccion.pais].filter(Boolean).join(', ')}{pedido.entrega_direccion.codigo_postal ? ` · CP ${pedido.entrega_direccion.codigo_postal}` : ''}</p><p className="mt-2">Delivery: <strong>{pedido.entrega_costo === 0 ? 'incluido en el precio (Cargotrans)' : pedido.entrega_costo != null ? `US${Number(pedido.entrega_costo).toFixed(2)}` : 'a cotizar'}</strong></p>{pedido.entrega_direccion.lat != null && pedido.entrega_direccion.lng != null && <a className="subtle-button mt-3 w-full" href={`https://www.google.com/maps?q=${pedido.entrega_direccion.lat},${pedido.entrega_direccion.lng}`} target="_blank" rel="noopener noreferrer">Ver ubicación en Google Maps</a>}{esAdmin && pedido.estado !== 'entregado' && pedido.estado !== 'cancelado' && <button className="primary-button mt-2 w-full" onClick={() => usarEnvio(pedido.entrega_costo ?? null, `Delivery a ${pedido.entrega_direccion?.nombre ?? 'su dirección'} · ${[...new Set([pedido.entrega_direccion?.ciudad, pedido.entrega_direccion?.departamento].filter(Boolean))].join(', ')}`)}><Truck size={16} /> Agregar este envío al pedido</button>}</div></section>}{!pedido.entrega_solicitada_at && isSupabaseConfigured && <DireccionesClienteCard clienteId={pedido.cliente_id} compacto tipoCambio={tipoCambio} onCambio={() => setRecargaEnvio((n) => n + 1)} onUsar={esAdmin && pedido.estado !== 'entregado' && pedido.estado !== 'cancelado' ? usarEnvio : undefined} />}{!pedido.entrega_solicitada_at && isSupabaseConfigured && envioDatos.cargado && !envioDatos.direcciones.length && pedido.clientes && (pedido.clientes.direccion || pedido.clientes.referencia || pedido.clientes.ciudad || pedido.clientes.departamento) && <DireccionFichaCard clienteId={pedido.cliente_id} cliente={{ direccion: pedido.clientes.direccion ?? null, referencia: pedido.clientes.referencia ?? null, ciudad: pedido.clientes.ciudad, departamento: pedido.clientes.departamento, costo_envio: pedido.clientes.costo_envio }} admin={esAdmin} onCosto={(costo) => setPedido((current) => current?.clientes ? { ...current, clientes: { ...current.clientes, costo_envio: costo } } : current)} onUsar={esAdmin && pedido.estado !== 'entregado' && pedido.estado !== 'cancelado' ? usarEnvio : undefined} />}{esAdmin && <><section className="form-section"><h2 className="font-semibold">Resumen de pago</h2><div className="mt-4 space-y-3 text-sm">{Number(pedido.descuento || 0) > 0 && <div className="flex items-center justify-between gap-3 rounded-lg border border-accent/30 bg-accent/[.06] px-3 py-2"><span className="flex items-center gap-2 text-muted"><Ticket size={14} className="text-accent" /> {pedido.cupon_codigo ? <>Cupón <strong className="font-mono text-white">{pedido.cupon_codigo}</strong></> : 'Descuento'}</span><strong className="font-mono text-accent">−${Number(pedido.descuento).toFixed(2)}</strong></div>}<PayRow label="Total" value={pedido.total} /><PayRow label="Abono" value={pedido.abono} /><PayRow label="Costo real" value={costoReal} />{envioCliente > 0 && <PayRow label="Envío del cliente (no es ganancia)" value={envioCliente} />}<PayRow label="Ganancia estimada" value={gananciaEstimada} /><div className="border-t border-line pt-3"><PayRow label="Saldo pendiente" value={pedido.saldo} accent /></div></div>{Number(pedido.saldo || 0) > 0.01 && pedido.estado !== 'entregado' && pedido.estado !== 'cancelado' && <button className="primary-button mt-4 w-full" onClick={() => iniciarCobro('pagado')}><Wallet size={16} /> Registrar pago (subir comprobante)</button>}{Number(pedido.saldo || 0) > 0.01 && pedido.estado !== 'entregado' && pedido.estado !== 'cancelado' && (alRecibir
        ? <div className="mt-2 rounded-xl border border-accent/35 bg-accent/[.06] p-3 text-xs"><p className="flex items-center gap-2 font-semibold text-white"><Banknote size={15} className="text-accent" /> Paga al recibir</p><p className="mt-1 text-muted">No le llegan correos de saldo ni de bodega, y la bodega no se cobra. El saldo se cobra al entregar.</p><button className="mt-2 text-[11px] font-semibold text-accent hover:underline" onClick={() => void cambiarPagaAlRecibir(false)}>Quitar (volver a mandar recordatorios)</button></div>
        : <button className="subtle-button mt-2 w-full" onClick={() => void cambiarPagaAlRecibir(true)} title="El cliente paga el saldo cuando le entregan: sin correos de saldo ni cargo por bodega"><Banknote size={16} /> Paga al recibir (sin recordatorios)</button>)}{pedido.estado !== 'entregado' && pedido.estado !== 'cancelado' && (retiro
        ? <div className="mt-2 rounded-xl border border-accent/35 bg-accent/[.06] p-3 text-xs"><p className="flex items-center gap-2 font-semibold text-white"><MapPin size={15} className="text-accent" /> Retira en tienda</p><p className="mt-1 text-muted">{RETIRO_TIENDA.direccion.replace(/^Retira en /, '')}, Managua. No se cobra envío.</p><button className="mt-2 text-[11px] font-semibold text-accent hover:underline" onClick={() => void cambiarRetiro(false)}>Quitar (vuelve a ser envío)</button></div>
        : <button className="subtle-button mt-2 w-full" onClick={() => void cambiarRetiro(true)} title="El cliente recoge su pedido en la tienda: sin costo de envío"><MapPin size={16} /> Retira en Plaza Puntaldía (sin envío)</button>)}{pedido.estado !== 'entregado' && pedido.estado !== 'cancelado' && !retiro && <button className="subtle-button mt-2 w-full" onClick={() => { const actual = pedido.pedido_items?.find((it) => it.producto === 'Envío / delivery'); setEnvioMonto(actual ? String(actual.precio_unitario) : ''); setEnvioNota(actual?.talla ?? ''); setEnvioOpen(true) }}><Truck size={16} /> {pedido.pedido_items?.some((it) => it.producto === 'Envío / delivery') ? 'Editar envío' : 'Agregar envío'}</button>}{(pedido.estado === 'pagado' || pedido.estado === 'entregado') && <button className="subtle-button mt-2 w-full" onClick={() => setGananciaOpen(true)}><PiggyBank size={16} /> Ganancia de este pedido</button>}<button className="subtle-button mt-2 w-full" onClick={() => abrirFactura()}><FileText size={16} /> Descargar factura</button>{pedido.estado !== 'cancelado' && (cambioGarantiaDe(pedido.notas_internas) ? <button className="subtle-button mt-2 w-full" onClick={() => void idPedidoPorCodigo(cambioGarantiaDe(pedido.notas_internas)!).then((nuevoId) => nuevoId ? navigate(`/pedidos/${nuevoId}`) : toast.error("No se encontró el pedido del cambio."))}><RefreshCw size={16} /> Cambio enviado: {cambioGarantiaDe(pedido.notas_internas)}</button> : <button className="subtle-button mt-2 w-full" title="El producto vino con defecto de fábrica: crea un pedido nuevo (código nuevo) con el modelo de cambio; lo pagado queda como crédito" onClick={() => { const prods = (pedido.pedido_items ?? []).filter((it) => !esLineaEnvio(it)); const pagado = Math.max(0, prods.reduce((s, it) => s + Number(it.precio_unitario || 0) * Number(it.cantidad || 1), 0) - Number(pedido.descuento || 0)); navigate('/pedidos/nuevo', { state: { cambio: { pedidoId: pedido.id, codigo: pedido.codigo, clienteId: pedido.cliente_id, credito: Math.round(pagado * 100) / 100, producto: prods.map((it) => it.producto).join(', ') || 'su producto' } } }) }}><RefreshCw size={16} /> Cambio por garantía</button>)}<button className="subtle-button mt-2 w-full" disabled={archivandoDrive || !isSupabaseConfigured} onClick={() => void archivarEnDrive()} title="Vuelve a subir las facturas del pedido a su carpeta de Google Drive"><FolderUp size={16} /> {archivandoDrive ? 'Archivando en Drive…' : 'Archivar en Drive'}</button>{Number(pedido.saldo || 0) > 0.01 && <button className="subtle-button mt-2 w-full" onClick={() => abrirFactura(true)}><FileText size={16} /> Comprobante pagado (imprimir antes)</button>}</section><section className="form-section"><h2 className="font-semibold">Gastos asociados</h2><div className="mt-4 space-y-3">{pedido.gastos?.length ? pedido.gastos.map((gasto) => <div className="flex justify-between gap-3 text-xs" key={gasto.id}><span className="text-muted">{gasto.categoria}</span><strong>${Number(gasto.monto).toFixed(2)}</strong></div>) : <p className="text-xs text-muted">Todavía no hay gastos registrados para este pedido.</p>}</div>{pedido.estado !== 'cancelado' && <button className="subtle-button mt-4 w-full" onClick={() => setGastoOpen(true)}><Truck size={16} /> Agregar costo de envío</button>}</section></>}</aside>
    </div>
    <EditarPedidoModal pedido={pedido} open={editOpen} onClose={() => setEditOpen(false)} onSave={async (input) => {
      try {
        const updated = await actualizarPedidoCompleto(pedido.id, input)
        setPedido(updated)
        toast.success('Pedido actualizado correctamente.')
      } catch (error) {
        toast.error(error instanceof Error ? error.message : 'No se pudo actualizar el pedido.')
        throw error
      }
    }} />
    <Modal open={paymentOpen} onClose={() => setPaymentOpen(false)} title={cobrarDestino === 'pagado' ? 'Registrar pago del cliente' : 'Confirmar entrega y pago'}><div className="space-y-4"><p className="text-sm leading-6 text-muted">{cobrarDestino === 'pagado' ? 'Registra lo que pagó el cliente. Al confirmar, el cargo por bodega deja de subir. La entrega física la marcas después.' : 'El saldo pendiente aparece automáticamente. Si recibiste más por delivery, escribe el total recibido; la diferencia se añadirá a la venta.'}</p>
      {cargoBodega?.activo && <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-red-400/25 bg-red-400/[0.05] p-3"><input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-accent" checked={cobrarBodega} onChange={(e) => { const on = e.target.checked; setCobrarBodega(on); fijarCobroUsd(Math.max(0, Number(pedido.saldo) + (on ? cargoBodega.cargo : 0))) }} /><span className="flex flex-col"><span className="text-sm font-medium text-red-100">Cobrar cargo por bodega · US$ {cargoBodega.cargo.toFixed(2)}</span><span className="text-[11px] text-red-100/70">{cargoBodega.diasCobrados} {cargoBodega.diasCobrados === 1 ? 'día' : 'días'} × US$ {CARGO_BODEGA_DIARIO} (≈ C$ {cordobasBodega}). Se agrega como línea a la factura.</span></span></label>}
      <label className="form-field"><span>Método de pago</span><input value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)} /></label><IngresoEnCuenta tipoCambio={tipoCambio} value={ingresoCobro} onChange={setIngresoCobro} label="Monto recibido" /><ComprobanteUploader value={comprobante} onChange={setComprobante} requerido={paymentAmount > 0} />{(() => { const cargoAplicado = cobrarBodega ? cargoBodega?.cargo ?? 0 : 0; const extra = paymentAmount - Number(pedido.saldo) - cargoAplicado; return extra > 0.5 ? <div className="rounded-xl border border-accent/20 bg-accent/[.05] p-3 text-xs text-accent">Incluye USD {extra.toFixed(2)} adicionales por delivery.</div> : null })()}<div className="flex justify-end gap-2"><button className="subtle-button" onClick={() => setPaymentOpen(false)}>Cancelar</button><button className="primary-button px-5" disabled={savingStatus || (paymentAmount > 0 && !comprobante)} onClick={() => void confirmarCobro()}>{savingStatus ? 'Guardando…' : cobrarDestino === 'pagado' ? 'Registrar pago' : 'Confirmar entrega'}</button></div></div></Modal>
    <Modal open={envioOpen} onClose={() => setEnvioOpen(false)} title="Agregar envío / delivery"><div className="space-y-4"><p className="text-sm leading-6 text-muted">Calcula el envío con la agencia y escríbelo aquí. Se suma al total del pedido y sale como una línea en la factura, así le das al cliente el total ya con envío. Déjalo en 0 para quitarlo.</p>{pedido.clientes && (pedido.clientes.departamento || pedido.clientes.ciudad) && !esManagua(pedido.clientes.departamento, pedido.clientes.ciudad) && <SelectorEnvioDepartamento ciudad={pedido.clientes.ciudad} departamento={pedido.clientes.departamento} tipoCambio={tipoCambio} conMonto={false} valor={eleccionEnvio ?? envioSugerido(pedido.clientes.ciudad, pedido.clientes.departamento)} onChange={(v) => { setEleccionEnvio(v); const c = costoEleccion(v, (pedido.clientes?.ciudad || pedido.clientes?.departamento || '').trim(), tipoCambio); setEnvioMonto(c ? String(c.usd) : v.metodo === 'ninguno' ? '0' : ''); setEnvioNota(c ? c.detalle.slice(0, 120) : '') }} />}<label className="form-field"><span>Costo del envío (USD)</span><input type="number" min="0" step=".01" value={envioMonto} onChange={(e) => setEnvioMonto(e.target.value)} placeholder="Ej: 4.00" autoFocus /></label><label className="form-field"><span>Detalle (opcional)</span><input value={envioNota} onChange={(e) => setEnvioNota(e.target.value)} placeholder="Ej: Cargotrans a Estelí / delivery zona 5" /></label>{Number(envioMonto) > 0 && <div className="rounded-xl border border-accent/20 bg-accent/[.05] p-3 text-xs text-accent">Nuevo saldo del cliente: USD {(Number(pedido.saldo) + (Number(envioMonto) || 0) - (Number(pedido.pedido_items?.find((it) => it.producto === 'Envío / delivery')?.precio_unitario) || 0)).toFixed(2)}</div>}<div className="flex justify-end gap-2"><button className="subtle-button" onClick={() => setEnvioOpen(false)}>Cancelar</button><button className="primary-button px-5" disabled={savingStatus} onClick={() => void guardarEnvio()}>{savingStatus ? 'Guardando…' : 'Guardar envío'}</button></div></div></Modal>
    <Modal open={preguntaPagoOpen} onClose={() => setPreguntaPagoOpen(false)} title="¿El cliente ya pagó el saldo?" description={`Saldo pendiente: US$ ${Number(pedido.saldo || 0).toFixed(2)}. Según lo que elijas, le llega el correo con la factura que corresponde.`}>
      <div className="grid gap-3">
        <button className="rounded-2xl border border-accent/40 bg-accent/[.06] p-4 text-left transition hover:bg-accent/[.12]" onClick={() => { setPreguntaPagoOpen(false); iniciarCobro('pagado') }}>
          <strong className="flex items-center gap-2 text-white"><CheckCircle2 size={18} className="text-accent" /> Sí, ya pagó · registrar el pago</strong>
          <span className="mt-1 block text-xs text-muted">Subís el comprobante, el pedido queda en <b className="text-white">Pagado</b> y al cliente le llega <b className="text-white">al instante</b> la factura marcada como PAGADA.</span>
        </button>
        <button className="rounded-2xl border border-line bg-white/[.02] p-4 text-left transition hover:bg-white/[.05]" onClick={() => { setPreguntaPagoOpen(false); void updateStatus(true) }}>
          <strong className="flex items-center gap-2 text-white"><Wallet size={18} className="text-amber-300" /> No, todavía debe · marcar disponible</strong>
          <span className="mt-1 block text-xs text-muted">Queda en <b className="text-white">Disponible para entrega</b> y <b className="text-white">en 1 hora</b> le llega el correo con la factura del <b className="text-white">saldo pendiente</b>. Cuando pague, tocá “Registrar pago” y le llega la factura pagada.</span>
        </button>
        <button className="rounded-2xl border border-line bg-white/[.02] p-4 text-left transition hover:bg-white/[.05]" onClick={() => { setPreguntaPagoOpen(false); void cambiarPagaAlRecibir(true).then((ok) => { if (ok) void updateStatus(true) }) }}>
          <strong className="flex items-center gap-2 text-white"><Banknote size={18} className="text-accent" /> No, paga al recibir · sin correos</strong>
          <span className="mt-1 block text-xs text-muted">Queda en <b className="text-white">Disponible para entrega</b> pero <b className="text-white">no le llega</b> el correo de saldo pendiente, ni el recordatorio, ni el de bodega (no se cobra bodega). El saldo lo cobrás al entregar.</span>
        </button>
      </div>
    </Modal>
    <DatosEntregaModal open={datosEntregaOpen} pedido={pedido} mostrarSaldo={esAdmin} onClose={() => setDatosEntregaOpen(false)} />
    <GananciaPedidoModal open={gananciaOpen} pedido={pedido} onClose={() => setGananciaOpen(false)} />
    <FacturaModal factura={factura} onClose={() => { setFactura(null); if (gananciaTrasFactura.current) { gananciaTrasFactura.current = false; setGananciaOpen(true) } }} title={cobrarDestino === 'pagado' ? 'Pago registrado' : 'Entrega confirmada'} description="Comparte el comprobante de pago con el cliente." codeLabel="Código del pedido" note="El comprobante confirma el pago recibido e incluye el detalle del pedido. La imagen es ideal para WhatsApp y el PDF para archivarlo." closeLabel="Cerrar" />
    {cancelOpen && <CancelarPedidoModal pedido={pedido} open onClose={() => setCancelOpen(false)} onDone={(updated) => setPedido((current) => current ? { ...current, ...updated } : updated)} />}
    <FacturaModal factura={verFactura} onClose={() => setVerFactura(null)} title={verFactura?.variante === 'pago' ? 'Comprobante de pago' : 'Factura del pedido'} description="Descárgala en PDF o reenvíala al cliente por WhatsApp." codeLabel="Código del pedido" note="Es la misma factura/comprobante que recibe el cliente por correo, con el detalle y los totales del pedido." closeLabel="Cerrar" />
    {historiaOpen && <HistoriaModal pedido={pedido} open onClose={() => setHistoriaOpen(false)} />}
    {historiaOrdenOpen && <HistoriaOrdenModal productos={productosDeOrden(pedido)} fraseInicial={fraseSegunEstado(pedido.estado)} open onClose={() => setHistoriaOrdenOpen(false)} />}
    <GastoEnvioModal pedido={pedido} tipoCambio={tipoCambio} open={gastoOpen} onClose={() => setGastoOpen(false)} onSaved={async () => { setGastoOpen(false); if (isSupabaseConfigured) { try { const refreshed = await obtenerPedido(pedido.id); setPedido(refreshed) } catch { /* la lista se refresca al recargar */ } } }} />
    <ProveedorPagoModal pedido={pedido} tipoCambio={tipoCambio} montoSugerido={Number(pedido.gastos?.find((g) => (g.categoria ?? '').toLowerCase().includes('proveedor'))?.monto ?? 0) || costoReal} open={proveedorOpen} onClose={() => setProveedorOpen(false)} onConfirmado={() => void finalizarEnPreparacion()} onOmitir={() => void finalizarEnPreparacion()} />
  </div>
}
// Zona de carga del comprobante de la transferencia. Antes era un <input type="file"> gris
// que pasaba desapercibido y se olvidaba. Ahora es una caja destacada (borde punteado
// acento, ícono y texto claros) que además acepta arrastrar y soltar y muestra una vista
// previa de la imagen elegida, para que quede claro que SÍ se subió el comprobante.
function ComprobanteUploader({ value, onChange, requerido = false }: { value: File | null; onChange: (file: File | null) => void; requerido?: boolean }) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [dragOver, setDragOver] = useState(false)
  const [preview, setPreview] = useState<string | null>(null)
  useEffect(() => {
    if (!value) { setPreview(null); return }
    const url = URL.createObjectURL(value)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [value])
  const aceptar = (file: File | undefined | null) => {
    if (!file) return
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) { toast.error('El comprobante debe ser una imagen JPG, PNG o WebP.'); return }
    onChange(file)
  }
  return (
    <div className="space-y-1.5">
      <span className="text-sm font-medium">Comprobante de la transferencia {requerido ? <span className="font-normal text-accent">(obligatorio · se guarda en el Drive del pedido)</span> : <span className="font-normal text-muted">(opcional · se guarda en el Drive del pedido)</span>}</span>
      <input ref={inputRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => aceptar(e.target.files?.[0])} />
      {value ? (
        <div className="flex items-center gap-3 rounded-xl border border-accent/40 bg-accent/[.06] p-3">
          {preview && <img src={preview} alt="Comprobante" className="size-14 shrink-0 rounded-lg object-cover" />}
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1 text-sm font-medium text-accent"><Check size={15} /> Comprobante listo para subir</p>
            <p className="truncate text-[11px] text-muted">{value.name}</p>
          </div>
          <button type="button" onClick={() => inputRef.current?.click()} className="subtle-button shrink-0 px-3 py-1.5 text-xs">Cambiar</button>
          <button type="button" onClick={() => onChange(null)} aria-label="Quitar comprobante" className="shrink-0 rounded-lg p-1.5 text-muted transition hover:bg-white/10 hover:text-white"><X size={16} /></button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => { e.preventDefault(); setDragOver(false); aceptar(e.dataTransfer.files?.[0]) }}
          className={`flex w-full flex-col items-center gap-1.5 rounded-xl border-2 border-dashed p-5 text-center transition ${dragOver ? 'border-accent bg-accent/10' : requerido ? 'border-accent/50 bg-accent/[.04] hover:border-accent hover:bg-accent/[.08]' : 'border-line bg-white/[.02] hover:border-accent/60 hover:bg-accent/[.04]'}`}
        >
          <ImageUp size={26} className="text-accent" />
          <span className="text-sm font-medium text-white">Subir foto del comprobante</span>
          <span className="text-[11px] text-muted">Toca para elegir o arrastra la imagen aquí · JPG, PNG o WebP</span>
        </button>
      )}
    </div>
  )
}
// Modal enfocado para sumar el COSTO DE ENVÍO (u otro gasto) directamente al pedido desde
// su detalle. Usa registrarGasto, así queda ligado al pedido, entra al "Costo real" y baja
// el saldo de la cuenta elegida (como cualquier gasto). Por defecto es "Envío internacional".
function GastoEnvioModal({ pedido, tipoCambio, open, onClose, onSaved }: { pedido: Pedido; tipoCambio: number; open: boolean; onClose: () => void; onSaved: () => void }) {
  const [categoria, setCategoria] = useState('Envío internacional')
  const [moneda, setMoneda] = useState<Moneda>('USD')
  const [monto, setMonto] = useState(0)
  const [metodo, setMetodo] = useState('Transferencia')
  const [destino, setDestino] = useState<DestinoPago>({ cuentaId: null, montoCuenta: 0 })
  const [saving, setSaving] = useState(false)
  useEffect(() => { if (open) { setCategoria('Envío internacional'); setMoneda('USD'); setMonto(0); setMetodo('Transferencia'); setDestino({ cuentaId: null, montoCuenta: 0 }) } }, [open])
  const montoUsd = aUsd(monto, moneda, tipoCambio)
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (montoUsd <= 0) return toast.error('Indica el monto del gasto.')
    if (!destino.cuentaId) return toast.error('Elegí de qué cuenta sale el gasto.')
    setSaving(true)
    try {
      await registrarGasto({ fecha: new Date().toISOString().slice(0, 10), categoria, descripcion: `${categoria} · ${pedido.codigo}`, monto: montoUsd, moneda, monto_original: monto, tipo_cambio: moneda === 'NIO' ? tipoCambio : null, pedido_id: pedido.id, inversion_id: null, proveedor_id: null, metodo_pago: metodo || null, observaciones: null }, destino)
      toast.success('Costo agregado al pedido. Ya está en el costo real.')
      onSaved()
    } catch { toast.error('No se pudo agregar el gasto.') } finally { setSaving(false) }
  }
  return <Modal open={open} onClose={onClose} title={`Agregar costo · ${pedido.codigo}`} description="Suma el costo de envío (u otro gasto) al pedido. Entra al costo real y sale de la cuenta que elijas.">
    <form onSubmit={(e) => void submit(e)} className="form-grid">
      <label className="form-field"><span>Categoría</span><select value={categoria} onChange={(e) => setCategoria(e.target.value)}><option>Envío internacional</option><option>Delivery</option><option>Empaque</option><option>Proveedor</option><option>Otro</option></select></label>
      <MoneyField moneda={moneda} montoOriginal={monto} tipoCambio={tipoCambio} onMoneda={setMoneda} onMonto={setMonto} />
      <label className="form-field"><span>Método</span><input value={metodo} onChange={(e) => setMetodo(e.target.value)} /></label>
      <CuentaSelect requerido montoUsd={montoUsd} tipoCambio={tipoCambio} value={destino} onChange={setDestino} modo="resta" />
      <div className="col-span-full flex justify-end gap-2"><button type="button" className="subtle-button" onClick={onClose}>Cancelar</button><button className="primary-button px-5" disabled={saving}>{saving ? 'Guardando…' : 'Agregar costo'}</button></div>
    </form>
  </Modal>
}
// Modal que salta al pasar el pedido a "En preparación": el administrador registra cuánto
// le pagó al proveedor. El monto se descuenta de la cuenta elegida y queda como costo real
// del pedido (usa pagarProveedorPedido, que evita descontar dos veces si ya se había
// registrado). "Solo cambiar etapa" avanza sin tocar la caja (si ya se pagó, o se paga luego).
function ProveedorPagoModal({ pedido, tipoCambio, montoSugerido, open, onClose, onConfirmado, onOmitir }: { pedido: Pedido; tipoCambio: number; montoSugerido: number; open: boolean; onClose: () => void; onConfirmado: () => void; onOmitir: () => void }) {
  const [moneda, setMoneda] = useState<Moneda>('USD')
  const [monto, setMonto] = useState(0)
  const [metodo, setMetodo] = useState('Transferencia')
  const [destino, setDestino] = useState<DestinoPago>({ cuentaId: null, montoCuenta: 0 })
  const [saving, setSaving] = useState(false)
  useEffect(() => { if (open) { setMoneda('USD'); setMonto(Math.round(Math.max(0, montoSugerido) * 100) / 100); setMetodo(pedido.metodo_pago || 'Transferencia'); setDestino({ cuentaId: null, montoCuenta: 0 }) } }, [open, montoSugerido, pedido.metodo_pago])
  // Costo propuesto con lo que ya sabe el catálogo: si el pedido no trae costo, llena el monto solo.
  const [sugerido, setSugerido] = useState<CostoSugerido | null>(null)
  useEffect(() => {
    if (!open || !isSupabaseConfigured) return
    let vivo = true
    void sugerirCostoPedido(pedido).then((s) => {
      if (!vivo) return
      setSugerido(s)
      if (montoSugerido <= 0 && s.total > 0) { setMoneda('USD'); setMonto(s.total) }
    }).catch(() => undefined)
    return () => { vivo = false }
  }, [open, pedido, montoSugerido])
  const delCatalogo = sugerido?.lineas.filter((l) => l.fuente === 'catalogo') ?? []
  const montoUsd = aUsd(monto, moneda, tipoCambio)
  const guardar = async () => {
    if (montoUsd <= 0) return toast.error('Indica cuánto le pagaste al proveedor, o toca "Solo cambiar etapa".')
    if (!destino.cuentaId) return toast.error('Elegí de qué cuenta salió el pago.')
    setSaving(true)
    try {
      const input: PagoProveedorInput = { monto: montoUsd, moneda, montoOriginal: monto, tipoCambio, metodo }
      if (isSupabaseConfigured) await pagarProveedorPedido(pedido.id, input, destino)
      toast.success('Pago al proveedor registrado y descontado de la cuenta.')
      onConfirmado()
    } catch (error) { toast.error(error instanceof Error ? error.message : 'No se pudo registrar el pago al proveedor.') }
    finally { setSaving(false) }
  }
  const aVerificar = (pedido.pedido_items ?? []).filter((it) => !esLineaEnvio(it))
  return <Modal open={open} onClose={onClose} title={`Pago al proveedor · ${pedido.codigo}`} description="¿Cuánto le pagaste al proveedor? Se descuenta de la cuenta que elijas y queda como costo del pedido. Luego el pedido pasa a En preparación.">
    <div className="form-grid">
      {aVerificar.length > 0 && <div className="col-span-full rounded-xl border border-amber-300/30 bg-amber-300/[0.06] p-3.5">
        <div className="flex items-center gap-2 text-amber-200"><AlertTriangle size={16} className="shrink-0" /><strong className="text-sm">Verificá antes de comprarle al proveedor</strong></div>
        <p className="mt-1 text-[11px] leading-5 text-amber-100/80">Revisá que la talla y el color que vas a pedir coincidan con lo que pidió el cliente.</p>
        <div className="mt-3 space-y-2.5">{aVerificar.map((item, index) => <div key={`${item.producto}-${index}`}><div className="flex items-baseline justify-between gap-2"><strong className="text-sm">{item.producto}</strong>{item.cantidad > 1 && <span className="shrink-0 text-xs text-muted">{item.cantidad}×</span>}</div><DetalleProducto talla={item.talla} color={item.color} esLinea={false} /></div>)}</div>
      </div>}
      <MoneyField label="Costo pagado al proveedor" moneda={moneda} montoOriginal={monto} tipoCambio={tipoCambio} onMoneda={setMoneda} onMonto={setMonto} autoFocus />
      {sugerido && (delCatalogo.length > 0 || sugerido.faltan.length > 0) && <div className="col-span-full rounded-xl border border-line bg-white/[.02] p-3 text-xs leading-5">
        {delCatalogo.length > 0 && <><p className="text-muted">Costo propuesto con lo que te costó antes (catálogo): <b className="font-mono text-white">US$ {sugerido.total.toFixed(2)}</b>{Math.abs(montoUsd - sugerido.total) > 0.005 && <button type="button" className="ml-2 font-semibold text-accent hover:underline" onClick={() => { setMoneda('USD'); setMonto(sugerido.total) }}>Usar este monto</button>}</p>
          <ul className="mt-1 text-muted">{sugerido.lineas.filter((l) => l.unitario != null).map((l, i) => <li key={i}>{l.cantidad > 1 ? `${l.cantidad}× ` : ''}{l.producto}: US$ {(Number(l.unitario) * l.cantidad).toFixed(2)}{l.fuente === 'pedido' ? ' (ya estaba en el pedido)' : ''}</li>)}</ul>
          <p className="mt-1 text-muted">Si esta vez te costó distinto, cambiá el monto antes de registrar.</p></>}
        {sugerido.faltan.length > 0 && <p className="mt-1 text-amber-200">No tengo el costo de: {sugerido.faltan.join(', ')}. {delCatalogo.length > 0 ? 'Sumalo al monto.' : 'Escribilo: la próxima vez ya lo propongo solo.'}</p>}
      </div>}
      <label className="form-field"><span>Método</span><input value={metodo} onChange={(e) => setMetodo(e.target.value)} /></label>
      <CuentaSelect requerido montoUsd={montoUsd} tipoCambio={tipoCambio} value={destino} onChange={setDestino} modo="resta" proposito="comprar" />
      <div className="col-span-full flex flex-col-reverse gap-2 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
        <button type="button" className="subtle-button" disabled={saving} onClick={onOmitir}>Solo cambiar etapa (sin pago)</button>
        <div className="flex justify-end gap-2"><button type="button" className="subtle-button" disabled={saving} onClick={onClose}>Cancelar</button><button type="button" className="primary-button px-5" disabled={saving} onClick={() => void guardar()}>{saving ? 'Guardando…' : 'Registrar pago y continuar'}</button></div>
      </div>
    </div>
  </Modal>
}
// Panel para pedidos cancelados: si el paquete apareció después, deja avisarle al cliente
// (por si aún lo quiere) o pasar los productos al inventario/stock.
function ReaparicionPanel({ pedido, whatsapp, stockSaving, onStock }: { pedido: Pedido; whatsapp?: string | null; stockSaving: boolean; onStock: () => void }) {
  const motivo = motivoCancelacionLabel(pedido.motivo_cancelacion)
  return <div className="mt-5 rounded-2xl border border-amber-300/25 bg-amber-300/[0.06] p-4">
    <div className="flex items-start gap-3">
      <PackageCheck size={18} className="mt-0.5 shrink-0 text-amber-300" />
      <div className="flex-1">
        <strong className="text-sm text-amber-200">Pedido cancelado{motivo ? ` · ${motivo}` : ''}</strong>
        <p className="mt-1 text-xs leading-5 text-amber-100/80">Si el paquete aparece después, preguntale al cliente si aún le interesa; si no, pasalo a stock para venderlo. También podés reactivarlo eligiendo una etapa abajo.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {whatsapp && <a className="subtle-button px-4" href={whatsappUrl(whatsapp, mensajeWhatsAppReaparicion({ nombre: pedido.clientes?.nombre, codigo: pedido.codigo }))} target="_blank" rel="noreferrer"><MessageCircle size={16} /> Preguntar al cliente</a>}
          <button className="subtle-button px-4" disabled={stockSaving} onClick={onStock}><Boxes size={16} /> {stockSaving ? 'Pasando…' : 'Pasar a stock'}</button>
        </div>
      </div>
    </div>
  </div>
}
function EtapaTracker({ actual, seleccionado, onSelect, original }: { actual: EstadoPedido; seleccionado: EstadoPedido; onSelect: (estado: EstadoPedido) => void; original?: boolean | null }) {
  // "Pagado" ya NO es un paso de la barra: el pago se registra al ENTREGAR. Un pedido que
  // esté en 'pagado' (de antes) se ubica en "Disponible para entrega". Un pedido ORIGINAL no
  // tiene "Control de calidad" (si quedó ahí, se ubica en la compra en tienda).
  const pasos = estadosDelPedido(original).filter((step) => step.value !== 'pagado')
  const baseVisible = (estado: EstadoPedido) => { const base = etapaBase(estado); return base === 'pagado' ? 'disponible_entrega' : original && base === 'control_calidad' ? 'en_preparacion' : base }
  const actualIndex = Math.max(0, pasos.findIndex((step) => step.value === baseVisible(actual)))
  return <div className="mt-5 flex gap-1 overflow-x-auto pb-2">
    {pasos.map((step, index) => {
      const reached = index <= actualIndex
      const isSelected = step.value === seleccionado
      const isTarget = isSelected && step.value !== actual
      return <button key={step.value} type="button" onClick={() => onSelect(step.value)} title={step.label} className="flex min-w-[3.9rem] flex-1 shrink-0 flex-col items-center text-center outline-none">
        <div className="flex w-full items-center"><span className={`h-px flex-1 ${index === 0 ? 'opacity-0' : index <= actualIndex ? 'bg-accent/60' : 'bg-line'}`} /><span className={`step-dot size-8 transition ${reached ? 'step-done' : 'step-todo'} ${index === actualIndex ? 'step-current' : ''} ${isTarget ? 'ring-2 ring-accent ring-offset-2 ring-offset-[#111111]' : ''}`}>{reached ? <Check size={15} /> : <span className="text-[11px] font-semibold">{index + 1}</span>}</span><span className={`h-px flex-1 ${index === pasos.length - 1 ? 'opacity-0' : index < actualIndex ? 'bg-accent/60' : 'bg-line'}`} /></div>
        <span className={`mt-2 text-[9px] font-medium leading-3 ${isSelected ? 'text-accent' : reached ? 'text-white' : 'text-muted'}`}>{step.label}</span>
      </button>
    })}
  </div>
}
// Producto ORIGINAL comprado en una tienda en línea: sin control de calidad. Aquí se marca el
// pedido como original y se guardan la tienda, el nº de pedido que dio la tienda y su rastreo;
// el cliente los ve en su seguimiento (tienda y Mi cuenta). Se monta con `key` del pedido, así
// el formulario arranca con los datos guardados cada vez que el pedido cambia.
function CompraOriginalCard({ pedido, onSaved }: { pedido: Pedido; onSaved: (pedido: Pedido) => void }) {
  const [form, setForm] = useState({ tienda: pedido.tienda_original ?? '', pedido: pedido.pedido_tienda ?? '', rastreo: pedido.rastreo_tienda ?? '', url: pedido.url_rastreo_tienda ?? '' })
  const [saving, setSaving] = useState(false)
  const guardar = async (esOriginal: boolean) => {
    const url = form.url.trim()
    if (esOriginal && url && !/^https:\/\//i.test(url)) { toast.error('El link de rastreo tiene que empezar con https://'); return }
    const datos: DatosOriginal = { es_original: esOriginal, tienda_original: form.tienda, pedido_tienda: form.pedido, rastreo_tienda: form.rastreo, url_rastreo_tienda: form.url }
    setSaving(true)
    try {
      const updated = isSupabaseConfigured ? await guardarOriginalPedido(pedido, datos) : { ...pedido, ...limpiarDatosOriginal(datos), estado: esOriginal && pedido.estado === 'control_calidad' ? 'en_preparacion' as EstadoPedido : pedido.estado }
      onSaved(updated)
      toast.success(!esOriginal ? 'El pedido ya no está marcado como original.' : pedido.es_original ? 'Datos de la compra guardados. El cliente ya los ve en su seguimiento.' : 'Pedido marcado como original: no pasa por control de calidad.')
    } catch (error) {
      const msg = error instanceof Error ? error.message : ''
      toast.error(/es_original|tienda_original|column/i.test(msg) ? 'Falta aplicar en Supabase la actualización de pedidos originales (202612110001_pedido_original.sql).' : 'No se pudo guardar.')
    } finally { setSaving(false) }
  }
  if (!pedido.es_original) {
    if (pedido.estado === 'cancelado' || pedido.estado === 'entregado') return null
    return <section className="form-section flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div><h2 className="flex items-center gap-2 text-sm font-semibold"><BadgeCheck size={17} className="text-accent" /> ¿Es un producto original?</h2><p className="mt-1 text-xs leading-5 text-muted">Si lo compras en una tienda en línea (la tienda oficial, Amazon…), márcalo: no pasa por control de calidad y el cliente sigue la compra y el rastreo de la tienda.</p></div>
      <button type="button" className="subtle-button shrink-0 px-4" disabled={saving} onClick={() => void guardar(true)}>{saving ? 'Guardando…' : 'Marcar como original'}</button>
    </section>
  }
  const cambio = form.tienda !== (pedido.tienda_original ?? '') || form.pedido !== (pedido.pedido_tienda ?? '') || form.rastreo !== (pedido.rastreo_tienda ?? '') || form.url !== (pedido.url_rastreo_tienda ?? '')
  const url = (pedido.url_rastreo_tienda ?? '').trim()
  return <section className="form-section">
    <div className="flex flex-wrap items-start justify-between gap-2"><div><h2 className="flex items-center gap-2 font-semibold"><BadgeCheck size={18} className="text-accent" /> Compra en tienda oficial</h2><p className="mt-1 text-xs leading-5 text-muted">Producto original: sin control de calidad. La tienda, el número de pedido y el rastreo los ve el cliente en su seguimiento.</p></div>{/^https:\/\//i.test(url) && <a className="subtle-button px-3" href={url} target="_blank" rel="noopener noreferrer"><Truck size={15} /> Rastrear</a>}</div>
    <div className="mt-4 grid gap-3 sm:grid-cols-2">
      <label className="form-field"><span>Tienda</span><input value={form.tienda} maxLength={80} onChange={(e) => setForm({ ...form, tienda: e.target.value })} placeholder="Ej. Nike, Amazon" /></label>
      <label className="form-field"><span>Nº de pedido de la tienda</span><input value={form.pedido} maxLength={80} onChange={(e) => setForm({ ...form, pedido: e.target.value })} placeholder="El que te dio la tienda al comprar" /></label>
      <label className="form-field"><span>Nº de rastreo de la tienda</span><input value={form.rastreo} maxLength={80} onChange={(e) => setForm({ ...form, rastreo: e.target.value })} placeholder="Guía con la que la tienda lo envía" /></label>
      <label className="form-field"><span>Link de rastreo (opcional)</span><input type="url" inputMode="url" value={form.url} maxLength={500} onChange={(e) => setForm({ ...form, url: e.target.value })} placeholder="https://…" /></label>
    </div>
    <div className="mt-4 flex flex-col gap-2 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
      <button type="button" className="text-left text-xs text-muted underline-offset-2 hover:text-white hover:underline" disabled={saving} onClick={() => void guardar(false)}>No es original (quitar la marca)</button>
      <button type="button" className="primary-button px-5" disabled={saving || !cambio} onClick={() => void guardar(true)}>{saving ? 'Guardando…' : 'Guardar datos de la compra'}</button>
    </div>
  </section>
}
// Barra de progreso del seguimiento por producto: cuántos productos del pedido ya llegaron
// (recibidos), se enviaron y se entregaron. Solo aparece en pedidos de varios productos.
function ItemsProgreso({ items }: { items: PedidoItem[] }) {
  const total = items.length
  const recibidos = items.filter((it) => (it.estado_item ?? 'pendiente') !== 'pendiente').length
  const enviados = items.filter((it) => it.estado_item === 'enviado' || it.estado_item === 'entregado').length
  const entregados = items.filter((it) => it.estado_item === 'entregado').length
  const pct = total ? Math.round((recibidos / total) * 100) : 0
  return <div className="mt-4 rounded-xl border border-line bg-white/[0.02] p-3">
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs"><span className="font-semibold">Seguimiento por producto</span><span className="text-muted">{recibidos} de {total} recibidos · {enviados} enviados · {entregados} entregados</span></div>
    <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-accent transition-all" style={{ width: `${pct}%` }} /></div>
  </div>
}
// Mapa de nombres de color (español e inglés) → color CSS para el puntito. Sirve para que
// de un vistazo se distinga blanco de negro sin tener que leer la palabra (el error que
// costó una compra: la camisa decía "white" y se compró negra sin fijarse).
const COLOR_HEX: Record<string, string> = {
  blanco: '#ffffff', white: '#ffffff', hueso: '#f2ece1', crema: '#f5f0e1', beige: '#e8dcc4', marfil: '#fffff0',
  negro: '#111111', black: '#111111',
  gris: '#9ca3af', gray: '#9ca3af', grey: '#9ca3af', plata: '#c0c0c0', plomo: '#6b7280',
  rojo: '#dc2626', red: '#dc2626', vino: '#7f1d1d', granate: '#7f1d1d', bordo: '#7f1d1d',
  azul: '#2563eb', blue: '#2563eb', celeste: '#7dd3fc', marino: '#1e3a5f', navy: '#1e3a5f', turquesa: '#14b8a6',
  verde: '#16a34a', green: '#16a34a', oliva: '#5b6420', menta: '#a7f3d0',
  amarillo: '#facc15', yellow: '#facc15', mostaza: '#d4a017', dorado: '#d4af37', oro: '#d4af37', gold: '#d4af37',
  naranja: '#f97316', orange: '#f97316', coral: '#ff7f50',
  rosa: '#f472b6', rosado: '#f472b6', pink: '#f472b6', fucsia: '#d946ef',
  morado: '#9333ea', purpura: '#9333ea', purple: '#9333ea', lila: '#c4b5fd', violeta: '#8b5cf6',
  cafe: '#7c4a1e', café: '#7c4a1e', marron: '#7c4a1e', marrón: '#7c4a1e', brown: '#7c4a1e', chocolate: '#5c3317', camel: '#c19a6b', khaki: '#c3b091',
}
function colorHex(nombre: string): string | null {
  const key = nombre.trim().toLowerCase().split(/[\s/·,-]+/)[0]
  return COLOR_HEX[key] ?? null
}
// Chips grandes y marcados de talla y color en el detalle del pedido. Antes salían en gris
// chiquito, truncados y pegados a la marca ("marca · talla · color"), así que un "white" se
// perdía. Ahora cada dato es un chip legible con su etiqueta; el color lleva su puntito y va
// resaltado (borde acento) porque es el que más cuesta al equivocarse.
function DetalleProducto({ talla, color, esLinea }: { talla?: string | null; color?: string | null; esLinea: boolean }) {
  if (esLinea || (!talla && !color)) return null
  const hex = color ? colorHex(color) : null
  return <div className="mt-2 flex flex-wrap items-center gap-2">
    {talla && <span className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white/[0.04] px-2.5 py-1"><span className="text-[10px] font-semibold uppercase tracking-wide text-muted">Talla</span><span className="text-sm font-bold text-white">{talla}</span></span>}
    {color && <span className="inline-flex items-center gap-1.5 rounded-lg border border-accent/45 bg-accent/[0.08] px-2.5 py-1"><span className="text-[10px] font-semibold uppercase tracking-wide text-accent">Color</span>{hex && <span className="size-3.5 shrink-0 rounded-full border border-white/40" style={{ backgroundColor: hex }} />}<span className="text-sm font-bold text-white">{color}</span></span>}
  </div>
}
// Foto del producto de un pedido ORIGINAL: no está en el catálogo, así que se sube aquí (bucket
// público "catalogo", que la tienda deja mostrar) y es la que ve el cliente en su seguimiento.
function FotoProductoOriginal({ itemId, imagen, onSubida }: { itemId: string; imagen?: string | null; onSubida: (url: string) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const tieneFoto = Boolean(imagen)
  // Link de otra página (Nike, Amazon…): la web de seguimiento solo muestra fotos de Supabase o de
  // hauslineshopni.es, así que esa foto no le sale al cliente hasta que se suba aquí.
  const externa = /^https?:\/\//i.test(String(imagen ?? '')) && !/(\.supabase\.co|hauslineshopni\.es)\//i.test(String(imagen))
  const [subiendo, setSubiendo] = useState(false)
  const subir = async (file: File) => {
    setSubiendo(true)
    try {
      const url = await subirImagenCatalogo('originales', itemId, file)
      await actualizarImagenItem(itemId, url)
      onSubida(url)
      toast.success('Foto guardada. El cliente ya la ve en su seguimiento.')
    } catch (error) { toast.error(error instanceof Error ? error.message : 'No se pudo subir la foto.') } finally { setSubiendo(false) }
  }
  return <>
    <button type="button" className="inline-flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-1.5 text-xs font-medium transition hover:border-accent/50 disabled:opacity-60" disabled={subiendo} onClick={() => input.current?.click()}><ImageUp size={14} className="text-accent" /> {subiendo ? 'Subiendo…' : tieneFoto ? 'Cambiar foto' : 'Subir foto del producto'}</button>
    {externa && !subiendo && <span className="mt-1.5 block text-[11px] leading-4 text-amber-300">Esta foto es un link de otra página y la web de seguimiento no la muestra. Súbela con «Cambiar foto».</span>}
    <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void subir(file) }} />
  </>
}
// Miniatura del producto. Si no hay imagen —o si la URL está rota/no carga (p. ej.
// el producto aún no existe en el catálogo)— cae al cuadrito limpio "N×" en vez de
// mostrar el ícono de imagen rota.
function ProductoThumb({ imagen, cantidad, alt }: { imagen?: string | null; cantidad: number; alt: string }) {
  const [error, setError] = useState(false)
  const foto = resolverImagenCatalogo(imagen)
  if (foto && !error) {
    return <span className="relative size-11 shrink-0 overflow-hidden rounded-xl bg-white/[0.04]">
      <img src={foto} alt={alt} className="size-full object-cover" onError={() => setError(true)} />
      <span className="absolute bottom-0 right-0 rounded-tl-md bg-app/85 px-1 text-[10px] font-semibold text-white">{cantidad}×</span>
    </span>
  }
  return <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-white/[0.04] text-sm font-semibold text-muted">{cantidad}×</span>
}
// Aviso de bodega en el panel: recuerda al admin los días que el pedido lleva
// disponible y el cargo acumulado, con un botón para recordárselo al cliente.
function BodegaAviso({ info, cordobas, whatsapp, mensaje }: { info: CargoBodega; cordobas: number; whatsapp?: string | null; mensaje: string }) {
  const limite = new Intl.DateTimeFormat('es-NI', { dateStyle: 'long' }).format(new Date(info.limite))
  if (!info.activo) return <div className="mt-5 flex flex-col gap-3 rounded-2xl border border-amber-300/25 bg-amber-300/[0.06] p-4 sm:flex-row sm:items-center sm:justify-between">
    <div className="flex items-start gap-3"><CalendarDays size={18} className="mt-0.5 shrink-0 text-amber-300" /><div><strong className="text-sm text-amber-200">En bodega · {info.dias} {info.dias === 1 ? 'día' : 'días'} (aún sin cargo)</strong><p className="mt-1 text-xs leading-5 text-amber-100/80">El cliente puede confirmar sin costo hasta el <strong>{limite}</strong>. Después se cobran US$ {CARGO_BODEGA_DIARIO} por día.</p></div></div>
  </div>
  return <div className="mt-5 flex flex-col gap-3 rounded-2xl border border-red-400/30 bg-red-400/[0.07] p-4 sm:flex-row sm:items-center sm:justify-between">
    <div className="flex items-start gap-3"><AlertTriangle size={18} className="mt-0.5 shrink-0 text-red-300" /><div><strong className="text-sm text-red-200">Cargo por bodega activo · {info.dias} días</strong><p className="mt-1 text-xs leading-5 text-red-100/80">Acumulado <strong className="text-red-100">US$ {info.cargo.toFixed(2)} (≈ C$ {cordobas})</strong> — {info.diasCobrados} {info.diasCobrados === 1 ? 'día' : 'días'} × US$ {CARGO_BODEGA_DIARIO}. Se sumará a la factura al entregar (puedes quitarlo al cobrar).</p></div></div>
    {whatsapp && <a className="primary-button shrink-0 px-4" href={whatsappUrl(whatsapp, mensaje)} target="_blank" rel="noreferrer"><MessageCircle size={16} /> Recordar al cliente</a>}
  </div>
}
function Info({ label, value }: { label: string; value: string }) { return <div><span className="block text-[10px] font-semibold uppercase tracking-wider text-muted">{label}</span><strong className="mt-1 block text-sm">{value}</strong></div> }
function PayRow({ label, value, accent }: { label: string; value: number; accent?: boolean }) { return <div className="flex justify-between gap-3"><span className="text-muted">{label}</span><strong className={accent ? value > 0 ? 'text-amber-300' : 'text-accent' : ''}>${Number(value).toFixed(2)}</strong></div> }
