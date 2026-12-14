import { supabase } from '../lib/supabase'
import catalogoInicial from '../data/catalogo-productos.json'
import type { CajaMes, Deuda, Gasto, Inversion, MovimientoCuenta, Pago, Producto, Proveedor, ResumenComercial } from '../types/domain'
import { cachedQuery, invalidateCache, invalidateComercial } from '../utils/queryCache'
import { obtenerGananciaDisponibleActual } from './finanzas.service'
import { ajustarSaldoCuenta } from './cuentas.service'
import { COMISION_POCKET, comisionPocket } from '../utils/comisionTarjeta'

function client() { if (!supabase) throw new Error('Supabase no está configurado.'); return supabase }

export async function obtenerTipoCambio(): Promise<number> {
  const { data, error } = await client().from('configuracion').select('valor_json').eq('clave', 'moneda').maybeSingle()
  if (error) throw error
  const tc = Number((data?.valor_json as { tipo_cambio?: number } | null)?.tipo_cambio ?? 37)
  return tc > 0 ? tc : 37
}
export async function guardarTipoCambio(tipoCambio: number) {
  const { error } = await client().from('configuracion').upsert({ clave: 'moneda', valor_json: { tipo_cambio: tipoCambio } }, { onConflict: 'clave' })
  if (error) throw error
}

function normalizarCaja(value: Partial<CajaMes>, periodo: string): CajaMes {
  return { periodo: String(value.periodo ?? periodo), sugerido: Number(value.sugerido ?? 0), apertura: value.apertura == null ? null : Number(value.apertura), opening: Number(value.opening ?? 0), movimientos_mes: Number(value.movimientos_mes ?? 0), saldo_mes: Number(value.saldo_mes ?? 0), confirmada: Boolean(value.confirmada) }
}
export async function obtenerCajaMes(periodo: string, onFresh?: (value: CajaMes) => void): Promise<CajaMes> {
  return cachedQuery(`caja:${periodo}`, async () => {
    const { data, error } = await client().rpc('obtener_apertura_caja', { p_periodo: periodo })
    if (error) throw error
    return normalizarCaja(data as Partial<CajaMes>, periodo)
  }, 45_000, onFresh)
}
export async function guardarAperturaCaja(periodo: string, monto: number, nota?: string): Promise<CajaMes> {
  const { data, error } = await client().rpc('guardar_apertura_caja', { p_periodo: periodo, p_monto: monto, p_nota: nota ?? null })
  if (error) throw error
  invalidateComercial()
  return normalizarCaja(data as Partial<CajaMes>, periodo)
}

export async function obtenerResumenComercial(desde?: string, hasta?: string, onFresh?: (value: ResumenComercial) => void) {
  return cachedQuery(`resumen:${desde || ''}:${hasta || ''}`, async () => {
    const { data, error } = await client().rpc('obtener_resumen_comercial', { p_desde: desde || null, p_hasta: hasta || null })
    if (error) throw error
    const value = data as Partial<ResumenComercial>
    return { ventas: Number(value.ventas ?? 0), cobrado: Number(value.cobrado ?? 0), por_cobrar: Number(value.por_cobrar ?? 0), gastos: Number(value.gastos ?? 0), costos_productos: Number(value.costos_productos ?? 0), saldo_cuenta: Number(value.saldo_cuenta ?? 0), pedidos: Number(value.pedidos ?? 0) } satisfies ResumenComercial
  }, 45_000, onFresh)
}

export async function listarProductos(onFresh?: (value: Producto[]) => void) { return cachedQuery('productos', async () => { const { data, error } = await client().from('productos').select('*, proveedores(nombre)').order('created_at', { ascending: false }); if (error) throw error; return data as unknown as Producto[] }, 45_000, onFresh) }
export async function guardarProducto(input: Omit<Producto, 'id' | 'created_at' | 'proveedores'>, id?: string) { const query = id ? client().from('productos').update(input).eq('id', id) : client().from('productos').insert(input); const { data, error } = await query.select('*, proveedores(nombre)').single(); if (error) throw error; invalidateCache('productos'); return data as unknown as Producto }
export async function actualizarImagenProducto(id: string, imagen: string | null) { const { data, error } = await client().from('productos').update({ imagen }).eq('id', id).select('*, proveedores(nombre)').single(); if (error) throw error; invalidateCache('productos'); return data as unknown as Producto }
export async function eliminarProducto(id: string) { const { error } = await client().from('productos').update({ activo: false }).eq('id', id); if (error) throw error; invalidateCache('productos') }
export async function sincronizarCatalogo(url = 'https://hauslineshopni.es/catalogo-productos.json') {
  type CatalogItem = { codigo:string; nombre:string; marca?:string|null; categoria?:string|null; tallas?:string[]; precio_venta?:number; precio_oferta?:number; promocion_hasta?:string|null; imagen?:string|null; descripcion?:string|null }
  // Precio que realmente se vende en la web: usa la oferta solo si es válida y NO está vencida.
  // Si la promoción ya venció (promocion_hasta en el pasado) se queda con el precio original.
  const precioVentaWeb = (item: CatalogItem) => {
    const base = Number(item.precio_venta || 0), oferta = Number(item.precio_oferta || 0)
    if (!(oferta > 0 && oferta < base)) return base
    const hasta = String(item.promocion_hasta || '').trim()
    if (hasta) { const fin = new Date(hasta); if (!Number.isNaN(fin.getTime()) && fin.getTime() < Date.now()) return base }
    return oferta
  }
  let catalog = catalogoInicial as CatalogItem[]
  const sources = [
    `/api/catalogo?actualizado=${Date.now()}`,
    `${url}${url.includes('?') ? '&' : '?'}actualizado=${Date.now()}`,
  ]
  for (const source of sources) {
    try {
      const response = await fetch(source, { cache: 'no-store', headers: { accept: 'application/json' } })
      if (!response.ok) continue
      const published = await response.json() as CatalogItem[]
      if (Array.isArray(published) && published.length) {
        catalog = published
        break
      }
    } catch { /* Prueba la siguiente fuente y conserva la copia incluida como respaldo. */ }
  }
  const base = new URL(url)
  const records = catalog
    .filter(item => String(item.codigo ?? '').trim() && String(item.nombre ?? '').trim())
    .map(item => ({ codigo:String(item.codigo).trim().toUpperCase(), nombre:String(item.nombre).trim(), marca:item.marca||null, categoria:item.categoria||null, tallas:Array.isArray(item.tallas) ? item.tallas : [], precio_venta:precioVentaWeb(item), imagen:item.imagen ? new URL(item.imagen, base).href : null, descripcion:item.descripcion||null, activo:true }))
  const uniqueRecords = [...new Map(records.map((item) => [item.codigo, item])).values()]
  for (let index=0; index<uniqueRecords.length; index+=100) { const { error } = await client().from('productos').upsert(uniqueRecords.slice(index,index+100), { onConflict:'codigo', ignoreDuplicates:false }); if(error) throw error }
  invalidateCache('productos')
  return uniqueRecords.length
}

// Sincroniza el catálogo web → productos en segundo plano, como máximo una vez cada
// 15 min (marca de tiempo en localStorage, compartida entre pestañas). Silenciosa: si
// falla no molesta al usuario (el botón manual y el cron diario siguen disponibles).
// Devuelve true si realmente sincronizó (para que la página recargue su lista).
const AUTO_SYNC_KEY = 'hausline_catalogo_sync_at'
const AUTO_SYNC_MS = 15 * 60_000
export async function autoSincronizarCatalogo(force = false): Promise<boolean> {
  try {
    const previa = Number(localStorage.getItem(AUTO_SYNC_KEY) || 0)
    if (!force && Date.now() - previa < AUTO_SYNC_MS) return false
    // Marcamos ANTES de sincronizar para que dos montajes casi simultáneos no disparen
    // dos sincronizaciones en paralelo.
    localStorage.setItem(AUTO_SYNC_KEY, String(Date.now()))
    await sincronizarCatalogo()
    return true
  } catch {
    localStorage.removeItem(AUTO_SYNC_KEY) // deja reintentar en el próximo montaje
    return false
  }
}

export async function listarProveedores() { return cachedQuery('proveedores', async () => { const { data, error } = await client().from('proveedores').select('*').eq('activo', true).order('nombre'); if (error) throw error; return data as Proveedor[] }) }
export async function guardarProveedor(nombre: string) { const { data, error } = await client().from('proveedores').upsert({ nombre: nombre.trim(), activo: true }, { onConflict: 'nombre' }).select('*').single(); if (error) throw error; invalidateCache('proveedores'); return data as Proveedor }

export async function listarPagos(onFresh?: (value: Pago[]) => void) { return cachedQuery('pagos', async () => { const { data, error } = await client().from('pagos').select('*, pedidos(codigo,saldo), clientes(nombre)').order('fecha', { ascending: false }).limit(300); if (error) throw error; return data as unknown as Pago[] }, 45_000, onFresh) }
// A qué cuenta bancaria entró el pago y cuánto (en la moneda de la cuenta), para sumarlo
// a la tarjeta de saldo. Opcional: si no se elige cuenta, todo funciona como antes.
export type DestinoCuenta = { cuentaId?: string | null; montoCuenta?: number; tarjeta?: boolean }

// COBRO CON TARJETA (Pocket): el cobro se registra completo (así baja el saldo del cliente), pero
// Pocket se queda su comisión. Se anota como gasto "Comisión tarjeta" ligado al pedido (o a la
// compra libre), y sale de la MISMA cuenta: el saldo de la cuenta queda con lo que de verdad
// entró y la comisión cuenta en los gastos y en la ganancia del pedido.
export async function registrarComisionTarjeta(montoUsd: number, destino: DestinoCuenta | undefined, opts: { fecha: string; pedidoId?: string | null; pedidoCodigo?: string | null; inversionId?: string | null; descripcion?: string }) {
  if (!destino?.tarjeta) return
  const usd = comisionPocket(montoUsd)
  if (usd <= 0) return
  let pedidoId = opts.pedidoId ?? null
  if (!pedidoId && opts.pedidoCodigo) {
    const { data } = await client().from('pedidos').select('id').eq('codigo', opts.pedidoCodigo).maybeSingle()
    pedidoId = (data as { id: string } | null)?.id ?? null
  }
  await registrarGasto({
    fecha: opts.fecha, categoria: 'Comisión tarjeta', monto: usd, moneda: 'USD', monto_original: usd, tipo_cambio: null,
    metodo_pago: 'Tarjeta (Pocket)', pedido_id: pedidoId, inversion_id: opts.inversionId ?? null, proveedor_id: null,
    descripcion: `Comisión Pocket ${COMISION_POCKET} %${opts.descripcion ? ` · ${opts.descripcion}` : ''}`, observaciones: `Cobro con tarjeta de US$ ${Number(montoUsd).toFixed(2)}`,
  }, destino.cuentaId ? { cuentaId: destino.cuentaId, montoCuenta: comisionPocket(Number(destino.montoCuenta ?? montoUsd)) } : undefined)
}
export async function registrarPago(input: Omit<Pago, 'id' | 'created_at' | 'pedidos' | 'clientes'>, destino?: DestinoCuenta) {
  const cuentaId = destino?.cuentaId || null
  // Un cobro SUMA a la cuenta: delta positivo, en la moneda de la cuenta.
  const deltaCuenta = cuentaId ? Math.abs(Number(destino?.montoCuenta ?? input.monto)) : null
  const { data, error } = await client().from('pagos').insert(input).select('*, pedidos(codigo,saldo), clientes(nombre)').single(); if (error) throw error
  if (input.tipo !== 'reembolso') await client().from('movimientos_cuenta').insert({ fecha: `${input.fecha}T12:00:00`, tipo: 'ingreso', descripcion: `Pago de cliente`, monto: input.monto, moneda: input.moneda ?? 'USD', monto_original: input.monto_original ?? input.monto, tipo_cambio: input.tipo_cambio ?? null, metodo: input.metodo_pago, pedido_id: input.pedido_id, pago_id: data.id, cuenta_id: cuentaId, monto_cuenta: deltaCuenta, observaciones: input.observaciones })
  if (deltaCuenta && input.tipo !== 'reembolso') await ajustarSaldoCuenta(cuentaId!, deltaCuenta)
  // Con tarjeta (Pocket): la comisión sale como gasto del pedido, de la misma cuenta.
  if (input.tipo !== 'reembolso') await registrarComisionTarjeta(input.monto, destino, { fecha: input.fecha, pedidoId: input.pedido_id, descripcion: (data as { pedidos?: { codigo?: string } | null }).pedidos?.codigo ?? '' })
  invalidateComercial()
  return data as unknown as Pago
}

// Devolución del dinero al cliente (p. ej. la agencia no entregó el paquete). Registra el
// reembolso como pago negativo en el historial, lo saca de la caja (movimiento de retiro)
// y, si se indica, baja el saldo de la cuenta desde la que se devolvió.
export async function registrarReembolso(input: { pedido_id: string; cliente_id: string; codigo: string; fecha: string; monto: number; metodo_pago: string | null; observaciones?: string | null }, destino?: DestinoCuenta) {
  const monto = Math.round(Math.max(0, Number(input.monto || 0)) * 100) / 100
  if (!(monto > 0)) throw new Error('Indica un monto de devolución válido.')
  const cuentaId = destino?.cuentaId || null
  // Un reembolso SALE de la cuenta: delta negativo.
  const deltaCuenta = cuentaId ? -Math.abs(Number(destino?.montoCuenta ?? monto)) : null
  const { data: pago, error } = await client().from('pagos').insert({ pedido_id: input.pedido_id, cliente_id: input.cliente_id, fecha: input.fecha, tipo: 'reembolso', monto, metodo_pago: input.metodo_pago, observaciones: input.observaciones ?? `Devolución · ${input.codigo}` }).select('id').single()
  if (error) throw error
  const { error: movError } = await client().from('movimientos_cuenta').insert({ fecha: `${input.fecha}T12:00:00`, tipo: 'retiro', descripcion: `Reembolso · ${input.codigo}`, monto, metodo: input.metodo_pago, pedido_id: input.pedido_id, pago_id: pago.id, cuenta_id: cuentaId, monto_cuenta: deltaCuenta, observaciones: input.observaciones ?? 'Devolución al cliente' })
  if (movError) throw movError
  if (deltaCuenta) await ajustarSaldoCuenta(cuentaId!, deltaCuenta)
  invalidateComercial()
  return pago.id as string
}

export async function listarGastos(onFresh?: (value: Gasto[]) => void) { return cachedQuery('gastos', async () => { const { data, error } = await client().from('gastos').select('*, pedidos(codigo), inversiones(producto,codigo), proveedores(nombre)').order('fecha', { ascending: false }).limit(300); if (error) throw error; return data as unknown as Gasto[] }, 45_000, onFresh) }
// Un gasto de categoría "Deuda" es un pago de deuda hecho directamente desde Gastos:
// baja el saldo de caja (como cualquier gasto) y además consume ganancia disponible.
const esDeuda = (categoria: string) => categoria.trim().toLowerCase() === 'deuda'
export async function registrarGasto(input: Omit<Gasto, 'id' | 'created_at' | 'pedidos' | 'proveedores'>, destino?: DestinoCuenta) {
  const cuentaId = destino?.cuentaId || null
  // Un gasto SALE de la cuenta: delta negativo.
  const deltaCuenta = cuentaId ? -Math.abs(Number(destino?.montoCuenta ?? input.monto)) : null
  const { data, error } = await client().from('gastos').insert(input).select('*, pedidos(codigo), inversiones(producto,codigo), proveedores(nombre)').single(); if (error) throw error
  await client().from('movimientos_cuenta').insert({ fecha: `${input.fecha}T12:00:00`, tipo: input.categoria.toLowerCase().includes('proveedor') ? 'pago_proveedor' : 'gasto', descripcion: input.descripcion, monto: input.monto, moneda: input.moneda ?? 'USD', monto_original: input.monto_original ?? input.monto, tipo_cambio: input.tipo_cambio ?? null, metodo: input.metodo_pago, pedido_id: input.pedido_id, inversion_id: input.inversion_id, gasto_id: data.id, cuenta_id: cuentaId, monto_cuenta: deltaCuenta, observaciones: input.observaciones })
  if (deltaCuenta) await ajustarSaldoCuenta(cuentaId!, deltaCuenta)
  // Deuda: además de bajar el saldo, descuenta la misma cantidad de la ganancia disponible.
  // Se enlaza con gasto_id para revertirla sola al eliminar el gasto (ON DELETE CASCADE).
  if (esDeuda(input.categoria)) {
    const { error: allocationError } = await client().from('asignaciones_ganancia').insert({ fecha: input.fecha, tipo: 'pago_deuda', monto: input.monto, descripcion: `Deuda pagada · ${input.descripcion}`, gasto_id: data.id })
    if (allocationError) { await client().from('gastos').delete().eq('id', data.id); throw allocationError }
  }
  // El costo del envío se refleja dentro del pedido (Costo real del pedido y Ventas),
  // no en el catálogo maestro de Productos.
  invalidateComercial()
  return data as unknown as Gasto
}

// Edita un gasto ya registrado y mantiene todo sincronizado: el movimiento de caja ligado
// (monto/fecha/método) y, si es de categoría "Deuda", la asignación de ganancia.
export async function actualizarGasto(id: string, input: Omit<Gasto, 'id' | 'created_at' | 'pedidos' | 'proveedores'>) {
  const { data, error } = await client().from('gastos').update(input).eq('id', id).select('*, pedidos(codigo), inversiones(producto,codigo), proveedores(nombre)').single(); if (error) throw error
  await client().from('movimientos_cuenta').update({ fecha: `${input.fecha}T12:00:00`, tipo: input.categoria.toLowerCase().includes('proveedor') ? 'pago_proveedor' : 'gasto', descripcion: input.descripcion, monto: input.monto, moneda: input.moneda ?? 'USD', monto_original: input.monto_original ?? input.monto, tipo_cambio: input.tipo_cambio ?? null, metodo: input.metodo_pago, pedido_id: input.pedido_id, inversion_id: input.inversion_id, observaciones: input.observaciones }).eq('gasto_id', id)
  // Rehace la asignación de ganancia según la categoría actual (deuda o no).
  await client().from('asignaciones_ganancia').delete().eq('gasto_id', id)
  if (esDeuda(input.categoria)) {
    const { error: allocationError } = await client().from('asignaciones_ganancia').insert({ fecha: input.fecha, tipo: 'pago_deuda', monto: input.monto, descripcion: `Deuda pagada · ${input.descripcion}`, gasto_id: id })
    if (allocationError) throw allocationError
  }
  invalidateComercial()
  return data as unknown as Gasto
}

// Elimina un gasto y revierte el saldo: borra primero el movimiento de cuenta ligado
// (gasto_id es on delete set null, así que hay que quitarlo a mano para devolver el monto).
// La asignación de ganancia de una deuda se borra sola por ON DELETE CASCADE en gasto_id.
export async function eliminarGasto(id: string) {
  const { data: filas } = await client().from('movimientos_cuenta').select('cuenta_id, monto_cuenta').eq('gasto_id', id)
  const { error: movError } = await client().from('movimientos_cuenta').delete().eq('gasto_id', id)
  if (movError) throw movError
  await revertirSaldosDeCuenta(filas as Array<{ cuenta_id: string | null; monto_cuenta: number | null }> | null)
  const { error } = await client().from('gastos').delete().eq('id', id)
  if (error) throw error
  invalidateComercial()
}

export async function listarMovimientos(onFresh?: (value: MovimientoCuenta[]) => void) { return cachedQuery('movimientos', async () => { const { data, error } = await client().from('movimientos_cuenta').select('*, pedidos(codigo)').order('fecha', { ascending: false }).limit(300); if (error) throw error; return data as unknown as MovimientoCuenta[] }, 45_000, onFresh) }
// Un movimiento suma a la cuenta cuando es entrada (ingreso/ajuste_entrada) y resta en el
// resto (retiro, ajuste_salida, gasto, etc.). Sirve para saber el signo del delta a la tarjeta.
const esEntrada = (tipo: MovimientoCuenta['tipo']) => tipo === 'ingreso' || tipo === 'ajuste_entrada'
// Devuelve a cada cuenta el saldo que estos movimientos habían movido (delta con signo
// contrario), para que las tarjetas no queden descuadradas al borrarlos. Best-effort por fila.
async function revertirSaldosDeCuenta(filas: Array<{ cuenta_id: string | null; monto_cuenta: number | null }> | null) {
  for (const row of filas ?? []) {
    if (row.cuenta_id && row.monto_cuenta) await ajustarSaldoCuenta(row.cuenta_id, -Number(row.monto_cuenta))
  }
}
// Registra un ingreso/retiro/ajuste manual y, si se indica cuenta, mueve su saldo (en la
// moneda de la cuenta) con el signo correcto, para que caja y tarjetas queden sincronizadas.
export async function registrarMovimiento(input: Omit<MovimientoCuenta, 'id' | 'created_at' | 'pedidos'>, destino?: DestinoCuenta) {
  const cuentaId = destino?.cuentaId || null
  // Entrada suma; retiro/ajuste_salida restan. Delta con signo en la moneda de la cuenta.
  const magnitud = Math.abs(Number(destino?.montoCuenta ?? input.monto))
  const deltaCuenta = cuentaId ? (esEntrada(input.tipo) ? magnitud : -magnitud) : null
  const { data, error } = await client().from('movimientos_cuenta').insert({ ...input, cuenta_id: cuentaId, monto_cuenta: deltaCuenta }).select('*, pedidos(codigo)').single(); if (error) throw error
  if (deltaCuenta) await ajustarSaldoCuenta(cuentaId!, deltaCuenta)
  invalidateComercial(); return data as unknown as MovimientoCuenta
}
export async function eliminarMovimiento(id: string) {
  const { data: filas } = await client().from('movimientos_cuenta').select('cuenta_id, monto_cuenta').eq('id', id)
  const { error } = await client().from('movimientos_cuenta').delete().eq('id', id); if (error) throw error
  await revertirSaldosDeCuenta(filas as Array<{ cuenta_id: string | null; monto_cuenta: number | null }> | null)
  invalidateComercial()
}
// Corrige a qué cuenta bancaria quedó asignado un movimiento (p. ej. el pago entró al BAC
// pero lo registraste en LAFISE). Revierte el saldo de la cuenta anterior y aplica el monto
// a la nueva, con el mismo signo del movimiento. `nuevoMontoCuenta` va en la MONEDA de la
// nueva cuenta (córdobas o dólares), igual que en el resto de formularios.
export async function reasignarCuentaMovimiento(movimiento: Pick<MovimientoCuenta, 'id' | 'tipo' | 'cuenta_id' | 'monto_cuenta' | 'monto'>, nuevaCuentaId: string, nuevoMontoCuenta: number) {
  if (!nuevaCuentaId) throw new Error('Elegí la cuenta destino.')
  const magnitud = Math.abs(Number(nuevoMontoCuenta || movimiento.monto))
  if (!(magnitud > 0)) throw new Error('Indicá un monto válido.')
  const nuevoDelta = esEntrada(movimiento.tipo) ? magnitud : -magnitud
  // 1) Deshace lo que este movimiento había sumado/restado en la cuenta anterior.
  if (movimiento.cuenta_id && movimiento.monto_cuenta) await ajustarSaldoCuenta(movimiento.cuenta_id, -Number(movimiento.monto_cuenta))
  // 2) Aplica el monto a la nueva cuenta.
  await ajustarSaldoCuenta(nuevaCuentaId, nuevoDelta)
  // 3) Deja el movimiento apuntando a la nueva cuenta.
  const { error } = await client().from('movimientos_cuenta').update({ cuenta_id: nuevaCuentaId, monto_cuenta: nuevoDelta }).eq('id', movimiento.id)
  if (error) throw error
  invalidateCache('movimientos'); invalidateCache('recibido-mes'); invalidateComercial()
}

// Select común de compras libres: incluye gastos asociados y el pedido en que se convirtió (si se apartó).
// movimientos_cuenta: para saber cuánto ya se le abonó al proveedor de una compra "por pagar".
const INV_SELECT = '*, productos(nombre,codigo), gastos(id,monto,categoria), pedidos!inversiones_pedido_id_fkey(codigo), movimientos_cuenta(monto,tipo)'
export async function listarInversiones(onFresh?: (value: Inversion[]) => void) { return cachedQuery('inversiones', async () => { const { data, error } = await client().from('inversiones').select(INV_SELECT).order('fecha', { ascending: false }); if (error) throw error; return data as unknown as Inversion[] }, 45_000, onFresh) }
export async function registrarInversion(input: Omit<Inversion, 'id' | 'created_at' | 'productos'>, metodo: string, descontarDeCuenta = true, destino?: DestinoCuenta) {
  const { data, error } = await client().from('inversiones').insert(input).select(INV_SELECT).single()
  if (error) throw error
  if (descontarDeCuenta) {
    const monto = Number(input.costo_unitario) * Number(input.cantidad) + Number(input.gastos_adicionales)
    const cuentaId = destino?.cuentaId || null
    // La inversión SALE de la cuenta: delta negativo.
    const deltaCuenta = cuentaId ? -Math.abs(Number(destino?.montoCuenta ?? monto)) : null
    const { error: movementError } = await client().from('movimientos_cuenta').insert({ fecha: `${input.fecha}T12:00:00`, tipo: 'inversion', descripcion: `Inversión en ${input.producto}`, monto, metodo: metodo || null, inversion_id: data.id, cuenta_id: cuentaId, monto_cuenta: deltaCuenta, observaciones: input.notas })
    if (movementError) { await client().from('inversiones').delete().eq('id', data.id); throw movementError }
    if (deltaCuenta) await ajustarSaldoCuenta(cuentaId!, deltaCuenta)
  }
  invalidateComercial()
  return data as unknown as Inversion
}
// Pago al proveedor de una compra que quedó "por pagar": sale de la cuenta elegida ahora
// (mismo movimiento tipo inversion que al registrarla pagada, así borrarla lo revierte).
export async function pagarInversion(item: Inversion, opts: { fecha: string; metodo: string }, destino?: DestinoCuenta) {
  // Si ya tenía abonos (adelanto), solo se paga lo que falta.
  const costo = Number(item.costo_unitario) * Number(item.cantidad) + Number(item.gastos_adicionales)
  const { data: abonos } = await client().from('movimientos_cuenta').select('monto').eq('inversion_id', item.id).eq('tipo', 'inversion')
  const yaPagado = (abonos ?? []).reduce((s, m) => s + Number(m.monto || 0), 0)
  const monto = Math.max(0, Math.round((costo - yaPagado) * 100) / 100)
  if (monto <= 0.005) {
    const { data, error } = await client().from('inversiones').update({ pagado: true, pagado_at: new Date().toISOString() }).eq('id', item.id).select(INV_SELECT).single()
    if (error) throw error
    invalidateComercial()
    return data as unknown as Inversion
  }
  const cuentaId = destino?.cuentaId || null
  const deltaCuenta = cuentaId ? -Math.abs(Number(destino?.montoCuenta ?? monto)) : null
  const { error: movementError } = await client().from('movimientos_cuenta').insert({ fecha: `${opts.fecha}T12:00:00`, tipo: 'inversion', descripcion: `Inversión en ${item.producto}`, monto, metodo: opts.metodo || null, inversion_id: item.id, cuenta_id: cuentaId, monto_cuenta: deltaCuenta, observaciones: 'Pago al proveedor registrado después de la compra' })
  if (movementError) throw movementError
  if (deltaCuenta) await ajustarSaldoCuenta(cuentaId!, deltaCuenta)
  const { data, error } = await client().from('inversiones').update({ pagado: true, pagado_at: new Date().toISOString() }).eq('id', item.id).select(INV_SELECT).single()
  if (error) throw error
  invalidateComercial()
  return data as unknown as Inversion
}
// ABONO PARCIAL al proveedor (adelanto): sale de la cuenta y queda ligado a la compra. Si con
// esto ya se cubre todo el costo, la compra pasa a pagada.
export async function abonarInversion(item: Inversion, monto: number, opts: { fecha: string; metodo: string }, destino?: DestinoCuenta) {
  const costo = Number(item.costo_unitario) * Number(item.cantidad) + Number(item.gastos_adicionales)
  const cuentaId = destino?.cuentaId || null
  const deltaCuenta = cuentaId ? -Math.abs(Number(destino?.montoCuenta ?? monto)) : null
  const { error: movementError } = await client().from('movimientos_cuenta').insert({ fecha: `${opts.fecha}T12:00:00`, tipo: 'inversion', descripcion: `Adelanto al proveedor · ${item.producto}`, monto, metodo: opts.metodo || null, inversion_id: item.id, cuenta_id: cuentaId, monto_cuenta: deltaCuenta, observaciones: 'Abono parcial a una compra libre' })
  if (movementError) throw movementError
  if (deltaCuenta) await ajustarSaldoCuenta(cuentaId!, deltaCuenta)
  const { data: abonos } = await client().from('movimientos_cuenta').select('monto').eq('inversion_id', item.id).eq('tipo', 'inversion')
  const completo = (abonos ?? []).reduce((s, m) => s + Number(m.monto || 0), 0) >= costo - 0.005
  const { data, error } = await client().from('inversiones').update({ pagado: completo, pagado_at: completo ? new Date().toISOString() : null }).eq('id', item.id).select(INV_SELECT).single()
  if (error) throw error
  invalidateComercial()
  return data as unknown as Inversion
}

// Registrar una compra libre (una o varias filas: con varios pares, una por talla) y su pago:
//   'ahora' = se paga todo · 'antes' = ya estaba pagado · 'pendiente' = nada todavía ·
//   'parte' = un adelanto: cubre pares completos en orden y lo que sobra queda abonado al siguiente.
// destino.montoCuenta es lo que sale de la cuenta (en su moneda) por TODO el monto pagado ahora.
export type PagoCompra = { modo: 'ahora' | 'antes' | 'pendiente' | 'parte'; adelanto?: number; metodo: string; destino?: DestinoCuenta }
export async function registrarCompraLibre(inputs: Omit<Inversion, 'id' | 'created_at' | 'productos'>[], pago: PagoCompra): Promise<Inversion[]> {
  const r2 = (n: number) => Math.round(n * 100) / 100
  const costoDe = (i: { costo_unitario: number; cantidad: number; gastos_adicionales: number }) => r2(Number(i.costo_unitario) * Number(i.cantidad) + Number(i.gastos_adicionales))
  const total = r2(inputs.reduce((s, i) => s + costoDe(i), 0))
  const pagaAhora = pago.modo === 'ahora' ? total : pago.modo === 'parte' ? Math.min(total, Math.max(0, Number(pago.adelanto) || 0)) : 0
  const enCuenta = Number(pago.destino?.montoCuenta ?? pagaAhora)
  const ratio = pagaAhora > 0 ? enCuenta / pagaAhora : 1
  const cuentaId = pago.destino?.cuentaId || null
  let restante = pagaAhora
  let salidoCuenta = 0
  const enCuentaDe = (usd: number) => { const ultimo = restante - usd <= 0.005; const v = ultimo ? r2(enCuenta - salidoCuenta) : r2(usd * ratio); salidoCuenta = r2(salidoCuenta + v); return v }
  const ahora = new Date().toISOString()
  const hechas: Inversion[] = []
  for (const input of inputs) {
    const costo = costoDe(input)
    if (pago.modo === 'antes') { hechas.push(await registrarInversion({ ...input, pagado: true, pagado_at: ahora }, pago.metodo, false)); continue }
    if (restante >= costo - 0.005 && restante > 0) {
      const mc = enCuentaDe(costo)
      hechas.push(await registrarInversion({ ...input, pagado: true, pagado_at: ahora }, pago.metodo, true, { cuentaId, montoCuenta: mc }))
      restante = r2(restante - costo)
    } else if (restante > 0.005) {
      const fila = await registrarInversion({ ...input, pagado: false, pagado_at: null }, pago.metodo, false)
      const mc = enCuentaDe(restante)
      hechas.push(await abonarInversion(fila, restante, { fecha: input.fecha, metodo: pago.metodo }, { cuentaId, montoCuenta: mc }))
      restante = 0
    } else {
      hechas.push(await registrarInversion({ ...input, pagado: false, pagado_at: null }, pago.metodo, false))
    }
  }
  return hechas
}

// Separar una compra de varios pares en una fila por talla (para venderlas o apartarlas por
// separado). Solo si no tiene un abono parcial (si está pagada o sin pagar, se copia ese estado).
export async function separarCompraLibre(item: Inversion, tallas: string[]): Promise<Inversion[]> {
  const n = Math.max(1, Number(item.cantidad) || 1)
  if (n < 2) return [item]
  const abonado = (item.movimientos_cuenta ?? []).filter((m) => m.tipo === 'inversion').reduce((s, m) => s + Number(m.monto || 0), 0)
  if (item.pagado === false && abonado > 0.005) throw new Error('Esta compra tiene un adelanto parcial: no se puede separar.')
  const gastoPar = Math.floor((Number(item.gastos_adicionales || 0) / n) * 100) / 100
  const restoGasto = Math.round((Number(item.gastos_adicionales || 0) - gastoPar * (n - 1)) * 100) / 100
  const tallaDe = (i: number) => tallas.length === n ? tallas[i] : (item.talla_color ?? null)
  const { data: primera, error } = await client().from('inversiones').update({ cantidad: 1, talla_color: tallaDe(0), gastos_adicionales: restoGasto }).eq('id', item.id).select(INV_SELECT).single()
  if (error) throw error
  const base = { fecha: item.fecha, producto_id: item.producto_id, codigo: item.codigo, producto: item.producto, marca: item.marca, cantidad: 1, costo_unitario: item.costo_unitario, gastos_adicionales: gastoPar, precio_venta_estimado: item.precio_venta_estimado, estado: item.estado, pagado: item.pagado, pagado_at: item.pagado_at ?? null, notas: item.notas, imagen: item.imagen ?? null, tracking: item.tracking ?? null, transportista: item.transportista ?? null, url_tracking: item.url_tracking ?? null, llega_aprox: item.llega_aprox ?? null }
  const filas = Array.from({ length: n - 1 }, (_, i) => ({ ...base, talla_color: tallaDe(i + 1) }))
  const { data: nuevas, error: e2 } = await client().from('inversiones').insert(filas).select(INV_SELECT)
  if (e2) throw e2
  invalidateComercial()
  return [primera as unknown as Inversion, ...((nuevas ?? []) as unknown as Inversion[])]
}

// Reparte lo que sale de la cuenta (en su moneda) en la misma proporción que los montos en USD.
function repartirEnCuenta(montos: number[], montoCuenta: number) {
  const total = montos.reduce((s, m) => s + m, 0)
  let salido = 0
  return montos.map((m, i) => {
    const v = i === montos.length - 1 ? Math.round((montoCuenta - salido) * 100) / 100 : Math.round((total > 0 ? (m / total) * montoCuenta : 0) * 100) / 100
    salido += v
    return v
  })
}

// ENVÍO A NICARAGUA de un paquete con varias compras (zapatos y camisas juntos): un gasto
// "Envío" ligado a cada compra con su parte, así cada producto carga su costo real.
export async function registrarEnvioCompras(partes: { item: Inversion; monto: number }[], opts: { fecha: string; metodo: string; descripcion?: string }, destino?: DestinoCuenta) {
  const filas = partes.filter((p) => p.monto > 0.004)
  const enCuenta = destino?.cuentaId ? repartirEnCuenta(filas.map((p) => p.monto), Number(destino.montoCuenta ?? filas.reduce((s, p) => s + p.monto, 0))) : []
  for (const [i, { item, monto }] of filas.entries()) {
    await registrarGasto({ fecha: opts.fecha, categoria: 'Envío', monto, moneda: 'USD', monto_original: monto, tipo_cambio: null, metodo_pago: opts.metodo || null, pedido_id: null, inversion_id: item.id, proveedor_id: null, descripcion: `${opts.descripcion || 'Envío a Nicaragua'} · ${item.producto}${item.talla_color ? ` (${item.talla_color})` : ''}`, observaciones: filas.length > 1 ? `Paquete de ${filas.length} productos` : null }, destino?.cuentaId ? { cuentaId: destino.cuentaId, montoCuenta: enCuenta[i] } : undefined)
  }
  invalidateComercial()
}

// PAGAR VARIAS compras de una vez (p. ej. todo lo que está por pagar) con UN pago que ya trae la
// comisión de PayPal. `extras[i]` es la parte de la comisión que le toca a cada compra: se suma a
// su costo (otros gastos) y después se paga lo que le falta.
// Ajusta el costo de una compra en `extra` (comisión o diferencia con lo que se pagó de verdad).
// Si es positivo va a otros gastos. Si es negativo (se pagó MENOS de lo registrado, p. ej. la
// compra ya traía la comisión en su costo) baja primero otros gastos y después el costo por
// unidad: otros gastos no puede quedar negativo (regla de la base de datos).
export async function sumarAlCostoCompra(item: Inversion, extra: number) {
  const r2 = (n: number) => Math.round(n * 100) / 100
  const e = r2(extra || 0)
  if (Math.abs(e) <= 0.004) return item
  let ga = r2(Number(item.gastos_adicionales || 0) + e)
  let cu = Number(item.costo_unitario || 0)
  if (ga < 0) { const cant = Math.max(1, Number(item.cantidad) || 1); cu = Math.max(0, r2((cu * cant + ga) / cant)); ga = 0 }
  return actualizarInversion(item.id, { gastos_adicionales: ga, costo_unitario: cu })
}
export async function pagarVariasCompras(items: Inversion[], extras: number[], opts: { fecha: string; metodo: string }, destino?: DestinoCuenta) {
  const faltas: number[] = []
  const conComision: Inversion[] = []
  for (const [i, item] of items.entries()) {
    const extra = Math.round((extras[i] || 0) * 100) / 100
    const actual = await sumarAlCostoCompra(item, extra)
    const costo = Number(actual.costo_unitario) * Number(actual.cantidad) + Number(actual.gastos_adicionales)
    const abonado = (actual.movimientos_cuenta ?? []).filter((m) => m.tipo === 'inversion').reduce((s, m) => s + Number(m.monto || 0), 0)
    faltas.push(Math.max(0, Math.round((costo - abonado) * 100) / 100))
    conComision.push(actual)
  }
  const enCuenta = destino?.cuentaId ? repartirEnCuenta(faltas, Number(destino.montoCuenta ?? faltas.reduce((s, f) => s + f, 0))) : []
  const pagadas: Inversion[] = []
  for (const [i, item] of conComision.entries()) pagadas.push(await pagarInversion(item, opts, destino?.cuentaId ? { cuentaId: destino.cuentaId, montoCuenta: enCuenta[i] } : undefined))
  return pagadas
}

export async function cambiarEstadoInversion(id: string, estado: Inversion['estado']) { const { data, error } = await client().from('inversiones').update({ estado }).eq('id', id).select(INV_SELECT).single(); if (error) throw error; invalidateComercial(); return data as unknown as Inversion }

// Venta directa de stock inmediato: registra el ingreso y marca el producto como vendido,
// SIN crear un pedido de importación ni pasar por el flujo de tracking.
export async function venderStockInmediato(item: Inversion, opts: { fecha: string; precio_venta: number; monto_recibido: number; metodo: string; cliente: string; observaciones: string }, destino?: DestinoCuenta) {
  const { data, error } = await client().from('inversiones').update({ precio_venta_estimado: opts.precio_venta, estado: 'vendido' }).eq('id', item.id).select(INV_SELECT).single()
  if (error) throw error
  if (opts.monto_recibido > 0) {
    const detalle = opts.cliente.trim() ? ` · ${opts.cliente.trim()}` : ''
    const cuentaId = destino?.cuentaId || null
    // La venta de stock SUMA a la cuenta: delta positivo.
    const deltaCuenta = cuentaId ? Math.abs(Number(destino?.montoCuenta ?? opts.monto_recibido)) : null
    const { error: movError } = await client().from('movimientos_cuenta').insert({ fecha: `${opts.fecha}T12:00:00`, tipo: 'ingreso', descripcion: `Venta de stock · ${item.producto}${detalle}`, monto: opts.monto_recibido, metodo: opts.metodo || null, inversion_id: item.id, cuenta_id: cuentaId, monto_cuenta: deltaCuenta, observaciones: opts.observaciones || null })
    if (movError) throw movError
    if (deltaCuenta) await ajustarSaldoCuenta(cuentaId!, deltaCuenta)
    // Con tarjeta (Pocket): la comisión sale como gasto de esta compra libre, de la misma cuenta.
    await registrarComisionTarjeta(opts.monto_recibido, destino, { fecha: opts.fecha, inversionId: item.id, descripcion: `Venta de ${item.producto}` })
  }
  invalidateComercial()
  return data as unknown as Inversion
}

// Ventas directas de stock: se guardan como movimientos de ingreso ligados a una inversión.
// Se reconstruyen aquí para poder listarlas junto a las ventas por pedido.
export type VentaStock = { id: string; fecha: string; monto: number; producto: string; codigo: string | null; cliente: string | null; costo: number; inversion_id: string | null; metodo: string | null }
export async function listarVentasStock(): Promise<VentaStock[]> {
  const { data, error } = await client().from('movimientos_cuenta').select('id, fecha, monto, descripcion, metodo, inversion_id, inversiones(producto, codigo, costo_unitario, cantidad, gastos_adicionales)').eq('tipo', 'ingreso').not('inversion_id', 'is', null).order('fecha', { ascending: false }).limit(300)
  if (error) throw error
  return (data as unknown as Array<{ id: string; fecha: string; monto: number; descripcion: string | null; metodo: string | null; inversion_id: string | null; inversiones: { producto: string; codigo: string | null; costo_unitario: number; cantidad: number; gastos_adicionales: number } | null }>).map((row) => {
    const partes = (row.descripcion ?? '').split(' · ')
    const inv = row.inversiones
    return { id: row.id, fecha: row.fecha, monto: Number(row.monto), producto: inv?.producto ?? partes[1] ?? 'Producto', codigo: inv?.codigo ?? null, cliente: partes.length >= 3 ? partes.slice(2).join(' · ') : null, costo: inv ? Number(inv.costo_unitario) * Number(inv.cantidad) + Number(inv.gastos_adicionales) : 0, inversion_id: row.inversion_id, metodo: row.metodo ?? null }
  })
}

// Elimina un producto de stock/inversión y revierte el capital: borra el movimiento
// automático de inversión (si lo hubo) para devolver ese monto al saldo de Mi cuenta.
export async function eliminarInversion(id: string) {
  const { data: filas } = await client().from('movimientos_cuenta').select('cuenta_id, monto_cuenta').eq('inversion_id', id).eq('tipo', 'inversion')
  await client().from('movimientos_cuenta').delete().eq('inversion_id', id).eq('tipo', 'inversion')
  await revertirSaldosDeCuenta(filas as Array<{ cuenta_id: string | null; monto_cuenta: number | null }> | null)
  const { error } = await client().from('inversiones').delete().eq('id', id)
  if (error) throw error
  invalidateComercial()
}
export async function actualizarInversion(id: string, input: Partial<Omit<Inversion, 'id'|'created_at'|'productos'>>) {
  const { data, error } = await client().from('inversiones').update(input).eq('id', id).select(INV_SELECT).single()
  if (error) throw error
  if (input.costo_unitario !== undefined || input.cantidad !== undefined || input.gastos_adicionales !== undefined || input.producto !== undefined) {
    const updated = data as unknown as Inversion
    // Solo el pago ÚNICO de una compra ya pagada sigue al costo. Nunca se tocan las ventas
    // (ingresos de la misma compra) ni los abonos parciales.
    const pagos = (updated.movimientos_cuenta ?? []).filter((m) => m.tipo === 'inversion')
    if (updated.pagado !== false && pagos.length === 1) await client().from('movimientos_cuenta').update({ descripcion: `Inversión en ${updated.producto}`, monto: Number(updated.costo_unitario) * Number(updated.cantidad) + Number(updated.gastos_adicionales), observaciones: updated.notas }).eq('inversion_id', id).eq('tipo', 'inversion')
  }
  invalidateComercial()
  return data as unknown as Inversion
}

export async function listarDeudas() { const { data, error } = await client().from('deudas').select('*, pagos_deuda(*)').order('created_at', { ascending: false }); if (error) throw error; return data as unknown as Deuda[] }
export async function registrarDeuda(input: Omit<Deuda, 'id' | 'monto_pagado' | 'estado' | 'created_at' | 'pagos_deuda'>) { const { data, error } = await client().from('deudas').insert({ ...input, monto_pagado: 0, estado: 'pendiente' }).select('*, pagos_deuda(*)').single(); if (error) throw error; return data as unknown as Deuda }
export async function registrarPagoDeuda(deuda: Deuda, montoSolicitado: number, fecha: string, metodo: string, notas: string, desdeGanancia = 0, destino?: DestinoCuenta) {
  const saldo = Math.max(0, Number(deuda.monto_total) - Number(deuda.monto_pagado))
  const monto = Math.min(saldo, Math.max(0, Number(montoSolicitado)))
  if (!monto) throw new Error('Indica un monto válido.')
  const ganancia = Math.min(monto, Math.max(0, Number(desdeGanancia)))
  if (ganancia > 0) { const disponible = await obtenerGananciaDisponibleActual(); if (ganancia > disponible.ganancia_disponible) throw new Error(`Solo tienes USD ${disponible.ganancia_disponible.toFixed(2)} de ganancia disponible.`) }
  const negocio = monto - ganancia
  const { data: pago, error } = await client().from('pagos_deuda').insert({ deuda_id: deuda.id, fecha, monto, metodo: metodo || null, notas: notas || null, desde_ganancia: ganancia, desde_negocio: negocio }).select('*').single()
  if (error) throw error
  const nuevoPagado = Number(deuda.monto_pagado) + monto
  const { error: updateError } = await client().from('deudas').update({ monto_pagado: nuevoPagado, estado: nuevoPagado >= Number(deuda.monto_total) ? 'pagada' : 'pendiente' }).eq('id', deuda.id)
  if (updateError) { await client().from('pagos_deuda').delete().eq('id', pago.id); throw updateError }
  const cuentaId = destino?.cuentaId || null
  // El pago de deuda SALE de la cuenta: delta negativo.
  const deltaCuenta = cuentaId ? -Math.abs(Number(destino?.montoCuenta ?? monto)) : null
  const { error: movementError } = await client().from('movimientos_cuenta').insert({ fecha: `${fecha}T12:00:00`, tipo: 'gasto', descripcion: `Pago de deuda · ${deuda.acreedor}`, monto, metodo: metodo || null, cuenta_id: cuentaId, monto_cuenta: deltaCuenta, observaciones: deuda.concepto })
  if (movementError) throw movementError
  if (deltaCuenta) await ajustarSaldoCuenta(cuentaId!, deltaCuenta)
  if (ganancia > 0) {
    const { error: allocationError } = await client().from('asignaciones_ganancia').insert({ fecha, tipo: 'pago_deuda', monto: ganancia, descripcion: `Ganancia usada para deuda · ${deuda.acreedor}`, deuda_id: deuda.id })
    if (allocationError) throw allocationError
  }
  const { data: updated, error: reloadError } = await client().from('deudas').select('*, pagos_deuda(*)').eq('id', deuda.id).single()
  if (reloadError) throw reloadError
  invalidateComercial()
  return updated as unknown as Deuda
}
