import { useState } from 'react'
import { FileText } from 'lucide-react'
import { toast } from 'sonner'
import { supabase } from '../../lib/supabase'
import { urlComprobanteSolicitud } from '../../services/solicitudes.service'
import type { Pedido } from '../../types/domain'

// Comprobante del saldo que el cliente subió desde el correo (/entrega/). Mientras esté aquí no
// le llegan recordatorios y la bodega queda detenida; "No es válido" lo quita y todo se reanuda.
export function ComprobanteSaldoCard({ pedido, admin, onQuitar }: { pedido: Pedido; admin: boolean; onQuitar: () => void }) {
  const [ocupado, setOcupado] = useState(false)
  const ver = async () => {
    const ventana = window.open('', '_blank')
    const url = await urlComprobanteSolicitud(pedido.comprobante_saldo_url)
    if (url && ventana) { ventana.opener = null; ventana.location.href = url } else { ventana?.close(); toast.error('No se pudo abrir el comprobante.') }
  }
  const quitar = async () => {
    if (!window.confirm('¿Quitar este comprobante? El cliente vuelve a recibir los correos de cobro y puede subir otro.')) return
    if (!supabase) return
    setOcupado(true)
    const { error } = await supabase.from('pedidos').update({ comprobante_saldo_url: null, comprobante_saldo_at: null }).eq('id', pedido.id)
    setOcupado(false)
    if (error) return void toast.error('No se pudo quitar el comprobante.')
    onQuitar(); toast.success('Comprobante quitado. El cliente puede subir otro.')
  }
  const pendiente = Number(pedido.saldo || 0) > 0.01
  return <section className="form-section">
    <h2 className="flex items-center gap-2 font-semibold"><FileText size={18} className="text-accent" /> Comprobante del cliente</h2>
    {pedido.comprobante_saldo_at && <p className="mt-1 text-xs text-muted">{new Intl.DateTimeFormat('es-NI', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(pedido.comprobante_saldo_at))}</p>}
    <p className="mt-3 text-sm text-muted">{pendiente ? `Revise que hayan entrado US$${Number(pedido.saldo).toFixed(2)} y registre el pago.` : 'El saldo ya está pagado.'}</p>
    <button className="primary-button mt-3 w-full" onClick={() => void ver()}><FileText size={16} /> Ver comprobante</button>
    {admin && pendiente && <button className="subtle-button mt-2 w-full" disabled={ocupado} onClick={() => void quitar()}>No es válido, quitar</button>}
  </section>
}
