CREATE UNIQUE INDEX idx_reservas_activa_unica
ON reservas (evento_id, usuario_id)
WHERE estado IN ('confirmada', 'en_espera');

CREATE INDEX idx_reservas_evento_estado_creada_en
ON reservas (evento_id, estado, creada_en);
