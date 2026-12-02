-- HU-09 / G3P-81: motivo con el que el organizador cancela una actividad.
-- NULL mientras el evento no se haya cancelado.
ALTER TABLE eventos ADD COLUMN motivo_cancelacion TEXT
  CONSTRAINT evento_motivo_cancelacion_no_vacio CHECK (motivo_cancelacion IS NULL OR length(trim(motivo_cancelacion)) > 0);
