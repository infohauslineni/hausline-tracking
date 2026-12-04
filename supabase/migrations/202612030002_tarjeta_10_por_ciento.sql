-- PRECIO CON TARJETA: 10 % (antes 7.5 %). El dueño prefiere un número redondo: el precio con
-- tarjeta es precio ÷ 0.90 (redondeado hacia arriba al dólar: $100 → $112) y pagando con
-- transferencia el cliente tiene 10 % de descuento, que lo deja en el precio del catálogo ($100).
-- Pocket sigue cobrando 7.5 %, así que con tarjeta al negocio le queda un poco más.
-- Tiene que coincidir con HAUSLINE_TARJETA.comision en hausline-web/config.js.

update public.configuracion
set valor_json = jsonb_set(coalesce(valor_json, '{}'::jsonb), '{comision}', '10'::jsonb)
where clave = 'pago_tarjeta';
