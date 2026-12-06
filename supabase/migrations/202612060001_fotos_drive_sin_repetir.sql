-- FOTOS A DRIVE SIN REPETIR. Cada foto (control de calidad, empaque…) guarda cuándo se subió a
-- Google Drive; al reenviar el QC de un producto solo se suben las fotos nuevas.
alter table public.archivos_pedido add column if not exists drive_at timestamptz;

-- Las fotos de calidad que YA se enviaron (y por eso ya están en Drive) quedan marcadas,
-- para que no se vuelvan a subir la próxima vez.
update public.archivos_pedido a set drive_at = now()
where a.drive_at is null and a.visible_cliente and a.tipo = 'control_calidad' and (
  (a.pedido_item_id is not null and exists (select 1 from public.pedido_items i where i.id = a.pedido_item_id and i.qc_enviado_at is not null))
  or (a.pedido_item_id is null and exists (select 1 from public.pedidos p where p.id = a.pedido_id and p.qc_general_enviado_at is not null))
);
