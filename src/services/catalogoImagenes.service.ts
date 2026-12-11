import { supabase } from '../lib/supabase'
import { comprimirImagen } from './archivos.service'

function client() { if (!supabase) throw new Error('Supabase no está configurado.'); return supabase }

// 'originales': foto del producto de un pedido original (no está en el catálogo); es la que ve
// el cliente en su seguimiento. El bucket es público y la tienda permite sus imágenes.
export async function subirImagenCatalogo(tipo: 'productos' | 'inversiones' | 'originales', id: string, file: File) {
  const blob = await comprimirImagen(file, 'esquina')
  const path = `${tipo}/${id}/${crypto.randomUUID()}.webp`
  const { error } = await client().storage.from('catalogo').upload(path, blob, { contentType: 'image/webp', upsert: false })
  if (error) throw error
  return client().storage.from('catalogo').getPublicUrl(path).data.publicUrl
}
