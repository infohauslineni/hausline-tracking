import { supabase } from '../lib/supabase'
import { invalidateComercial } from '../utils/queryCache'
import type { EstadoPedido } from '../types/domain'
import { estadoPedidoDesdeEtapa, etapaDeCompra, etapaMasAtrasada, type EtapaCompra } from '../utils/compraEtapa'

// Encargos hechos por clientes desde el catálogo público. Viven aparte de los pedidos:
// se confirman (→ crean el pedido HS real) o se descartan; si no, se vencen solas.
export type EstadoSolicitud = 'pendiente' | 'confirmada' | 'descartada' | 'vencida'
export type Solicitud = {
  id: string
  codigo: string
  cliente_nombre: string
  cliente_whatsapp: string
  cliente_correo: string | null
  cliente_ciudad: string | null
  cliente_direccion: string | null
  producto: string
  producto_codigo: string | null
  marca: string | null
  talla: string | null
  color: string | null
  cantidad: number
  precio_unitario: number
  total: number
  tipo_cambio: number | null
  total_nio: number | null
  envio: string
  recargo: number
  pago_tipo: string
  abono: number
  comprobante_url: string | null
  pago_reportado_at?: string | null
  estado: EstadoSolicitud
  notas: string | null
  vence_at: string
  pedido_id: string | null
  grupo_codigo?: string | null
  created_at: string
  updated_at: string
  imagen?: string | null
  cupon_codigo?: string | null
  descuento?: number | null
  // Cómo eligió pagar en la tienda: transferencia (precio normal) o tarjeta (Pocket, con la
  // comisión encima; el link de pago se le manda a mano). Sin la migración 202612030001: undefined.
  metodo_pago?: 'transferencia' | 'tarjeta' | null
  // Envío fuera de Nicaragua: cargo fijo sumado al total (solo en el primer encargo del grupo)
  // y país elegido. Sin la migración 202612140001: undefined.
  envio_internacional?: number | null
  cliente_pais?: string | null
}

function requireSupabase() { if (!supabase) throw new Error('Supabase no está configurado.'); return supabase }

export async function listarSolicitudes() {
  // Antes de listar, vence los encargos de +24 h sin confirmar (pendiente → vencida)
  // para que salgan solos de la bandeja "por confirmar" apenas se abre la página, sin
  // esperar al cron diario. Si falla, seguimos igual (no es crítico).
  try { await requireSupabase().rpc('vencer_solicitudes') } catch { /* no crítico */ }
  const { data, error } = await requireSupabase().from('solicitudes').select('*').order('created_at', { ascending: false })
  if (error) throw error
  const solicitudes = data as unknown as Solicitud[]
  await adjuntarFotos(solicitudes)
  return solicitudes
}

// Resuelve la foto de cada encargo desde el catálogo (tabla productos), por código.
async function adjuntarFotos(items: Solicitud[]) {
  if (!supabase || !items.length) return
  const norm = (v: unknown) => String(v ?? '').trim().toUpperCase()
  const codigos = [...new Set(items.map((s) => norm(s.producto_codigo)).filter(Boolean))]
  if (!codigos.length) return
  const { data } = await supabase.from('productos').select('codigo, imagen').in('codigo', codigos)
  if (!data) return
  const porCodigo = new Map<string, string>()
  for (const p of data as { codigo: string; imagen: string | null }[]) if (p.imagen) porCodigo.set(norm(p.codigo), p.imagen)
  for (const s of items) { const foto = porCodigo.get(norm(s.producto_codigo)); if (foto) s.imagen = foto }
}

// Confirma la solicitud: crea el pedido HS real (cliente + ítem) y devuelve su código.
// `abono` = monto REAL pagado por el cliente (opcional; si no se pasa, usa el de la solicitud).
// `cuentaId`/`montoCuenta`: cuenta donde entró el abono y cuánto tocó a esa tarjeta (en su
// moneda). Van al RPC para que el abono sume a la cuenta elegida (antes entraba sin cuenta).
export async function confirmarSolicitud(id: string, abono?: number, cuentaId?: string | null, montoCuenta?: number | null) {
  const { data, error } = await requireSupabase().rpc('confirmar_solicitud', {
    p_id: id,
    p_abono: abono ?? null,
    p_cuenta_id: cuentaId ?? null,
    p_monto_cuenta: montoCuenta ?? null,
  })
  if (error) throw error
  // El RPC creó el pedido HS real (+ abono en caja): limpiamos la caché comercial para que
  // el pedido aparezca al instante en Pedidos/Pagos/Mi cuenta/Resumen sin recargar la web.
  invalidateComercial()
  return String(data)
}

// Confirma VARIOS encargos del mismo cliente como UN solo pedido HS (todas las líneas, el
// total sumado y un solo abono). Devuelve el código del pedido creado. Ver el RPC
// confirmar_solicitudes_grupo (migración 202609070001).
export async function confirmarSolicitudesGrupo(ids: string[], abono?: number, cuentaId?: string | null, montoCuenta?: number | null, descuento?: number) {
  const { data, error } = await requireSupabase().rpc('confirmar_solicitudes_grupo', {
    p_ids: ids,
    p_abono: abono ?? null,
    p_cuenta_id: cuentaId ?? null,
    p_monto_cuenta: montoCuenta ?? null,
    p_descuento: descuento ?? null,
  })
  if (error) throw error
  invalidateComercial()
  return String(data)
}

// Comprobante que el cliente subió desde el checkout: se guarda como RUTA dentro del
// bucket privado `comprobantes` (el sitio solo puede escribir, no leer). El admin lo abre
// con una URL firmada de corta duración. Si por compatibilidad `ruta` ya es una URL, se
// devuelve tal cual.
export async function urlComprobanteSolicitud(ruta: string | null | undefined): Promise<string | null> {
  if (!ruta) return null
  if (/^https?:\/\//i.test(ruta)) return ruta
  const client = supabase
  if (!client) return null
  const { data } = await client.storage.from('comprobantes').createSignedUrl(ruta, 3600)
  return data?.signedUrl ?? null
}

export async function descartarSolicitud(id: string) {
  const { error } = await requireSupabase().from('solicitudes').update({ estado: 'descartada' }).eq('id', id)
  if (error) throw error
}

// Descarta VARIOS encargos de una vez (todo el grupo de un cliente) en una sola llamada.
export async function descartarSolicitudes(ids: string[]) {
  if (!ids.length) return
  const { error } = await requireSupabase().from('solicitudes').update({ estado: 'descartada' }).in('id', ids)
  if (error) throw error
}

export async function eliminarSolicitud(id: string) {
  const { error } = await requireSupabase().from('solicitudes').delete().eq('id', id)
  if (error) throw error
}

// Realtime: refresca la bandeja cuando entra un encargo nuevo desde la web.
export function suscribirSolicitudes(onChange: () => void) {
  const client = supabase
  if (!client) return () => undefined
  const channel = client.channel('solicitudes-panel').on('postgres_changes', { event: '*', schema: 'public', table: 'solicitudes' }, onChange).subscribe()
  return () => { void client.removeChannel(channel) }
}

// "Compra directa": el equipo le arma el encargo al cliente desde el panel y le manda el link
// de pago de la tienda por WhatsApp (migración 202610030002). Devuelve el código SOL-####.
export type EncargoPanelInput = {
  nombre: string; whatsapp: string; correo?: string | null; ciudad?: string | null; direccion?: string | null
  producto: string; productoCodigo?: string | null; marca?: string | null; talla?: string | null; color?: string | null
  cantidad: number; precioUnitario: number; envio: 'estandar' | 'rapido'; recargo: number; pago: '50' | 'total'
  imagen?: string | null; clienteId?: string | null
}
export async function crearEncargoPanel(i: EncargoPanelInput): Promise<string> {
  if (!supabase) throw new Error('Supabase no está configurado.')
  const { data, error } = await supabase.rpc('crear_encargo_panel', {
    p_nombre: i.nombre, p_whatsapp: i.whatsapp, p_correo: i.correo ?? null, p_ciudad: i.ciudad ?? null, p_direccion: i.direccion ?? null,
    p_producto: i.producto, p_producto_codigo: i.productoCodigo ?? null, p_marca: i.marca ?? null, p_talla: i.talla ?? null, p_color: i.color ?? null,
    p_cantidad: i.cantidad, p_precio_unitario: i.precioUnitario, p_envio: i.envio, p_recargo: i.recargo, p_pago: i.pago,
    p_imagen: i.imagen ?? null, p_cliente_id: i.clienteId ?? null,
  })
  if (error) throw error
  return String(data)
}

// "Carrito privado": varios productos con el precio que pone el equipo (mayorista, tienda o
// especial), un solo código para el cliente (migración 202611050001). Devuelve el SOL-####.
export type ItemCarritoPanel = { producto: string; productoCodigo?: string | null; marca?: string | null; talla?: string | null; color?: string | null; cantidad: number; precioUnitario: number; imagen?: string | null }
export async function crearCarritoPanel(c: { nombre: string; whatsapp: string; correo?: string | null; ciudad?: string | null; direccion?: string | null; pago: '50' | 'total'; clienteId?: string | null; items: ItemCarritoPanel[] }): Promise<string> {
  if (!supabase) throw new Error('Supabase no está configurado.')
  const { data, error } = await supabase.rpc('crear_carrito_panel', {
    p_nombre: c.nombre, p_whatsapp: c.whatsapp, p_correo: c.correo ?? null, p_ciudad: c.ciudad ?? null, p_direccion: c.direccion ?? null,
    p_pago: c.pago, p_cliente_id: c.clienteId ?? null,
    p_items: c.items.map((i) => ({ producto: i.producto, producto_codigo: i.productoCodigo ?? null, marca: i.marca ?? null, talla: i.talla ?? null, color: i.color ?? null, cantidad: i.cantidad, precio_unitario: i.precioUnitario, imagen: i.imagen ?? null })),
  })
  if (error) throw error
  return String(data)
}

// Link de la tienda donde el cliente ve las cuentas y sube el comprobante.
export const linkPagoEncargo = (codigo: string) => `https://hauslineshopni.es/checkout/?c=${encodeURIComponent(codigo)}&paso=pago`

// ── "En camino · Apártelo ya" ──────────────────────────────────────────────────────────────
// Un encargo web de un producto que ya viene en camino (Compras libres en tránsito, mismo
// código y talla) se convierte solo: la compra queda vendida y ligada al pedido, el pedido
// arranca en "En tránsito internacional" con el costo real de la compra y le pasan las fotos
// de control de calidad. Así no hay que volver a comprarlo ni pagarle al proveedor.
type CompraEnCamino = { id: string; codigo: string | null; talla_color: string | null; cantidad: number; costo_unitario: number; gastos_adicionales: number; tracking?: string | null; etapa?: string | null; mostrar_tienda?: boolean }

// "42", "M BLACK" → "M", "S · Negro" → "S"
export function tallaDeCompra(t: string | null | undefined) {
  const base = String(t ?? '').split('·')[0].trim()
  return (/^(xxs|xs|s|m|l|xl|xxl|xxxl|\d{1,2}(\.5)?)\s+\S/i.test(base) ? base.split(/\s+/)[0] : base).toUpperCase()
}

export async function comprasEnCamino(): Promise<CompraEnCamino[]> {
  if (!supabase) return []
  // select('*') para no fallar si alguna columna nueva (etapa, mostrar_tienda) todavía no existe.
  const { data, error } = await supabase.from('inversiones').select('*').eq('estado', 'en_transito')
  if (error) throw error
  // Las que se ocultaron de la tienda quedan apartadas para otra cosa: no se emparejan solas.
  return ((data ?? []) as CompraEnCamino[]).filter((c) => c.mostrar_tienda !== false)
}

// Busca para cada encargo su compra en camino (sin repetir compras).
export function emparejarEnCamino(grupo: Solicitud[], compras: CompraEnCamino[]): Map<string, CompraEnCamino> {
  const usadas = new Set<string>(), out = new Map<string, CompraEnCamino>()
  for (const s of grupo) {
    const cod = String(s.producto_codigo ?? '').trim().toUpperCase()
    if (!cod) continue
    const talla = tallaDeCompra(s.talla)
    const c = compras.find((x) => !usadas.has(x.id) && String(x.codigo ?? '').trim().toUpperCase() === cod
      && (!talla || !tallaDeCompra(x.talla_color) || tallaDeCompra(x.talla_color) === talla))
    if (c) { usadas.add(c.id); out.set(s.id, c) }
  }
  return out
}

export async function convertirComprasEnCamino(codigoPedido: string, grupo: Solicitud[]): Promise<number> {
  // "En camino" en la web no siempre significa que ya viaja: muchas veces sigue en preparación
  // con el proveedor. El pedido arranca en la etapa REAL para que el cliente reciba sus fotos:
  //   · con fotos de control de calidad → Control de calidad (sale el correo con las fotos; a las
  //     48 h pasa solo a En tránsito)
  //   · sin fotos y con tracking (ya despachado) → En tránsito internacional
  //   · sin fotos ni tracking → En preparación (al subirle las fotos se pasa a Control de calidad)
  //   · si la compra ya va más adelante (En tránsito, En Miami…) → el pedido arranca en esa etapa.
  const pares = emparejarEnCamino(grupo, await comprasEnCamino())
  const etapa = etapaMasAtrasada([...pares.values()].map((c) => etapaDeCompra({ estado: 'en_transito', tracking: c.tracking ?? null, etapa: c.etapa })).filter((e): e is EtapaCompra => !!e))
  return pasarComprasAlPedido(codigoPedido, pares, grupo, (_saldo, fotos) => estadoPedidoDesdeEtapa(etapa, fotos))
}

// ── Link de pago de ENTREGA INMEDIATA ──────────────────────────────────────────────────────
// Compras libres → "Enviar link de pago" marca la compra (ya en Nicaragua) con esta etiqueta en
// sus notas. Cuando el cliente paga por el checkout y se confirma su encargo, esa compra (mismo
// código y talla) pasa sola al pedido: vendida, con su costo y fotos, y el pedido queda "Pagado"
// (o "Disponible para entrega" si no pagó todo). No se le compra nada al proveedor.
export const MARCA_LINK_PAGO = '[LINK_PAGO]'
export async function comprasConLinkPago(): Promise<CompraEnCamino[]> {
  if (!supabase) return []
  const { data, error } = await supabase.from('inversiones').select('id, codigo, talla_color, cantidad, costo_unitario, gastos_adicionales').eq('estado', 'en_inventario').ilike('notas', `%${MARCA_LINK_PAGO}%`)
  if (error) throw error
  return (data ?? []) as CompraEnCamino[]
}
export async function convertirComprasInmediatas(codigoPedido: string, grupo: Solicitud[]): Promise<number> {
  return pasarComprasAlPedido(codigoPedido, emparejarEnCamino(grupo, await comprasConLinkPago()), grupo, (saldo) => (saldo > 0.01 ? 'disponible_entrega' : 'pagado'))
}

// Pasa las compras libres emparejadas al pedido recién creado y lo lleva al estado indicado.
async function pasarComprasAlPedido(codigoPedido: string, pares: Map<string, CompraEnCamino>, grupo: Solicitud[], estadoFinal: (saldo: number, fotos: number) => EstadoPedido): Promise<number> {
  const client = requireSupabase()
  if (!pares.size) return 0
  const { data: pedido, error } = await client.from('pedidos').select('id, saldo, pedido_items(id, codigo_producto, talla)').eq('codigo', codigoPedido).single()
  if (error) throw error
  const items = ((pedido as { pedido_items?: { id: string; codigo_producto: string | null; talla: string | null }[] }).pedido_items ?? [])
  const itemsUsados = new Set<string>()
  const { copiarFotosInversionAPedido } = await import('./archivos.service')
  let fotos = 0
  for (const s of grupo) {
    const compra = pares.get(s.id)
    if (!compra) continue
    const item = items.find((i) => !itemsUsados.has(i.id) && String(i.codigo_producto ?? '').toUpperCase() === String(s.producto_codigo ?? '').toUpperCase())
    if (item) {
      itemsUsados.add(item.id)
      const unidades = Math.max(1, Number(compra.cantidad) || 1)
      const costo = Math.round(((Number(compra.costo_unitario) * unidades + Number(compra.gastos_adicionales || 0)) / unidades) * 100) / 100
      await client.from('pedido_item_costos').upsert({ item_id: item.id, precio_compra: costo }, { onConflict: 'item_id' })
    }
    // Vendida y ligada al pedido; se le quita la marca del link de pago (si la tenía).
    const { data: inv } = await client.from('inversiones').select('notas').eq('id', compra.id).maybeSingle()
    const notas = String((inv as { notas?: string | null } | null)?.notas ?? '').split(MARCA_LINK_PAGO).join('').trim() || null
    await client.from('inversiones').update({ estado: 'vendido', pedido_id: pedido.id, notas }).eq('id', compra.id)
    try { fotos += await copiarFotosInversionAPedido(compra.id, pedido.id) } catch { /* las fotos se pueden pasar luego desde Compras libres */ }
  }
  const { actualizarEstadoPedido } = await import('./pedidos.service')
  await actualizarEstadoPedido(pedido.id, estadoFinal(Number((pedido as { saldo?: number }).saldo ?? 0), fotos))
  invalidateComercial()
  return pares.size
}
