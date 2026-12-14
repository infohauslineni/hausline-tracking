-- PEDIDOS ORIGINALES: LA LLEGADA ESTIMADA ES LA QUE PONES TÚ (2026-12-11).
-- La fecha automática (hoy + los días de cada etapa, contando fabricación y control de calidad) no
-- sirve para un producto original comprado en una tienda en línea: llega cuando la tienda lo manda.
-- Antes, al crear un original con llegada el 24, la base la cambiaba sola (p. ej. al 6 de enero).
-- Ahora, en un pedido original la "Llegada estimada" queda como la escribas en el panel: no se
-- recalcula al crear el pedido, al agregar sus productos, al cambiar de etapa ni en el recálculo
-- diario. (Igual que todos: si ya está en País de destino y la fecha pasó, se corre de a 3 días.)
-- Los pedidos normales siguen igual.
-- Requiere 202612110001_pedido_original.sql. Es seguro correrlo de nuevo.

-- 1) Al crear el pedido o cambiar de etapa.
create or replace function public.actualizar_estimacion_al_cambiar_estado()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare v_activo boolean := true;
begin
  -- Original: la llegada estimada es la que se escribió en el panel; no se recalcula.
  if coalesce(new.es_original, false) then return new; end if;
  select coalesce((valor_json ->> 'activo')::boolean, true) into v_activo from public.configuracion where clave = 'estimaciones';
  if coalesce(v_activo, true) and (tg_op = 'INSERT' or old.estado is distinct from new.estado) then
    new.fecha_estimada := public.calcular_fecha_estimada_dinamica(new.estado) + coalesce(public.ajuste_preparacion(new.id, new.estado), 0);
  end if;
  return new;
end;
$$;

-- 2) Al agregar los productos de un pedido recién creado.
create or replace function public.estimacion_por_productos()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.pedidos p
     set fecha_estimada = public.calcular_fecha_estimada_dinamica(p.estado) + public.ajuste_preparacion(p.id, p.estado)
   where p.id = new.pedido_id
     and p.estado in ('pedido_confirmado', 'en_preparacion')
     and not coalesce(p.es_original, false)
     and p.created_at > now() - interval '12 hours'
     and public.calcular_fecha_estimada_dinamica(p.estado) is not null
     and p.fecha_estimada is distinct from public.calcular_fecha_estimada_dinamica(p.estado) + public.ajuste_preparacion(p.id, p.estado);
  return new;
exception when others then
  return new;
end;
$$;
revoke all on function public.estimacion_por_productos() from public, anon, authenticated;

-- 3) Recálculo diario.
create or replace function public.recalcular_fechas_estimadas()
returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_hoy date := (now() at time zone 'America/Managua')::date;
  v_actualizadas integer := 0;
begin
  if coalesce(auth.role(), '') not in ('service_role', '') and not public.usuario_activo() then raise exception 'No autorizado' using errcode = '42501'; end if;

  with base as (
    select p.id,
           (public.calcular_fecha_estimada_dinamica(p.estado) - current_date) + coalesce(public.ajuste_preparacion(p.id, p.estado), 0) as dias,
           coalesce(
             (select (max(h.created_at) at time zone 'America/Managua')::date
                from public.historial_pedidos h
               where h.pedido_id = p.id and h.estado_nuevo = p.estado),
             p.fecha_pedido::date,
             v_hoy
           ) as entrada
      from public.pedidos p
     where p.activo
       and not coalesce(p.es_original, false)
       and p.estado not in ('cancelado', 'entregado', 'llego_nicaragua', 'disponible_entrega', 'pagado', 'empaquetado')
  ), calc as (
    select b.id,
           case
             when b.dias is null then null
             when b.entrada + b.dias > v_hoy then b.entrada + b.dias
             else (b.entrada + b.dias) + 3 * ceil((v_hoy - (b.entrada + b.dias) + 1) / 3.0)::integer
           end as nueva
      from base b
  )
  update public.pedidos p set fecha_estimada = greatest(coalesce(p.fecha_estimada, c.nueva), c.nueva)
    from calc c
   where p.id = c.id and c.nueva is not null
     and p.fecha_estimada is distinct from greatest(coalesce(p.fecha_estimada, c.nueva), c.nueva);
  get diagnostics v_actualizadas = row_count;

  return v_actualizadas + public.posponer_entregas_pais_destino();
end;
$$;
revoke all on function public.recalcular_fechas_estimadas() from public, anon;
grant execute on function public.recalcular_fechas_estimadas() to authenticated, service_role;
