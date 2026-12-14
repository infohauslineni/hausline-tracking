-- COBRAR POR CORREO: el cliente confirma su dirección, ve el total y sube el comprobante del saldo
-- desde /entrega/ (botón de los correos "Disponible", recordatorio de saldo y bodega).
alter table public.pedidos add column if not exists comprobante_saldo_url text;
alter table public.pedidos add column if not exists comprobante_saldo_at timestamptz;

create or replace function public.entrega_pedido_publico(p_codigo text, p_token text)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare p public.pedidos; c public.clientes; d public.direcciones_cliente; v_user uuid; v_linea numeric; v_costo numeric; v_saldo numeric;
  v_desde timestamptz; v_bodega numeric := 0; v_recibir boolean;
begin
  if p_token is null or p_token <> public.token_entrega_pedido(p_codigo) then return jsonb_build_object('ok', false, 'motivo', 'enlace'); end if;
  select * into p from public.pedidos where upper(codigo) = upper(btrim(p_codigo));
  if not found then return jsonb_build_object('ok', false, 'motivo', 'pedido'); end if;
  select * into c from public.clientes where id = p.cliente_id;
  v_user := c.user_id;
  if v_user is null and nullif(btrim(coalesce(c.correo, '')), '') is not null then
    select cc.user_id into v_user from public.cuentas_cliente cc
     where lower(cc.correo) = lower(btrim(c.correo)) and cc.verificada_at is not null limit 1;
  end if;
  if v_user is not null then
    select * into d from public.direcciones_cliente where user_id = v_user order by predeterminada desc, created_at limit 1;
  end if;
  select sum(i.cantidad * i.precio_unitario) into v_linea from public.pedido_items i where i.pedido_id = p.id and i.producto = 'Envío / delivery';
  v_saldo := greatest(0, coalesce(p.saldo, 0) - coalesce(v_linea, 0));
  v_costo := coalesce(nullif(v_linea, 0), p.entrega_costo, d.costo_delivery, c.costo_envio,
    public.tarifa_envio_usd(coalesce(p.entrega_direccion->>'departamento', d.departamento, c.departamento, c.ciudad)));
  -- Bodega: US$5 por día después de 2 de gracia; se detiene el día que subió el comprobante.
  v_recibir := position('[PAGA_AL_RECIBIR]' in coalesce(p.notas_internas, '')) > 0;
  if p.estado = 'disponible_entrega' and not v_recibir then
    select min(h.created_at) into v_desde from public.historial_pedidos h where h.pedido_id = p.id and h.estado_nuevo = 'disponible_entrega';
    if v_desde is not null then
      v_bodega := 5 * greatest(0, floor(extract(epoch from (coalesce(p.comprobante_saldo_at, now()) - v_desde)) / 86400) - 2);
    end if;
  end if;
  return jsonb_build_object('ok', true, 'codigo', p.codigo, 'estado', p.estado, 'nombre', split_part(coalesce(c.nombre, ''), ' ', 1),
    'direccion', coalesce(p.entrega_direccion->>'direccion', d.direccion, c.direccion),
    'referencia', coalesce(p.entrega_direccion->>'referencia', d.referencia),
    'departamento', coalesce(p.entrega_direccion->>'departamento', d.departamento, d.ciudad, c.departamento, c.ciudad),
    'costo_envio', v_costo, 'saldo', v_saldo, 'confirmada', p.entrega_solicitada_at is not null,
    'bodega', v_bodega, 'paga_al_recibir', v_recibir, 'comprobante', p.comprobante_saldo_at is not null,
    'puede_pagar', p.estado = 'disponible_entrega' and not v_recibir and v_saldo + coalesce(v_costo, 0) + v_bodega > 0.01,
    'tipo_cambio', coalesce((select nullif(valor_json->>'tipo_cambio', '')::numeric from public.configuracion where clave = 'moneda'), 37));
end;
$$;
revoke all on function public.entrega_pedido_publico(text, text) from public, anon, authenticated;
grant execute on function public.entrega_pedido_publico(text, text) to anon, authenticated, service_role;

-- Registra el comprobante ya subido al bucket privado. Solo con el código secreto del enlace.
create or replace function public.registrar_comprobante_saldo(p_codigo text, p_token text, p_ruta text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare p public.pedidos;
begin
  if p_token is null or p_token is distinct from public.token_entrega_pedido(p_codigo) then return jsonb_build_object('ok', false, 'motivo', 'enlace'); end if;
  select * into p from public.pedidos where upper(codigo) = upper(btrim(p_codigo)) for update;
  if not found then return jsonb_build_object('ok', false, 'motivo', 'pedido'); end if;
  if p.estado in ('entregado', 'cancelado', 'pagado') then return jsonb_build_object('ok', false, 'motivo', 'cerrado'); end if;
  if coalesce(p_ruta, '') !~ '^[A-Za-z0-9-]+/[0-9]{10,16}\.[a-z0-9]{2,5}$' or upper(split_part(p_ruta, '/', 1)) <> upper(p.codigo) then
    return jsonb_build_object('ok', false, 'motivo', 'archivo');
  end if;
  update public.pedidos set comprobante_saldo_url = p_ruta, comprobante_saldo_at = coalesce(comprobante_saldo_at, now()) where id = p.id;
  if not exists (select 1 from public.alertas a where a.pedido_id = p.id and a.tipo = 'comprobante_saldo' and not a.resuelta) then
    insert into public.alertas (pedido_id, tipo, titulo, descripcion, prioridad)
    values (p.id, 'comprobante_saldo', 'Comprobante recibido · ' || p.codigo, 'El cliente subió el comprobante de su saldo. Revíselo y registre el pago.', 'alta');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.registrar_comprobante_saldo(text, text, text) from public, anon, authenticated;
grant execute on function public.registrar_comprobante_saldo(text, text, text) to anon, authenticated;

-- Checkout: saber si el encargo es internacional (para no decir "envío gratis").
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
    'internacional', position(',' in coalesce(s.cliente_ciudad, '')) > 0,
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
    'internacional', position(',' in coalesce(s.cliente_ciudad, '')) > 0,
    'created_at', s.created_at, 'vence_at', s.vence_at
  ) order by s.created_at), '[]'::json)
  from public.solicitudes s
  where upper(trim(p_codigo)) in (upper(coalesce(s.grupo_codigo, '')), upper(s.codigo));
$$;

select count(*) as listo from pg_proc where proname = 'registrar_comprobante_saldo';
