import nodemailer from 'nodemailer'
import { facturaPdfBuffer } from './_factura-pdf.js'
import { filtrarDestinatarios } from './_rebotes.js'

// Lógica de correo compartida por las funciones /api (aviso al crear el pedido y al
// cambiar de estado). Vercel no convierte los archivos con "_" en endpoints, pero sí
// permite importarlos. Es JavaScript independiente del build de la app.

// Etiqueta pública de cada estado (espejo de las 6 etapas de src/constants/orders.ts).
// Las etapas viejas de bodega se agrupan en "En tránsito" para que el cliente reciba
// UN solo correo de tránsito. La deduplicación por etiqueta (en notificar-estado.js)
// evita correos repetidos cuando dos estados comparten etiqueta.
export const ESTADO_LABEL = {
  pedido_confirmado: 'Orden confirmada',
  en_preparacion: 'En preparación',
  control_calidad: 'Control de calidad',
  etiqueta_creada: 'En tránsito',
  despachado: 'En tránsito',
  transito_internacional: 'En tránsito',
  recibido_estados_unidos: 'En tránsito',
  transito_nicaragua: 'En tránsito',
  llego_nicaragua: 'País de destino',
  disponible_entrega: 'Disponible para entrega',
  pagado: 'Pagado',
  empaquetado: 'Empaquetado, listo para envío',
  entregado: 'Entregado',
  cancelado: 'Cancelado',
  incidencia: 'Requiere atención',
}

export const ESTADO_NOTA = {
  pedido_confirmado: 'Gracias por su compra. Confirmamos su pedido y ya comenzamos a prepararlo. Le avisaremos en cada etapa. El tiempo de entrega incluye unos días de preparación (aprox. 4 a 5 días, o lo que indique el producto; es igual en estándar y en rápido) y el resto es tránsito, que empieza a contar cuando su pedido sale en camino. Las fechas son aproximadas, no exactas: muchas veces las paqueterías retrasan los envíos.',
  en_preparacion: 'Estamos preparando y revisando su pedido antes de enviarlo.',
  control_calidad: 'Su pedido está pasando por control de calidad antes de despacharlo. Revise bien las fotos: tiene 48 horas para avisarnos si el producto no coincide con lo que pidió o no cumple sus expectativas. Pasado ese plazo, el pedido sigue su camino.',
  etiqueta_creada: 'Su pedido va en tránsito rumbo a Nicaragua. Desde ahora empieza a contar el tiempo de tránsito; la fecha de entrega es aproximada y a veces las paqueterías retrasan los envíos.',
  despachado: 'Su pedido va en tránsito rumbo a Nicaragua. Desde ahora empieza a contar el tiempo de tránsito; la fecha de entrega es aproximada y a veces las paqueterías retrasan los envíos.',
  transito_internacional: 'Su pedido va en tránsito rumbo a Nicaragua. Desde ahora empieza a contar el tiempo de tránsito; la fecha de entrega es aproximada y a veces las paqueterías retrasan los envíos.',
  recibido_estados_unidos: 'Su pedido va en tránsito rumbo a Nicaragua. Desde ahora empieza a contar el tiempo de tránsito; la fecha de entrega es aproximada y a veces las paqueterías retrasan los envíos.',
  transito_nicaragua: 'Su pedido va en tránsito rumbo a Nicaragua. Desde ahora empieza a contar el tiempo de tránsito; la fecha de entrega es aproximada y a veces las paqueterías retrasan los envíos.',
  llego_nicaragua: 'Su pedido llegó a Nicaragua. Pronto estará disponible para entrega.',
  disponible_entrega: 'Su pedido ya está disponible para entrega. Escríbanos para coordinar el envío o retiro.',
  pagado: '¡Recibimos su pago! Su pedido ya quedó apartado y está a la espera de ser entregado. Muy pronto coordinamos la entrega con usted. ¡Muchas gracias por su compra!',
  empaquetado: '¡Buenas noticias! Su pedido ya está empaquetado y listo para envío. Abajo puede ver la foto de su paquete: ya va en camino hacia usted. Pronto coordinamos la entrega.',
  entregado: '¡Su pedido fue entregado! Esperamos que lo disfrute muchísimo. Fue un gusto atenderle y le esperamos en su próxima compra.',
  cancelado: 'Su pedido fue cancelado. Si tiene dudas, escríbanos.',
  incidencia: 'Tenemos una novedad con su pedido y ya la estamos gestionando. Le contactaremos pronto.',
}

// Botón de los correos: el seguimiento del pedido SIN necesidad de iniciar sesión. Vive en la
// TIENDA (hauslineshopni.es/pedido/?c=HS######): la app del tracking es solo el panel privado.
// Desde ahí el cliente puede entrar a Mi cuenta si quiere más detalle.
export function urlPedidoCuenta(codigo) {
  const tienda = (process.env.TIENDA_URL ?? 'https://hauslineshopni.es').replace(/\/$/, '')
  return `${tienda}/pedido/?c=${encodeURIComponent(codigo)}`
}

// Las fotos del catálogo se guardan como RUTA RELATIVA (p.ej. "imgP/.../1.jpg"), no
// como URL. En el correo/PDF hay que volverlas absolutas contra el dominio del catálogo
// o el cliente de correo no las carga (sale la imagen rota). Deja intactas las que ya
// son absolutas (http/https) o data:. Base configurable con CATALOGO_BASE_URL.
export function absolutizarImagen(src) {
  const s = String(src ?? '').trim()
  if (!s) return ''
  if (/^(https?:|data:)/i.test(s)) return s
  const base = (process.env.CATALOGO_BASE_URL ?? 'https://hauslineshopni.es/').replace(/\/$/, '')
  // Las rutas del catálogo traen espacios y acentos ("ZAPATOS MEN/Christian Loubutin/…").
  // El navegador los codifica solo, pero el PROXY de imágenes de Gmail/Outlook es estricto
  // y no carga una URL con espacios (sale la imagen rota). Codificamos cada segmento y
  // preservamos las barras. Si ya venía codificado (%20), no lo tocamos dos veces.
  const ruta = s
    .replace(/^\/+/, '')
    .split('/')
    .map((seg) => (/%[0-9a-f]{2}/i.test(seg) ? seg : encodeURIComponent(seg)))
    .join('/')
  return `${base}/${ruta}`
}

// Escapa texto que viene de la base (nombres de producto, etc.) para el HTML del correo.
export function esc(valor) {
  return String(valor ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
}

function montoUSD(valor) {
  return `USD ${(Number(valor) || 0).toFixed(2)}`
}

// Versión corta ("$165.00") para las columnas de las líneas de la factura, donde el
// ancho importa en el teléfono. En los totales se sigue usando "USD …" (tienen espacio).
export function montoUSDcorto(valor) {
  const n = Number(valor) || 0
  return n < 0 ? `−$${Math.abs(n).toFixed(2)}` : `$${n.toFixed(2)}`
}

// Datos de HAUSLINE que van en la factura (los mismos en src/services/factura.service.ts).
export const EMISOR = ['9387 NW 13th Street', 'Miami, Florida 33172, USA', 'Tel. +505 7899 5116']

// Tabla de factura dentro del correo (estilo recibo). Se muestra solo cuando llegan
// los productos: en la creación del pedido (variante 'compra', con saldo) y al
// entregarlo (variante 'pago', marcado como PAGADO).
export function bloqueFactura(factura) {
  if (!factura || !Array.isArray(factura.items) || factura.items.length === 0) return ''
  const esPago = factura.variante === 'pago'

  const filas = factura.items.map((item) => {
    const codigo = item.codigo
      ? `<div style="font-size:11px;color:#9aa0ab;margin-top:3px;letter-spacing:.3px;">Código: ${esc(item.codigo)}</div>`
      : ''
    const detalle = item.detalle
      ? `<div style="font-size:12px;color:#8b93a7;margin-top:2px;">${esc(item.detalle)}</div>`
      : ''
    // Miniatura de la foto del producto (si el pedido la guardó). Tamaño fijo para
    // que se vea igual en todos los clientes de correo.
    const fotoUrl = absolutizarImagen(item.imagen)
    const foto = item.esDescuento
      ? `<div style="width:46px;height:46px;border-radius:8px;border:1px solid #d9f99d;background-color:#f7fee7;text-align:center;line-height:46px;font-size:20px;">🎟️</div>`
      : fotoUrl
      ? `<img src="${esc(fotoUrl)}" width="46" height="46" alt="" style="display:block;width:46px;height:46px;border-radius:8px;object-fit:cover;border:1px solid #eef0f2;background-color:#f6f7f9;">`
      : `<div style="width:46px;height:46px;border-radius:8px;border:1px solid #eef0f2;background-color:#f6f7f9;"></div>`
    return `<tr>
      <td class="rowline" style="padding:13px 0;border-bottom:1px solid #eef0f2;">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
          <td style="padding:0 10px 0 0;vertical-align:top;width:46px;">${foto}</td>
          <td class="t-primary" style="vertical-align:top;font-size:14px;color:#0b0f19;line-height:1.4;">${esc(item.producto)}${codigo}${detalle}</td>
        </tr></table>
      </td>
      <td class="rowline t-body" style="padding:13px 4px;border-bottom:1px solid #eef0f2;font-size:13px;color:#4b5563;text-align:center;white-space:nowrap;vertical-align:top;">${Number(item.cantidad) || 1}</td>
      <td class="rowline t-body" style="padding:13px 0;border-bottom:1px solid #eef0f2;font-size:13px;color:#4b5563;text-align:right;white-space:nowrap;vertical-align:top;">${montoUSDcorto(item.precioUnitario)}</td>
      <td class="rowline t-primary" style="padding:13px 0 13px 10px;border-bottom:1px solid #eef0f2;font-size:13px;font-weight:600;color:#0b0f19;text-align:right;white-space:nowrap;vertical-align:top;">${montoUSDcorto(item.subtotal)}</td>
    </tr>`
  }).join('')

  const totalFila = (label, valor, { strong = false, color = '#0b0f19', cls = '' } = {}) => `<tr>
    <td colspan="2" style="border:0;"></td>
    <td style="padding:5px 6px 5px 0;font-size:13px;color:#6b7280;text-align:right;line-height:1.3;">${label}</td>
    <td class="${cls}" style="padding:5px 0 5px 10px;font-size:${strong ? '17px' : '13px'};font-weight:${strong ? 800 : 600};color:${color};text-align:right;white-space:nowrap;">${valor}</td>
  </tr>`

  const pendiente = !esPago && (Number(factura.saldo) || 0) > 0.01
  const saldoFila = esPago
    ? totalFila('Saldo pendiente', 'PAGADO', { strong: true, cls: 't-primary' })
    : totalFila('Saldo pendiente', montoUSDcorto(factura.saldo), { strong: true, color: pendiente ? '#b26a00' : '#0b0f19', cls: pendiente ? '' : 't-primary' })

  return `
          <!-- Factura -->
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 30px;">
            <tr><td class="card" style="border:1px solid #e6e8ec;border-radius:12px;padding:20px 18px 16px;">
              <div style="font-size:11px;font-weight:600;letter-spacing:1.5px;text-transform:uppercase;color:#8b93a7;margin-bottom:14px;">${esPago ? 'Comprobante de pago' : factura.variante === 'saldo' ? 'Su saldo pendiente' : 'Detalle de su compra'}</div>
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td style="padding:0 0 10px;font-size:11px;font-weight:700;letter-spacing:.5px;text-transform:uppercase;color:#8b93a7;">Producto</td>
                  <td style="padding:0 0 10px;font-size:11px;font-weight:700;letter-spacing:.5px;text-transform:uppercase;color:#8b93a7;text-align:center;">Cant.</td>
                  <td style="padding:0 0 10px;font-size:11px;font-weight:700;letter-spacing:.5px;text-transform:uppercase;color:#8b93a7;text-align:right;">Precio</td>
                  <td style="padding:0 0 10px 10px;font-size:11px;font-weight:700;letter-spacing:.5px;text-transform:uppercase;color:#8b93a7;text-align:right;">Subtotal</td>
                </tr>
                ${filas}
                <tr><td colspan="4" style="height:14px;font-size:0;line-height:0;">&nbsp;</td></tr>
                ${totalFila('Total del pedido', montoUSDcorto(factura.total), { cls: 't-primary' })}
                ${totalFila(esPago ? 'Pago recibido' : 'Abono recibido', montoUSDcorto(factura.abono), { cls: 't-primary' })}
                ${saldoFila}
                ${factura.notaSaldo ? `<tr><td colspan="4" style="padding:12px 0 0;"><div style="background:#FFF6E5;border:1px solid #F1D9A6;border-radius:10px;padding:12px 14px;font-size:14px;line-height:1.5;color:#7a4d00;font-weight:600;text-align:center;">${esc(factura.notaSaldo)}</div></td></tr>` : ''}
              </table>
              <div class="rowline" style="margin-top:16px;padding-top:12px;border-top:1px solid #eef0f2;font-size:12px;line-height:1.6;color:#6b7280;text-align:center;"><strong>HAUSLINE</strong> · ${EMISOR.join(' · ')}</div>
            </td></tr>
          </table>`
}

// Foto(s) de control de calidad dentro del correo. Van inline (cid:) y ya traen la
// marca de agua HAUSLINE.NI grabada desde que se subieron. Solo aparece cuando el
// estado es "Control de calidad" y hay fotos visibles al cliente. Normalmente es UNA
// sola foto: en ese caso se muestra centrada y en buen tamaño; si hay varias, se
// acomodan en cuadrícula de 2 columnas para que se vean bien en el teléfono.
export function bloqueFotos(fotos, estado) {
  if (!Array.isArray(fotos) || fotos.length === 0) return ''
  const base = ETAPA_BASE[estado] || estado
  const esEmpaque = base === 'empaquetado'
  const esProducto = base === 'disponible_entrega'
  const alt = esEmpaque ? 'Foto de su paquete empacado' : 'Foto de su producto'
  const img = (f, style) => `<img src="cid:${esc(f.cid)}" alt="${alt}" style="${style}">`
  const varias = fotos.length > 1
  const titulo = esEmpaque
    ? (varias ? 'Fotos de su paquete' : 'Foto de su paquete')
    : (varias ? 'Fotos de su producto' : 'Foto de su producto')
  const subtitulo = esEmpaque
    ? 'Su pedido ya quedó empaquetado y listo para envío. ¡Va en camino hacia usted!'
    : esProducto
      ? 'Su pedido ya llegó a HAUSLINE. Estas son las fotos reales de su producto.'
      : 'Así se ve su pedido en nuestro control de calidad.'

  // La cuadrícula se adapta a la cantidad para verse bien incluso con muchas fotos:
  //   1 foto  → centrada y grande
  //   2-4     → 2 columnas
  //   5 o más → 3 columnas (miniaturas ordenadas; aguanta 6, 9, 12… sin romperse)
  const n = fotos.length
  // Sin borde ni fondo gris (dejaban un "relleno blanco" alrededor de la foto) y a mayor tamaño.
  const estiloFoto = 'display:block;width:100%;height:auto;border-radius:10px;'
  let galeria
  if (n === 1) {
    galeria = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
                <td align="center" style="padding:0;">
                  ${img(fotos[0], 'display:block;width:100%;max-width:460px;height:auto;border-radius:10px;')}
                </td></tr></table>`
  } else {
    const cols = n <= 4 ? 2 : 3
    const anchoCel = `${Math.floor(100 / cols)}%`
    const filas = []
    for (let i = 0; i < n; i += cols) {
      const celdas = []
      for (let c = 0; c < cols; c++) {
        const f = fotos[i + c]
        celdas.push(f
          ? `<td width="${anchoCel}" style="padding:2px;vertical-align:top;">${img(f, estiloFoto)}</td>`
          : `<td width="${anchoCel}" style="padding:2px;"></td>`)
      }
      filas.push(`<tr>${celdas.join('')}</tr>`)
    }
    galeria = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${filas.join('')}</table>`
  }

  return `
          <!-- Foto(s) de control de calidad -->
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 30px;">
            <tr><td class="card" style="border:1px solid #e6e8ec;border-radius:12px;padding:16px 12px;">
              <div style="font-size:11px;font-weight:600;letter-spacing:1.5px;text-transform:uppercase;color:#8b93a7;margin-bottom:6px;text-align:center;">${titulo}</div>
              <div class="t-body" style="font-size:13px;line-height:1.6;color:#4b5563;margin:0 0 14px;text-align:center;">${subtitulo}</div>
              ${galeria}
            </td></tr>
          </table>`
}

// Pipeline público de 8 etapas (espejo de ESTADOS_PEDIDO en src/constants/orders.ts).
// La barra de progreso del correo se pinta contra esta lista.
const TIMELINE = [
  { base: 'pedido_confirmado', label: 'Orden confirmada' },
  { base: 'en_preparacion', label: 'En preparación' },
  { base: 'control_calidad', label: 'Control de calidad' },
  { base: 'transito_internacional', label: 'En tránsito' },
  { base: 'llego_nicaragua', label: 'País de destino' },
  { base: 'disponible_entrega', label: 'Disponible para entrega' },
  { base: 'empaquetado', label: 'Listo para envío' },
  { base: 'entregado', label: 'Entregado' },
]
// Colapsa cualquier estado crudo (incl. sub-etapas de bodega/17TRACK) a una de las 8.
const ETAPA_BASE = {
  pedido_confirmado: 'pedido_confirmado', en_preparacion: 'en_preparacion', control_calidad: 'control_calidad',
  etiqueta_creada: 'transito_internacional', despachado: 'transito_internacional', transito_internacional: 'transito_internacional',
  recibido_estados_unidos: 'transito_internacional', transito_nicaragua: 'transito_internacional',
  llego_nicaragua: 'llego_nicaragua', disponible_entrega: 'disponible_entrega', pagado: 'pagado', empaquetado: 'empaquetado', entregado: 'entregado',
}
// Pedido ORIGINAL (producto comprado para el cliente en una tienda oficial en línea): no pasa por
// control de calidad y la preparación se llama "Compra en tienda oficial".
const COMPRA_ORIGINAL = 'Compra en tienda oficial'
const TIMELINE_ORIGINAL = TIMELINE.filter((t) => t.base !== 'control_calidad').map((t) => (t.base === 'en_preparacion' ? { ...t, label: COMPRA_ORIGINAL } : t))
const comprandoOriginal = (estado, original) => Boolean(original) && ['en_preparacion', 'control_calidad'].includes(ETAPA_BASE[estado] || estado)
function indiceEtapa(estado, original = false) {
  let base = ETAPA_BASE[estado] || estado
  // El pago no es un paso visible en la barra: un pedido "pagado" se ubica en "Disponible
  // para entrega" (el titular/label del correo de pago sí se conservan, ver tituloEstado).
  if (base === 'pagado') base = 'disponible_entrega'
  if (original && base === 'control_calidad') base = 'en_preparacion'
  return (original ? TIMELINE_ORIGINAL : TIMELINE).findIndex((t) => t.base === base)
}

// Titular editorial (serif) según la etapa. Se busca por la etapa base.
const HEADLINE = {
  pedido_confirmado: 'Su orden está confirmada',
  en_preparacion: 'Estamos preparando su pedido',
  control_calidad: 'Su pedido está en control de calidad',
  transito_internacional: 'Su pedido está en camino',
  llego_nicaragua: 'Su pedido llegó al país de destino',
  disponible_entrega: 'Su pedido está disponible para entrega',
  pagado: 'Confirmamos el pago de su pedido',
  empaquetado: 'Su pedido está empaquetado y listo para envío',
  entregado: 'Su pedido fue entregado',
  cancelado: 'Su pedido fue cancelado',
  incidencia: 'Su pedido requiere atención',
}
export function tituloEstado(estado, original = false) {
  const base = ETAPA_BASE[estado] || estado
  if (comprandoOriginal(estado, original)) return 'Estamos comprando su producto original'
  return HEADLINE[base] || 'Actualización de su pedido'
}

// Progreso del pedido como BARRA (no puntos): los clientes de correo (Gmail/iOS)
// deforman los puntos+líneas hechos con mini-tablas (salían óvalos torcidos). Una barra
// —track claro + relleno oscuro proporcional a la etapa— se renderiza bien en todos.
// Arriba: etiqueta de la etapa actual + "Etapa N / M". Los colores llevan clases para
// invertirse en modo oscuro (ver el <style>). Devuelve '' en cancelado/incidencia y
// cuando no hay etapa (p.ej. el aviso de bodega): índice -1.
export function bloqueTimeline(estado, original = false) {
  const lista = original ? TIMELINE_ORIGINAL : TIMELINE
  const idx = indiceEtapa(estado, original)
  if (idx < 0) return ''
  const total = lista.length
  const pasos = idx + 1
  const pct = Math.max(6, Math.round((pasos / total) * 100)) // mínimo visible en la 1.ª etapa
  return `
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
            <tr>
              <td class="t-primary" style="font-size:12px;font-weight:800;letter-spacing:1.5px;text-transform:uppercase;color:#0b0f19;line-height:1.3;">${esc(lista[idx].label)}</td>
              <td style="text-align:right;font-size:11px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#aeb4bb;white-space:nowrap;vertical-align:bottom;">Etapa ${pasos} / ${total}</td>
            </tr>
            <tr><td colspan="2" style="padding-top:11px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
                <td class="bar-track" style="background-color:#e8eaed;border-radius:99px;padding:0;font-size:0;line-height:0;">
                  <table role="presentation" width="${pct}%" cellpadding="0" cellspacing="0" border="0"><tr>
                    <td class="bar-fill" height="9" style="height:9px;background-color:#0b0f19;border-radius:99px;font-size:0;line-height:0;">&nbsp;</td>
                  </tr></table>
                </td>
              </tr></table>
            </td></tr>
          </table>`
}

// Fila de ayuda por WhatsApp (número configurable con WHATSAPP_NUMERO).
function bloqueWhatsapp() {
  const wa = String(process.env.WHATSAPP_NUMERO || '50578995116').replace(/[^0-9]/g, '')
  return `
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
            <td class="t-primary" style="vertical-align:middle;font-size:14px;font-weight:700;color:#0b0f19;line-height:1.5;">¿Necesita ayuda?<br><span style="font-size:13px;font-weight:400;color:#8b93a7;">Habla con nosotros por WhatsApp</span></td>
            <td style="vertical-align:middle;text-align:right;white-space:nowrap;"><a class="t-primary underline-accent" href="https://wa.me/${wa}" target="_blank" style="font-size:12px;font-weight:700;letter-spacing:1.5px;text-transform:uppercase;color:#0b0f19;text-decoration:none;border-bottom:2px solid #0b0f19;padding-bottom:2px;">Escribir</a></td>
          </tr></table>`
}

// Caja de "deja su reseña" (se muestra en el correo de pedido entregado). El link va a
// la tienda (/resena/?c=CODE), donde el cliente deja su reseña (queda pendiente de
// aprobación). Base del sitio en CATALOGO_BASE_URL (mismo dominio del catálogo).
function bloqueResena(codigo) {
  const base = (process.env.CATALOGO_BASE_URL ?? 'https://hauslineshopni.es/').replace(/\/$/, '')
  const url = `${base}/resena/?c=${encodeURIComponent(codigo)}`
  return `
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
            <tr><td class="card" style="border:1px solid #e6e8ec;border-radius:8px;padding:20px;text-align:center;">
              <div class="t-primary" style="font-size:18px;letter-spacing:4px;color:#0b0f19;">★★★★★</div>
              <div class="t-primary" style="font-size:16px;font-weight:700;color:#0b0f19;margin-top:8px;">¿Cómo estuvo su experiencia?</div>
              <div style="font-size:13px;line-height:1.6;color:#8b93a7;margin:6px 0 14px;">Su opinión ayuda a otros clientes a comprar con confianza.</div>
              <a class="btn-outline" href="${url}" target="_blank" style="display:inline-block;border:1px solid #050505;color:#050505;text-decoration:none;font-weight:700;font-size:12px;letter-spacing:1.5px;text-transform:uppercase;padding:12px 26px;border-radius:6px;">Dejar mi reseña</a>
            </td></tr>
          </table>`
}

// `kicker` y `pie`: textos del encabezado y del pie para correos que NO son de un pedido (campañas).
export function plantillaCorreo({ nombre, codigo, estado, estadoLabel, nota, urlSeguimiento, esNuevo, factura, fotos, ctaTexto, ctaUrl, pedirResena, kicker: kickerPropio, pie, original = false }) {
  const btnUrl = ctaUrl || urlSeguimiento
  const btnTxt = ctaTexto || 'Ver mi pedido'
  const esEntregado = (ETAPA_BASE[estado] || estado) === 'entregado'
  // Caja "deja su reseña": la decide quien llama (pagado y/o entregado); si no lo indica,
  // se conserva el comportamiento histórico de mostrarla al entregar.
  const mostrarResena = pedirResena ?? esEntregado
  const intro = esNuevo
    ? `Gracias por su compra. Confirmamos su pedido y ya comenzamos a gestionarlo.`
    : `Su pedido tiene una nueva actualización.`
  // Texto de previsualización (lo que se ve en la bandeja antes de abrir el correo).
  const preheader = esNuevo
    ? `Confirmamos su pedido ${codigo}. Siga cada etapa desde aquí.`
    : `${codigo}: ${estadoLabel}. Revise el detalle del seguimiento.`
  const anio = new Date().getFullYear()
  // Sin etapa (recordatorios, cupones, carrito…): el titular es la etiqueta propia del correo.
  const titulo = estado ? tituloEstado(estado, original) : (estadoLabel || tituloEstado(estado))
  const kicker = kickerPropio || (esNuevo ? 'Confirmación de pedido' : 'Actualización de pedido')
  const correoContacto = process.env.CONTACT_EMAIL || 'alerta@hauslineshopni.es'
  const telContacto = process.env.CONTACT_PHONE || '+505 7899 5116'

  const timeline = bloqueTimeline(estado, original)
  const datos = bloqueFactura(factura)          // datos del pedido: foto, talla, código, precio
  const fotosBloque = bloqueFotos(fotos, estado) // fotos de control de calidad o del paquete empacado (cuando aplica)
  const font = `-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif`
  const serif = `Georgia,'Times New Roman',Times,serif`

  return `<!doctype html>
<html lang="es" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta http-equiv="X-UA-Compatible" content="IE=edge">
  <meta name="color-scheme" content="light dark">
  <meta name="supported-color-schemes" content="light dark">
  <title>${codigo ? `Pedido ${codigo}` : 'HAUSLINE'}</title>
  <!--[if mso]><style>body,table,td,a{font-family:Arial,Helvetica,sans-serif !important;}</style><![endif]-->
  <style>
    :root { color-scheme: light dark; supported-color-schemes: light dark; }
    /* Modo oscuro: el correo sigue el tema del dispositivo (Apple Mail / iOS Mail lo
       respetan; Gmail lo ignora y se queda en claro, que también se ve bien). */
    @media (prefers-color-scheme: dark) {
      .email-bg { background-color:#0a0c10 !important; }
      .shell { background-color:#111319 !important; }
      .edge { background-color:#f2f4f7 !important; }
      .brand, .t-primary { color:#f2f4f7 !important; }
      .t-body { color:#c7ccd4 !important; }
      .hr { background-color:#262a32 !important; }
      .card { background-color:#171a20 !important; border-color:#2b303a !important; }
      .note { background-color:#171a20 !important; border-color:#2b303a !important; }
      .note-accent { border-left-color:#f2f4f7 !important; }
      .rowline { border-bottom-color:#2b303a !important; }
      .btn { background-color:#f2f4f7 !important; color:#0a0c10 !important; }
      .btn-outline { border-color:#f2f4f7 !important; color:#f2f4f7 !important; }
      .underline-accent { border-bottom-color:#f2f4f7 !important; }
      .bar-track { background-color:#2b303a !important; }
      .bar-fill { background-color:#f2f4f7 !important; }
    }
    /* Teléfono: reduce los márgenes laterales para que la factura y todo el contenido
       quepan sin recortarse en pantallas angostas (Gmail Android, teléfonos de 360px). */
    @media only screen and (max-width:480px) {
      .pad { padding-left:16px !important; padding-right:16px !important; }
      .card { padding-left:14px !important; padding-right:14px !important; }
    }
  </style>
</head>
<body class="email-bg" style="margin:0;padding:0;background-color:#ffffff;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;font-family:${font};">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;font-size:1px;line-height:1px;color:#ffffff;">${preheader}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="email-bg" style="background-color:#ffffff;">
    <tr><td align="center" style="padding:0;">
      <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" class="shell" style="width:100%;max-width:600px;background-color:#ffffff;">

        <!-- Filo superior -->
        <tr><td class="edge" style="height:4px;background-color:#050505;font-size:0;line-height:0;">&nbsp;</td></tr>

        <!-- Encabezado: marca + kicker -->
        <tr><td class="pad" style="padding:26px 24px 18px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
            <td class="brand" style="font-size:16px;font-weight:800;letter-spacing:4px;color:#0b0f19;">HAUSLINE</td>
            <td style="text-align:right;font-size:10px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:#aeb4bb;">${esc(kicker)}</td>
          </tr></table>
        </td></tr>
        <tr><td class="pad" style="padding:0 24px;"><div class="hr" style="height:1px;background-color:#eef0f2;font-size:0;line-height:0;">&nbsp;</div></td></tr>

        <!-- Titular editorial -->
        <tr><td class="pad" style="padding:36px 24px 0;">
          <h1 class="t-primary" style="margin:0;font-family:${serif};font-weight:400;font-size:30px;line-height:1.18;color:#0b0f19;">${esc(titulo)}</h1>
          ${codigo ? `<p style="margin:14px 0 0;font-size:12px;font-weight:600;letter-spacing:2px;text-transform:uppercase;color:#aeb4bb;">Pedido #${codigo}</p>` : ''}
        </td></tr>

        <!-- Datos del pedido primero (foto, talla, código, precio) -->
        ${datos ? `<tr><td class="pad" style="padding:28px 24px 0;">${datos}</td></tr>` : ''}

        <!-- Línea de seguimiento horizontal -->
        ${timeline ? `<tr><td class="pad" style="padding:${datos ? '4px' : '30px'} 24px 0;">${timeline}</td></tr>` : ''}

        <!-- Nota del estado -->
        <tr><td class="pad" style="padding:${timeline || datos ? '30px' : '28px'} 24px 0;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
            <tr><td class="note note-accent t-body" style="border:1px solid #e6e8ec;border-left:4px solid #0b0f19;border-radius:8px;padding:15px 18px;font-size:14px;line-height:1.6;color:#4b5563;">${nota || intro}</td></tr>
          </table>
        </td></tr>

        ${fotosBloque ? `<tr><td class="pad" style="padding:28px 24px 0;">${fotosBloque}</td></tr>` : ''}

        ${mostrarResena ? `<tr><td class="pad" style="padding:28px 24px 0;">${bloqueResena(codigo)}</td></tr>` : ''}

        <!-- Botón -->
        <tr><td class="pad" style="padding:28px 24px 0;">
          <a class="btn" href="${btnUrl}" target="_blank" style="display:block;background-color:#050505;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;letter-spacing:2px;text-transform:uppercase;text-align:center;padding:17px 20px;border-radius:6px;">${esc(btnTxt)}</a>
          <p style="margin:12px 0 0;font-size:11px;line-height:1.5;text-align:center;color:#b7bcc5;"><a href="${btnUrl}" target="_blank" style="color:#b7bcc5;text-decoration:underline;word-break:break-all;">${btnUrl}</a></p>
        </td></tr>

        <!-- Ayuda -->
        <tr><td class="pad" style="padding:26px 24px 0;"><div class="hr" style="height:1px;background-color:#eef0f2;font-size:0;line-height:0;">&nbsp;</div></td></tr>
        <tr><td class="pad" style="padding:22px 24px 0;">${bloqueWhatsapp()}</td></tr>

        <!-- Confianza -->
        <tr><td class="pad" style="padding:26px 24px 0;text-align:center;">
          <div style="font-size:10px;font-weight:600;letter-spacing:2px;text-transform:uppercase;color:#aeb4bb;">Compra segura&nbsp;&nbsp;·&nbsp;&nbsp;Seguimiento de pedido&nbsp;&nbsp;·&nbsp;&nbsp;Atención personalizada</div>
        </td></tr>

        <!-- Pie -->
        <tr><td class="pad" style="padding:26px 24px 36px;">
          <div class="hr" style="height:1px;background-color:#eef0f2;font-size:0;line-height:0;margin-bottom:20px;">&nbsp;</div>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
            <td class="t-primary" style="font-size:13px;font-weight:800;letter-spacing:3px;color:#0b0f19;">HAUSLINE</td>
            <td style="text-align:right;font-size:11px;color:#9aa0ab;line-height:1.6;">${esc(correoContacto)}<br>${esc(telContacto)}</td>
          </tr></table>
          <p style="margin:14px 0 0;font-size:10px;color:#c4c9d0;">© ${anio} Hausline · King of Shoes · ${esc(pie || 'Aviso automático de su pedido')}</p>
        </td></tr>

      </table>
    </td></tr>
  </table>
</body></html>`
}

function montoNIO(valor) {
  if (valor === null || valor === undefined || valor === '') return ''
  return `C$ ${(Number(valor) || 0).toLocaleString('es-NI', { maximumFractionDigits: 0 })}`
}

// ── Aviso INTERNO (para usted) cuando cae un ENCARGO WEB nuevo ──────────────────
// No va al cliente: avisa al negocio que entró una solicitud desde el catálogo,
// con el resumen (cliente, producto, montos, envío) y un botón al panel de
// "Encargos por confirmar". El encargo vence en 24 h si no se confirma.
export function plantillaEncargoAdmin({ s, panelUrl }) {
  const anio = new Date().getFullYear()
  const wa = String(s.cliente_whatsapp || '').replace(/[^0-9]/g, '')
  const waLink = wa ? `https://wa.me/${wa}` : ''
  const detalle = [
    s.marca && `Marca: ${esc(s.marca)}`,
    s.talla && `Talla: ${esc(s.talla)}`,
    s.color && `Color: ${esc(s.color)}`,
    s.producto_codigo && `Código: ${esc(s.producto_codigo)}`,
  ].filter(Boolean).join(' · ')
  const envio = s.envio === 'rapido' ? 'Envío rápido (15-20 días)' : 'Envío estándar (20-25 días)'
  const pago = s.pago_tipo === '50' ? 'Abono 50%' : 'Pago total'
  const totalNio = montoNIO(s.total_nio)

  const fila = (label, valor) => valor
    ? `<tr>
        <td style="padding:7px 0;font-size:13px;color:#6b7280;white-space:nowrap;vertical-align:top;width:130px;">${label}</td>
        <td style="padding:7px 0;font-size:14px;color:#0b0f19;font-weight:600;">${valor}</td>
      </tr>`
    : ''

  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><title>Encargo ${esc(s.codigo)}</title></head>
<body style="margin:0;padding:0;background-color:#ececed;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;color:#ececed;">Nuevo encargo ${esc(s.codigo)}: ${esc(s.producto)}. Vence en 24 h.</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#ececed;">
    <tr><td align="center" style="padding:32px 16px;">
      <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background-color:#ffffff;border-radius:14px;overflow:hidden;box-shadow:0 4px 24px rgba(17,24,39,.08);">
        <tr><td style="background-color:#050505;padding:30px 24px;text-align:center;">
          <div style="color:#ffffff;font-size:24px;font-weight:800;letter-spacing:5px;line-height:1;">HAUS<span style="color:#F7F3EC;">LINE</span></div>
          <div style="color:#F7F3EC;font-size:11px;font-weight:600;letter-spacing:3px;text-transform:uppercase;margin-top:8px;">Nuevo encargo web</div>
        </td></tr>
        <tr><td style="height:4px;background-color:#F7F3EC;font-size:0;line-height:0;">&nbsp;</td></tr>
        <tr><td style="padding:32px 36px 8px;">
          <p style="margin:0 0 4px;font-size:18px;font-weight:700;color:#0b0f19;">Entró un encargo desde el catálogo</p>
          <p style="margin:0 0 22px;font-size:14px;line-height:1.6;color:#b26a00;">⏳ Vence en 24 h si no lo confirmas.</p>

          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px;">
            <tr><td style="background-color:#f6f7f9;border:1px solid #e6e8ec;border-radius:10px;padding:14px 18px;">
              <span style="font-size:11px;font-weight:600;letter-spacing:1.5px;text-transform:uppercase;color:#8b93a7;">Código del encargo</span><br>
              <span style="font-size:18px;font-weight:800;color:#0b0f19;letter-spacing:1px;">${esc(s.codigo)}</span>
            </td></tr>
          </table>

          <div style="font-size:11px;font-weight:700;letter-spacing:.5px;text-transform:uppercase;color:#8b93a7;margin:0 0 10px;">Producto</div>
          <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 18px;"><tr>
            <td style="vertical-align:top;padding-right:14px;width:88px;">${absolutizarImagen(s.imagen)
              ? `<img src="${esc(absolutizarImagen(s.imagen))}" width="88" height="88" alt="" style="display:block;width:88px;height:88px;border-radius:12px;object-fit:cover;border:1px solid #eef0f2;background-color:#f6f7f9;">`
              : `<div style="width:88px;height:88px;border-radius:12px;border:1px solid #eef0f2;background-color:#f6f7f9;"></div>`}</td>
            <td style="vertical-align:top;">
              <p style="margin:0 0 4px;font-size:16px;font-weight:700;color:#0b0f19;line-height:1.3;">${esc(s.producto)}${s.cantidad > 1 ? ` <span style="color:#6b7280;font-weight:600;">× ${Number(s.cantidad)}</span>` : ''}</p>
              ${s.producto_codigo ? `<div style="display:inline-block;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12px;font-weight:700;letter-spacing:.4px;color:#0b0f19;background-color:#f2f4f6;border:1px solid #e6e8ec;border-radius:6px;padding:3px 9px;margin:0 0 6px;">${esc(s.producto_codigo)}</div>` : ''}
              ${detalle ? `<p style="margin:4px 0 0;font-size:13px;color:#6b7280;">${detalle}</p>` : ''}
            </td>
          </tr></table>

          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid #eef0f2;margin-top:8px;padding-top:8px;">
            ${fila(s.cupon_codigo ? 'Cupón' : 'Descuento', (Number(s.descuento) || 0) > 0 ? `<span style="color:#3f6212;">🎟️ ${s.cupon_codigo ? `${esc(s.cupon_codigo)} · ` : 'Promoción · '}−${montoUSD(s.descuento)}</span>` : '')}
            ${fila('Total', `${montoUSD(s.total)}${totalNio ? ` &nbsp;·&nbsp; <span style="color:#6b7280;font-weight:600;">${totalNio}</span>` : ''}`)}
            ${fila('Pago', `${pago}${(Number(s.abono) || 0) > 0 ? ` — abona ${montoUSD(s.abono)}` : ''}`)}
            ${fila('Envío', envio)}
            ${fila('Cliente', esc(s.cliente_nombre))}
            ${fila('WhatsApp', waLink ? `<a href="${waLink}" target="_blank" style="color:#0b0f19;text-decoration:underline;">${esc(s.cliente_whatsapp)}</a>` : esc(s.cliente_whatsapp))}
            ${fila('Correo', s.cliente_correo ? esc(s.cliente_correo) : '')}
            ${fila('Ciudad', s.cliente_ciudad ? esc(s.cliente_ciudad) : '')}
            ${fila('Dirección', s.cliente_direccion ? esc(s.cliente_direccion) : '')}
            ${fila('Comprobante', s.comprobante_url ? `<a href="${esc(s.comprobante_url)}" target="_blank" style="color:#0b0f19;text-decoration:underline;">Ver comprobante</a>` : 'Aún sin subir')}
          </table>

          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:26px;"><tr><td align="center">
            <a href="${panelUrl}" target="_blank" style="display:inline-block;background-color:#171310;color:#F7F3EC;text-decoration:none;font-weight:800;font-size:15px;padding:15px 38px;border-radius:10px;">Abrir en el panel</a>
          </td></tr></table>
        </td></tr>
        <tr><td style="padding:26px 36px 32px;border-top:1px solid #eef0f2;text-align:center;">
          <p style="margin:0;font-size:11px;color:#b7bcc5;">© ${anio} Hausline · Aviso interno automático</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`
}

// Envía el aviso interno del encargo web nuevo. `to` puede traer varias direcciones
// separadas por coma. Lanza si el SMTP falla.
export async function enviarCorreoEncargoAdmin({ to, solicitud }) {
  const appUrl = (process.env.APP_URL ?? process.env.VITE_PUBLIC_APP_URL ?? 'https://hausline-tracking.vercel.app').replace(/\/$/, '')
  const panelUrl = `${appUrl}/solicitudes`

  const transporter = transporteSmtp()

  await transporter.sendMail({
    from: process.env.SMTP_FROM ?? `HAUSLINE <${process.env.SMTP_USER}>`,
    to,
    // Asunto estilo Shopify: "Order SOL-0545 · $67.00 · chrome hearts T SHIRT".
    // Así, en la notificación del teléfono se lee corto y directo.
    subject: `Order ${solicitud.codigo} · ${montoUSD(solicitud.total).replace('USD ', '$')} · ${solicitud.producto}`,
    html: plantillaEncargoAdmin({ s: solicitud, panelUrl }),
  })
}

// ── Aviso INTERNO agrupado: VARIOS encargos del MISMO cliente en un solo correo ──
// Cuando un cliente encarga varios productos desde la web (carrito), en vez de un correo por
// producto, se lista todo junto con la suma del total. Reusa el mismo estilo del aviso simple.
export function plantillaEncargoAdminGrupo({ solicitudes, panelUrl }) {
  const anio = new Date().getFullYear()
  const s0 = solicitudes[0] || {}
  const wa = String(s0.cliente_whatsapp || '').replace(/[^0-9]/g, '')
  const waLink = wa ? `https://wa.me/${wa}` : ''
  const totalUsd = solicitudes.reduce((sum, s) => sum + (Number(s.total) || 0), 0)
  const abonoUsd = solicitudes.reduce((sum, s) => sum + (Number(s.abono) || 0), 0)
  const rapido = solicitudes.some((s) => s.envio === 'rapido')
  // Cupón/promo aplicado: los totales ya vienen NETOS; mostramos el código y cuánto rebajó.
  const descUsd = solicitudes.reduce((sum, s) => sum + (Number(s.descuento) || 0), 0)
  const cupones = [...new Set(solicitudes.map((s) => s.cupon_codigo).filter(Boolean))]
  const cuponFila = descUsd > 0.009
    ? `<tr><td style="padding:10px 0 0;font-size:13px;color:#3f6212;font-weight:700;">🎟️ ${cupones.length ? `Cupón ${cupones.map(esc).join(', ')}` : 'Promoción'}</td><td style="padding:10px 0 0;text-align:right;font-size:13px;color:#3f6212;font-weight:700;">−${montoUSD(descUsd)}</td></tr>`
    : ''

  const filaProd = (s) => {
    const detalle = [s.marca && esc(s.marca), s.talla && `Talla ${esc(s.talla)}`, s.color && esc(s.color)].filter(Boolean).join(' · ')
    return `<tr>
      <td style="padding:10px 0;border-top:1px solid #eef0f2;vertical-align:top;width:62px;">${absolutizarImagen(s.imagen)
        ? `<img src="${esc(absolutizarImagen(s.imagen))}" width="52" height="52" alt="" style="display:block;width:52px;height:52px;border-radius:10px;object-fit:cover;border:1px solid #eef0f2;background-color:#f6f7f9;">`
        : `<div style="width:52px;height:52px;border-radius:10px;border:1px solid #eef0f2;background-color:#f6f7f9;"></div>`}</td>
      <td style="padding:10px 0;border-top:1px solid #eef0f2;vertical-align:top;">
        <p style="margin:0;font-size:14px;font-weight:700;color:#0b0f19;line-height:1.3;">${esc(s.producto)}${Number(s.cantidad) > 1 ? ` <span style="color:#6b7280;font-weight:600;">× ${Number(s.cantidad)}</span>` : ''}</p>
        ${s.producto_codigo ? `<span style="font-family:ui-monospace,Menlo,Consolas,monospace;font-size:11px;color:#6b7280;">${esc(s.producto_codigo)}</span>` : ''}
        ${detalle ? `<p style="margin:2px 0 0;font-size:12px;color:#6b7280;">${detalle}</p>` : ''}
      </td>
      <td style="padding:10px 0;border-top:1px solid #eef0f2;vertical-align:top;text-align:right;font-size:13px;font-weight:700;color:#0b0f19;white-space:nowrap;">${montoUSD(s.total)}</td>
    </tr>`
  }
  const fila = (label, valor) => valor ? `<tr><td style="padding:6px 0;font-size:13px;color:#6b7280;width:120px;">${label}</td><td style="padding:6px 0;font-size:14px;color:#0b0f19;font-weight:600;">${valor}</td></tr>` : ''

  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><title>Encargo de ${esc(s0.cliente_nombre || 'cliente')}</title></head>
<body style="margin:0;padding:0;background-color:#ececed;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;color:#ececed;">Nuevo encargo de ${esc(s0.cliente_nombre || 'cliente')}: ${solicitudes.length} productos. Vence en 24 h.</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#ececed;">
    <tr><td align="center" style="padding:32px 16px;">
      <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background-color:#ffffff;border-radius:14px;overflow:hidden;box-shadow:0 4px 24px rgba(17,24,39,.08);">
        <tr><td style="background-color:#050505;padding:30px 24px;text-align:center;">
          <div style="color:#ffffff;font-size:24px;font-weight:800;letter-spacing:5px;line-height:1;">HAUS<span style="color:#F7F3EC;">LINE</span></div>
          <div style="color:#F7F3EC;font-size:11px;font-weight:600;letter-spacing:3px;text-transform:uppercase;margin-top:8px;">Nuevo encargo web</div>
        </td></tr>
        <tr><td style="height:4px;background-color:#F7F3EC;font-size:0;line-height:0;">&nbsp;</td></tr>
        <tr><td style="padding:32px 36px 8px;">
          <p style="margin:0 0 4px;font-size:18px;font-weight:700;color:#0b0f19;">${esc(s0.cliente_nombre || 'Un cliente')} encargó ${solicitudes.length} ${solicitudes.length === 1 ? 'producto' : 'productos'}</p>
          <p style="margin:0 0 22px;font-size:14px;line-height:1.6;color:#b26a00;">⏳ Vence en 24 h si no lo confirmas.${rapido ? ' ⚡ Incluye envío rápido.' : ''}</p>

          <div style="font-size:11px;font-weight:700;letter-spacing:.5px;text-transform:uppercase;color:#8b93a7;margin:0 0 6px;">Productos (${solicitudes.length})</div>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 8px;">
            ${solicitudes.map(filaProd).join('')}
          </table>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:2px solid #0b0f19;margin-top:4px;">
            ${cuponFila}
            <tr><td style="padding:10px 0 0;font-size:14px;color:#0b0f19;font-weight:700;">Total del pedido</td><td style="padding:10px 0 0;text-align:right;font-size:16px;color:#0b0f19;font-weight:800;">${montoUSD(totalUsd)}</td></tr>
            ${abonoUsd > 0 ? `<tr><td style="padding:2px 0;font-size:12px;color:#6b7280;">Abono para confirmar</td><td style="padding:2px 0;text-align:right;font-size:13px;color:#6b7280;font-weight:700;">${montoUSD(abonoUsd)}</td></tr>` : ''}
          </table>

          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:18px;border-top:1px solid #eef0f2;padding-top:10px;">
            ${fila('Cliente', esc(s0.cliente_nombre))}
            ${fila('WhatsApp', waLink ? `<a href="${waLink}" target="_blank" style="color:#0b0f19;text-decoration:underline;">${esc(s0.cliente_whatsapp)}</a>` : esc(s0.cliente_whatsapp))}
            ${fila('Correo', s0.cliente_correo ? esc(s0.cliente_correo) : '')}
            ${fila('Ciudad', s0.cliente_ciudad ? esc(s0.cliente_ciudad) : '')}
            ${fila('Dirección', s0.cliente_direccion ? esc(s0.cliente_direccion) : '')}
          </table>

          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:26px;"><tr><td align="center">
            <a href="${panelUrl}" target="_blank" style="display:inline-block;background-color:#171310;color:#F7F3EC;text-decoration:none;font-weight:800;font-size:15px;padding:15px 38px;border-radius:10px;">Abrir en el panel</a>
          </td></tr></table>
        </td></tr>
        <tr><td style="padding:26px 36px 32px;border-top:1px solid #eef0f2;text-align:center;">
          <p style="margin:0;font-size:11px;color:#b7bcc5;">© ${anio} Hausline · Aviso interno automático</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`
}

// Envía UN aviso interno con todos los productos del carrito del cliente.
export async function enviarCorreoEncargoAdminGrupo({ to, solicitudes, pagoReportado = false }) {
  const appUrl = (process.env.APP_URL ?? process.env.VITE_PUBLIC_APP_URL ?? 'https://hausline-tracking.vercel.app').replace(/\/$/, '')
  const panelUrl = `${appUrl}/solicitudes`
  const totalUsd = solicitudes.reduce((sum, s) => sum + (Number(s.total) || 0), 0)
  const nombre = solicitudes[0]?.cliente_nombre || 'Cliente'
  const monto = montoUSD(totalUsd).replace('USD ', '$')
  // Con tarjeta (Pocket) hay que mandarle el link de pago a mano: va en el asunto.
  const tarjeta = solicitudes.some((s) => s.metodo_pago === 'tarjeta')
  // El correo al admin se manda cuando el cliente REPORTA el pago (subió comprobante o tocó
  // "ya pagué"), no al crear el encargo — así el buzón no se llena de encargos sin pagar.
  const subject = pagoReportado
    ? `💰 Pago reportado · ${nombre} · ${solicitudes.length} ${solicitudes.length === 1 ? 'producto' : 'productos'} · ${monto} — verifique`
    : `${tarjeta ? '💳 Pagar con tarjeta: enviar link Pocket · ' : ''}Nuevo encargo · ${nombre} · ${solicitudes.length} productos · ${monto}`
  const transporter = transporteSmtp()
  await transporter.sendMail({
    from: process.env.SMTP_FROM ?? `HAUSLINE <${process.env.SMTP_USER}>`,
    to,
    subject,
    html: plantillaEncargoAdminGrupo({ solicitudes, panelUrl }),
  })
}

// Correo automático de CARGO POR BODEGA. Lo dispara el cron diario cuando un pedido
// lleva más de los días de gracia "disponible para entrega" sin retirarse. Le avisa al
// cliente cuántos días lleva y cuánto se sumó a su factura final, para presionar el pago.
// Reusa la plantilla base con una nota a medida (sin factura ni fotos).
export async function enviarCorreoBodega({ correo, nombre, codigo, dias, diasCobrados, cargo, cordobas }) {
  const urlSeguimiento = urlPedidoCuenta(codigo)
  const cargoTxt = montoUSD(cargo) + (cordobas ? ` (≈ C$ ${Number(cordobas).toLocaleString('es-NI')})` : '')
  const nota = `Su pedido lleva <strong>${dias} días</strong> disponible para entrega. Pasados los 2 días de gracia, se cobran US$ 5 por cada día extra en bodega. Hasta hoy se han sumado <strong>${cargoTxt}</strong> (${diasCobrados} ${diasCobrados === 1 ? 'día' : 'días'}) a su factura final. Coordine su entrega y pago para que no siga subiendo.`

  const transporter = transporteSmtp()

  await transporter.sendMail({
    from: process.env.SMTP_FROM ?? `HAUSLINE <${process.env.SMTP_USER}>`,
    to: correo,
    subject: `Pedido ${codigo}: cargo por bodega (${cargoTxt})`,
    html: plantillaCorreo({ nombre, codigo, estadoLabel: 'Cargo por bodega', nota, urlSeguimiento, esNuevo: false, factura: null, fotos: [] }),
  })
}

// Recordatorio de ABANDONO DE CHECKOUT. Lo dispara el cron cuando un encargo lleva
// varias horas "pendiente" (sin confirmar el pago) y aún no vence. Reusa la plantilla
// base con CTA propio hacia la página de pago (/checkout/?c=CODE) del sitio.
export async function enviarCorreoAbandono({ correo, nombre, codigo, producto }) {
  const base = (process.env.CATALOGO_BASE_URL ?? 'https://hauslineshopni.es/').replace(/\/$/, '')
  const checkoutUrl = `${base}/checkout/?c=${encodeURIComponent(codigo)}`
  const nota = `Su pedido ${codigo}${producto ? ` de <strong>${esc(producto)}</strong>` : ''} quedó a un paso de confirmarse. Complete su pago y lo mandamos a pedir enseguida — recuerde que el encargo se cancela solo a las 24 horas de creado.`

  const transporter = transporteSmtp()

  await transporter.sendMail({
    from: process.env.SMTP_FROM ?? `HAUSLINE <${process.env.SMTP_USER}>`,
    to: correo,
    subject: `${codigo}: complete su pedido antes de que expire`,
    html: plantillaCorreo({
      nombre, codigo, estado: null, estadoLabel: 'Complete su pedido', nota,
      urlSeguimiento: checkoutUrl, esNuevo: false, factura: null, fotos: [],
      ctaTexto: 'Completar mi pedido', ctaUrl: checkoutUrl,
    }),
  })
}

// Aviso 3 horas ANTES de que venza un encargo web sin pago (tarea programada cada 15 min en
// notificar-estado.js). Lleva la hora exacta de vencimiento (hora de Nicaragua) y el botón
// a la página de pago.
export async function enviarCorreoEncargoPorVencer({ correo, nombre, codigo, productos, vence }) {
  const base = (process.env.CATALOGO_BASE_URL ?? 'https://hauslineshopni.es/').replace(/\/$/, '')
  const checkoutUrl = `${base}/checkout/?c=${encodeURIComponent(codigo)}`
  const hora = vence ? new Intl.DateTimeFormat('es-NI', { timeZone: 'America/Managua', hour: 'numeric', minute: '2-digit' }).format(new Date(vence)) : null
  const lista = (productos ?? []).slice(0, 3).map((p) => `<strong>${esc(p)}</strong>`).join(', ') + ((productos ?? []).length > 3 ? ' y más' : '')
  const nota = `Su encargo ${codigo}${lista ? ` (${lista})` : ''} vence${hora ? ` hoy a las <strong>${esc(hora)}</strong>` : ' en unas 3 horas'} (hora de Nicaragua). Si no recibimos su pago antes, se cancela solo y el producto queda libre. Complete su pago y envíe su comprobante para que lo mandemos a pedir.`
  await transporteSmtp().sendMail({
    from: process.env.SMTP_FROM ?? `HAUSLINE <${process.env.SMTP_USER}>`,
    to: correo,
    subject: `⏰ ${codigo}: su encargo vence en unas 3 horas`,
    html: plantillaCorreo({
      nombre, codigo, estado: null, estadoLabel: 'Su encargo está por vencer', nota,
      urlSeguimiento: checkoutUrl, esNuevo: false, factura: null, fotos: [],
      ctaTexto: 'Pagar y enviar comprobante', ctaUrl: checkoutUrl, pedirResena: false,
    }),
  })
}

// Correo automático de "ESPERAMOS TU PAGO". Se dispara al instante en que el cliente
// crea un encargo desde la web (mismo webhook que avisa al admin). Le confirma su código
// temporal SOL-####, le dice que estamos esperando el pago y le da un botón para pagar y
// enviar el comprobante (la página /checkout/?c=CODE, que ya trae cuentas y WhatsApp).
// Así, aunque haya escrito mal su teléfono, el cliente tiene su código y cómo continuar.
export async function enviarCorreoEsperandoPago({ correo, nombre, codigo, producto, tarjeta = false }) {
  const base = (process.env.CATALOGO_BASE_URL ?? 'https://hauslineshopni.es/').replace(/\/$/, '')
  const checkoutUrl = `${base}/checkout/?c=${encodeURIComponent(codigo)}`
  const nota = tarjeta
    ? `¡Recibimos su pedido <strong>${esc(codigo)}</strong>!${producto ? ` de <strong>${esc(producto)}</strong>` : ''} Eligió pagar con <strong>tarjeta de crédito o débito</strong> (Visa o Mastercard): en breve le enviamos por WhatsApp el <strong>link de pago seguro</strong>. Si no lo recibe, escríbanos con su código desde el botón de abajo. Tenemos su pedido en espera por <strong>24 horas</strong>.`
    : `¡Recibimos su pedido <strong>${esc(codigo)}</strong>!${producto ? ` de <strong>${esc(producto)}</strong>` : ''} Estamos <strong>esperando su pago</strong> para confirmarlo. Realice la transferencia y envíe su comprobante desde el botón de abajo. Guarde su código: es su referencia para cualquier consulta. Tenemos su pedido en espera por <strong>24 horas</strong>; si no recibimos el pago, se cancela solo.<br><br><span style="font-size:12px;color:#8b93a7;">Importante: los pedidos por encargo <strong>no admiten devoluciones de dinero ni cambios</strong>.</span>`

  const transporter = transporteSmtp()

  await transporter.sendMail({
    from: process.env.SMTP_FROM ?? `HAUSLINE <${process.env.SMTP_USER}>`,
    to: correo,
    subject: `${codigo}: recibimos su pedido — esperamos su pago`,
    html: plantillaCorreo({
      nombre, codigo, estado: null, estadoLabel: 'Esperando su pago', nota,
      urlSeguimiento: checkoutUrl, esNuevo: false, factura: null, fotos: [],
      ctaTexto: tarjeta ? 'Ver mi pedido' : 'Pagar y enviar comprobante', ctaUrl: checkoutUrl,
    }),
  })
}

// Versión AGRUPADA de "esperamos su pago": un carrito con varios productos → UN correo al
// cliente con todos sus códigos. El botón lleva al checkout con todos (separados por coma),
// igual que el flujo del carrito de la tienda.
export async function enviarCorreoEsperandoPagoGrupo({ correo, nombre, codigos, cantidad, tarjeta = false }) {
  const base = (process.env.CATALOGO_BASE_URL ?? 'https://hauslineshopni.es/').replace(/\/$/, '')
  const checkoutUrl = `${base}/checkout/?c=${encodeURIComponent(codigos.join(','))}`
  const nota = tarjeta
    ? `¡Recibimos su pedido de <strong>${cantidad} productos</strong>! Eligió pagar con <strong>tarjeta de crédito o débito</strong> (Visa o Mastercard): en breve le enviamos por WhatsApp el <strong>link de pago seguro</strong>. Si no lo recibe, escríbanos con su código desde el botón de abajo. Tenemos su pedido en espera por <strong>24 horas</strong>.`
    : `¡Recibimos su pedido de <strong>${cantidad} productos</strong>! Estamos <strong>esperando su pago</strong> para confirmarlo. Realice la transferencia y envíe su comprobante desde el botón de abajo. Tenemos su pedido en espera por <strong>24 horas</strong>; si no recibimos el pago, se cancela solo.<br><br><span style="font-size:12px;color:#8b93a7;">Importante: los pedidos por encargo <strong>no admiten devoluciones de dinero ni cambios</strong>.</span>`
  const transporter = transporteSmtp()
  await transporter.sendMail({
    from: process.env.SMTP_FROM ?? `HAUSLINE <${process.env.SMTP_USER}>`,
    to: correo,
    subject: `Recibimos su pedido de ${cantidad} productos — esperamos su pago`,
    html: plantillaCorreo({
      nombre, codigo: codigos[0], estado: null, estadoLabel: 'Esperando su pago', nota,
      urlSeguimiento: checkoutUrl, esNuevo: false, factura: null, fotos: [],
      ctaTexto: tarjeta ? 'Ver mi pedido' : 'Pagar y enviar comprobante', ctaUrl: checkoutUrl,
    }),
  })
}

// Aviso automático de RETRASO: se manda solo (desde el cron) cuando un pedido lleva más
// de 27 días en tránsito internacional. Mensaje suave de disculpa; muestra el timeline en
// la etapa de tránsito y un botón al seguimiento. Sin factura ni reseña. Lanza si SMTP falla.
export async function enviarCorreoRetraso({ correo, nombre, codigo, estado }) {
  const urlSeguimiento = urlPedidoCuenta(codigo)
  const nota = `Queremos contarle que su pedido <strong>${esc(codigo)}</strong> está tardando un poco más de lo habitual en su tránsito internacional. Los envíos internacionales a veces tienen demoras en aduana o transporte que no dependen de nosotros; ya le estamos dando seguimiento para que llegue lo antes posible. Gracias por su paciencia y por confiar en nosotros — cualquier duda, escríbanos.`

  const transporter = transporteSmtp()

  await transporter.sendMail({
    from: process.env.SMTP_FROM ?? `HAUSLINE <${process.env.SMTP_USER}>`,
    to: correo,
    subject: `Pedido ${codigo}: su envío está tardando un poco más`,
    html: plantillaCorreo({
      nombre, codigo, estado: estado ?? null, estadoLabel: 'Aviso de retraso', nota,
      urlSeguimiento, esNuevo: false, factura: null, fotos: [],
    }),
  })
}

// Frase (al cliente) que explica el motivo de la cancelación. Espejo de MOTIVO_CANCELACION_RAZON
// en src/constants/orders.ts (los api son JS independientes, no importan el TS de la app).
const MOTIVO_CANCELACION_RAZON = {
  sin_explicacion: '',
  proveedor_no_envio: '',
  otro_devolucion: '',
  demora: 'no podremos entregarlo en el tiempo que le prometimos',
  no_disponible: 'el producto que eligió ya no está disponible con el proveedor',
  sin_venta: 'el producto que eligió ya no lo tenemos a la venta',
  no_entregado: 'su paquete no pudo entregarse',
  cliente_cancelo: 'nos pidió cancelarlo',
  otro: 'no pudimos completarlo',
}
const POLITICA_DEVOLUCION = 'El reembolso se procesa en un plazo de 1 a 3 días hábiles y se devuelve a la misma cuenta desde la que realizó el pago.'

// Correo de CANCELACIÓN al cliente. Lo dispara el panel al confirmar la cancelación (no el
// webhook, para que lleve el motivo real y el monto de la devolución). Explica el motivo y,
// si hubo pago que se devuelve (monto > 0), agrega la devolución y la política de 1 a 3 días.
// `enlaceDatos`: HAUSLINE necesita la cuenta del cliente para devolverle el dinero → el correo
// se la pide y el botón lleva al formulario (hauslineshopni.es/reembolso/?t=…).
export async function enviarCorreoCancelacion({ correo, nombre, codigo, motivo, monto, enlaceDatos }) {
  const razon = motivo in MOTIVO_CANCELACION_RAZON ? MOTIVO_CANCELACION_RAZON[motivo] : MOTIVO_CANCELACION_RAZON.otro
  const hayReembolso = (Number(monto) || 0) > 0
  const urlSeguimiento = urlPedidoCuenta(codigo)
  // Sin explicación (razón vacía): solo que no se pudo completar, con disculpas.
  let nota = razon
    ? `Lamentamos informarle que su pedido <strong>${esc(codigo)}</strong> fue cancelado porque ${razon}.`
    : `Lamentamos informarle que no podremos completar su pedido <strong>${esc(codigo)}</strong>, por lo que fue cancelado. Le pedimos disculpas por el inconveniente.`
  if (enlaceDatos) nota += ` Vamos a devolverle <strong>${montoUSD(monto)}</strong>. Para hacerlo necesitamos los datos de su cuenta bancaria: toque el botón <strong>Enviar datos para la devolución</strong> y complete el banco, el número de cuenta y el nombre del titular. Apenas los recibamos hacemos la transferencia; se procesa en 1 a 3 días hábiles.`
  else if (hayReembolso) nota += ` Ya iniciamos la <strong>devolución de ${montoUSD(monto)}</strong> que había pagado. ${POLITICA_DEVOLUCION}`
  nota += ' Cualquier duda quedamos a la orden y gracias por su comprensión.'

  const transporter = transporteSmtp()

  const bccArchivo = process.env.ARCHIVO_BCC ?? 'alerta@hauslineshopni.es'
  await transporter.sendMail({
    from: process.env.SMTP_FROM ?? `HAUSLINE <${process.env.SMTP_USER}>`,
    to: correo,
    ...(bccArchivo ? { bcc: bccArchivo } : {}),
    subject: `Pedido ${codigo}: su pedido fue cancelado`,
    html: plantillaCorreo({
      nombre, codigo, estado: 'cancelado', estadoLabel: ESTADO_LABEL.cancelado, nota,
      urlSeguimiento, esNuevo: false, factura: null, fotos: [],
      ...(enlaceDatos ? { ctaTexto: 'Enviar datos para la devolución', ctaUrl: enlaceDatos } : {}),
    }),
  })
}

// Envía el correo del pedido (creación o cambio de estado). Lanza si el SMTP falla.
// `factura` es opcional: cuando llega, el correo incluye la tabla de la compra
// (al crear el pedido) o del pago (al entregarlo).
// `original`: { tienda } si es un producto original comprado en una tienda en línea (sin control de
// calidad), null si es un pedido normal.
export async function enviarCorreoPedido({ correo, nombre, codigo, estado, esNuevo, factura, fotos, pedirResena, entrega, original = null }) {
  const comprando = comprandoOriginal(estado, original)
  const estadoLabel = comprando ? COMPRA_ORIGINAL : ESTADO_LABEL[estado]
  let nota = ESTADO_NOTA[estado] ?? 'Su pedido fue actualizado.'
  if (original) {
    const tienda = original.tienda ? esc(original.tienda) : 'la tienda oficial'
    if (estado === 'pedido_confirmado') nota = `Gracias por su compra. Confirmamos su pedido de un producto <strong>original</strong>: lo compramos para usted en ${tienda} y le avisaremos en cada etapa. Las fechas son aproximadas, no exactas: muchas veces las paqueterías retrasan los envíos.`
    else if (comprando) nota = `Estamos comprando su producto <strong>original</strong> en ${tienda}. Le avisaremos cuando vaya en camino.`
  }
  // Disponible con saldo: se le dice cuánto falta y cómo pagarlo (la factura va abajo con el detalle).
  if (estado === 'disponible_entrega' && factura?.variante === 'saldo') nota = `Su pedido ya está disponible para entrega. Tiene un saldo pendiente de US${Number(factura.saldo).toFixed(2)}: puede pagarlo por transferencia y enviarnos el comprobante por WhatsApp, o al recibirlo. Escríbanos para coordinar el envío o retiro.`
  else if (estado === 'disponible_entrega' && factura?.variante === 'pago') nota = 'Su pedido ya está disponible para entrega y está completamente pagado. Escríbanos para coordinar el envío o retiro.'
  // Disponible: dirección + envío + total con envío; el botón lleva a confirmar la dirección.
  if (entrega?.html) nota += entrega.html
  const urlSeguimiento = urlPedidoCuenta(codigo)

  const transporter = transporteSmtp()

  // Cuando hay factura (creación o entrega), se adjunta también en PDF. Si el PDF
  // falla por lo que sea, el correo se envía igual con la tabla en el cuerpo.
  const attachments = []
  if (factura && Array.isArray(factura.items) && factura.items.length) {
    try {
      const pdf = await facturaPdfBuffer({ codigo, nombre, fecha: factura.fecha, factura })
      const tipo = factura.variante === 'pago' ? 'comprobante' : 'factura'
      attachments.push({ filename: `Hausline-${codigo}-${tipo}.pdf`, content: pdf, contentType: 'application/pdf' })
    } catch {
      // Sin PDF adjunto: el cuerpo del correo ya lleva el detalle.
    }
  }

  // Fotos de control de calidad: van inline (cid) para que se vean dentro del correo
  // sin depender de enlaces que caducan. Cada foto ya trae la marca de agua grabada.
  if (Array.isArray(fotos) && fotos.length) {
    for (const f of fotos) {
      attachments.push({ filename: f.filename, content: f.content, contentType: f.contentType || 'image/webp', cid: f.cid })
    }
  }

  // Copia oculta (BCC) al buzón de archivo del negocio. Estos correos de estado SALEN del
  // sistema (quedan en "Enviados"), y los filtros de Gmail solo corren sobre el correo que
  // ENTRA. El BCC hace que cada correo de estado llegue también como entrante a esa cuenta,
  // donde los filtros por asunto ("Orden confirmada", "Control de calidad", "Entregado"…)
  // lo etiquetan y archivan solos. El cliente no ve esta copia. Configurable con ARCHIVO_BCC
  // (vacío = desactivado).
  const bccArchivo = process.env.ARCHIVO_BCC ?? 'alerta@hauslineshopni.es'

  await transporter.sendMail({
    from: process.env.SMTP_FROM ?? `HAUSLINE <${process.env.SMTP_USER}>`,
    to: correo,
    ...(bccArchivo ? { bcc: bccArchivo } : {}),
    subject: esNuevo ? `Pedido ${codigo}: Orden confirmada` : `Pedido ${codigo}: ${estadoLabel}`,
    html: plantillaCorreo({ nombre, codigo, estado, estadoLabel, nota, urlSeguimiento, esNuevo, factura, fotos, pedirResena, ctaTexto: entrega?.ctaTexto, ctaUrl: entrega?.ctaUrl, original: Boolean(original) }),
    attachments,
  })
}

// ── Correo POR PRODUCTO: actualización de UN producto dentro de un pedido de varios ──
// Cuando un producto del pedido cambia de etapa (recibido / enviado / entregado), el cliente
// recibe un correo sobre ESE producto. El de "recibido" lleva su foto de control de calidad.
const ITEM_ESTADO_LABEL = { control_calidad: 'Control de calidad de su producto', recibido: 'Producto recibido y revisado', enviado: 'Producto en camino', entregado: 'Producto entregado' }
const ITEM_ESTADO_NOTA = {
  control_calidad: (p) => `Su producto <strong>${esc(p)}</strong> está pasando por <strong>control de calidad</strong> antes de despacharlo. Mire las fotos reales de la revisión abajo.`,
  recibido: (p) => `¡Buenas noticias! Su producto <strong>${esc(p)}</strong> ya llegó a HAUSLINE y pasó el <strong>control de calidad</strong>. Mire las fotos de revisión abajo. Le avisaremos cuando esté disponible para entrega.`,
  enviado: (p) => `Su producto <strong>${esc(p)}</strong> ya va en camino. Le avisamos apenas esté disponible para que lo reciba.`,
  entregado: (p) => `Su producto <strong>${esc(p)}</strong> fue entregado. ¡Gracias por comprar en Hausline!`,
}
export async function enviarCorreoItemEstado({ correo, nombre, codigo, producto, estadoItem, fotos }) {
  const label = ITEM_ESTADO_LABEL[estadoItem]
  if (!label) return false
  const nota = (ITEM_ESTADO_NOTA[estadoItem] || (() => `Su producto <strong>${esc(producto)}</strong> fue actualizado.`))(producto)
  const urlSeguimiento = urlPedidoCuenta(codigo)
  const transporter = transporteSmtp()
  const attachments = []
  if (Array.isArray(fotos) && fotos.length) {
    for (const f of fotos) attachments.push({ filename: f.filename, content: f.content, contentType: f.contentType || 'image/webp', cid: f.cid })
  }
  // Copia oculta al buzón de archivo (igual que los correos de etapa): así este correo
  // por-producto también entra a esa cuenta y los filtros de Gmail lo etiquetan por asunto.
  const bccArchivo = process.env.ARCHIVO_BCC ?? 'alerta@hauslineshopni.es'
  await transporter.sendMail({
    from: process.env.SMTP_FROM ?? `HAUSLINE <${process.env.SMTP_USER}>`,
    to: correo,
    ...(bccArchivo ? { bcc: bccArchivo } : {}),
    subject: `Pedido ${codigo}: ${label} — ${producto}`,
    html: plantillaCorreo({ nombre, codigo, estado: null, estadoLabel: label, nota, urlSeguimiento, esNuevo: false, factura: null, fotos: fotos || [] }),
    attachments,
  })
  return true
}

// Bienvenida a "Mi cuenta" (se dispara cuando el cliente verifica su correo). Sin datos
// sensibles: solo un saludo y el acceso a su cuenta en la tienda.
export async function enviarCorreoBienvenida({ correo, nombre }) {
  const base = (process.env.CATALOGO_BASE_URL ?? 'https://hauslineshopni.es/').replace(/\/$/, '')
  const url = `${base}/cuenta/`
  const primer = String(nombre || '').trim().split(/\s+/)[0]
  const html = `<!doctype html><html lang="es"><body style="margin:0;background:#f4f3f0;font-family:Helvetica,Arial,sans-serif;color:#1a1a1a;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f3f0;padding:32px 12px;"><tr><td align="center">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:14px;padding:40px 32px;">
      <tr><td style="text-align:center;font-weight:800;letter-spacing:6px;font-size:20px;">HAUSLINE</td></tr>
      <tr><td style="padding-top:32px;font-family:Georgia,'Times New Roman',serif;font-size:28px;line-height:1.2;">${primer ? `Bienvenido, ${esc(primer)}.` : 'Bienvenido.'}</td></tr>
      <tr><td style="padding-top:14px;font-size:15px;line-height:1.6;color:#4a4a4a;">Su cuenta de HAUSLINE ya está activa. Desde <b>Mi cuenta</b> va a ver sus pedidos, su estado y su historial en tiempo real, y le avisaremos por correo cada vez que avancen.</td></tr>
      <tr><td style="padding-top:28px;"><a href="${url}" target="_blank" style="display:block;background:#050505;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;letter-spacing:2px;text-transform:uppercase;text-align:center;padding:17px 20px;border-radius:6px;">Ir a mi cuenta</a></td></tr>
      <tr><td style="padding-top:24px;font-size:12px;line-height:1.6;color:#8b8b8b;">¿Compró antes con este mismo correo? Sus pedidos aparecen solos en su cuenta.</td></tr>
    </table>
  </td></tr></table></body></html>`
  const transporter = transporteSmtp()
  await transporter.sendMail({
    from: process.env.SMTP_FROM ?? `HAUSLINE <${process.env.SMTP_USER}>`,
    to: correo,
    subject: 'Bienvenido a HAUSLINE',
    html,
  })
}

// ─────────────── Transporte SMTP (todos los correos del sistema salen por acá) ───────────────
// Gmail marca como LEÍDO todo lo que sale de la propia cuenta, incluida la copia de archivo
// (BCC a alerta@) y los avisos al admin. Entonces las etiquetas de Gmail ("Esperamos su pago",
// "Orden confirmada"…) no mostraban el contador de no leídos. Tras enviar, si la cuenta que envía
// está entre los destinatarios, se entra por IMAP (misma contraseña de aplicación) y esa copia se
// marca como NO leída; los filtros de Gmail le siguen poniendo la etiqueta. Best-effort: si falla,
// el correo ya salió igual. Se apaga con ARCHIVO_NO_LEIDO=0.
export function transporteSmtp() {
  const t = nodemailer.createTransport({
    host: process.env.SMTP_HOST ?? 'smtp.gmail.com', port: Number(process.env.SMTP_PORT ?? 465), secure: true,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  })
  const enviar = t.sendMail.bind(t)
  t.sendMail = async (opciones) => {
    // Correos que no funcionan (rebotaron o el dominio no existe): no se les manda nada.
    const { quedan, quitados } = await filtrarDestinatarios(opciones.to).catch(() => ({ quedan: [].concat(opciones.to ?? []), quitados: [] }))
    if (quitados.length) console.log(`correo-no-funciona: no se envía a ${quitados.map((q) => q.correo).join(', ')} · ${opciones.subject ?? ''}`)
    if (!quedan.length) return { messageId: null, accepted: [], rejected: quitados.map((q) => q.correo), omitido: 'correo-no-funciona' }
    if (quitados.length) opciones = { ...opciones, to: quedan.length === 1 ? quedan[0] : quedan }
    const info = await enviar(opciones)
    await marcarCopiaNoLeida(opciones, info)
    return info
  }
  return t
}

async function marcarCopiaNoLeida(opciones, info) {
  const cuenta = String(process.env.SMTP_USER ?? '').trim().toLowerCase()
  if (!cuenta || !process.env.SMTP_PASS || process.env.ARCHIVO_NO_LEIDO === '0' || !info?.messageId) return
  const destinos = [opciones.to, opciones.cc, opciones.bcc].flat().filter(Boolean).map((d) => (typeof d === 'string' ? d : d.address ?? '')).join(',').toLowerCase()
  if (!destinos.includes(cuenta)) { console.log('archivo-no-leido: omitido (la cuenta que envía no recibe copia)'); return }
  let limite
  try {
    await Promise.race([
      marcarNoLeidoImap(info.messageId.replace(/^<|>$/g, '')).then((ok) => console.log(`archivo-no-leido: ${ok ? 'copia marcada NO leída' : 'no se encontró la copia en Gmail'} · ${opciones.subject ?? ''}`)),
      new Promise((_, rechazar) => { limite = setTimeout(() => rechazar(new Error('IMAP tardó demasiado')), 9000) }),
    ])
  } catch (err) {
    console.warn('No se pudo marcar la copia como no leída:', err instanceof Error ? err.message : err)
  } finally { clearTimeout(limite) }
}

async function marcarNoLeidoImap(messageId) {
  const { ImapFlow } = await import('imapflow')
  const client = new ImapFlow({
    host: process.env.IMAP_HOST ?? 'imap.gmail.com', port: 993, secure: true, logger: false,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  })
  await client.connect()
  try {
    // "Todos" / "All Mail" (el nombre cambia con el idioma de Gmail; se busca por su marca \All).
    const buzones = await client.list()
    const todos = buzones.find((b) => b.specialUse === '\\All')?.path ?? '[Gmail]/All Mail'
    const lock = await client.getMailboxLock(todos)
    try {
      // La copia puede tardar un instante en aparecer: hasta 4 intentos.
      for (let intento = 0; intento < 4; intento++) {
        const uids = await client.search({ gmraw: `rfc822msgid:${messageId}` }, { uid: true })
        if (uids && uids.length) { await client.messageFlagsRemove(uids, ['\\Seen'], { uid: true }); return true }
        await new Promise((r) => setTimeout(r, 1200))
        await client.noop()
      }
      return false
    } finally { lock.release() }
  } finally { await client.logout().catch(() => undefined) }
}

// Al ADMIN: un cliente pidió cancelar su pedido. Hay que revisarla en el panel (Reembolsos).
export async function enviarCorreoReembolsoAdmin({ to, s }) {
  const deAdmin = s.origen === 'admin'
  const appUrl = (process.env.APP_URL ?? process.env.VITE_PUBLIC_APP_URL ?? 'https://hausline-tracking.vercel.app').replace(/\/$/, '')
  const fila = (k, v) => v ? `<tr><td style="padding:6px 0;font-size:13px;color:#6b7280;width:150px;vertical-align:top">${k}</td><td style="padding:6px 0;font-size:14px;color:#0b0f19;font-weight:600">${v}</td></tr>` : ''
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;background:#ececed;font-family:Arial,Helvetica,sans-serif">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#ececed"><tr><td align="center" style="padding:28px 14px">
    <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#fff;border-radius:14px;overflow:hidden">
      <tr><td style="background:#050505;padding:22px 24px;color:#fff;font-size:18px;font-weight:700;letter-spacing:3px;text-align:center">HAUSLINE</td></tr>
      <tr><td style="padding:26px 24px">
        <p style="margin:0 0 6px;font-size:12px;letter-spacing:1.5px;text-transform:uppercase;color:#b45309;font-weight:700">${deAdmin ? 'Datos para la devolución · transferir' : 'Solicitud de cancelación · revisar'}</p>
        <h1 style="margin:0 0 14px;font-size:20px;color:#0b0f19">${deAdmin ? `${esc(s.nombre_cliente || 'El cliente')} envió su cuenta para la devolución del pedido ${esc(s.codigo)}` : `${esc(s.nombre_cliente || 'Un cliente')} pidió cancelar el pedido ${esc(s.codigo)}`}</h1>
        <p style="margin:0 0 16px;font-size:14px;color:#374151;line-height:1.5">${deAdmin ? 'El pedido ya está cancelado. Hacé la transferencia y marcala como reembolsada en Reembolsos (así sale de la caja).' : 'No se canceló nada todavía: el reembolso solo se hace si confirma que el motivo es real.'}</p>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
          ${fila('Etapa del pedido', esc(s.estado_pedido))}
          ${fila('Motivo', esc(s.motivo_label))}
          ${fila('Explicación', esc(s.detalle))}
          ${fila('Pagado', montoUSD(s.monto_pagado))}
          ${fila('Cuenta', `${esc(s.banco)}${s.moneda ? ` (${esc(s.moneda)})` : ''} · ${esc(s.numero_cuenta)}`)}
          ${fila('Titular', esc(s.titular))}
          ${fila('WhatsApp', esc(s.whatsapp_cliente))}
        </table>
        <a href="${appUrl}/reembolsos" style="display:block;margin-top:22px;background:#050505;color:#fff;text-decoration:none;font-weight:700;font-size:14px;letter-spacing:2px;text-transform:uppercase;text-align:center;padding:15px;border-radius:6px">Revisar solicitud</a>
      </td></tr>
    </table>
  </td></tr></table>
</body></html>`
  await transporteSmtp().sendMail({
    from: process.env.SMTP_FROM ?? `HAUSLINE <${process.env.SMTP_USER}>`,
    to,
    subject: deAdmin ? `💸 Devolución · ${s.codigo} · ${s.nombre_cliente || 'cliente'} envió su cuenta` : `⚠️ Solicitud de cancelación · ${s.codigo} · ${s.nombre_cliente || 'cliente'} — revisar`,
    html,
  })
}

// Al CLIENTE: su solicitud NO se aprobó. Puede seguir con el pedido o cancelarlo sin reembolso.
export async function enviarCorreoReembolsoRechazado({ correo, nombre, codigo, estado, respuesta, montoPagado }) {
  const url = `https://hauslineshopni.es/cuenta/pedido/?id=${encodeURIComponent(codigo)}`
  let nota = `Revisamos su solicitud de cancelación del pedido <strong>${esc(codigo)}</strong> y <strong>no pudimos aprobar el reembolso</strong>.`
  if (respuesta) nota += ` ${esc(respuesta)}`
  nota += ` Ahora puede elegir: <strong>seguir con su pedido</strong> (sigue su curso normal) o <strong>cancelarlo sin reembolso</strong>${Number(montoPagado) > 0 ? `, perdiendo lo pagado (${montoUSD(montoPagado)})` : ''}. Elija desde Mi cuenta <strong>en las próximas 48 horas</strong>; si no elige, su pedido sigue su curso.`
  await transporteSmtp().sendMail({
    from: process.env.SMTP_FROM ?? `HAUSLINE <${process.env.SMTP_USER}>`,
    to: correo,
    subject: `Pedido ${codigo}: su solicitud de cancelación no fue aprobada`,
    html: plantillaCorreo({
      nombre, codigo, estado, estadoLabel: ESTADO_LABEL[estado] || 'Su pedido', nota,
      urlSeguimiento: url, esNuevo: false, factura: null, fotos: [], ctaTexto: 'Elegir qué hacer', ctaUrl: url, pedirResena: false,
    }),
  })
}

// Al CLIENTE: recibimos su solicitud de cancelación; queda EN REVISIÓN (nada se canceló aún).
export async function enviarCorreoReembolsoRecibido({ correo, nombre, codigo, estado, s }) {
  const url = `https://hauslineshopni.es/cuenta/pedido/?id=${encodeURIComponent(codigo)}`
  const nota = `Recibimos su <strong>solicitud de cancelación y reembolso</strong> del pedido <strong>${esc(codigo)}</strong>. Está <strong>en revisión</strong>: la vamos a revisar y le avisamos por correo si se aprueba o no.`
    + `<br><br><strong>Motivo:</strong> ${esc(s.motivo_label)}<br><strong>Reembolso a:</strong> ${esc(s.banco)} · ****${esc(String(s.numero_cuenta || '').slice(-4))} (${esc(s.titular)})`
    + `<br><br>El reembolso solo se aprueba si el motivo es real y se puede verificar. Mientras tanto, su pedido sigue su curso normal.`
  await transporteSmtp().sendMail({
    from: process.env.SMTP_FROM ?? `HAUSLINE <${process.env.SMTP_USER}>`,
    to: correo,
    subject: `Pedido ${codigo}: recibimos su solicitud de reembolso (en revisión)`,
    html: plantillaCorreo({
      nombre, codigo, estado, estadoLabel: 'Solicitud en revisión', nota,
      urlSeguimiento: url, esNuevo: false, factura: null, fotos: [], ctaTexto: 'Ver mi solicitud', ctaUrl: url, pedirResena: false,
    }),
  })
}

// Al CLIENTE: su solicitud se APROBÓ → pedido cancelado y reembolso a la cuenta que indicó.
export async function enviarCorreoReembolsoAprobado({ correo, nombre, codigo, monto, banco, numeroCuenta, titular, respuesta, origen }) {
  const url = `https://hauslineshopni.es/cuenta/pedido/?id=${encodeURIComponent(codigo)}`
  // origen 'admin': HAUSLINE canceló el pedido y ya le hizo la devolución con los datos que mandó.
  let nota = origen === 'admin' ? `Recibimos los datos de su cuenta: ya hicimos la devolución del pedido <strong>${esc(codigo)}</strong>.` : `Revisamos su solicitud y la <strong>aprobamos</strong>: su pedido <strong>${esc(codigo)}</strong> quedó cancelado.`
  if (Number(monto) > 0) nota += ` Le reembolsamos <strong>${montoUSD(monto)}</strong> a su cuenta ${esc(banco)} · ****${esc(String(numeroCuenta || '').slice(-4))} a nombre de ${esc(titular)}. El reembolso se procesa en un plazo de 1 a 3 días hábiles.`
  if (respuesta) nota += ` ${esc(respuesta)}`
  nota += ' Gracias por su comprensión.'
  await transporteSmtp().sendMail({
    from: process.env.SMTP_FROM ?? `HAUSLINE <${process.env.SMTP_USER}>`,
    to: correo,
    subject: origen === 'admin' ? `Pedido ${codigo}: le hicimos la devolución` : `Pedido ${codigo}: su solicitud de reembolso fue aprobada`,
    html: plantillaCorreo({
      nombre, codigo, estado: 'cancelado', estadoLabel: 'Reembolso aprobado', nota,
      urlSeguimiento: url, esNuevo: false, factura: null, fotos: [], ctaTexto: 'Ver mi pedido', ctaUrl: url, pedirResena: false,
    }),
  })
}

// Al ADMIN: tras el rechazo, el cliente eligió CANCELAR SIN REEMBOLSO. Falta que cancele el pedido.
export async function enviarCorreoReembolsoDecisionAdmin({ to, s }) {
  const appUrl = (process.env.APP_URL ?? process.env.VITE_PUBLIC_APP_URL ?? 'https://hausline-tracking.vercel.app').replace(/\/$/, '')
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;background:#ececed;font-family:Arial,Helvetica,sans-serif">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#ececed"><tr><td align="center" style="padding:28px 14px">
    <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#fff;border-radius:14px;overflow:hidden">
      <tr><td style="background:#050505;padding:22px 24px;color:#fff;font-size:18px;font-weight:700;letter-spacing:3px;text-align:center">HAUSLINE</td></tr>
      <tr><td style="padding:26px 24px">
        <p style="margin:0 0 6px;font-size:12px;letter-spacing:1.5px;text-transform:uppercase;color:#b91c1c;font-weight:700">Cancelar pedido · sin reembolso</p>
        <h1 style="margin:0 0 14px;font-size:20px;color:#0b0f19">${esc(s.nombre_cliente || 'El cliente')} eligió cancelar el pedido ${esc(s.codigo)} sin reembolso</h1>
        <p style="margin:0 0 8px;font-size:14px;color:#374151;line-height:1.5">Rechazaste su solicitud y el cliente decidió cancelar igual, perdiendo lo pagado (${montoUSD(s.monto_pagado)}). Entre a Reembolsos y toque <strong>Cancelar pedido sin reembolso</strong> para cerrar el pedido.</p>
        <p style="margin:0;font-size:13px;color:#6b7280">Motivo que había dado: ${esc(s.motivo_label)}</p>
        <a href="${appUrl}/reembolsos" style="display:block;margin-top:22px;background:#050505;color:#fff;text-decoration:none;font-weight:700;font-size:14px;letter-spacing:2px;text-transform:uppercase;text-align:center;padding:15px;border-radius:6px">Ir a Reembolsos</a>
      </td></tr>
    </table>
  </td></tr></table>
</body></html>`
  await transporteSmtp().sendMail({
    from: process.env.SMTP_FROM ?? `HAUSLINE <${process.env.SMTP_USER}>`,
    to,
    subject: `🛑 Cancelar sin reembolso · ${s.codigo} · ${s.nombre_cliente || 'cliente'} — el cliente decidió`,
    html,
  })
}

// Al ADMIN (cron diario): errores que vieron los clientes en las últimas 24 h (tabla
// eventos_cliente). Solo se manda si hubo alguno: así se entera aunque nadie lo reporte.
export async function enviarCorreoSaludClientesAdmin({ to, grupos, total, clientes }) {
  const appUrl = (process.env.APP_URL ?? process.env.VITE_PUBLIC_APP_URL ?? 'https://hausline-tracking.vercel.app').replace(/\/$/, '')
  const filas = grupos.slice(0, 8).map((g) => `<tr>
    <td style="padding:10px 0;border-bottom:1px solid #eee;vertical-align:top;width:44px"><span style="display:inline-block;min-width:28px;padding:3px 6px;border-radius:6px;background:#fee2e2;color:#b91c1c;font-weight:700;font-size:13px;text-align:center">${g.veces}</span></td>
    <td style="padding:10px 0;border-bottom:1px solid #eee"><div style="font-size:14px;color:#0b0f19;font-weight:600">${esc(g.titulo)}</div>${g.mensaje ? `<div style="font-size:12px;color:#6b7280;margin-top:2px;word-break:break-word">${esc(g.mensaje)}</div>` : ''}<div style="font-size:11px;color:#9ca3af;margin-top:3px">${esc(g.origen)} · ${g.clientes === 1 ? '1 cliente' : `${g.clientes} clientes`}</div></td>
  </tr>`).join('')
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;background:#ececed;font-family:Arial,Helvetica,sans-serif">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#ececed"><tr><td align="center" style="padding:28px 14px">
    <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#fff;border-radius:14px;overflow:hidden">
      <tr><td style="background:#050505;padding:22px 24px;color:#fff;font-size:18px;font-weight:700;letter-spacing:3px;text-align:center">HAUSLINE</td></tr>
      <tr><td style="padding:26px 24px">
        <p style="margin:0 0 6px;font-size:12px;letter-spacing:1.5px;text-transform:uppercase;color:#b91c1c;font-weight:700">Salud de clientes · últimas 24 h</p>
        <h1 style="margin:0 0 10px;font-size:20px;color:#0b0f19">${clientes === 1 ? '1 cliente tuvo' : `${clientes} clientes tuvieron`} problemas en la tienda</h1>
        <p style="margin:0 0 14px;font-size:14px;color:#374151;line-height:1.5">${total} ${total === 1 ? 'error' : 'errores'} que los clientes vieron en pantalla (Mi cuenta, checkout o seguimiento). Puede que nadie se lo haya dicho.</p>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${filas}</table>
        <a href="${appUrl}/salud-clientes" style="display:block;margin-top:22px;background:#050505;color:#fff;text-decoration:none;font-weight:700;font-size:14px;letter-spacing:2px;text-transform:uppercase;text-align:center;padding:15px;border-radius:6px">Ver detalles</a>
      </td></tr>
    </table>
  </td></tr></table>
</body></html>`
  await transporteSmtp().sendMail({
    from: process.env.SMTP_FROM ?? `HAUSLINE <${process.env.SMTP_USER}>`,
    to,
    subject: `⚠️ ${clientes === 1 ? '1 cliente tuvo' : `${clientes} clientes tuvieron`} problemas en la tienda (últimas 24 h)`,
    html,
  })
}

// ── Venta de ENTREGA INMEDIATA (Compras libres → Vender ahora) ──────────────────────────
// No hay pedido con seguimiento: el cliente se lleva el producto en el momento. Le llega su
// comprobante (o factura, si quedó saldo) con el detalle en el cuerpo y el PDF adjunto.
export async function enviarCorreoVentaInmediata({ correo, nombre, codigo, factura }) {
  const esPago = factura?.variante === 'pago'
  const saldo = Number(factura?.saldo) || 0
  const nota = esPago
    ? '¡Gracias por su compra en HAUSLINE! Le enviamos el comprobante de su compra de <strong>entrega inmediata</strong>. Lo tiene abajo y también adjunto en PDF.'
    : `¡Gracias por su compra en HAUSLINE! Le enviamos la factura de su compra de <strong>entrega inmediata</strong>. Queda un saldo pendiente de <strong>US$${saldo.toFixed(2)}</strong>. Lo tiene abajo y también adjunto en PDF.`
  const attachments = []
  try {
    const pdf = await facturaPdfBuffer({ codigo, nombre, fecha: factura.fecha, factura })
    attachments.push({ filename: `Hausline-${codigo}-${esPago ? 'comprobante' : 'factura'}.pdf`, content: pdf, contentType: 'application/pdf' })
  } catch {
    // Sin PDF adjunto: el cuerpo del correo ya lleva el detalle.
  }
  const bccArchivo = process.env.ARCHIVO_BCC ?? 'alerta@hauslineshopni.es'
  await transporteSmtp().sendMail({
    from: process.env.SMTP_FROM ?? `HAUSLINE <${process.env.SMTP_USER}>`,
    to: correo,
    ...(bccArchivo ? { bcc: bccArchivo } : {}),
    subject: `HAUSLINE: ${esPago ? 'comprobante' : 'factura'} de su compra${codigo ? ` (${codigo})` : ''}`,
    html: plantillaCorreo({ nombre, codigo, estado: null, estadoLabel: 'Gracias por su compra', nota, urlSeguimiento: 'https://hauslineshopni.es/', esNuevo: false, factura, fotos: [], ctaTexto: 'Ver la tienda', ctaUrl: 'https://hauslineshopni.es/', pedirResena: false }),
    attachments,
  })
}
