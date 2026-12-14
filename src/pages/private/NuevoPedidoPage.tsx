import { zodResolver } from '@hookform/resolvers/zod'
import { resolverImagenCatalogo } from '../../utils/catalogoImagen'
import { BadgeCheck, CircleDollarSign, FileClock, ImageUp, MessageCircle, PackagePlus, Plus, Save, Ticket, Trash2, UserPlus, UserX, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useFieldArray, useForm, useWatch } from 'react-hook-form'
import { useLocation, useNavigate } from 'react-router-dom'
import { Volver } from '../../components/layout/Navegacion'
import { toast } from 'sonner'
import { z } from 'zod'
import { IngresoEnCuenta, INGRESO_VACIO, type Ingreso } from '../../components/finanzas/IngresoEnCuenta'
import { FacturaModal } from '../../components/pedidos/FacturaModal'
import { estadosDelPedido } from '../../constants/orders'
import { DEPARTAMENTOS_NI, esManagua } from '../../constants/nicaragua'
import { costoEleccion, envioSugerido, type EleccionEnvio } from '../../constants/cargotrans'
import { SelectorEnvioDepartamento } from '../../components/pedidos/SelectorEnvioDepartamento'
import { DEMO_CLIENTES } from '../../data/demo'
import { isSupabaseConfigured } from '../../lib/supabase'
import { guardarCliente, listarClientes } from '../../services/clientes.service'
import { ClienteBuscador } from '../../components/clientes/ClienteBuscador'
import { CLAVE_DATOS_CLIENTE, cuantosDatos, leerDatosCliente } from '../../utils/datosCliente'
import { autoSincronizarCatalogo, listarProductos, obtenerTipoCambio } from '../../services/comercial.service'
import { cuponActivoDeCliente, registrarUsoCupon, validarCupon } from '../../services/cupones.service'
import { type FacturaData } from '../../services/factura.service'
import { crearPedido, ENVIO_RAPIDO_RECARGO, marcarCambioGarantia, agregarEnvioPedido, limpiarDatosOriginal } from '../../services/pedidos.service'
import type { Cliente, Cupon, EstadoPedido, Producto } from '../../types/domain'
import { eliminarBorrador, guardarBorrador, obtenerBorrador, type PagoBorrador } from '../../services/borradoresPedido.service'
import { MensajePagoModal } from '../../components/pedidos/MensajePagoModal'
import { buscarEnTienda, useCatalogoTienda } from '../../hooks/useCatalogoTienda'
import { subirImagenCatalogo } from '../../services/catalogoImagenes.service'

// Descuento aplicado al pedido: un cupón validado, la sugerencia del cliente, o uno manual.
type CuponAplicado = { id?: string; codigo: string; tipo: 'porcentaje' | 'monto'; valor: number }

// Precarga al "Apartar / Convertir en pedido" un producto de stock (viene por el estado de
// navegación desde Inventario). El costo ya se pagó al traerlo, así que no se cobra otra vez.
type PrefillStock = {
  inversionId: string
  producto: string
  marca: string
  codigo_producto: string
  talla_color: string
  precio_unitario: number
  precio_compra: number
  imagen: string | null
  // Estado inicial sugerido: si la compra aún viene en camino, el pedido arranca en tránsito;
  // si ya está en Nicaragua, arranca disponible para entrega. Se puede cambiar en el formulario.
  estadoPedido?: EstadoPedido
  // Abono sugerido (50% del precio) para apartar.
  abono?: number
}

// CAMBIO POR GARANTÍA (viene del pedido original con defecto de fábrica): mismo cliente, código
// nuevo, y lo que ya pagó por el producto queda como crédito. Si el modelo nuevo cuesta más, paga
// solo la diferencia; si cuesta igual o menos, el pedido queda en $0.
type PrefillCambio = { pedidoId: string; codigo: string; clienteId: string; credito: number; producto: string }

const itemSchema = z.object({ producto: z.string(), producto_id: z.string(), proveedor_id: z.string(), codigo_producto: z.string().trim(), marca: z.string(), categoria: z.string(), talla: z.string(), color: z.string(), cantidad: z.number().int().min(1), precio_unitario: z.number().min(0, 'Precio inválido.'), precio_compra: z.number().min(0), envio_internacional: z.number().min(0), costo_delivery: z.number().min(0), otros_gastos: z.number().min(0), notas: z.string(), foto: z.string().optional() })
const schema = z.object({ cliente_id: z.string().uuid('Selecciona un cliente.'), estado: z.enum(['pedido_confirmado','en_preparacion','control_calidad','etiqueta_creada','despachado','transito_internacional','recibido_estados_unidos','transito_nicaragua','llego_nicaragua','disponible_entrega','pagado','empaquetado','entregado','cancelado','incidencia']), fecha_pedido: z.string().min(1), fecha_estimada: z.string(), abono: z.number().min(0), metodo_pago: z.string(), notas_internas: z.string(), notas_publicas: z.string(), envio_rapido: z.boolean(), items: z.array(itemSchema).min(1) })
type FormValues = z.infer<typeof schema>
const blankItem = { producto: '', producto_id: '', proveedor_id: '', codigo_producto: '', marca: '', categoria: '', talla: '', color: '', cantidad: 1, precio_unitario: 0, precio_compra: 0, envio_internacional: 0, costo_delivery: 0, otros_gastos: 0, notas: '', foto: '' }

export function NuevoPedidoPage() {
  const navigate = useNavigate()
  const location = useLocation()
  // Si venimos de "Apartar" desde Inventario, este objeto trae el producto de stock a convertir.
  const prefill = (location.state as { prefill?: PrefillStock } | null)?.prefill ?? null
  const cambio = (location.state as { cambio?: PrefillCambio } | null)?.cambio ?? null
  const [clientes, setClientes] = useState<Cliente[]>(isSupabaseConfigured ? [] : DEMO_CLIENTES)
  const [productos, setProductos] = useState<Producto[]>([])
  // "Orden cliente nuevo" (acceso rápido) llega con ?cliente=nuevo: abre directo el alta del
  // cliente. Si viene de "Pedir datos", trae la respuesta del cliente para llenar todo solo.
  const nuevoPorUrl = new URLSearchParams(location.search).get('cliente') === 'nuevo'
  const [quickOpen, setQuickOpen] = useState(nuevoPorUrl)
  const VACIO_CLIENTE = { nombre: '', whatsapp: '', correo: '', departamento: '', ciudad: '', direccion: '', referencia: '' }
  const [respuestaCliente, setRespuestaCliente] = useState(() => { if (!nuevoPorUrl) return ''; try { const t = sessionStorage.getItem(CLAVE_DATOS_CLIENTE) ?? ''; sessionStorage.removeItem(CLAVE_DATOS_CLIENTE); return t } catch { return '' } })
  const [quick, setQuick] = useState(() => {
    const d = leerDatosCliente(respuestaCliente)
    return { ...VACIO_CLIENTE, nombre: d.nombre ?? '', whatsapp: d.whatsapp ?? '', correo: d.correo ?? '', departamento: d.departamento ?? '', ciudad: d.ciudad ?? '', direccion: d.direccion ?? '', referencia: d.referencia ?? '' }
  })
  // Pegar la respuesta del cliente llena los datos (solo los que encuentra; lo demás queda igual).
  const usarRespuesta = (texto: string) => {
    setRespuestaCliente(texto)
    const d = leerDatosCliente(texto)
    setQuick((q) => ({ ...q, ...Object.fromEntries(Object.entries(d).filter(([k, v]) => k in VACIO_CLIENTE && v)) }))
    if (d.talla && !String(getValues('items.0.talla') ?? '').trim()) setValue('items.0.talla', d.talla)
  }
  const [factura, setFactura] = useState<FacturaData | null>(null)
  const [tipoCambio, setTipoCambio] = useState(37)
  // Abono inicial: la cuenta manda la moneda (córdobas o dólares). El monto en dólares (para
  // el saldo del pedido) se calcula solo y se refleja en el campo `abono` del formulario.
  const [ingresoAbono, setIngresoAbono] = useState<Ingreso>(INGRESO_VACIO)
  const { register, control, handleSubmit, setValue, getValues, reset, setError, formState: { errors, isSubmitting } } = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: { cliente_id: '', estado: 'pedido_confirmado', fecha_pedido: new Date().toISOString().slice(0, 10), fecha_estimada: '', abono: 0, metodo_pago: 'Transferencia', notas_internas: '', notas_publicas: '', envio_rapido: false, items: [blankItem] } })
  const { fields, append, remove } = useFieldArray({ control, name: 'items' })
  const items = useWatch({ control, name: 'items' })
  const abono = useWatch({ control, name: 'abono' }) || 0
  const envioRapido = useWatch({ control, name: 'envio_rapido' }) || false
  // Producto ORIGINAL comprado en una tienda en línea: sin control de calidad. La tienda, su nº
  // de pedido y el rastreo los ve el cliente en su seguimiento (se pueden llenar después).
  // El producto se escribe a mano en el pedido: no hace falta agregarlo antes al catálogo.
  // "Orden producto original" (acceso rápido) llega con ?original=1 y abre ya en este modo.
  const [original, setOriginal] = useState(() => ({ activo: new URLSearchParams(location.search).get('original') === '1', tienda: '', pedido: '', rastreo: '', url: '' }))
  const estadoForm = useWatch({ control, name: 'estado' })
  const marcarOriginal = (activo: boolean) => {
    setOriginal((o) => ({ ...o, activo }))
    if (activo && estadoForm === 'control_calidad') setValue('estado', 'en_preparacion')
  }
  const totalProductos = useMemo(() => (items ?? []).reduce((sum, item) => sum + (Number(item.cantidad) || 0) * (Number(item.precio_unitario) || 0), 0), [items])
  const recargoEnvio = envioRapido ? ENVIO_RAPIDO_RECARGO : 0
  const total = totalProductos + recargoEnvio
  const costo = useMemo(() => (items ?? []).reduce((sum, item) => sum + (Number(item.precio_compra) || 0), 0), [items])
  const clienteId = useWatch({ control, name: 'cliente_id' })

  // ENVÍO A DEPARTAMENTO: cliente de fuera de Managua → se agrega solo por Cargotrans (ruta de su
  // municipio + C$100 del motorizado). Se puede cambiar a Bus (C$160) o quitar.
  const [eleccionEnvio, setEleccionEnvio] = useState<(EleccionEnvio & { clienteId: string }) | null>(null)
  const clienteSel = clientes.find((c) => c.id === clienteId)
  const esDepartamento = Boolean(clienteSel && (clienteSel.departamento || clienteSel.ciudad) && !esManagua(clienteSel.departamento, clienteSel.ciudad))
  const envioSel: EleccionEnvio = eleccionEnvio && eleccionEnvio.clienteId === clienteId ? eleccionEnvio : envioSugerido(clienteSel?.ciudad, clienteSel?.departamento)
  const envioDep = esDepartamento && clienteSel ? costoEleccion(envioSel, (clienteSel.ciudad || clienteSel.departamento || '').trim(), tipoCambio) : null
  const envioDepUsd = envioDep?.usd ?? 0

  // BORRADOR: el pedido armado que espera el depósito ("mañana le deposito"). Se abre con
  // ?borrador=ID; al guardarlo como pedido nace con la fecha de HOY (el día que depositó) y el
  // borrador se borra. Mientras tanto se le manda la cotización / "esperamos su pago".
  const [borradorId] = useState(() => new URLSearchParams(location.search).get('borrador'))
  const [borradorCargado, setBorradorCargado] = useState<string | null>(null)
  const [pagoBorrador, setPagoBorrador] = useState<PagoBorrador>('50')
  const [mensajeOpen, setMensajeOpen] = useState(false)
  const [guardandoBorrador, setGuardandoBorrador] = useState(false)

  // Cupón / descuento aplicado. El descuento se recalcula solo si cambian los productos (para
  // porcentajes). Se aplica sobre el total del pedido (productos + envío) y nunca lo pasa.
  const [cuponAplicado, setCuponAplicado] = useState<CuponAplicado | null>(null)
  const [codigoInput, setCodigoInput] = useState('')
  const [manualInput, setManualInput] = useState(0)
  const [validando, setValidando] = useState(false)
  const [sugerencia, setSugerencia] = useState<Cupon | null>(null)
  const descuento = useMemo(() => {
    if (!cuponAplicado) return 0
    const bruto = cuponAplicado.tipo === 'porcentaje' ? total * cuponAplicado.valor / 100 : cuponAplicado.valor
    return Math.min(Math.round(bruto * 100) / 100, total)
  }, [cuponAplicado, total])
  // El envío a departamento no entra en el descuento: se suma después.
  const totalConDescuento = Math.max(0, Math.round((total - descuento) * 100) / 100) + envioDepUsd

  // Al elegir cliente, buscamos si tiene un cupón personal activo para ofrecerlo.
  useEffect(() => { setSugerencia(null); if (!isSupabaseConfigured || !clienteId) return; void cuponActivoDeCliente(clienteId).then(setSugerencia).catch(() => undefined) }, [clienteId])

  const aplicarCodigo = async (codigo: string) => {
    if (!codigo.trim()) return
    setValidando(true)
    try {
      const r = await validarCupon(codigo, total)
      if (!r.valido) { toast.error(r.motivo || 'Código no válido.'); return }
      setCuponAplicado({ id: r.id, codigo: r.codigo!, tipo: r.tipo!, valor: Number(r.valor) })
      setCodigoInput('')
      toast.success(`Cupón ${r.codigo} aplicado.`)
    } catch { toast.error('No se pudo validar el cupón.') } finally { setValidando(false) }
  }
  const aplicarManual = (monto: number) => { if (monto > 0) { setCuponAplicado({ codigo: 'Descuento manual', tipo: 'monto', valor: monto }); toast.success('Descuento manual aplicado.') } }

  useEffect(() => { if (isSupabaseConfigured) void Promise.all([listarClientes(setClientes), listarProductos((products) => setProductos(products.filter((p) => p.activo)))]).then(([clients, products]) => { setClientes(clients); setProductos(products.filter((p) => p.activo)) }).catch(() => toast.error('No se pudieron cargar clientes y productos.')) }, [])
  // En segundo plano sincroniza el catálogo web (máx. 1 vez cada 15 min) para que los
  // precios/fotos del selector estén frescos al crear el pedido; recarga si sincronizó.
  useEffect(() => { if (isSupabaseConfigured) void autoSincronizarCatalogo().then((did) => { if (did) void listarProductos((products) => setProductos(products.filter((p) => p.activo))) }) }, [])
  useEffect(() => { if (isSupabaseConfigured) void obtenerTipoCambio().then(setTipoCambio).catch(() => undefined) }, [])
  // El abono del pedido siempre se guarda en dólares (moneda del saldo). Lo mantenemos al día
  // con el equivalente que calcula el bloque de "Abono inicial" según la cuenta elegida.
  useEffect(() => { setValue('abono', ingresoAbono.montoUsd) }, [ingresoAbono.montoUsd, setValue])

  // Apartado desde stock: precarga el producto de la inversión en el primer ítem del pedido.
  // El precio de compra lleva el costo real (para que la ganancia salga bien), pero ese costo
  // NO se vuelve a descontar de caja (ver `desdeInversion` al guardar).
  useEffect(() => {
    if (!prefill) return
    setValue('estado', prefill.estadoPedido ?? 'pedido_confirmado')
    if (prefill.abono) setValue('abono', prefill.abono)
    setValue('items.0.producto', prefill.producto, { shouldValidate: true })
    setValue('items.0.codigo_producto', prefill.codigo_producto, { shouldValidate: true })
    setValue('items.0.marca', prefill.marca)
    setValue('items.0.talla', prefill.talla_color)
    setValue('items.0.precio_unitario', prefill.precio_unitario)
    setValue('items.0.precio_compra', prefill.precio_compra)
  }, [prefill, setValue])

  // Cambio por garantía: cliente, notas y crédito ya puestos.
  useEffect(() => {
    if (!cambio) return
    setValue('cliente_id', cambio.clienteId, { shouldValidate: true })
    setValue('estado', 'pedido_confirmado')
    setValue('metodo_pago', 'Cambio por garantía')
    setValue('notas_internas', `Cambio por garantía (defecto de fábrica) del pedido ${cambio.codigo} · ${cambio.producto}`)
    setValue('notas_publicas', `Cambio por garantía de su pedido ${cambio.codigo}.`)
    setCuponAplicado({ codigo: `Cambio por garantía ${cambio.codigo}`, tipo: 'monto', valor: cambio.credito })
  }, [cambio, setValue])

  const selectProduct = (index: number, productId: string) => {
    const product = productos.find((item) => item.id === productId)
    setValue(`items.${index}.producto_id`, productId)
    if (!product) return
    setValue(`items.${index}.proveedor_id`, product.proveedor_id ?? '')
    setValue(`items.${index}.codigo_producto`, product.codigo)
    setValue(`items.${index}.producto`, product.nombre, { shouldValidate: true })
    setValue(`items.${index}.marca`, product.marca ?? '')
    setValue(`items.${index}.categoria`, product.categoria ?? '')
    setValue(`items.${index}.precio_compra`, Number(product.precio_compra))
    setValue(`items.${index}.precio_unitario`, Number(product.precio_venta))
  }

  // Productos que no están en la lista del panel (los originales de la tienda, p. ej. 005W): se
  // buscan en el catálogo de la tienda y se llenan nombre, marca, precio de venta y foto.
  const catalogoTienda = useCatalogoTienda(true)
  const deTienda = (code: string | null | undefined) => (code && !productos.some((p) => p.codigo.toLowerCase() === code.trim().toLowerCase()) ? buscarEnTienda(catalogoTienda, code) : null)
  const llenarDeTienda = (index: number, code: string) => {
    const t = deTienda(code)
    if (!t) return false
    setValue(`items.${index}.producto_id`, '')
    setValue(`items.${index}.producto`, t.nombre, { shouldValidate: true })
    setValue(`items.${index}.marca`, t.marca)
    if (!(Number(getValues(`items.${index}.precio_unitario`)) > 0) && t.precioVenta > 0) setValue(`items.${index}.precio_unitario`, t.precioVenta, { shouldValidate: true })
    return true
  }
  const completeFromCode = (index: number, code: string) => {
    const product = productos.find((item) => item.codigo.toLowerCase() === code.trim().toLowerCase())
    if (product) selectProduct(index, product.id)
    else if (!llenarDeTienda(index, code) && !(original.activo && String(getValues(`items.${index}.producto`) ?? '').trim())) setValue(`items.${index}.producto`, code.trim())
  }

  const createQuickClient = async () => {
    if (quick.nombre.trim().length < 2 || quick.whatsapp.replace(/\D/g, '').length < 7) return toast.error('Completa nombre y WhatsApp.')
    if (quick.correo.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(quick.correo.trim())) return toast.error('El correo no parece válido.')
    try {
      const input = { nombre: quick.nombre.trim(), whatsapp: quick.whatsapp.trim(), correo: quick.correo.trim() || null, departamento: quick.departamento || null, ciudad: quick.ciudad.trim() || null, direccion: quick.direccion.trim() || null, referencia: quick.referencia.trim() || null, notas: null }
      const created = isSupabaseConfigured ? await guardarCliente(input) : { ...input, id: crypto.randomUUID(), created_at: new Date().toISOString() }
      setClientes((current) => [created, ...current]); setValue('cliente_id', created.id, { shouldValidate: true }); setQuickOpen(false); setQuick(VACIO_CLIENTE); setRespuestaCliente(''); toast.success('Cliente creado y seleccionado.')
    } catch { toast.error('No se pudo crear el cliente.') }
  }

  // VENTA SIN NOMBRE: cuando no se sabe quién es el cliente. Todas esas ventas van a un mismo
  // cliente "Cliente sin nombre" (se crea solo la primera vez). Sin correo: no le llegan correos.
  const SIN_NOMBRE = { nombre: 'Cliente sin nombre', whatsapp: '0000000' }
  const elegirSinNombre = async () => {
    const existente = clientes.find((c) => String(c.whatsapp ?? '').replace(/\D/g, '') === SIN_NOMBRE.whatsapp || c.nombre === SIN_NOMBRE.nombre)
    if (existente) { setValue('cliente_id', existente.id, { shouldValidate: true, shouldDirty: true }); return }
    try {
      const input = { ...SIN_NOMBRE, correo: null, departamento: null, ciudad: null, direccion: null, referencia: null, notas: 'Ventas donde no se sabe el nombre del cliente.' }
      const created = isSupabaseConfigured ? await guardarCliente(input) : { ...input, id: crypto.randomUUID(), created_at: new Date().toISOString() }
      setClientes((current) => [created, ...current]); setValue('cliente_id', created.id, { shouldValidate: true, shouldDirty: true })
    } catch { toast.error('No se pudo elegir "Cliente sin nombre".') }
  }

  useEffect(() => {
    if (!borradorId) return
    void obtenerBorrador(borradorId).then((b) => {
      if (!b) { toast.error('Ese borrador ya no existe.'); return }
      reset({ ...(b.valores as FormValues), cliente_id: b.clienteId, fecha_pedido: new Date().toISOString().slice(0, 10) })
      if (b.envio) setEleccionEnvio({ ...b.envio, clienteId: b.clienteId })
      if (b.cupon) setCuponAplicado(b.cupon)
      const orig = (b.valores as { __original?: typeof original }).__original
      if (orig?.activo) setOriginal(orig)
      setPagoBorrador(b.pago)
      setBorradorCargado(b.clienteNombre)
    }).catch(() => toast.error('No se pudo abrir el borrador.'))
  }, [borradorId]) // eslint-disable-line react-hooks/exhaustive-deps
  const fotoOriginal = (foto: string | null | undefined) => (original.activo && /^https:\/\//i.test(String(foto ?? '').trim()) ? String(foto).trim() : null)
  // Foto del producto original: se sube al bucket público "catalogo" (Supabase), que es lo que la
  // tienda deja mostrar. Un link de otra página (Nike, Amazon…) la tienda no lo mostraría.
  const fotoInput = useRef<HTMLInputElement>(null)
  const fotoDestino = useRef(0)
  const [subiendoFoto, setSubiendoFoto] = useState<number | null>(null)
  const elegirFoto = (index: number) => { fotoDestino.current = index; fotoInput.current?.click() }
  const subirFoto = async (index: number, file: File) => {
    setSubiendoFoto(index)
    try {
      const url = await subirImagenCatalogo('originales', crypto.randomUUID(), file)
      setValue(`items.${index}.foto`, url, { shouldDirty: true })
      toast.success('Foto subida.')
    } catch (error) { toast.error(error instanceof Error ? error.message : 'No se pudo subir la foto.') } finally { setSubiendoFoto(null) }
  }
  const lineasMensaje = (items ?? []).filter((it) => (it.producto || it.codigo_producto) && Number(it.precio_unitario) > 0).map((it) => ({
    nombre: it.producto || it.codigo_producto, talla: (it.talla ?? '').trim() || null, cantidad: Number(it.cantidad) || 1, precio: Number(it.precio_unitario) || 0,
    imagen: fotoOriginal(it.foto) ?? productos.find((p) => p.id === it.producto_id)?.imagen ?? deTienda(it.codigo_producto)?.imagen ?? null,
  }))
  const guardarComoBorrador = async () => {
    const v = getValues()
    const cli = clientes.find((c) => c.id === v.cliente_id)
    if (!cli) return toast.error('Elegí o creá el cliente antes de guardar el borrador.')
    if (!lineasMensaje.length) return toast.error('Agregá al menos un producto con precio.')
    setGuardandoBorrador(true)
    try {
      await guardarBorrador({ id: borradorId, clienteId: cli.id, clienteNombre: cli.nombre, clienteWhatsapp: cli.whatsapp ?? null, total: totalConDescuento, pago: pagoBorrador, envio: esDepartamento ? { metodo: envioSel.metodo, ruta: envioSel.ruta, monto: envioSel.monto } : null, valores: { ...(v as unknown as Record<string, unknown>), __original: original.activo ? original : undefined }, cupon: cuponAplicado })
      toast.success('Borrador guardado. Cuando deposite, abrilo en Pedidos → Borradores y guardalo.')
      navigate('/pedidos')
    } catch (e) { toast.error(e instanceof Error ? e.message : 'No se pudo guardar el borrador.') } finally { setGuardandoBorrador(false) }
  }

  const submit = async (values: FormValues) => {
    // Pedido normal: cada producto lleva su código. Original: basta el nombre (el código es opcional).
    const sinCodigo = original.activo ? -1 : values.items.findIndex((it) => !it.codigo_producto.trim())
    if (sinCodigo >= 0) return setError(`items.${sinCodigo}.codigo_producto`, { message: 'Indica el código del producto.' })
    const sinNombre = original.activo ? values.items.findIndex((it) => !(it.producto || it.codigo_producto).trim()) : -1
    if (sinNombre >= 0) return setError(`items.${sinNombre}.producto`, { message: 'Escribe el nombre del producto.' })
    if (subiendoFoto !== null) return toast.error('Espera a que termine de subir la foto.')
    try {
      const normalizedItems = values.items.map(({ foto, ...item }, index) => ({ ...item, producto: (item.producto || item.codigo_producto).trim(), cantidad: 1, color: (item.color ?? '').trim(), envio_internacional: 0, costo_delivery: 0, otros_gastos: 0, notas: '', imagen: fotoOriginal(foto) ?? productos.find((product) => product.id === item.producto_id)?.imagen ?? deTienda(item.codigo_producto)?.imagen ?? (index === 0 ? prefill?.imagen ?? null : null) }))
      if (!isSupabaseConfigured) { toast.success('Pedido validado en la vista previa.'); navigate('/pedidos'); return }
      if (values.abono > 0 && !ingresoAbono.cuentaId) return toast.error('Elegí a qué cuenta entró el abono.')
      if (original.activo && original.url.trim() && !/^https:\/\//i.test(original.url.trim())) return toast.error('El link de rastreo de la tienda tiene que empezar con https://')
      const datosOriginal = original.activo ? limpiarDatosOriginal({ es_original: true, tienda_original: original.tienda, pedido_tienda: original.pedido, rastreo_tienda: original.rastreo, url_rastreo_tienda: original.url }) : {}
      const created = await crearPedido({ cliente_id: values.cliente_id, estado: (original.activo && values.estado === 'control_calidad' ? 'en_preparacion' : values.estado) as EstadoPedido, fecha_pedido: values.fecha_pedido, fecha_estimada: values.fecha_estimada || null, abono: values.abono, metodo_pago: values.metodo_pago || null, notas_internas: values.notas_internas || null, notas_publicas: values.notas_publicas || null, envio_rapido: values.envio_rapido, descuento, cupon_id: cuponAplicado?.id ?? null, cupon_codigo: cuponAplicado?.codigo ?? null, ...datosOriginal, items: normalizedItems }, {
        abono: values.abono > 0 ? { cuentaId: ingresoAbono.cuentaId, montoCuenta: ingresoAbono.montoCuenta } : undefined,
      }, prefill ? { desdeInversion: prefill.inversionId } : undefined)
      // Envío a departamento: línea "Envío / delivery" (el total y el saldo se recalculan solos).
      if (envioDep && envioDep.usd > 0) { try { await agregarEnvioPedido(created.id, envioDep.usd, envioDep.detalle) } catch { toast.error('El pedido se creó, pero no se pudo agregar el envío: agrégalo desde el pedido.') } }
      // El cupón solo se "quema" si el cliente pagó (hubo abono). Si no transfirió, sigue vivo.
      if (cambio) { try { await marcarCambioGarantia(cambio.pedidoId, created.codigo) } catch { toast.error(`El pedido ${created.codigo} se creó, pero no se pudo anotar en ${cambio.codigo}.`) } }
      if (cuponAplicado?.id && values.abono > 0) { try { await registrarUsoCupon(cuponAplicado.id) } catch { /* no crítico */ } }
      if (borradorId) { try { await eliminarBorrador(borradorId) } catch { /* el pedido ya se creó */ } }
      toast.success(borradorId ? 'Pedido creado con la fecha de hoy (el depósito). El borrador se quitó.' : 'Pedido creado correctamente.')
      const cliente = clientes.find((client) => client.id === values.cliente_id)
      const facturaItems = normalizedItems.map((item) => ({ producto: item.producto, detalle: [item.marca, item.talla, item.color].filter(Boolean).join(' · ') || undefined, cantidad: 1, precio: Number(item.precio_unitario || 0), codigo: item.codigo_producto || undefined, imagen: item.imagen ?? null }))
      // El envío rápido va como una línea más de la factura (mismo criterio que el pedido).
      if (values.envio_rapido) facturaItems.push({ producto: 'Envío rápido (15–20 días)', detalle: undefined, cantidad: 1, precio: ENVIO_RAPIDO_RECARGO, codigo: undefined, imagen: null })
      const ventaBruta = facturaItems.reduce((sum, item) => sum + item.cantidad * item.precio, 0)
      if (descuento > 0) facturaItems.push({ producto: `Descuento${cuponAplicado?.codigo ? ` (${cuponAplicado.codigo})` : ''}`, detalle: undefined, cantidad: 1, precio: -descuento, codigo: undefined, imagen: null })
      if (envioDep && envioDep.usd > 0) facturaItems.push({ producto: 'Envío / delivery', detalle: envioDep.detalle, cantidad: 1, precio: envioDep.usd, codigo: undefined, imagen: null })
      const ventaTotal = Math.max(0, ventaBruta - descuento) + envioDepUsd
      setFactura({
        codigo: created.codigo,
        cliente: cliente?.nombre ?? 'Cliente',
        whatsapp: cliente?.whatsapp ?? null,
        fecha: values.fecha_pedido,
        items: facturaItems,
        total: ventaTotal,
        abono: Number(values.abono || 0),
        saldo: ventaTotal - Number(values.abono || 0),
      })
    } catch (error) { toast.error(error instanceof Error ? error.message : 'No se pudo crear el pedido.') }
  }

  return <div className="mx-auto max-w-5xl">
    <Volver destino="/pedidos" />
    {!isSupabaseConfigured && <div className="preview-banner"><strong>Vista previa local:</strong> el formulario valida y calcula, pero no persiste hasta conectar Supabase.</div>}
    {cambio && <div className="mb-4 rounded-xl border border-accent/30 bg-accent/[.06] p-3 text-[12px] leading-5 text-accent"><strong>Cambio por garantía de {cambio.codigo}:</strong> el cliente ya está elegido y lo que pagó por <strong>{cambio.producto}</strong> (US$ {cambio.credito.toFixed(2)}) queda como crédito. Escribí el código del modelo nuevo: si cuesta más, el saldo es solo la diferencia; si cuesta igual o menos, queda en $0. Se crea con un código HS nuevo y le llegan al cliente los correos de siempre.</div>}
    {prefill && <div className="mb-4 rounded-xl border border-accent/30 bg-accent/[.06] p-3 text-[12px] leading-5 text-accent"><strong>Apartado de compra libre:</strong> estás convirtiendo <strong>{prefill.producto}</strong> en un pedido normal (con su código, control de calidad y estados). Elegí el cliente; el abono ya viene con el 50%. El costo no se descuenta otra vez (su pago al proveedor se lleva en Compras libres); al guardar, la compra queda ligada a este pedido.</div>}
    {borradorId && <div className="mb-4 rounded-xl border border-amber-400/40 bg-amber-400/[.07] p-3 text-[12px] leading-5"><strong>Borrador{borradorCargado ? ` de ${borradorCargado}` : ''}:</strong> cuando el cliente deposite, registrá el abono abajo y tocá <strong>Guardar pedido</strong>. El pedido queda con la fecha de hoy y el borrador se quita. Si todavía no deposita, mandale <strong>Esperamos su pago</strong>.</div>}
    <div><p className="eyebrow">Nuevo registro</p><h1 className="page-title">{cambio ? 'Cambio por garantía' : original.activo ? 'Registrar pedido de producto original' : 'Registrar venta y pedido'}</h1><p className="page-subtitle">Guarda la venta una sola vez; el código público HS se genera automáticamente.</p></div>
    <form onSubmit={handleSubmit(submit)} className="mt-7 space-y-5">
      <input ref={fotoInput} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void subirFoto(fotoDestino.current, file) }} />
      <section className="form-section"><SectionTitle number="01" title="Cliente y estado" /><div className="form-grid mt-5"><div className="form-field sm:col-span-2"><span>Cliente</span><div className="flex gap-2"><input type="hidden" {...register('cliente_id')} /><ClienteBuscador clientes={clientes} valor={clienteId ?? ''} onElegir={(id) => setValue('cliente_id', id, { shouldValidate: true, shouldDirty: true })} /><button type="button" className="subtle-button shrink-0 px-3" onClick={() => setQuickOpen((value) => !value)}><UserPlus size={17} /><span>Nuevo</span></button></div>{!clienteId && <button type="button" className="mt-2 inline-flex min-h-9 items-center gap-1.5 self-start rounded-lg border border-dashed border-line px-3 text-xs font-semibold text-muted hover:border-accent hover:text-accent" onClick={() => void elegirSinNombre()}><UserX size={14} /> No sé el nombre · vender así</button>}{errors.cliente_id && <small>{errors.cliente_id.message}</small>}</div>
        {quickOpen && <div className="col-span-full grid gap-3 rounded-xl border border-accent/15 bg-accent/[0.035] p-3 sm:grid-cols-2">
          {/* Pegar lo que respondió el cliente al mensaje de "Pedir datos": llena todo solo. */}
          <div className="col-span-full">
            <textarea rows={respuestaCliente ? 4 : 2} className="simple-input text-[13px] leading-5" placeholder="Pegá aquí la respuesta del cliente y se llenan sus datos solos (o escribilos abajo)" value={respuestaCliente} onChange={(e) => usarRespuesta(e.target.value)} />
            {respuestaCliente.trim() && <p className="mt-1 text-[11px] text-muted">{cuantosDatos(leerDatosCliente(respuestaCliente)) ? `Listo: encontré ${cuantosDatos(leerDatosCliente(respuestaCliente))} datos. Revisalos abajo.` : 'No encontré datos en ese texto; escribilos abajo.'}</p>}
            {(() => { const dig = quick.whatsapp.replace(/\D/g, '').slice(-8); const ya = dig.length === 8 ? clientes.find((c) => String(c.whatsapp ?? '').replace(/\D/g, '').endsWith(dig)) : null; return ya ? <p className="mt-1.5 flex flex-wrap items-center gap-2 rounded-lg border border-amber-300/30 bg-amber-300/[.06] px-2.5 py-1.5 text-xs text-amber-200">Ese WhatsApp ya es de <b>{ya.nombre}</b>.<button type="button" className="font-semibold underline" onClick={() => { setValue('cliente_id', ya.id, { shouldValidate: true, shouldDirty: true }); setQuickOpen(false); setQuick(VACIO_CLIENTE); setRespuestaCliente('') }}>Usar ese cliente</button></p> : null })()}
          </div>
          <input className="simple-input" placeholder="Nombre completo" autoComplete="name" value={quick.nombre} onChange={(e) => setQuick({ ...quick, nombre: e.target.value })} />
          <input className="simple-input" placeholder="WhatsApp" inputMode="tel" autoComplete="tel" value={quick.whatsapp} onChange={(e) => setQuick({ ...quick, whatsapp: e.target.value })} />
          <input className="simple-input" type="email" inputMode="email" autoComplete="email" placeholder="Correo (para la factura)" value={quick.correo} onChange={(e) => setQuick({ ...quick, correo: e.target.value })} />
          <select className="simple-input" value={quick.departamento} onChange={(e) => setQuick({ ...quick, departamento: e.target.value })}><option value="">Departamento (define el envío)…</option>{DEPARTAMENTOS_NI.map((depto) => <option key={depto} value={depto}>{depto}</option>)}</select>
          <input className="simple-input" placeholder="Ciudad / municipio" value={quick.ciudad} onChange={(e) => setQuick({ ...quick, ciudad: e.target.value })} />
          <input className="simple-input" placeholder="Dirección exacta" value={quick.direccion} onChange={(e) => setQuick({ ...quick, direccion: e.target.value })} />
          <input className="simple-input col-span-full" placeholder="Punto de referencia (opcional)" value={quick.referencia} onChange={(e) => setQuick({ ...quick, referencia: e.target.value })} />
          <button type="button" className="primary-button col-span-full min-h-11 px-4" onClick={() => void createQuickClient()}>Crear cliente y seguir con la orden</button>
        </div>}
        <Field label="Estado"><select {...register('estado')}>{estadosDelPedido(original.activo).map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></Field><Field label="Fecha de venta"><input type="date" {...register('fecha_pedido')} /></Field><Field label="Llegada estimada"><input type="date" {...register('fecha_estimada')} /></Field><Field label="Método de pago"><input {...register('metodo_pago')} placeholder="Transferencia" /></Field>
        <label className="col-span-full flex cursor-pointer items-center gap-3 rounded-xl border border-line bg-white/[0.02] p-3 transition hover:border-accent/40"><input type="checkbox" className="size-4 shrink-0 accent-accent" {...register('envio_rapido')} /><span className="flex flex-col"><span className="text-sm font-medium">El cliente quiere envío rápido</span><span className="text-[11px] text-muted">Llega en 14 a 17 días en vez de 20 a 25. Suma US$15 al total del pedido (una sola vez) y aparece como línea en la factura.</span></span></label>
        <div className={`col-span-full rounded-xl border p-3 transition ${original.activo ? 'border-accent/45 bg-accent/[0.05]' : 'border-line bg-white/[0.02] hover:border-accent/40'}`}>
          <label className="flex cursor-pointer items-center gap-3"><input type="checkbox" className="size-4 shrink-0 accent-accent" checked={original.activo} onChange={(e) => marcarOriginal(e.target.checked)} /><span className="flex flex-col"><span className="text-sm font-medium">Es un producto original (lo compro en una tienda en línea)</span><span className="text-[11px] text-muted">No pasa por control de calidad y el producto lo escribes a mano (no hace falta agregarlo a tu catálogo). El cliente ve en su seguimiento la tienda, el número de pedido y el rastreo de la tienda.</span></span></label>
          {original.activo && <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="form-field"><span>Tienda</span><input value={original.tienda} maxLength={80} onChange={(e) => setOriginal({ ...original, tienda: e.target.value })} placeholder="Ej. Nike, Amazon" /></label>
            <label className="form-field"><span>Nº de pedido de la tienda</span><input value={original.pedido} maxLength={80} onChange={(e) => setOriginal({ ...original, pedido: e.target.value })} placeholder="El que te dio la tienda al comprar" /></label>
            <label className="form-field"><span>Nº de rastreo de la tienda</span><input value={original.rastreo} maxLength={80} onChange={(e) => setOriginal({ ...original, rastreo: e.target.value })} placeholder="Guía con la que la tienda lo envía" /></label>
            <label className="form-field"><span>Link de rastreo (opcional)</span><input type="url" inputMode="url" value={original.url} maxLength={500} onChange={(e) => setOriginal({ ...original, url: e.target.value })} placeholder="https://…" /></label>
            <p className="col-span-full text-[11px] leading-4 text-muted">¿Todavía no lo compraste? Déjalos vacíos y llénalos después desde el pedido, en <b>Compra en tienda oficial</b>. La <b>llegada estimada</b> queda como la pongas (no se recalcula sola).</p>
          </div>}
        </div>
        {esDepartamento && clienteSel && <div className="col-span-full rounded-xl border border-line bg-white/[0.02] p-3"><p className="mb-2 text-sm font-medium">Envío a {clienteSel.ciudad || clienteSel.departamento}{clienteSel.ciudad && clienteSel.departamento && clienteSel.ciudad !== clienteSel.departamento ? `, ${clienteSel.departamento}` : ''}</p><SelectorEnvioDepartamento ciudad={clienteSel.ciudad} departamento={clienteSel.departamento} tipoCambio={tipoCambio} valor={envioSel} onChange={(v) => setEleccionEnvio({ ...v, clienteId })} /></div>}</div></section>

      <section className="form-section"><div className="flex items-center justify-between gap-3"><SectionTitle number="02" title="Productos" /><button type="button" className="subtle-button" onClick={() => append(blankItem)}><Plus size={16} /> Agregar producto</button></div>{original.activo ? <p className="mt-2 text-xs text-muted">Producto original: escribe el nombre tal como lo compras en la tienda, la talla y los precios, y sube la foto del producto si quieres (es la que ve el cliente). Se guarda solo en este pedido, <b>no se agrega a tu catálogo</b>. Si el producto sí tiene código en tu catálogo, puedes escribirlo y se completa solo.</p> : <p className="mt-2 text-xs text-muted">Escribe un código, por ejemplo CL0007, y se completan solos el nombre, la marca, el precio de venta y la foto del catálogo. El precio de compra se llena solo si lo tienes guardado en Productos; si no, escríbelo aquí (se guarda solo en este pedido). El envío internacional, delivery y otros costos se agregan después desde Gastos.</p>}<div className="mt-5 space-y-4">{fields.map((field, index) => { const watched = items?.[index]; const matched = watched?.producto_id ? productos.find((p) => p.id === watched.producto_id) : undefined; const codigoEscrito = (watched?.codigo_producto ?? '').trim(); return <article key={field.id} className="rounded-xl border border-line bg-black/10 p-4"><div className="mb-4 flex items-center justify-between"><div className="flex items-center gap-2"><PackagePlus size={17} className="text-accent" /><strong className="text-sm">Producto {index + 1}</strong></div>{fields.length > 1 && <button type="button" className="table-action hover:text-red-300" onClick={() => remove(index)}><Trash2 size={17} /></button>}</div><div className="form-grid">{original.activo ? <Field label="Producto" error={errors.items?.[index]?.producto?.message}><input placeholder="Ej. Nike Air Force 1 '07" autoComplete="off" {...register(`items.${index}.producto`)} /></Field> : <input type="hidden" {...register(`items.${index}.producto`)} />}<input type="hidden" {...register(`items.${index}.producto_id`)} /><input type="hidden" {...register(`items.${index}.proveedor_id`)} /><Field label={original.activo ? 'Código (opcional)' : 'Código de producto'} error={errors.items?.[index]?.codigo_producto?.message}><input list={`productos-pedido-${index}`} autoComplete="off" {...register(`items.${index}.codigo_producto`)} onChange={(e) => { const code = e.target.value; setValue(`items.${index}.codigo_producto`, code, { shouldDirty: true }); const product = productos.find((item) => item.codigo.toLowerCase() === code.trim().toLowerCase()); if (product) selectProduct(index, product.id); else llenarDeTienda(index, code) }} onBlur={(e) => completeFromCode(index, e.target.value)} /><datalist id={`productos-pedido-${index}`}>{productos.map((product) => <option key={product.id} value={product.codigo}>{product.nombre}{product.marca ? ` · ${product.marca}` : ''}</option>)}</datalist></Field><Field label="Marca"><input {...register(`items.${index}.marca`)} /></Field><Field label="Categoría"><input {...register(`items.${index}.categoria`)} /></Field><Field label="Talla"><input {...register(`items.${index}.talla`)} /></Field><Field label="Color (solo si aplica)"><input placeholder="Ej: Negro" {...register(`items.${index}.color`)} /></Field><Field label="Precio de compra"><input type="number" min="0" step="0.01" {...register(`items.${index}.precio_compra`, { valueAsNumber: true })} /></Field><Field label="Precio de venta"><input type="number" min="0" step="0.01" {...register(`items.${index}.precio_unitario`, { valueAsNumber: true })} /></Field>{original.activo && <div className="form-field"><span>Foto del producto (opcional)</span><input type="hidden" {...register(`items.${index}.foto`)} /><div className="flex flex-wrap items-center gap-2"><button type="button" className="subtle-button px-3" disabled={subiendoFoto !== null} onClick={() => elegirFoto(index)}><ImageUp size={16} /> {subiendoFoto === index ? 'Subiendo…' : fotoOriginal(watched?.foto) ? 'Cambiar foto' : 'Subir foto'}</button>{fotoOriginal(watched?.foto) && subiendoFoto !== index && <button type="button" className="text-xs text-muted underline hover:text-white" onClick={() => setValue(`items.${index}.foto`, '', { shouldDirty: true })}>Quitar</button>}</div></div>}</div>{matched ? <div className="mt-4 flex items-center gap-3 rounded-xl border border-accent/25 bg-accent/[0.04] p-3">{resolverImagenCatalogo(matched.imagen) ? <img src={resolverImagenCatalogo(matched.imagen)} alt={matched.nombre} className="size-14 shrink-0 rounded-lg object-cover" /> : <span className="grid size-14 shrink-0 place-items-center rounded-lg bg-white/[0.05] text-muted"><PackagePlus size={20} /></span>}<div className="min-w-0 flex-1"><strong className="block truncate text-sm">{matched.nombre}</strong><span className="block truncate text-[11px] text-muted">{[matched.marca, matched.categoria].filter(Boolean).join(' · ') || 'Sin marca ni categoría en el catálogo'}</span><span className="mt-1 block text-[11px] text-accent">{matched.imagen ? '✓ La foto del catálogo se adjuntará automáticamente al pedido' : 'Este código no tiene foto en el catálogo'}</span></div></div> : (prefill && index === 0) ? <div className="mt-4 flex items-center gap-3 rounded-xl border border-accent/25 bg-accent/[0.04] p-3">{prefill.imagen ? <img src={prefill.imagen} alt={prefill.producto} className="size-14 shrink-0 rounded-lg object-cover" /> : <span className="grid size-14 shrink-0 place-items-center rounded-lg bg-white/[0.05] text-muted"><PackagePlus size={20} /></span>}<div className="min-w-0 flex-1"><strong className="block truncate text-sm">{prefill.producto}</strong><span className="mt-1 block text-[11px] text-accent">✓ Producto de tu stock · datos cargados desde el inventario. Se guardará tal cual (su foto también).</span></div></div> : deTienda(codigoEscrito) ? (() => { const t = deTienda(codigoEscrito)!; return <div className="mt-4 flex items-center gap-3 rounded-xl border border-accent/25 bg-accent/[0.04] p-3">{resolverImagenCatalogo(t.imagen) ? <img src={resolverImagenCatalogo(t.imagen)} alt={t.nombre} className="size-14 shrink-0 rounded-lg object-cover" /> : <span className="grid size-14 shrink-0 place-items-center rounded-lg bg-white/[0.05] text-muted"><PackagePlus size={20} /></span>}<div className="min-w-0 flex-1"><strong className="block truncate text-sm">{t.nombre}</strong><span className="mt-1 block text-[11px] text-accent">✓ Producto de la tienda{t.precioVenta > 0 ? ` · US$ ${t.precioVenta.toFixed(2)}` : ''}. El precio de compra escribilo si lo sabés.</span></div></div> })() : original.activo ? ((watched?.producto ?? '').trim() || fotoOriginal(watched?.foto) ? <div className="mt-4 flex items-center gap-3 rounded-xl border border-accent/25 bg-accent/[0.04] p-3">{fotoOriginal(watched?.foto) ? <img src={fotoOriginal(watched?.foto)!} alt="" className="size-14 shrink-0 rounded-lg object-cover" /> : <span className="grid size-14 shrink-0 place-items-center rounded-lg bg-white/[0.05] text-muted"><BadgeCheck size={20} /></span>}<div className="min-w-0 flex-1"><strong className="block truncate text-sm">{(watched?.producto ?? '').trim() || 'Producto original'}</strong><span className="mt-1 block text-[11px] text-accent">✓ Producto original · se guarda solo en este pedido{fotoOriginal(watched?.foto) ? ' con esta foto' : ' (sin foto: súbela con «Subir foto»)'}.</span></div></div> : null) : codigoEscrito.length > 0 ? <div className="mt-4 rounded-xl border border-amber-400/25 bg-amber-400/[0.05] p-3 text-[11px] leading-5 text-amber-200/90">No encontramos <strong>{codigoEscrito}</strong> en el catálogo. Escribe los datos a mano, o abre <strong>Productos → Sincronizar catálogo</strong> y vuelve a intentar.</div> : null}</article> })}</div></section>

      <section className="form-section"><SectionTitle number="03" title="Resumen de venta" /><div className="form-grid mt-5"><Field label="Notas internas"><textarea rows={4} {...register('notas_internas')} /></Field><Field label="Notas visibles para el cliente"><textarea rows={4} {...register('notas_publicas')} /></Field></div>

        <div className="mt-5 rounded-xl border border-line bg-white/[.02] p-4">
          <div className="flex items-center gap-2 text-sm font-medium"><Ticket size={16} className="text-accent" /> Cupón o descuento</div>
          {sugerencia && (!cuponAplicado || cuponAplicado.id !== sugerencia.id) && <button type="button" onClick={() => setCuponAplicado({ id: sugerencia.id, codigo: sugerencia.codigo, tipo: sugerencia.tipo, valor: Number(sugerencia.valor) })} className="mt-3 flex w-full items-center justify-between gap-2 rounded-lg border border-sky-400/30 bg-sky-400/[.06] px-3 py-2 text-left text-xs">
            <span>💳 Este cliente tiene un cupón: <strong className="text-white">{sugerencia.codigo}</strong> ({sugerencia.tipo === 'porcentaje' ? `${sugerencia.valor}%` : `US$ ${Number(sugerencia.valor).toFixed(2)}`})</span><span className="shrink-0 font-semibold text-sky-300">Aplicar</span></button>}
          {cuponAplicado ? <div className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-accent/30 bg-accent/[.06] px-3 py-2 text-sm"><span className="flex items-center gap-2"><Ticket size={14} className="text-accent" /> <strong>{cuponAplicado.codigo}</strong> · −${descuento.toFixed(2)}</span><button type="button" onClick={() => setCuponAplicado(null)} className="table-action" aria-label="Quitar descuento"><X size={16} /></button></div>
            : <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                <div className="flex flex-1 gap-2"><input className="simple-input flex-1 uppercase" placeholder="Código de descuento" value={codigoInput} onChange={(e) => setCodigoInput(e.target.value.toUpperCase())} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void aplicarCodigo(codigoInput) } }} /><button type="button" className="subtle-button px-4" disabled={validando} onClick={() => void aplicarCodigo(codigoInput)}>{validando ? '…' : 'Aplicar'}</button></div>
                <div className="flex gap-2"><input className="simple-input w-32" type="number" min="0" step="0.01" placeholder="Manual US$" value={manualInput || ''} onChange={(e) => setManualInput(Number(e.target.value))} /><button type="button" className="subtle-button px-3" onClick={() => aplicarManual(manualInput)}>Descontar</button></div>
              </div>}
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2"><button type="button" className="subtle-button justify-center" disabled={guardandoBorrador} onClick={() => void guardarComoBorrador()}><FileClock size={15} /> {guardandoBorrador ? 'Guardando…' : borradorId ? 'Actualizar borrador' : 'Guardar borrador'}</button><button type="button" className="subtle-button justify-center" disabled={!clienteSel || !lineasMensaje.length} onClick={() => setMensajeOpen(true)}><MessageCircle size={15} /> Esperamos su pago</button></div>
        <p className="mt-1.5 text-[11px] leading-4 text-muted">¿Todavía no deposita? Guardalo como <b>borrador</b>: no cuenta como venta y el pedido se crea con la fecha del día que registres el depósito.</p>
        <div className="mt-3 grid gap-3 rounded-xl border border-line bg-white/[0.025] p-4 sm:grid-cols-3 lg:grid-cols-6"><Money label="Venta" value={total + envioDepUsd} /><Money label="Descuento" value={descuento} /><Money label="Costo" value={costo} /><Money label="Ganancia" value={totalConDescuento - envioDepUsd - costo} accent /><Money label="Abono" value={abono} /><Money label="Saldo" value={totalConDescuento - abono} /></div><div className="mt-3 grid gap-3 rounded-xl border border-line bg-white/[.02] p-4">{costo > 0 && !prefill && <p className="text-[11px] leading-5 text-muted">El pago al proveedor (US$ {costo.toFixed(2)}) se descuenta de la cuenta cuando pases el pedido a <strong className="text-white">En preparación</strong> — ahí eliges de qué cuenta salió. Aquí solo lo registras como costo del pedido.</p>}{prefill && <p className="text-[11px] leading-5 text-muted">El costo (US$ {costo.toFixed(2)}) ya salió de caja cuando trajiste el producto para stock; no se descuenta de nuevo.</p>}<IngresoEnCuenta tipoCambio={tipoCambio} value={ingresoAbono} onChange={setIngresoAbono} label="Abono inicial (dejá el monto en 0 si aún no ha pagado)" /></div>{envioRapido && <p className="mt-2 text-[11px] text-muted">La venta incluye US$15 de envío rápido (14–17 días).</p>}</section>
      <div className="sticky bottom-[calc(5.5rem+env(safe-area-inset-bottom,0px))] z-10 flex items-center lg:bottom-3 justify-between gap-3 rounded-2xl border border-line bg-panel/95 p-3 shadow-2xl backdrop-blur-xl"><div className="hidden items-center gap-2 text-xs text-muted sm:flex"><CircleDollarSign size={17} className="text-accent" /> Total: <strong className="text-base font-semibold text-white">${totalConDescuento.toFixed(2)}</strong>{descuento > 0 && <span className="text-[10px] text-muted">(−${descuento.toFixed(2)})</span>}</div><button type="button" className="subtle-button px-5" onClick={() => navigate('/pedidos')}>Cancelar</button><button disabled={isSubmitting} className="primary-button flex-1 px-6 sm:flex-none"><Save size={17} /> {isSubmitting ? 'Guardando…' : 'Guardar pedido'}</button></div>
    </form>
    <FacturaModal factura={factura} onClose={() => { setFactura(null); navigate('/pedidos') }} />
    {mensajeOpen && clienteSel && <MensajePagoModal open onClose={() => setMensajeOpen(false)} cliente={{ nombre: clienteSel.nombre, whatsapp: clienteSel.whatsapp }} lineas={lineasMensaje} envio={envioDep && envioDep.usd > 0 ? { usd: envioDep.usd, detalle: envioDep.detalle, lugar: (clienteSel.ciudad || clienteSel.departamento || '').trim() } : null} descuento={descuento} tipoCambio={tipoCambio} pagoInicial={pagoBorrador} onPagoCambia={setPagoBorrador} />}
  </div>
}

function SectionTitle({ number, title }: { number: string; title: string }) { return <div className="flex items-center gap-3"><span className="text-xs font-bold text-accent">{number}</span><h2 className="font-semibold">{title}</h2></div> }
function Field({ label, error, children }: { label: string; error?: string; children: React.ReactNode }) { return <label className="form-field"><span>{label}</span>{children}{error && <small>{error}</small>}</label> }
function Money({ label, value, accent }: { label: string; value: number; accent?: boolean }) { return <div><span className="text-[10px] font-semibold uppercase tracking-wider text-muted">{label}</span><strong className={`mt-1 block text-xl ${accent ? value > 0 ? 'text-amber-300' : 'text-accent' : ''}`}>${Number.isFinite(value) ? value.toFixed(2) : '0.00'}</strong></div> }
