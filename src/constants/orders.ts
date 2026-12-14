import type { EstadoItem, EstadoPedido } from '../types/domain'
import { cuentasTexto } from './pagos'
import { esManagua, tieneUbicacion } from './nicaragua'

// Las 7 etapas que se seleccionan manualmente (mismas que ve el cliente). Antes había
// 10 con sub-etapas de bodega; ahora todo se agrupa en estas 7 para que el panel, el
// selector y el seguimiento público muestren exactamente lo mismo. "Control de calidad"
// es un paso propio entre preparación y tránsito (con su aviso al cliente).
export const ESTADOS_PEDIDO: { value: EstadoPedido; label: string }[] = [
  { value: 'pedido_confirmado', label: 'Orden confirmada' },
  { value: 'en_preparacion', label: 'En preparación' },
  { value: 'control_calidad', label: 'Control de calidad' },
  { value: 'transito_internacional', label: 'En tránsito' },
  { value: 'llego_nicaragua', label: 'País de destino' },
  { value: 'disponible_entrega', label: 'Disponible para entrega' },
  { value: 'pagado', label: 'Pagado' },
  { value: 'empaquetado', label: 'Empaquetado, listo para envío' },
  { value: 'entregado', label: 'Entregado' },
]

// Pedido de producto ORIGINAL (comprado en una tienda en línea para el cliente): no pasa por
// control de calidad (la prueba es la compra en la tienda) y "En preparación" es la compra en
// la tienda. Mismo orden y mismos estados que un pedido normal, sin el paso de calidad.
export const ETIQUETA_COMPRA_ORIGINAL = 'Compra en tienda oficial'
export const estadosDelPedido = (original?: boolean | null) => original
  ? ESTADOS_PEDIDO.filter((item) => item.value !== 'control_calidad').map((item) => item.value === 'en_preparacion' ? { ...item, label: ETIQUETA_COMPRA_ORIGINAL } : item)
  : ESTADOS_PEDIDO
// Etiqueta de la etapa según el tipo de pedido (en un original, "En preparación" es la compra).
export const estadoLabelPedido = (estado: EstadoPedido, original?: boolean | null) => original && etapaBase(estado) === 'en_preparacion' ? ETIQUETA_COMPRA_ORIGINAL : estadoLabel(estado)

// Etapas de UN producto dentro del pedido (seguimiento por producto). "recibido" = llegó a
// HAUSLINE y pasó control de calidad; "enviado" = salió al cliente (puede ir en su propio paquete).
export const ESTADOS_ITEM: { value: EstadoItem; label: string; tone: string }[] = [
  { value: 'pendiente', label: 'Por llegar', tone: 'neutral' },
  { value: 'recibido', label: 'Recibido / revisado', tone: 'calidad' },
  { value: 'enviado', label: 'Enviado', tone: 'transito' },
  { value: 'entregado', label: 'Entregado', tone: 'entregado' },
]
export const estadoItemLabel = (estado?: EstadoItem | null) => ESTADOS_ITEM.find((item) => item.value === (estado ?? 'pendiente'))?.label ?? 'Por llegar'

// Colapsa CUALQUIER estado (incluidas las etapas viejas de bodega que aún puedan tener
// pedidos en curso, o las que setea 17TRACK / la foto de Miami) a una de las 6 etapas
// canónicas. Así nada se rompe aunque un pedido siga guardado como 'despachado' o
// 'recibido_estados_unidos': se muestra como "En tránsito".
export const etapaBase = (estado: EstadoPedido): EstadoPedido => (({
  pedido_confirmado: 'pedido_confirmado',
  en_preparacion: 'en_preparacion',
  control_calidad: 'control_calidad',
  etiqueta_creada: 'transito_internacional',
  despachado: 'transito_internacional',
  transito_internacional: 'transito_internacional',
  recibido_estados_unidos: 'transito_internacional',
  transito_nicaragua: 'transito_internacional',
  llego_nicaragua: 'llego_nicaragua',
  disponible_entrega: 'disponible_entrega',
  pagado: 'pagado',
  empaquetado: 'empaquetado',
  entregado: 'entregado',
  cancelado: 'cancelado',
  incidencia: 'incidencia',
} as Record<EstadoPedido, EstadoPedido>)[estado] ?? estado)

// Etiqueta de cada estado (colapsado a una de las 6 etapas). Igual en panel y cliente.
export const estadoLabel = (estado: EstadoPedido) => {
  if (estado === 'cancelado') return 'Cancelado'
  if (estado === 'incidencia') return 'Requiere atención'
  const base = etapaBase(estado)
  return ESTADOS_PEDIDO.find((item) => item.value === base)?.label ?? estado
}

// El cliente ve la misma etiqueta que el panel (ya todo colapsado a 6 etapas).
export const estadoLabelPublico = (estado: EstadoPedido) => estadoLabel(estado)

export const notaPublicaEstado = (estado: EstadoPedido) => ({
  pedido_confirmado: 'Recibimos y confirmamos su orden.',
  en_preparacion: 'Estamos preparando su pedido.',
  control_calidad: 'Su pedido está pasando por control de calidad.',
  etiqueta_creada: 'Su pedido fue despachado y va en camino.',
  despachado: 'Su pedido fue despachado y va en camino.',
  transito_internacional: 'Su pedido está en tránsito internacional.',
  recibido_estados_unidos: 'Su pedido está en tránsito internacional.',
  transito_nicaragua: 'Su pedido está en tránsito internacional.',
  llego_nicaragua: 'Su pedido llegó al país de destino.',
  disponible_entrega: 'Su pedido está disponible para entrega.',
  pagado: 'Confirmamos el pago de su pedido.',
  empaquetado: 'Su pedido está empaquetado y listo para envío.',
  entregado: 'Su pedido fue entregado.',
  cancelado: 'El pedido fue cancelado.',
  incidencia: 'Estamos gestionando una incidencia con su pedido.',
}[estado])

export function mensajeWhatsAppEstado(estado: EstadoPedido, data: { nombre?: string | null; codigo: string; url: string; saldo: number; fotosCalidad?: boolean; tipoCambio?: number; departamento?: string | null; ciudad?: string | null; envio?: { costo: number; incluido: boolean } | null; pagaAlRecibir?: boolean; original?: { tienda?: string | null; pedidoTienda?: string | null; rastreo?: string | null; url?: string | null } | null }) {
  const saludo = `Hola${data.nombre ? `, ${data.nombre}` : ''}.`
  const seguimiento = `Puede consultar el seguimiento aquí: ${data.url}`
  const saldoUsd = Math.max(0, data.saldo)
  const tc = data.tipoCambio && data.tipoCambio > 0 ? data.tipoCambio : 37
  // Redondeamos el equivalente en córdobas a la decena más cercana para que nunca
  // quede un número raro (ej. 2928 → 2930).
  const cordobas = Math.ceil((saldoUsd * tc) / 10) * 10
  const saldoLinea = `US$ ${saldoUsd.toFixed(2)} (≈ C$ ${cordobas})`
  const montoLinea = (usd: number) => `US$ ${usd.toFixed(2)} (≈ C$ ${Math.ceil((usd * tc) / 10) * 10})`
  // Si el pedido ya está pagado por completo (saldo 0), NO mandamos números de cuenta:
  // lo único pendiente es el envío, así que solo pedimos que nos digan a dónde lo quieren.
  const pagado = saldoUsd <= 0.01
  // El texto de envío se adapta a la ubicación del cliente: en Managua ofrecemos
  // delivery a domicilio; fuera de Managua, bus o Cargotrans; si no sabemos dónde
  // está, mostramos todas las opciones como antes.
  const envioTexto = esManagua(data.departamento, data.ciudad)
    ? 'Como usted está en *Managua*, podemos llevárselo con *delivery a domicilio* (el costo depende de la zona). Compártanos su dirección y coordinamos la entrega.'
    : tieneUbicacion(data.departamento, data.ciudad)
      ? 'Para su departamento el envío es por *bus* (C$160) o por *Cargotrans* (C$100 + la tarifa según el peso y su departamento). Indíquenos cuál prefiere y compártanos su dirección.'
      : 'Opciones de envío:\n• Bus / departamento: C$160.\n• Cargotrans: C$100 + la tarifa según el peso y su departamento.\n• Managua: delivery a domicilio con costo adicional.\nIndíquenos a dónde desea el envío y compártanos su dirección para calcularlo.'
  // Si ya sabemos cuánto cuesta el envío (el que confirmó el cliente, la línea de envío del
  // pedido o el predeterminado de su ficha), el aviso de disponible lo dice y suma lo que debe.
  const envio = data.envio && data.envio.costo > 0 ? data.envio : null
  const managua = esManagua(data.departamento, data.ciudad)
  const nombreEnvio = managua ? 'Delivery a domicilio' : 'Envío a su departamento'
  const alRecibir = Boolean(data.pagaAlRecibir) && !pagado
  const encabezado = `${saludo} Su pedido ${data.codigo} ya está *disponible para entrega*.`
  // Envío en 0 e incluido = el precio del producto ya lo cubre (Cargotrans hasta su casa).
  const envioEnPrecio = Boolean(data.envio && data.envio.incluido && data.envio.costo === 0)
  const disponibleConEnvio = (() => {
    if (envioEnPrecio) {
      const comoEnvio = 'El *envío ya está incluido en el precio*: se lo mandamos por *Cargotrans* hasta su casa.'
      const direccion = '¿Nos confirma su dirección exacta y un número de teléfono para el envío?'
      if (pagado) return `${encabezado}\n\nSu pedido *ya está pagado por completo*. ${comoEnvio}\n\n${direccion}`
      if (alRecibir) return `${encabezado}\n\n*Saldo a pagar al recibir: ${saldoLinea}*\n\n${comoEnvio}\n\n${direccion}`
      return `${encabezado}\n\n*Saldo pendiente: ${saldoLinea}*\n${comoEnvio}\n\n*Tiene 2 días* para confirmar o cancelar su pedido sin costo. Después de esos 2 días se cobra *US$ 5 por cada día* que el pedido permanezca en bodega.\n\n${direccion}\n\nCuentas para el pago:\n\n${cuentasTexto()}\n\nCuando realice el depósito, envíenos el comprobante por aquí.`
    }
    if (!envio) return null
    const comoEnvio = managua ? 'Como usted está en *Managua*, se lo llevamos con *delivery a domicilio*.' : 'Se lo enviamos a su departamento.'
    // La línea de envío ya está sumada en el saldo: se muestra el desglose sin volver a sumarla.
    const aPagar = envio.incluido ? saldoUsd : saldoUsd + envio.costo
    const productoPendiente = envio.incluido ? Math.max(0, saldoUsd - envio.costo) : saldoUsd
    const desglose = productoPendiente > 0.01
      ? `Saldo pendiente del pedido: ${montoLinea(productoPendiente)}\n${nombreEnvio}: ${montoLinea(envio.costo)}\n*Total a pagar${alRecibir ? ' al recibir' : ''}: ${montoLinea(aPagar)}*`
      : `Su pedido *ya está pagado por completo*. Solo falta el envío:\n*${nombreEnvio}: ${montoLinea(envio.costo)}*`
    if (alRecibir) return `${encabezado}\n\n${comoEnvio}\n\n${desglose}\n\nEl pago lo realiza *al recibir su pedido*. ¿Nos confirma la dirección y el horario en que podemos entregárselo?`
    const bodega = productoPendiente > 0.01 ? '\n\n*Tiene 2 días* para confirmar o cancelar su pedido sin costo. Después de esos 2 días se cobra *US$ 5 por cada día* que el pedido permanezca en bodega.' : ''
    return `${encabezado}\n\n${comoEnvio}\n\n${desglose}${bodega}\n\n¿Nos confirma la dirección y el horario en que podemos entregárselo?\n\nCuentas para el pago:\n\n${cuentasTexto()}\n\nCuando realice el depósito, envíenos el comprobante por aquí.`
  })()
  const mensajes: Record<EstadoPedido, string> = {
    pedido_confirmado: `${saludo} Confirmamos su orden ${data.codigo}. Ya quedó registrada y le avisaremos cada avance. ${seguimiento}`,
    en_preparacion: `${saludo} Su pedido ${data.codigo} está en preparación. Estamos coordinando el producto antes de enviarlo. ${seguimiento}`,
    control_calidad: `${saludo} Su pedido ${data.codigo} está en control de calidad.${data.fotosCalidad ? ' Ya puede ver las fotos de revisión: tiene 48 horas para revisarlas y avisarnos si algo no coincide con lo que pidió.' : ' Le avisaremos cuando estén listas.'} ${seguimiento}`,
    etiqueta_creada: `${saludo} Su pedido ${data.codigo} ya fue despachado y va en camino. ${seguimiento}`,
    despachado: `${saludo} Su pedido ${data.codigo} ya fue despachado y va en camino. ${seguimiento}`,
    transito_internacional: `${saludo} Su pedido ${data.codigo} está en tránsito internacional. ${seguimiento}`,
    recibido_estados_unidos: `${saludo} Su pedido ${data.codigo} está en tránsito internacional. ${seguimiento}`,
    transito_nicaragua: `${saludo} Su pedido ${data.codigo} está en tránsito internacional. ${seguimiento}`,
    llego_nicaragua: `${saludo} Su pedido ${data.codigo} ya llegó al país de destino y está siendo procesado. ${seguimiento}`,
    disponible_entrega: disponibleConEnvio ?? (alRecibir
      ? `${encabezado}\n\n*Saldo a pagar al recibir: ${saldoLinea}*\n\n${envioTexto}`
      : pagado
      ? `${saludo} Su pedido ${data.codigo} ya está *disponible para entrega*.\n\nSu pedido *ya está pagado por completo*. Lo único que faltaría es el *costo del envío*; indíquenos a dónde lo desea y coordinamos la entrega.\n\n${envioTexto}`
      : `${saludo} Su pedido ${data.codigo} ya está *disponible para entrega*.\n\n*Saldo pendiente: ${saldoLinea}*\n\n*Tiene 2 días* para confirmar o cancelar su pedido sin costo. Después de esos 2 días se cobra *US$ 5 por cada día* que el pedido permanezca en bodega.\n\n${envioTexto}\n\nCuentas para el pago:\n\n${cuentasTexto()}\n\nCuando realice el depósito, envíenos el comprobante por aquí.`),
    pagado: `${saludo} Confirmamos el pago de su pedido ${data.codigo}. ✅ Ya no se acumula ningún cargo por bodega. Coordinamos la entrega y le avisamos. ${seguimiento}`,
    empaquetado: `${saludo} ¡Buenas noticias! Su pedido ${data.codigo} ya está *empaquetado y listo para envío*. ${envioEnPrecio ? 'Se lo enviamos por Cargotrans hasta su casa.' : esManagua(data.departamento, data.ciudad) ? 'Sale con nuestro delivery a domicilio.' : 'Ya va en camino a su departamento.'} Le enviamos una foto de su paquete para que lo tenga presente. ${seguimiento}`,
    entregado: `${saludo} Su pedido ${data.codigo} fue entregado. Gracias por comprar en Hausline.`,
    cancelado: `${saludo} El pedido ${data.codigo} fue cancelado. Escríbanos si necesita ayuda.`,
    incidencia: `${saludo} Estamos revisando una novedad con su pedido ${data.codigo}. Le avisaremos pronto. ${seguimiento}`,
  }
  // Pedido de producto ORIGINAL: no hay control de calidad; "En preparación" es la compra en la
  // tienda (con su número de pedido) y en tránsito se suma el rastreo de la tienda.
  const original = data.original
  if (original) {
    const tienda = original.tienda?.trim() || 'la tienda oficial'
    const nro = original.pedidoTienda?.trim()
    if (estado === 'en_preparacion' || estado === 'control_calidad') {
      return nro
        ? `${saludo} Ya compramos su producto *original* de su pedido ${data.codigo} en ${tienda}. Número de pedido de la tienda: *${nro}*. ${seguimiento}`
        : `${saludo} Estamos comprando su producto *original* de su pedido ${data.codigo} en ${tienda}. ${seguimiento}`
    }
    const rastreo = [original.rastreo?.trim(), original.url?.trim()].filter(Boolean).join(' · ')
    if (rastreo && ['etiqueta_creada', 'despachado', 'transito_internacional', 'recibido_estados_unidos', 'transito_nicaragua'].includes(estado)) {
      return mensajes[estado].replace(` ${seguimiento}`, ` Rastreo de la tienda: ${rastreo}. ${seguimiento}`)
    }
  }
  return mensajes[estado]
}

// Motivos por los que se cancela un pedido. Los que llevan `devolucion: true` implican
// devolverle el dinero al cliente (reembolso): producto que ya no está disponible con el
// proveedor, producto que dejamos de vender, o el paquete que la agencia no entregó/perdió.
export type MotivoCancelacion = 'sin_explicacion' | 'proveedor_no_envio' | 'no_disponible' | 'sin_venta' | 'no_entregado' | 'demora' | 'cliente_cancelo' | 'otro_devolucion' | 'otro'
export const MOTIVOS_CANCELACION: { value: MotivoCancelacion; label: string; devolucion: boolean }[] = [
  { value: 'sin_explicacion', label: 'Cancelar sin dar explicación — devolución', devolucion: true },
  { value: 'proveedor_no_envio', label: 'El proveedor no envió el producto — devolución (al cliente no se le explica)', devolucion: true },
  { value: 'no_disponible', label: 'El producto ya no está disponible — devolución', devolucion: true },
  { value: 'sin_venta', label: 'Ya no lo tenemos a la venta — devolución', devolucion: true },
  { value: 'no_entregado', label: 'Paquete no entregado / pérdida — devolución', devolucion: true },
  { value: 'demora', label: 'Demora mayor a la prometida — devolución', devolucion: true },
  { value: 'cliente_cancelo', label: 'El cliente canceló', devolucion: false },
  { value: 'otro_devolucion', label: 'Otro motivo — con devolución (sin explicación al cliente)', devolucion: true },
  { value: 'otro', label: 'Otro motivo — sin devolución', devolucion: false },
]
export const motivoCancelacionLabel = (motivo?: string | null) =>
  MOTIVOS_CANCELACION.find((item) => item.value === motivo)?.label ?? (motivo || null)

// Frase (dirigida al cliente) que explica por qué se canceló, según el motivo. Se usa tanto
// en el WhatsApp como en el correo de cancelación para que el mensaje diga el motivo real.
// '' = sin explicación: el mensaje solo dice que no se pudo completar el pedido.
export const MOTIVO_CANCELACION_RAZON: Record<MotivoCancelacion, string> = {
  sin_explicacion: '',
  proveedor_no_envio: '',
  otro_devolucion: '',
  demora: 'no podremos entregarlo en el tiempo que le prometimos',
  no_disponible: 'el producto que eligió ya no está disponible con el proveedor',
  sin_venta: 'el producto que eligió ya no lo tenemos a la venta',
  no_entregado: 'su paquete no pudo entregarse',
  cliente_cancelo: 'usted nos pidió cancelarlo',
  otro: 'no pudimos completarlo',
}

// Política de devolución que se le comunica al cliente: 1 a 3 días hábiles y a la misma
// cuenta desde la que pagó. Igual texto en el panel, el WhatsApp y el correo.
export const POLITICA_DEVOLUCION = 'El reembolso se procesa en un plazo de 1 a 3 días hábiles y se devuelve a la misma cuenta desde la que realizó el pago.'

// Mensaje para avisar al cliente que su paquete (que se daba por no entregado) apareció,
// y preguntarle si todavía le interesa.
export function mensajeWhatsAppReaparicion(data: { nombre?: string | null; codigo: string }) {
  return `Hola${data.nombre ? `, ${data.nombre}` : ''}. ¡Buenas noticias! Su paquete del pedido ${data.codigo} apareció y ya lo tenemos. ¿Todavía le interesa recibirlo? Si nos confirma, coordinamos la entrega; si prefiere no, no hay problema y queda cerrado.`
}

// Mensaje para avisarle al cliente que su orden se canceló. Explica el motivo y, si hubo
// pago que se devuelve (monto > 0), agrega la devolución y la política de 1 a 3 días.
export function mensajeWhatsAppCancelacion(data: { nombre?: string | null; codigo: string; motivo: MotivoCancelacion; monto?: number }) {
  const razon = MOTIVO_CANCELACION_RAZON[data.motivo] ?? MOTIVO_CANCELACION_RAZON.otro
  const monto = Math.max(0, Number(data.monto || 0))
  const partes = [razon
    ? `Hola${data.nombre ? `, ${data.nombre}` : ''}. Lamentamos informarle que su pedido ${data.codigo} fue cancelado porque ${razon}.`
    : `Hola${data.nombre ? `, ${data.nombre}` : ''}. Lamentamos informarle que no podremos completar su pedido ${data.codigo}, por lo que fue cancelado. Le pedimos disculpas por el inconveniente.`]
  if (monto > 0) partes.push(`Ya iniciamos la *devolución de US$ ${monto.toFixed(2)}* que había pagado. ${POLITICA_DEVOLUCION}`)
  partes.push('Cualquier duda quedamos a la orden. Gracias por su comprensión.')
  return partes.join('\n\n')
}

// Cada etapa tiene su propio color para reconocerla de un vistazo en toda la app.
export const estadoTone = (estado: EstadoPedido) => {
  switch (etapaBase(estado)) {
    case 'pedido_confirmado': return 'confirmada'
    case 'en_preparacion': return 'preparacion'
    case 'control_calidad': return 'calidad'
    case 'transito_internacional': return 'transito'
    case 'llego_nicaragua': return 'destino'
    case 'disponible_entrega': return 'disponible'
    case 'pagado': return 'pagado'
    case 'empaquetado': return 'empaquetado'
    case 'entregado': return 'entregado'
    case 'incidencia': return 'incidencia'
    case 'cancelado': return 'cancelado'
    default: return 'neutral'
  }
}

// Color hex por tono (para puntos/acentos que no usan las clases .status-*).
export const TONE_COLOR: Record<string, string> = {
  confirmada: '#94a3b8', preparacion: '#fbbf24', calidad: '#c4b5fd', despachado: '#fb923c',
  transito: '#7dd3fc', destino: '#5eead4', disponible: '#4f9dff', pagado: '#4ade80', empaquetado: '#2dd4bf', entregado: '#34d399',
  incidencia: '#ffb08a', cancelado: '#f87171', neutral: '#94918b', success: '#62eaa0', info: '#76b4ff', danger: '#ff9696',
}
export const estadoColor = (estado: EstadoPedido) => TONE_COLOR[estadoTone(estado)] ?? '#94918b'
