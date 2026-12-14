-- ENVÍO INTERNACIONAL EN LA TIENDA (2026-12-14).
-- Clientes que en el checkout eligen un país que NO es Nicaragua:
--   · pagan US$15 de envío internacional, UNA vez por compra (con tarjeta lleva la comisión, como
--     todo lo que se paga con tarjeta);
--   · pagan el TOTAL del pedido: sin abono del 50 % ni "apartar con $X".
-- La tienda manda p_pais (solo cuando no es Nicaragua). El cobro queda en
-- solicitudes.envio_internacional (en el primer producto si es un carrito) y, al confirmar el
-- encargo en el panel, se agrega al pedido como la línea "Envío internacional (país)".
-- Los pedidos de Nicaragua siguen exactamente igual.
-- Reemplaza las versiones de 202612030003 (misma lógica + p_pais). Es seguro correrlo de nuevo.

begin;

alter table public.solicitudes add column if not exists envio_internacional numeric(12,2) not null default 0;
alter table public.solicitudes add column if not exists cliente_pais text;
comment on column public.solicitudes.envio_internacional is 'Envío internacional cobrado (US$15 por compra; en el primer producto del carrito).';
comment on column public.solicitudes.cliente_pais is 'País de entrega cuando no es Nicaragua.';

-- Monto del envío internacional (por compra). Para cambiarlo: aquí y HAUSLINE_ENVIO_INTERNACIONAL
-- en config.js de la tienda.
create or replace function public.envio_internacional_monto()
returns numeric language sql immutable as $$ select 15.00::numeric $$;

create or replace function public.es_pais_internacional(p_pais text)
returns boolean language sql immutable as $$
  select nullif(btrim(coalesce(p_pais, '')), '') is not null and lower(btrim(p_pais)) <> 'nicaragua'
$$;

-- Las versiones anteriores (sin p_pais) se quitan para que no queden dos con el mismo nombre.
drop function if exists public.crear_solicitud_carrito(text, text, text, text, text, text, text, text, jsonb, text);
drop function if exists public.crear_solicitud_publica(text, text, text, text, text, text, text, text, text, text, integer, numeric, text, numeric, text, text, text, text);

create or replace function public.crear_solicitud_carrito(
  p_nombre text,
  p_whatsapp text,
  p_correo text default null,
  p_ciudad text default null,
  p_direccion text default null,
  p_envio text default 'estandar',
  p_pago text default 'total',
  p_cupon_codigo text default null,
  p_items jsonb default '[]'::jsonb,
  p_metodo text default 'transferencia',
  p_pais text default null
) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_grupo text;
  v_rate numeric(12,4);
  v_envio text;
  v_pago text;
  c public.cupones;
  it jsonb;
  idx integer := 0;
  v_cant integer;
  v_precio numeric(12,2);
  v_recargo numeric(12,2);
  v_bruto numeric(12,2);
  v_desc numeric(12,2);
  v_total numeric(12,2);
  v_abono numeric(12,2);
  v_item_envio text;
  v_item_pago text;
  v_fijo numeric(12,2);
  v_n integer;
  v_tot_cant integer := 0;
  v_tot_bruto numeric(12,2) := 0;
  -- Fuente del descuento (cupón o promo): tipo/valor + etiqueta y cupon_id (null si es promo).
  v_dtipo text := null;
  v_dvalor numeric(12,2) := 0;
  v_dlabel text := null;
  v_dcid uuid := null;
  -- Pago con tarjeta (Pocket): cada precio lleva la comisión encima (ver precio_metodo).
  v_tarjeta boolean := coalesce(p_metodo, '') = 'tarjeta';
  -- Cliente fuera de Nicaragua: paga el total y US$15 de envío internacional (una vez).
  v_intl boolean := public.es_pais_internacional(p_pais);
  v_envio_intl numeric(12,2) := 0;
begin
  if p_whatsapp is null or trim(p_whatsapp) !~ '^[0-9+ ()-]{7,25}$' then raise exception 'WhatsApp inválido'; end if;
  if p_nombre is null or char_length(trim(p_nombre)) < 2 then raise exception 'Nombre inválido'; end if;
  v_n := coalesce(jsonb_array_length(p_items), 0);
  if v_n < 1 then raise exception 'Carrito vacío'; end if;
  if v_n > 30 then raise exception 'Demasiados productos en un solo pedido'; end if;
  perform public.limitar_solicitudes(p_whatsapp, v_n);

  v_envio := case when p_envio = 'rapido' then 'rapido' else 'estandar' end;
  v_pago := case when p_pago = '50' and not v_intl then '50' else 'total' end;
  if v_intl then v_envio_intl := public.precio_metodo(public.envio_internacional_monto(), v_tarjeta); end if;
  select (valor_json->>'tipo_cambio')::numeric into v_rate from public.configuracion where clave = 'moneda';
  v_grupo := public.generar_codigo_solicitud();

  -- Totales del carrito (para evaluar las promos por cantidad/monto).
  for it in select * from jsonb_array_elements(p_items) loop
    v_cant := least(50, greatest(1, coalesce((it->>'cantidad')::integer, 1)));
    v_tot_cant := v_tot_cant + v_cant;
    v_tot_bruto := v_tot_bruto + round(public.precio_metodo(public.precio_confiable(it->>'producto_codigo', (it->>'precio_unitario')::numeric), v_tarjeta) * v_cant + public.precio_metodo(greatest(0, coalesce((it->>'recargo')::numeric, 0)), v_tarjeta), 2);
  end loop;

  -- 1) CUPÓN (prioridad): validación autoritativa, una vez para todo el carrito.
  if p_cupon_codigo is not null and btrim(p_cupon_codigo) <> '' then
    select * into c from public.cupones where upper(btrim(codigo)) = upper(btrim(p_cupon_codigo)) limit 1;
    if found and c.activo and (c.vence_el is null or c.vence_el >= current_date)
       and (c.usos_max is null or c.usos_confirmados < c.usos_max) then
      v_dtipo := c.tipo; v_dvalor := c.valor; v_dlabel := c.codigo; v_dcid := c.id;
    end if;
  end if;
  -- 2) Sin cupón → la MEJOR promo automática que cumpla la condición (más descuento primero).
  if v_dtipo is null then
    select p.tipo, p.valor, 'Promo: ' || p.nombre
      into v_dtipo, v_dvalor, v_dlabel
    from public.promociones p
    where p.activo and (p.vence_el is null or p.vence_el >= current_date)
      and ((p.condicion_tipo = 'cantidad' and v_tot_cant  >= p.condicion_valor)
        or (p.condicion_tipo = 'monto'    and v_tot_bruto >= p.condicion_valor))
    order by (case when p.tipo = 'porcentaje' then round(v_tot_bruto * p.valor / 100.0, 2) else least(p.valor, v_tot_bruto) end) desc
    limit 1;
    -- v_dcid queda null: la promo no es un cupón, no se "quema".
  end if;

  for it in select * from jsonb_array_elements(p_items)
  loop
    idx := idx + 1;
    v_cant := least(50, greatest(1, coalesce((it->>'cantidad')::integer, 1)));
    v_precio := public.precio_metodo(public.precio_confiable(it->>'producto_codigo', (it->>'precio_unitario')::numeric), v_tarjeta);
    v_recargo := public.precio_metodo(round(greatest(0, coalesce((it->>'recargo')::numeric, 0)), 2), v_tarjeta);
    -- Producto con monto fijo para apartar: solo se aparta, solo envío estándar (sin recargo).
    v_fijo := public.anticipo_fijo(it->>'producto_codigo');
    if v_fijo is not null then v_recargo := 0; end if;
    -- Con tarjeta o fuera de Nicaragua se paga SIEMPRE el total (sin 50 % ni apartado con monto fijo).
    v_item_pago := case when v_tarjeta or v_intl then 'total' when v_fijo is not null then '50' else v_pago end;
    v_bruto := round(v_precio * v_cant + v_recargo, 2);
    -- Descuento (cupón o promo): porcentaje en cada ítem; monto fijo solo en el primero.
    v_desc := 0;
    if v_dtipo is not null then
      if v_dtipo = 'porcentaje' then v_desc := round(v_bruto * v_dvalor / 100.0, 2);
      elsif idx = 1 then v_desc := least(v_dvalor, v_bruto);
      end if;
    end if;
    -- El envío internacional va una sola vez, en el primer producto (no lleva descuento).
    v_total := greatest(0, round(v_bruto - v_desc, 2)) + case when idx = 1 then v_envio_intl else 0 end;
    v_abono := case when v_item_pago <> '50' then v_total
                    -- Con tarjeta, el monto fijo para apartar también lleva la comisión.
                    when v_tarjeta and v_fijo is not null then least(v_total, public.precio_metodo(v_fijo, true) * v_cant)
                    else public.anticipo_linea(it->>'producto_codigo', v_cant, v_total) end;
    v_item_envio := case when v_fijo is null and coalesce(it->>'envio', v_envio) = 'rapido' then 'rapido' else 'estandar' end;

    insert into public.solicitudes (
      cliente_nombre, cliente_whatsapp, cliente_correo, cliente_ciudad, cliente_direccion,
      producto, producto_codigo, marca, talla, color, cantidad, precio_unitario, total,
      tipo_cambio, total_nio, envio, recargo, pago_tipo, abono, imagen,
      cupon_id, cupon_codigo, descuento, grupo_codigo, metodo_pago, envio_internacional, cliente_pais
    ) values (
      trim(p_nombre), trim(p_whatsapp), nullif(trim(p_correo), ''), nullif(trim(p_ciudad), ''), nullif(trim(p_direccion), ''),
      trim(coalesce(it->>'producto', 'Producto')), nullif(trim(coalesce(it->>'producto_codigo','')), ''),
      nullif(trim(coalesce(it->>'marca','')), ''), nullif(trim(coalesce(it->>'talla','')), ''), nullif(trim(coalesce(it->>'color','')), ''),
      v_cant, v_precio, v_total, v_rate,
      case when v_rate is not null then ceil(v_total * v_rate / 10.0) * 10 end,
      v_item_envio, v_recargo, v_item_pago, v_abono, nullif(trim(coalesce(it->>'imagen','')), ''),
      case when v_desc > 0 then v_dcid else null end, case when v_desc > 0 then v_dlabel else null end, v_desc,
      v_grupo, case when v_tarjeta then 'tarjeta' else 'transferencia' end,
      case when idx = 1 then v_envio_intl else 0 end, case when v_intl then btrim(p_pais) end
    );
  end loop;

  return v_grupo;
end;
$$;
revoke all on function public.crear_solicitud_carrito(text, text, text, text, text, text, text, text, jsonb, text, text) from public;
grant execute on function public.crear_solicitud_carrito(text, text, text, text, text, text, text, text, jsonb, text, text) to anon, authenticated;

create or replace function public.crear_solicitud_publica(
  p_nombre text,
  p_whatsapp text,
  p_correo text default null,
  p_ciudad text default null,
  p_direccion text default null,
  p_producto text default null,
  p_producto_codigo text default null,
  p_marca text default null,
  p_talla text default null,
  p_color text default null,
  p_cantidad integer default 1,
  p_precio_unitario numeric default 0,
  p_envio text default 'estandar',
  p_recargo numeric default 0,
  p_pago text default 'total',
  p_imagen text default null,
  p_cupon_codigo text default null,
  p_metodo text default 'transferencia',
  p_pais text default null
) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_cant integer;
  v_precio numeric(12,2);
  v_recargo numeric(12,2);
  v_bruto numeric(12,2);
  v_total numeric(12,2);
  v_abono numeric(12,2);
  v_rate numeric(12,4);
  v_pago text;
  v_envio text;
  v_codigo text;
  c public.cupones;
  v_desc numeric(12,2) := 0;
  v_dtipo text := null;
  v_dvalor numeric(12,2) := 0;
  v_dlabel text := null;
  v_dcid uuid := null;
  v_fijo numeric(12,2);
  -- Pago con tarjeta (Pocket): cada precio lleva la comisión encima (ver precio_metodo).
  v_tarjeta boolean := coalesce(p_metodo, '') = 'tarjeta';
  -- Cliente fuera de Nicaragua: paga el total y US$15 de envío internacional (una vez).
  v_intl boolean := public.es_pais_internacional(p_pais);
  v_envio_intl numeric(12,2) := 0;
begin
  if p_whatsapp is null or trim(p_whatsapp) !~ '^[0-9+ ()-]{7,25}$' then raise exception 'WhatsApp inválido'; end if;
  if p_nombre is null or char_length(trim(p_nombre)) < 2 then raise exception 'Nombre inválido'; end if;
  if p_producto is null or char_length(trim(p_producto)) < 2 then raise exception 'Producto inválido'; end if;

  perform public.limitar_solicitudes(p_whatsapp, 1);
  v_cant := least(50, greatest(1, coalesce(p_cantidad, 1)));
  v_precio := public.precio_metodo(public.precio_confiable(p_producto_codigo, p_precio_unitario), v_tarjeta);
  v_recargo := public.precio_metodo(round(greatest(0, coalesce(p_recargo, 0)), 2), v_tarjeta);
  v_fijo := public.anticipo_fijo(p_producto_codigo);
  v_envio := case when p_envio = 'rapido' then 'rapido' else 'estandar' end;
  v_pago := case when p_pago = '50' then '50' else 'total' end;
  -- Producto con monto fijo para apartar: solo se aparta, solo envío estándar (sin recargo).
  if public.anticipo_fijo(p_producto_codigo) is not null then
    v_recargo := 0; v_envio := 'estandar'; v_pago := '50';
  end if;
  -- Con tarjeta se paga SIEMPRE el total (sin 50 % ni apartado con monto fijo).
  if v_tarjeta then v_pago := 'total'; end if;
  -- Fuera de Nicaragua: total completo (sin 50 % ni apartado) + envío internacional.
  if v_intl then v_pago := 'total'; v_envio_intl := public.precio_metodo(public.envio_internacional_monto(), v_tarjeta); end if;
  v_bruto := round(v_precio * v_cant + v_recargo, 2);

  -- 1) CUPÓN (prioridad).
  if p_cupon_codigo is not null and btrim(p_cupon_codigo) <> '' then
    select * into c from public.cupones where upper(btrim(codigo)) = upper(btrim(p_cupon_codigo)) limit 1;
    if found and c.activo
       and (c.vence_el is null or c.vence_el >= current_date)
       and (c.usos_max is null or c.usos_confirmados < c.usos_max) then
      v_dtipo := c.tipo; v_dvalor := c.valor; v_dlabel := c.codigo; v_dcid := c.id;
    end if;
  end if;
  -- 2) Sin cupón → mejor promo automática que cumpla la condición.
  if v_dtipo is null then
    select p.tipo, p.valor, 'Promo: ' || p.nombre
      into v_dtipo, v_dvalor, v_dlabel
    from public.promociones p
    where p.activo and (p.vence_el is null or p.vence_el >= current_date)
      and ((p.condicion_tipo = 'cantidad' and v_cant  >= p.condicion_valor)
        or (p.condicion_tipo = 'monto'    and v_bruto >= p.condicion_valor))
    order by (case when p.tipo = 'porcentaje' then round(v_bruto * p.valor / 100.0, 2) else least(p.valor, v_bruto) end) desc
    limit 1;
  end if;

  if v_dtipo = 'porcentaje' then v_desc := round(v_bruto * v_dvalor / 100.0, 2);
  elsif v_dtipo = 'monto' then v_desc := least(v_dvalor, v_bruto);
  end if;

  v_total := greatest(0, round(v_bruto - v_desc, 2)) + v_envio_intl;
  v_abono := case when v_pago <> '50' then v_total
                  -- Con tarjeta, el monto fijo para apartar también lleva la comisión.
                  when v_tarjeta and v_fijo is not null then least(v_total, public.precio_metodo(v_fijo, true) * v_cant)
                  else public.anticipo_linea(p_producto_codigo, v_cant, v_total) end;

  select (valor_json->>'tipo_cambio')::numeric into v_rate from public.configuracion where clave = 'moneda';

  insert into public.solicitudes (
    cliente_nombre, cliente_whatsapp, cliente_correo, cliente_ciudad, cliente_direccion,
    producto, producto_codigo, marca, talla, color, cantidad, precio_unitario, total,
    tipo_cambio, total_nio, envio, recargo, pago_tipo, abono, imagen,
    cupon_id, cupon_codigo, descuento, metodo_pago, envio_internacional, cliente_pais
  ) values (
    trim(p_nombre), trim(p_whatsapp), nullif(trim(p_correo), ''), nullif(trim(p_ciudad), ''), nullif(trim(p_direccion), ''),
    trim(p_producto), nullif(trim(p_producto_codigo), ''), nullif(trim(p_marca), ''), nullif(trim(p_talla), ''), nullif(trim(p_color), ''),
    v_cant, v_precio, v_total, v_rate, case when v_rate is not null then ceil(v_total * v_rate / 10.0) * 10 end,
    v_envio, v_recargo, v_pago, v_abono, nullif(trim(p_imagen), ''),
    case when v_desc > 0 then v_dcid else null end, case when v_desc > 0 then v_dlabel else null end, v_desc,
    case when v_tarjeta then 'tarjeta' else 'transferencia' end,
    v_envio_intl, case when v_intl then btrim(p_pais) end
  ) returning codigo into v_codigo;

  return v_codigo;
end;
$$;
revoke all on function public.crear_solicitud_publica(text, text, text, text, text, text, text, text, text, text, integer, numeric, text, numeric, text, text, text, text, text) from public;
grant execute on function public.crear_solicitud_publica(text, text, text, text, text, text, text, text, text, text, integer, numeric, text, numeric, text, text, text, text, text) to anon, authenticated;

-- Al confirmar el encargo (pasa a pedido): el envío internacional entra como línea del pedido, así
-- el total del pedido (que se calcula desde sus líneas) lo incluye y la factura lo muestra.
create or replace function public.solicitud_envio_internacional_al_confirmar()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not exists (select 1 from public.pedido_items i where i.pedido_id = new.pedido_id and i.notas = '__envio_internacional__') then
    insert into public.pedido_items (pedido_id, producto, categoria, cantidad, precio_unitario, notas)
    values (new.pedido_id, 'Envío internacional' || coalesce(' (' || nullif(btrim(new.cliente_pais), '') || ')', ''), 'Servicio', 1, new.envio_internacional, '__envio_internacional__');
  end if;
  return null;
end;
$$;
revoke all on function public.solicitud_envio_internacional_al_confirmar() from public, anon, authenticated;
drop trigger if exists solicitudes_envio_internacional on public.solicitudes;
create trigger solicitudes_envio_internacional
  after update of estado, pedido_id on public.solicitudes
  for each row
  when (new.estado = 'confirmada' and new.pedido_id is not null and coalesce(new.envio_internacional, 0) > 0)
  execute function public.solicitud_envio_internacional_al_confirmar();

-- Checkout (después de crear el pedido): el envío internacional aparte, para mostrarlo como su
-- propia línea en el resumen. Mismas funciones de 202612130002 + 'envio_internacional'.
create or replace function public.obtener_solicitud_publica(p_codigo text)
returns json language sql security definer stable set search_path = public, pg_temp as $$
  select json_build_object(
    'codigo', s.codigo, 'producto', s.producto, 'producto_codigo', s.producto_codigo,
    'marca', s.marca, 'talla', s.talla, 'color', s.color,
    'cantidad', s.cantidad, 'precio_unitario', s.precio_unitario,
    'total', s.total, 'abono', s.abono,
    'saldo', greatest(0, s.total - coalesce(s.abono, 0)),
    'pago_tipo', s.pago_tipo, 'envio', s.envio, 'metodo_pago', s.metodo_pago,
    'tipo_cambio', s.tipo_cambio, 'total_nio', s.total_nio,
    'abono_nio', case when s.tipo_cambio is not null then ceil(coalesce(s.abono,0)*s.tipo_cambio/10.0)*10 else null end,
    'estado', s.estado, 'imagen', s.imagen,
    'comprobante', (s.comprobante_url is not null),
    'pago_reportado', (s.pago_reportado_at is not null),
    'pedido_estado', (select p.estado from public.pedidos p where p.id = s.pedido_id),
    'internacional', position(',' in coalesce(s.cliente_ciudad, '')) > 0 or s.cliente_pais is not null,
    'envio_internacional', coalesce(s.envio_internacional, 0),
    'created_at', s.created_at, 'vence_at', s.vence_at
  ) from public.solicitudes s where s.codigo = upper(trim(p_codigo)) limit 1;
$$;

create or replace function public.obtener_solicitud_grupo(p_codigo text)
returns json language sql security definer stable set search_path = public, pg_temp as $$
  select coalesce(json_agg(json_build_object(
    'codigo', s.codigo, 'grupo_codigo', s.grupo_codigo,
    'producto', s.producto, 'producto_codigo', s.producto_codigo,
    'marca', s.marca, 'talla', s.talla, 'color', s.color,
    'cantidad', s.cantidad, 'precio_unitario', s.precio_unitario,
    'total', s.total, 'abono', s.abono,
    'saldo', greatest(0, s.total - coalesce(s.abono, 0)),
    'pago_tipo', s.pago_tipo, 'envio', s.envio, 'metodo_pago', s.metodo_pago,
    'tipo_cambio', s.tipo_cambio, 'total_nio', s.total_nio,
    'abono_nio', case when s.tipo_cambio is not null then ceil(coalesce(s.abono,0)*s.tipo_cambio/10.0)*10 else null end,
    'estado', s.estado,
    'imagen', s.imagen,
    'comprobante', (s.comprobante_url is not null),
    'pago_reportado', (s.pago_reportado_at is not null),
    'pedido_estado', (select p.estado from public.pedidos p where p.id = s.pedido_id),
    'internacional', position(',' in coalesce(s.cliente_ciudad, '')) > 0 or s.cliente_pais is not null,
    'envio_internacional', coalesce(s.envio_internacional, 0),
    'created_at', s.created_at, 'vence_at', s.vence_at
  ) order by s.created_at), '[]'::json)
  from public.solicitudes s
  where upper(trim(p_codigo)) in (upper(coalesce(s.grupo_codigo, '')), upper(s.codigo));
$$;

commit;
