// COMISIÓN DE POCKET (pagos con tarjeta). Pocket se queda este % de cada cobro con tarjeta: el
// cliente paga el monto completo (y así baja su saldo), pero a la cuenta llega menos. El panel
// registra la diferencia como gasto "Comisión tarjeta" para que el saldo de la cuenta muestre lo
// que de verdad entró. Distinto del 10 % de la tienda (eso es el descuento por transferencia).
export const COMISION_POCKET = 7.5

const r2 = (n: number) => Math.round(n * 100) / 100

// Cuánto se queda Pocket de un cobro (en la misma moneda que se le pase).
export function comisionPocket(monto: number) {
  return r2(Math.max(0, Number(monto) || 0) * COMISION_POCKET / 100)
}
// Lo que llega a la cuenta después de la comisión.
export function netoPocket(monto: number) {
  return r2((Number(monto) || 0) - comisionPocket(monto))
}
