-- ENVÍO INCLUIDO EN EL PRECIO (Cargotrans hasta la casa del cliente).
-- Desde que se corre, cada pedido NUEVO de Nicaragua nace con entrega_costo = 0, que significa
-- "el precio ya trae el envío": WhatsApp, correo, /entrega/ y Mi cuenta lo dicen así y no lo cobran.
-- Los pedidos que ya existen no cambian. Los internacionales siguen a cotizar.
-- Se corre junto con la subida de US$15 de los precios del catálogo.
create or replace function public.pedido_envio_incluido()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare v_ciudad text; v_final text;
begin
  if tg_op = 'INSERT' then
    if new.entrega_costo is null then
      select c.ciudad into v_ciudad from public.clientes c where c.id = new.cliente_id;
      -- "Miami, Estados Unidos" = internacional; "Chichigalpa, Chinandega" = Nicaragua.
      v_final := translate(lower(btrim(regexp_replace(coalesce(v_ciudad, ''), '^.*,', ''))), 'áéíóúü', 'aeiouu');
      if position(',' in coalesce(v_ciudad, '')) = 0 or v_final in ('', 'nicaragua', 'managua', 'masaya', 'granada', 'carazo', 'rivas', 'leon',
         'chinandega', 'esteli', 'madriz', 'nueva segovia', 'matagalpa', 'jinotega', 'boaco', 'chontales', 'rio san juan', 'raccn', 'raccs',
         'costa caribe norte', 'costa caribe sur') then
        new.entrega_costo := 0;
      end if;
    end if;
  elsif old.entrega_costo = 0 and new.entrega_costo is distinct from 0
        and lower(coalesce(new.entrega_direccion->>'pais', 'nicaragua')) = 'nicaragua' then
    -- El cliente confirmó su dirección: sigue incluido (no se le pone la tarifa del departamento).
    new.entrega_costo := 0;
  end if;
  return new;
end;
$$;
revoke all on function public.pedido_envio_incluido() from public, anon, authenticated;

drop trigger if exists pedidos_envio_incluido on public.pedidos;
create trigger pedidos_envio_incluido
  before insert or update of entrega_costo on public.pedidos
  for each row execute function public.pedido_envio_incluido();

select count(*) as trigger_creado from pg_trigger where tgname = 'pedidos_envio_incluido';
