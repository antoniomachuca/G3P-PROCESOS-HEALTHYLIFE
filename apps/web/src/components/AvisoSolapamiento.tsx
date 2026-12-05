// HU-16 / G3P-106: aviso visual en tarjeta y ficha cuando una reserva se rechaza por solapamiento horario.

export function AvisoSolapamiento({ mensaje }: { mensaje?: string | null }) {
  if (!mensaje) return null;

  return (
    <div className="aviso-solapamiento" role="alert">
      {mensaje}
    </div>
  );
}
