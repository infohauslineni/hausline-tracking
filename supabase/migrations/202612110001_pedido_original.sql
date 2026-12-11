-- PEDIDOS DE PRODUCTOS ORIGINALES (2026-12-11).
-- Un pedido "original" es un producto auténtico que HAUSLINE compra en una tienda en línea
-- (la tienda oficial de la marca, Amazon, etc.) para el cliente. No pasa por control de
-- calidad: la prueba es la compra en la tienda. El panel guarda de qué tienda es, el número de
-- pedido que dio la tienda y el rastreo con el que la tienda manda el paquete, y el cliente lo
-- ve en su seguimiento (hauslineshopni.es/pedido y Mi cuenta).
--
-- Seguro de correr más de una vez.

alter table public.pedidos
  add column if not exists es_original boolean not null default false,
  add column if not exists tienda_original text,
  add column if not exists pedido_tienda text,
  add column if not exists rastreo_tienda text,
  add column if not exists url_rastreo_tienda text;

comment on column public.pedidos.es_original is 'Producto original comprado en una tienda en línea: sin control de calidad.';
comment on column public.pedidos.tienda_original is 'Tienda donde se compró el original (Nike, Amazon…).';
comment on column public.pedidos.pedido_tienda is 'Número de pedido que dio la tienda al comprar.';
comment on column public.pedidos.rastreo_tienda is 'Número de guía con el que la tienda manda el paquete.';
comment on column public.pedidos.url_rastreo_tienda is 'Link de rastreo de la tienda o de su paquetería (https).';

-- Datos del original para el seguimiento del cliente. Igual que obtener_pedido_publico: basta
-- el código exacto HS000000 y solo devuelve lo que el cliente puede ver (nada de costos ni datos
-- del cliente). Para un pedido normal devuelve {"original": false}.
create or replace function public.pedido_original_publico(p_codigo text)
returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_codigo text := upper(trim(p_codigo));
  resultado jsonb;
begin
  if v_codigo !~ '^HS[0-9]{6}$' then return null; end if;

  select case when p.es_original then jsonb_build_object(
      'original', true,
      'tienda', nullif(btrim(p.tienda_original), ''),
      'pedido_tienda', nullif(btrim(p.pedido_tienda), ''),
      'rastreo', nullif(btrim(p.rastreo_tienda), ''),
      -- Solo links https: el cliente los abre desde la tienda.
      'url_rastreo', case when p.url_rastreo_tienda ~* '^https://' then btrim(p.url_rastreo_tienda) end
    ) else jsonb_build_object('original', false) end
    into resultado
  from public.pedidos p where p.codigo = v_codigo and p.activo;

  return resultado;
end;
$$;

revoke all on function public.pedido_original_publico(text) from public;
grant execute on function public.pedido_original_publico(text) to anon, authenticated;
