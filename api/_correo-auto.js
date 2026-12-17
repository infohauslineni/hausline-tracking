// Correos de las AUTOMATIZACIONES (api/_automatico.js): recordatorio de saldo, volver a comprar,
// recordatorio de reseña, carrito abandonado y el reporte diario al dueño. Reusan la plantilla
// y el SMTP de _correo.js (el guion bajo evita que Vercel lo publique como función).
import { absolutizarImagen, esc, montoUSDcorto, plantillaCorreo, transporteSmtp, urlPedidoCuenta } from './_correo.js'

const baseTienda = () => (process.env.CATALOGO_BASE_URL ?? 'https://hauslineshopni.es/').replace(/\/$/, '')
const remitente = () => process.env.SMTP_FROM ?? `HAUSLINE <${process.env.SMTP_USER}>`
const primerNombre = (nombre) => String(nombre ?? '').trim().split(/\s+/)[0] || ''

const botonPago = (url) => (url ? { ctaTexto: 'Pagar y subir comprobante', ctaUrl: url } : {})

// COMPROBANTE DEL SALDO: aviso al dueño cuando el cliente lo sube desde el correo.
export async function enviarCorreoComprobanteSaldo({ to, codigo, nombre, saldo, direccion, pedidoId }) {
  const panel = `${(process.env.APP_URL ?? process.env.VITE_PUBLIC_APP_URL ?? 'https://hausline-tracking.vercel.app').replace(/\/$/, '')}/pedidos/${pedidoId}`
  const nota = `<strong>${esc(nombre || 'El cliente')}</strong> subió el comprobante del pedido <strong>${esc(codigo)}</strong> (saldo US$${Number(saldo).toFixed(2)}).`
    + `${direccion ? `<br><br>Enviar a: ${esc(direccion)}` : ''}<br><br>Revise que el dinero haya entrado y registre el pago en el panel.`
  await transporteSmtp().sendMail({
    from: remitente(), to,
    subject: `Comprobante recibido: ${codigo} · US$${Number(saldo).toFixed(2)}`,
    html: plantillaCorreo({ nombre: null, codigo, estado: null, estadoLabel: 'Comprobante recibido', nota, urlSeguimiento: panel, esNuevo: false, factura: null, fotos: [], ctaTexto: 'Abrir el pedido', ctaUrl: panel, pedirResena: false }),
  })
}

// (1) SALDO: pedido disponible hace 2 días sin pagar. Mañana empieza el cargo por bodega, así
// que se le dice cuánto debe y a qué cuentas puede transferir.
export async function enviarCorreoRecordatorioSaldo({ correo, nombre, codigo, saldo, cordobas, cuentas, urlPago = null }) {
  const lista = (cuentas ?? []).slice(0, 4)
    .map((c) => `<br>• <strong>${esc(c.banco)}</strong> (${esc(c.moneda)}): ${esc(c.numero)}${c.titular ? ` · ${esc(c.titular)}` : ''}`).join('')
  const nota = `Su pedido <strong>${esc(codigo)}</strong> lleva 2 días disponible para entrega y tiene un saldo pendiente de <strong>US$${Number(saldo).toFixed(2)}</strong>`
    + `${cordobas ? ` (≈ C$ ${Number(cordobas).toLocaleString('es-NI')})` : ''}. <strong>A partir de mañana</strong> se suman US$5 por cada día en bodega, así que le recomendamos coordinar hoy su pago y entrega.`
    + `${lista ? `<br><br>Puede transferir a:${lista}<br><br>${urlPago ? 'Suba su comprobante con el botón de abajo: ahí mismo confirma la dirección donde se lo enviamos.' : 'Envíenos el comprobante por WhatsApp y coordinamos la entrega.'}` : ''}`
  await transporteSmtp().sendMail({
    from: remitente(), to: correo,
    subject: `${codigo}: su pedido le espera · saldo pendiente US$${Number(saldo).toFixed(2)}`,
    html: plantillaCorreo({ nombre, codigo, estado: 'disponible_entrega', estadoLabel: 'Su pedido le espera', nota, urlSeguimiento: urlPedidoCuenta(codigo), esNuevo: false, factura: null, fotos: [], ...botonPago(urlPago), pedirResena: false }),
  })
}

// (1b) SALDO + BODEGA, cada día desde el día 3 mientras siga disponible sin marcarse "Pagado":
// el saldo del pedido más el cargo por bodega acumulado (US$5 por día después de los 2 de gracia)
// = lo que debe pagar HOY, con las cuentas para transferir. Reemplaza al aviso de bodega viejo.
export async function enviarCorreoSaldoBodega({ correo, nombre, codigo, dias, diasCobrados, cargo, saldo, total, cordobas, cuentas, urlPago = null }) {
  const usd = (n) => `US$${Number(n).toFixed(2)}`
  const lista = (cuentas ?? []).slice(0, 4)
    .map((c) => `<br>• <strong>${esc(c.banco)}</strong> (${esc(c.moneda)}): ${esc(c.numero)}${c.titular ? ` · ${esc(c.titular)}` : ''}`).join('')
  const nota = (diasCobrados === 1 ? `<strong>Desde hoy empieza el cobro de bodega:</strong> terminaron sus 2 días sin costo y ahora se suman US$5 por cada día que el pedido siga en bodega.<br><br>` : '') + `Su pedido <strong>${esc(codigo)}</strong> lleva <strong>${dias} días</strong> disponible para entrega. Pasados los 2 días de gracia se cobran US$5 por cada día extra en bodega.`
    + `<br><br>Saldo del pedido: <strong>${usd(saldo)}</strong>`
    + `<br>Cargo por bodega (${diasCobrados} ${diasCobrados === 1 ? 'día' : 'días'}): <strong>${usd(cargo)}</strong>`
    + `<br><span style="font-size:16px">Total a pagar hoy: <strong>${usd(total)}</strong>${cordobas ? ` (≈ C$ ${Number(cordobas).toLocaleString('es-NI')})` : ''}</span>`
    + `<br><br>Mañana el total sube a <strong>${usd(total + 5)}</strong>. Coordine hoy su pago y entrega para que no siga subiendo.`
    + `${lista ? `<br><br>Puede transferir a:${lista}<br><br>${urlPago ? 'Suba su comprobante con el botón de abajo: ahí mismo confirma la dirección donde se lo enviamos.' : 'Envíenos el comprobante por WhatsApp y coordinamos la entrega.'}` : ''}`
  await transporteSmtp().sendMail({
    from: remitente(), to: correo,
    subject: diasCobrados === 1 ? `${codigo}: desde hoy se cobran US$5 diarios de bodega` : `${codigo}: total a pagar hoy ${usd(total)} (incluye ${usd(cargo)} de bodega)`,
    html: plantillaCorreo({ nombre, codigo, estado: 'disponible_entrega', estadoLabel: 'Saldo pendiente + bodega', nota, urlSeguimiento: urlPedidoCuenta(codigo), esNuevo: false, factura: null, fotos: [], ...botonPago(urlPago), pedirResena: false }),
  })
}

// (7) VOLVER A COMPRAR: 30 días después de la entrega, cupón personal de un solo uso.
export async function enviarCorreoRecompra({ correo, nombre, cupon, porcentaje, vence }) {
  const url = `${baseTienda()}/?cupon=${encodeURIComponent(cupon)}`
  const venceTxt = vence ? new Intl.DateTimeFormat('es-NI', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${vence}T12:00:00Z`)) : null
  const nota = `¡Gracias por confiar en HAUSLINE! Como ya tiene su pedido, le regalamos <strong>${porcentaje}% de descuento</strong> en su próxima compra con el código `
    + `<strong style="font-size:16px;letter-spacing:1px">${esc(cupon)}</strong>${venceTxt ? ` (válido hasta el ${esc(venceTxt)})` : ''}. Toque el botón y el descuento se aplica solo al pagar.`
  const n = primerNombre(nombre)
  await transporteSmtp().sendMail({
    from: remitente(), to: correo,
    subject: `${n ? `${n}, tiene` : 'Tiene'} ${porcentaje}% de descuento en su próxima compra`,
    html: plantillaCorreo({ nombre, codigo: null, estado: null, estadoLabel: `Un regalo para usted: ${porcentaje}% OFF`, nota, urlSeguimiento: url, esNuevo: false, factura: null, fotos: [], ctaTexto: 'Ver la tienda con mi descuento', ctaUrl: url, pedirResena: false }),
  })
}

// (8) RESEÑA: 5 días después de la entrega, si todavía no dejó la suya.
export async function enviarCorreoRecordatorioResena({ correo, nombre, codigo }) {
  const url = `${baseTienda()}/resena/?c=${encodeURIComponent(codigo)}`
  const nota = `Esperamos que esté disfrutando su pedido <strong>${esc(codigo)}</strong>. ¿Nos regala un minuto para contarnos cómo le fue? Su reseña (y si desea, una foto) ayuda muchísimo a otros clientes a comprar con confianza.`
  return transporteSmtp().sendMail({
    from: remitente(), to: correo,
    subject: `¿Cómo le fue con su pedido ${codigo}? ★★★★★`,
    html: plantillaCorreo({ nombre, codigo, estado: null, estadoLabel: '¿Qué le pareció su compra?', nota, urlSeguimiento: url, esNuevo: false, factura: null, fotos: [], ctaTexto: 'Dejar mi reseña', ctaUrl: url, pedirResena: false }),
  })
}

// (6) CARRITO ABANDONADO: llenó el checkout (dejó su correo) y no terminó el pedido.
export async function enviarCorreoCarritoAbandonado({ correo, nombre, items, total }) {
  const base = baseTienda()
  const lista = (Array.isArray(items) ? items : []).slice(0, 4)
  const urlDe = (it) => it?.codigo ? `${base}/p/${encodeURIComponent(it.codigo)}/` : base
  const filas = lista.map((it) => {
    const img = absolutizarImagen(it.imagen)
    const url = urlDe(it)
    return `<tr><td class="rowline" style="padding:10px 0;border-bottom:1px solid #eef0f2;width:64px;vertical-align:top">${img ? `<a href="${esc(url)}"><img src="${esc(img)}" width="56" height="56" alt="" style="display:block;width:56px;height:56px;border-radius:8px;object-fit:cover;border:1px solid #eef0f2"></a>` : ''}</td>`
      + `<td class="rowline" style="padding:10px 0 10px 12px;border-bottom:1px solid #eef0f2;vertical-align:top"><a class="t-primary" href="${esc(url)}" style="color:#0b0f19;text-decoration:none;font-size:14px;font-weight:600">${esc(it.nombre || 'Producto')}</a>${it.talla ? `<div style="font-size:12px;color:#8b93a7;margin-top:2px">Talla ${esc(it.talla)}</div>` : ''}</td>`
      + `<td class="rowline t-primary" style="padding:10px 0;border-bottom:1px solid #eef0f2;text-align:right;white-space:nowrap;vertical-align:top;font-size:13px;font-weight:600;color:#0b0f19">${Number(it.precio) > 0 ? montoUSDcorto(it.precio) : ''}</td></tr>`
  }).join('')
  const destino = urlDe(lista[0])
  const nota = `Dejó ${lista.length === 1 ? 'un producto' : 'unos productos'} a un paso de encargar. Los guardamos para usted: complete su pedido cuando quiera (las tallas se agotan rápido).`
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:12px">${filas}</table>`
    + `${Number(total) > 0 ? `<p class="t-primary" style="margin:10px 0 0;text-align:right;font-size:14px;color:#0b0f19">Total: <strong>${montoUSDcorto(total)}</strong></p>` : ''}`
  const n = primerNombre(nombre)
  await transporteSmtp().sendMail({
    from: remitente(), to: correo,
    subject: `${n ? `${n}, su` : 'Su'} carrito le está esperando 🛒`,
    html: plantillaCorreo({ nombre, codigo: null, estado: null, estadoLabel: 'Le quedó algo en el carrito', nota, urlSeguimiento: destino, esNuevo: false, factura: null, fotos: [], ctaTexto: 'Terminar mi pedido', ctaUrl: destino, pedirResena: false }),
  })
}

// BAJÓ DE PRECIO: productos que el cliente guardó en favoritos (Mi cuenta) y ahora cuestan menos
// (oferta o precio rebajado). Un correo con todos los que bajaron.
export async function enviarCorreoBajaPrecio({ correo, nombre, items }) {
  const base = baseTienda()
  const lista = (Array.isArray(items) ? items : []).slice(0, 6)
  const urlDe = (it) => `${base}/p/${encodeURIComponent(it.codigo)}/`
  const filas = lista.map((it) => {
    const img = absolutizarImagen(it.imagen)
    const url = urlDe(it)
    const pct = it.antes > 0 ? Math.round((1 - it.ahora / it.antes) * 100) : 0
    return `<tr><td class="rowline" style="padding:10px 0;border-bottom:1px solid #eef0f2;width:64px;vertical-align:top">${img ? `<a href="${esc(url)}"><img src="${esc(img)}" width="56" height="56" alt="" style="display:block;width:56px;height:56px;border-radius:8px;object-fit:cover;border:1px solid #eef0f2"></a>` : ''}</td>`
      + `<td class="rowline" style="padding:10px 0 10px 12px;border-bottom:1px solid #eef0f2;vertical-align:top"><a class="t-primary" href="${esc(url)}" style="color:#0b0f19;text-decoration:none;font-size:14px;font-weight:600">${esc(it.nombre || 'Producto')}</a>${pct > 0 ? `<div style="margin-top:5px"><span style="display:inline-block;padding:2px 8px;border-radius:999px;background:#dcfce7;color:#166534;font-size:11px;font-weight:700">−${pct}%</span></div>` : ''}</td>`
      + `<td class="rowline" style="padding:10px 0;border-bottom:1px solid #eef0f2;text-align:right;white-space:nowrap;vertical-align:top"><div style="font-size:12px;color:#9aa0ab;text-decoration:line-through">${montoUSDcorto(it.antes)}</div><div class="t-primary" style="font-size:15px;font-weight:800;color:#0b0f19">${montoUSDcorto(it.ahora)}</div></td></tr>`
  }).join('')
  const destino = lista.length === 1 ? urlDe(lista[0]) : `${base}/cuenta/favoritos/`
  const nota = `${lista.length === 1 ? 'Un producto que guardó en sus favoritos <strong>bajó de precio</strong>' : `<strong>${lista.length} productos</strong> que guardó en sus favoritos <strong>bajaron de precio</strong>`}. Las ofertas duran poco y las tallas se agotan: aprovechalo.`
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:12px">${filas}</table>`
  const n = primerNombre(nombre)
  await transporteSmtp().sendMail({
    from: remitente(), to: correo,
    subject: lista.length === 1 ? `⬇️ Bajó de precio: ${lista[0].nombre}` : `⬇️ ${n ? `${n}, b` : 'B'}ajaron de precio ${lista.length} de sus favoritos`,
    html: plantillaCorreo({ nombre, codigo: null, estado: null, estadoLabel: lista.length === 1 ? '¡Bajó de precio!' : '¡Bajaron de precio!', nota, urlSeguimiento: destino, esNuevo: false, factura: null, fotos: [], ctaTexto: lista.length === 1 ? 'Verlo ahora' : 'Ver mis favoritos', ctaUrl: destino, pedirResena: false }),
  })
}

// NOVEDADES (suscriptores que aceptaron promociones): "Lo nuevo de la semana" cuando entraron
// productos nuevos, o "Lo más pedido" como mínimo una vez al mes. Pie con enlace para darse de baja.
export async function enviarCorreoNovedades({ correo, nombre, tipo, productos, urlBaja }) {
  const base = baseTienda()
  const lista = (Array.isArray(productos) ? productos : []).slice(0, 6)
  const tarjeta = (p) => {
    const url = `${base}/p/${encodeURIComponent(p.codigo)}/`
    const img = absolutizarImagen(p.imagen)
    return `<td width="50%" style="padding:6px;vertical-align:top"><a href="${esc(url)}" style="text-decoration:none;color:#0b0f19;display:block">`
      + (img ? `<img src="${esc(img)}" width="260" alt="" style="display:block;width:100%;max-width:260px;height:auto;aspect-ratio:1/1;object-fit:cover;border-radius:10px;border:1px solid #eef0f2;background:#f6f7f9">` : '')
      + `<div class="t-primary" style="margin-top:8px;font-size:13px;font-weight:600;line-height:1.35;color:#0b0f19">${esc(p.nombre)}</div>`
      + `<div class="t-primary" style="margin-top:3px;font-size:14px;font-weight:800;color:#0b0f19">${Number(p.precio) > 0 ? montoUSDcorto(p.precio) : 'Consultar precio'}</div></a></td>`
  }
  let filas = ''
  for (let i = 0; i < lista.length; i += 2) filas += `<tr>${tarjeta(lista[i])}${lista[i + 1] ? tarjeta(lista[i + 1]) : '<td width="50%"></td>'}</tr>`
  const nuevos = tipo === 'nuevos'
  const nota = (nuevos ? 'Acaban de entrar productos nuevos a la tienda. Mire lo que llegó:' : 'Le dejamos lo que más están pidiendo nuestros clientes. ¡Las tallas vuelan!')
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:12px">${filas}</table>`
    + `<p style="margin:14px 0 0;font-size:11px;line-height:1.5;color:#9aa0ab">Recibe este correo porque aceptó recibir novedades de HAUSLINE. <a href="${esc(urlBaja)}" style="color:#9aa0ab">Darme de baja</a></p>`
  const n = primerNombre(nombre)
  await transporteSmtp().sendMail({
    from: remitente(), to: correo,
    subject: nuevos ? `🆕 Recién llegados: ${n ? `${n}, m` : 'm'}irá lo nuevo en HAUSLINE` : `🔥 ${n ? `${n}, l` : 'L'}o más pedido en HAUSLINE`,
    headers: { 'List-Unsubscribe': `<${urlBaja}>` },
    html: plantillaCorreo({ nombre, codigo: null, estado: null, estadoLabel: nuevos ? 'Recién llegados a HAUSLINE' : 'Lo más pedido del mes', nota, urlSeguimiento: base, esNuevo: false, factura: null, fotos: [], ctaTexto: 'Ver la tienda', ctaUrl: base, pedirResena: false }),
  })
}

// CAMPAÑA "síganos en redes": invita a los suscriptores a seguir Instagram y TikTok. Se manda
// una sola vez por campaña (la lanza el dueño desde el panel). Mismo pie de baja que Novedades.
export const REDES = {
  instagram: { usuario: '@hausline.ni', url: 'https://instagram.com/hausline.ni' },
  // Segunda cuenta de Instagram (HAUSLINE SECOND).
  instagram2: { usuario: '@archive.hauslineni', url: 'https://instagram.com/archive.hauslineni' },
  tiktok: { usuario: '@hausline.niof', url: 'https://tiktok.com/@hausline.niof' },
}
export async function enviarCorreoRedes({ correo, nombre, urlBaja }) {
  const base = baseTienda()
  // Las clases btn / t-body son las de la plantilla: en modo oscuro se invierten solas.
  const boton = (red, etiqueta) => `<tr><td style="padding:6px 0"><a class="btn" href="${esc(red.url)}" target="_blank" style="display:block;background-color:#050505;color:#ffffff;text-decoration:none;text-align:center;font-size:15px;font-weight:700;letter-spacing:.3px;padding:15px 18px;border-radius:6px">${etiqueta} &nbsp;·&nbsp; ${esc(red.usuario)}</a></td></tr>`
  const punto = (t) => `<tr><td class="t-body" style="padding:3px 0;font-size:14px;line-height:1.5;color:#3a352f">— ${t}</td></tr>`
  const nota = 'En nuestras dos cuentas de Instagram y en TikTok publicamos primero todo lo que pasa en HAUSLINE. Si nos sigue, se entera antes que nadie de:'
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:10px 0 4px">`
    + punto('Los productos nuevos, el mismo día que llegan.')
    + punto('Las tallas disponibles para entrega inmediata.')
    + punto('Promociones y cupones que solo salen ahí.')
    + punto('Fotos y videos reales de los pedidos que entregamos.')
    + `</table>`
    + `<p class="t-primary" style="margin:16px 0 0;font-size:14px;font-weight:700;color:#0b0f19">Toque cada una para seguirnos:</p>`
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:6px">`
    + boton(REDES.instagram, 'Instagram') + boton(REDES.instagram2, 'Instagram') + boton(REDES.tiktok, 'TikTok')
    + `</table>`
    + `<p class="t-body" style="margin:14px 0 0;font-size:13px;line-height:1.5;color:#6b655c">Son tres toques y nos ayuda muchísimo a seguir creciendo. ¡Gracias por ser parte de HAUSLINE!</p>`
    + `<p style="margin:14px 0 0;font-size:11px;line-height:1.5;color:#9aa0ab">Recibe este correo porque aceptó recibir novedades de HAUSLINE. <a href="${esc(urlBaja)}" style="color:#9aa0ab">Darme de baja</a></p>`
  const n = primerNombre(nombre)
  await transporteSmtp().sendMail({
    from: remitente(), to: correo,
    subject: `${n ? `${n}, s` : 'S'}íganos en Instagram y TikTok: lo nuevo sale primero ahí`,
    headers: { 'List-Unsubscribe': `<${urlBaja}>` },
    html: plantillaCorreo({ nombre, codigo: null, estado: null, estadoLabel: 'Síganos en Instagram y TikTok', nota, urlSeguimiento: base, esNuevo: false, factura: null, fotos: [], ctaTexto: 'Ver la tienda', ctaUrl: base, pedirResena: false, kicker: 'Novedades', pie: 'Novedades de HAUSLINE' }),
  })
}

// AVISO DE GASTOS FIJOS: un día antes de cada gasto fijo, al dueño: qué se paga mañana, si el
// dinero del fondo ya está completo o cuánto falta, y si la cuenta de la que sale tiene saldo.
export async function enviarCorreoAvisoGastosFijos({ to, fecha, items }) {
  const appUrl = (process.env.APP_URL ?? 'https://hausline-tracking.vercel.app').replace(/\/$/, '')
  const m = (n) => `US$ ${Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  const enMoneda = (n, moneda) => `${moneda === 'NIO' ? 'C$' : 'US$'} ${Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  const total = items.reduce((s, i) => s + i.usd, 0)
  const falta = items.reduce((s, i) => s + i.falta, 0)
  const dia = new Intl.DateTimeFormat('es-NI', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${fecha}T12:00:00Z`))
  const tarjeta = (i) => {
    const estado = i.falta > 0.005
      ? `<span style="color:#b3261e;font-weight:700">Faltan ${m(i.falta)}</span> (guardado ${m(i.cubierto)} de ${m(i.usd)})`
      : `<span style="color:#1a7f37;font-weight:700">Completo</span>: los ${m(i.usd)} ya están guardados`
    const cuenta = !i.cuenta ? '<span style="color:#b3261e">La cuenta de este gasto ya no existe: no se va a registrar.</span>'
      : `Sale de ${esc(i.cuenta.nombre)} · saldo ${enMoneda(i.cuenta.saldo, i.cuenta.moneda)} ${i.cuenta.alcanza ? '(alcanza)' : `<span style="color:#b3261e;font-weight:700">(no alcanza: necesita ${enMoneda(i.cuenta.necesita, i.cuenta.moneda)})</span>`}`
    return `<tr><td class="rowline" style="padding:12px 0;border-bottom:1px solid #eef0f2">`
      + `<div class="t-primary" style="font-size:15px;font-weight:700;color:#0b0f19">${esc(i.descripcion)} · ${m(i.usd)}${i.moneda === 'NIO' ? ` (${enMoneda(i.monto, 'NIO')})` : ''}</div>`
      + `<div class="t-body" style="margin-top:3px;font-size:12px;color:#5b6472">${i.deGanancia ? 'Sale de tu ganancia' : 'Gasto del negocio'} · ${esc(i.categoria || '')}</div>`
      + `<div class="t-body" style="margin-top:6px;font-size:13px;color:#3a352f">Fondo: ${estado}</div>`
      + `<div class="t-body" style="margin-top:3px;font-size:13px;color:#3a352f">${cuenta}</div></td></tr>`
  }
  const nota = `Mañana, <strong>${esc(dia)}</strong>, ${items.length === 1 ? 'se registra este gasto fijo' : `se registran estos ${items.length} gastos fijos`}:`
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:8px">${items.map(tarjeta).join('')}</table>`
    + `<p class="t-body" style="margin:12px 0 0;font-size:12px;line-height:1.5;color:#5b6472">${falta > 0.005 ? `En total faltan ${m(falta)} por guardar. Se completan con los próximos pedidos que entregués; si no, ese día sale igual de la cuenta.` : 'El fondo cubre todo: no tenés que hacer nada.'} El gasto se registra solo al abrir el panel ese día.</p>`
  await transporteSmtp().sendMail({
    from: remitente(), to,
    subject: `Mañana se ${items.length === 1 ? `paga ${items[0].descripcion}` : `pagan ${items.length} gastos fijos`} (${m(total)}): ${falta > 0.005 ? `faltan ${m(falta)}` : 'fondo completo'}`,
    html: plantillaCorreo({ nombre: null, codigo: null, estado: null, estadoLabel: 'Mañana toca pagar', nota, urlSeguimiento: `${appUrl}/gastos`, esNuevo: false, factura: null, fotos: [], ctaTexto: 'Abrir Gastos', ctaUrl: `${appUrl}/gastos`, pedirResena: false, kicker: 'Recordatorio', pie: 'Aviso interno del panel' }),
  })
}

// (3) REPORTE DIARIO al dueño (7 a. m. Nicaragua): lo de ayer + lo que hay que atender hoy.
export async function enviarCorreoReporteDiario({ to, r }) {
  const appUrl = (process.env.APP_URL ?? 'https://hausline-tracking.vercel.app').replace(/\/$/, '')
  const num = (n) => Number(n || 0).toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const m = (n) => `US$ ${num(n)}`
  const tarjeta = (titulo, valor, sub) => `<td style="padding:6px;width:50%;vertical-align:top"><div style="border:1px solid #e6e8ec;border-radius:10px;padding:12px"><div style="font-size:11px;letter-spacing:1px;text-transform:uppercase;color:#8b93a7">${titulo}</div><div style="font-size:20px;font-weight:800;color:#0b0f19;margin-top:4px">${valor}</div>${sub ? `<div style="font-size:12px;color:#6b7280;margin-top:2px">${sub}</div>` : ''}</div></td>`
  const fila = (izq, der, sub) => `<tr><td style="padding:8px 0;border-bottom:1px solid #f0f1f3;font-size:13px;color:#0b0f19">${izq}${sub ? `<div style="font-size:11px;color:#8b93a7">${sub}</div>` : ''}</td><td style="padding:8px 0;border-bottom:1px solid #f0f1f3;font-size:13px;font-weight:700;color:#0b0f19;text-align:right;white-space:nowrap">${der}</td></tr>`
  const seccion = (titulo, filas, vacio) => `<h2 style="margin:22px 0 8px;font-size:14px;color:#0b0f19">${titulo}</h2>`
    + (filas.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${filas.join('')}</table>` : `<p style="margin:0;font-size:13px;color:#8b93a7">${vacio}</p>`)
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;background:#ececed;font-family:Arial,Helvetica,sans-serif">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#ececed"><tr><td align="center" style="padding:28px 14px">
    <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#fff;border-radius:14px;overflow:hidden">
      <tr><td style="background:#050505;padding:22px 24px;color:#fff;font-size:18px;font-weight:700;letter-spacing:3px;text-align:center">HAUSLINE</td></tr>
      <tr><td style="padding:24px">
        <p style="margin:0 0 4px;font-size:12px;letter-spacing:1.5px;text-transform:uppercase;color:#65a30d;font-weight:700">Reporte diario · ${esc(r.fechaTxt)}</p>
        <h1 style="margin:0 0 12px;font-size:20px;color:#0b0f19">Buenos días ☀️ Así quedó ayer</h1>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
          <tr>${tarjeta('Cobrado ayer', m(r.cobrado), `${r.pagos} ${r.pagos === 1 ? 'pago' : 'pagos'}`)}${tarjeta('Pedidos nuevos', String(r.pedidosNuevos), `${m(r.vendido)} vendido`)}</tr>
          <tr>${tarjeta('Encargos web', String(r.encargos), `${r.encargosPendientes} esperando pago`)}${tarjeta('Por cobrar', m(r.porCobrar), `${r.conSaldo} pedidos con saldo`)}</tr>
        </table>
        ${seccion('💰 Disponibles con saldo pendiente', r.disponibles.map((p) => fila(`${esc(p.codigo)} · ${esc(p.cliente)}`, m(p.saldo), `${p.dias} ${p.dias === 1 ? 'día' : 'días'} disponible${p.dias > 2 ? ' · ya cobra bodega' : ''}`)), 'Ninguno: todos los disponibles están pagados.')}
        ${seccion('⏳ Pedidos sin movimiento (7+ días)', r.trabados.map((p) => fila(`${esc(p.codigo)} · ${esc(p.cliente)}`, `${p.dias} días`, esc(p.estado))), 'Ninguno: todo se está moviendo.')}
        ${seccion('🏦 Saldo de sus cuentas', r.cuentas.map((c) => fila(esc(c.nombre), `${c.moneda === 'USD' ? 'US$' : 'C$'} ${num(c.saldo)}`)), 'Sin cuentas registradas.')}
        ${(r.incompletos ?? []).length ? seccion(`🧩 Productos incompletos en la tienda (${r.incompletos.length})`, r.incompletos.slice(0, 12).map((p) => fila(`${esc(p.codigo)} · ${esc(p.nombre)}`, esc(p.faltas))).concat(r.incompletos.length > 12 ? [fila(`y ${r.incompletos.length - 12} más…`, '')] : []), '') : ''}
        ${r.automatico ? `<p style="margin:18px 0 0;font-size:12px;color:#8b93a7">Correos automáticos de ayer: ${esc(r.automatico)}</p>` : ''}
        <a href="${appUrl}/dashboard" style="display:block;margin-top:22px;background:#050505;color:#fff;text-decoration:none;font-weight:700;font-size:14px;letter-spacing:2px;text-transform:uppercase;text-align:center;padding:15px;border-radius:6px">Abrir el panel</a>
      </td></tr>
    </table>
  </td></tr></table>
</body></html>`
  await transporteSmtp().sendMail({ from: remitente(), to, subject: `☀️ HAUSLINE ayer: ${m(r.cobrado)} cobrado · ${r.pedidosNuevos} pedidos nuevos · ${m(r.porCobrar)} por cobrar`, html })
}

// CUPÓN PERSONAL creado a mano desde el panel (Clientes / Cupones con cliente).
export async function enviarCorreoCuponCliente({ correo, nombre, cupon, tipo, valor, vence, nota }) {
  const url = `${baseTienda()}/?cupon=${encodeURIComponent(cupon)}`
  const monto = tipo === 'porcentaje' ? `${Number(valor)}%` : `US$${Number(valor).toFixed(2)}`
  const venceTxt = vence ? new Intl.DateTimeFormat('es-NI', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${vence}T12:00:00Z`)) : null
  const n = primerNombre(nombre)
  const texto = `${n ? `${esc(n)}, le` : 'Le'} regalamos <strong>${esc(monto)} de descuento</strong> en su próxima compra en HAUSLINE con el código `
    + `<strong style="font-size:16px;letter-spacing:1px">${esc(cupon)}</strong>${venceTxt ? ` (válido hasta el ${esc(venceTxt)})` : ''}. `
    + 'Toque el botón y el descuento se aplica solo al pagar. También lo ve en su Mi cuenta.'
    + (nota ? `<br><br>${esc(nota)}` : '')
  await transporteSmtp().sendMail({
    from: remitente(), to: correo,
    subject: `${n ? `${n}, tiene` : 'Tiene'} un cupón de ${monto} de descuento en HAUSLINE`,
    html: plantillaCorreo({ nombre, codigo: null, estado: null, estadoLabel: `Un regalo para usted: ${monto} OFF`, nota: texto, urlSeguimiento: url, esNuevo: false, factura: null, fotos: [], ctaTexto: 'Usar mi descuento', ctaUrl: url, pedirResena: false }),
  })
}

// Historia diaria de Entrega inmediata (al dueño): las imágenes 9:16 adjuntas para guardarlas y
// subirlas a Instagram / estados. Van también como fotos dentro del correo.
export async function enviarCorreoHistoriaEI({ to, fecha, productos, imagenes }) {
  const dia = new Intl.DateTimeFormat('es-NI', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${fecha}T12:00:00Z`))
  const conDescuento = productos.filter((p) => p.desc > 0).length
  const fotos = imagenes.map((im, i) => ({ cid: `historia-${i + 1}@hausline`, filename: im.filename, content: im.data, contentType: 'image/jpeg' }))
  const nota = `Historia lista para hoy, <strong>${esc(dia)}</strong>: ${productos.length} ${productos.length === 1 ? 'producto' : 'productos'} en Entrega inmediata${conDescuento ? ` (${conDescuento} con descuento)` : ''}. `
    + `${imagenes.length === 1 ? 'Guardá la imagen' : `Son ${imagenes.length} imágenes; guardalas`} y subila${imagenes.length === 1 ? '' : 's'} a Instagram y estados. También quedó en Drive (PEDIDOS HAUSLINE / HISTORIAS ENTREGA INMEDIATA).`
  await transporteSmtp().sendMail({
    from: remitente(), to,
    subject: `📲 Historia de hoy: ${productos.length} en Entrega inmediata`,
    html: plantillaCorreo({ nombre: null, codigo: null, estado: null, estadoLabel: 'Disponible hoy', nota, urlSeguimiento: 'https://hauslineshopni.es/#entrega-inmediata', esNuevo: false, factura: null, fotos, ctaTexto: 'Ver en la tienda', ctaUrl: 'https://hauslineshopni.es/#entrega-inmediata', pedirResena: false, kicker: 'Entrega inmediata', pie: 'Aviso interno del panel' }),
    attachments: fotos.map((f) => ({ filename: f.filename, content: f.content, contentType: f.contentType, cid: f.cid })),
  })
}

// AVISO DE TEMPORADA ALTA (Navidad 2026): a los clientes con pedidos en camino, una sola vez.
export async function enviarCorreoAvisoTemporada({ correo, nombre, codigo }) {
  const base = baseTienda()
  const url = `${base}/pedido/?c=${encodeURIComponent(codigo)}`
  const nota = 'Por la temporada alta y las festividades navideñas, las paqueterías y aduanas están trabajando con un volumen mayor al habitual y algunos pedidos presentan retrasos en su tránsito.'
    + '<br><br>Su pedido sigue en proceso. Le avisaremos por correo de cada avance y puede consultar su estado en cualquier momento con su código de seguimiento.'
    + '<br><br>Le agradecemos su paciencia y comprensión. Si tiene alguna consulta, con gusto le atendemos por WhatsApp.'
  const n = primerNombre(nombre)
  await transporteSmtp().sendMail({
    from: remitente(), to: correo,
    subject: `${n ? `${n}, a` : 'A'}viso sobre los tiempos de entrega en temporada navideña`,
    html: plantillaCorreo({ nombre, codigo, estado: null, estadoLabel: 'Temporada alta navideña', nota, urlSeguimiento: url, esNuevo: false, factura: null, fotos: [], ctaTexto: 'Ver mi pedido', ctaUrl: url, pedirResena: false, kicker: 'Aviso importante', pie: 'Aviso de HAUSLINE' }),
  })
}
