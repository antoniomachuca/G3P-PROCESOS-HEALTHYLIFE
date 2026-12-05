-- HU-18 / G3P-85: recordatorios previos al inicio de la actividad.
CREATE TABLE notificaciones (
  id TEXT PRIMARY KEY,
  tipo TEXT NOT NULL,
  usuario_id TEXT NOT NULL,
  evento_id TEXT NOT NULL REFERENCES eventos(id),
  reserva_id TEXT NOT NULL REFERENCES reservas(id),
  titulo TEXT NOT NULL,
  mensaje TEXT NOT NULL,
  inicio TEXT NOT NULL,
  punto_encuentro TEXT NOT NULL,
  lugar TEXT NOT NULL,
  material TEXT NOT NULL,
  creada_en TEXT NOT NULL,
  CONSTRAINT notificacion_id_prefijo CHECK (id LIKE 'ntf_%' AND length(id) > 4),
  CONSTRAINT notificacion_tipo CHECK (tipo IN ('recordatorio_24h')),
  CONSTRAINT notificacion_material_json CHECK (json_valid(material) AND json_type(material) = 'array'),
  CONSTRAINT notificacion_unica_por_reserva UNIQUE (reserva_id, tipo)
) STRICT;

CREATE INDEX idx_notificaciones_usuario_id ON notificaciones (usuario_id);
