import { useCallback, useEffect, useState } from 'react';
import { cargarEventos } from '../api';
import {
  DEPORTES_FILTRO,
  DIAS_SEMANA_FILTRO,
  FRANJAS_HORARIAS_FILTRO,
  MENSAJE_SIN_EVENTOS_CATEGORIA,
  MENSAJE_SIN_EVENTOS_HORARIO,
  MENSAJE_SIN_EVENTOS_NIVEL,
  NIVELES_FILTRO,
  NOMBRE_DEPORTE,
  NOMBRE_DIA_SEMANA,
  NOMBRE_FRANJA_HORARIA,
  NOMBRE_NIVEL,
  alternarFiltroDeporte,
  alternarFiltroDia,
  alternarFiltroFranja,
  alternarFiltroNivel,
  filtrarEventosCatalogo,
} from '../formato';
import type { Deporte, DiaSemana, Evento, FranjaHoraria, Nivel } from '../tipos';
import { TarjetaEvento } from './TarjetaEvento';

type Estado =
  | { tipo: 'cargando' }
  | { tipo: 'error' }
  | { tipo: 'listo'; eventos: Evento[] };

export type CatalogoEventosProps = {
  eventosIniciales?: Evento[];
  deporteInicial?: Deporte | 'todos';
  nivelInicial?: Nivel | 'todos';
  diasIniciales?: DiaSemana[];
  franjaInicial?: FranjaHoraria | 'todas';
  campusActivo?: string;
  nivelActivo?: Nivel | 'todos';
  consultaActiva?: string;
  onCambioDeporte?: (deporte: Deporte | 'todos') => void;
  onCambioNivel?: (nivel: Nivel | 'todos') => void;
  onCambioDias?: (dias: DiaSemana[]) => void;
  onCambioFranja?: (franja: FranjaHoraria | 'todas') => void;
};

export function CatalogoEventos({
  eventosIniciales,
  deporteInicial = 'todos',
  nivelInicial = 'todos',
  diasIniciales = [],
  franjaInicial = 'todas',
  campusActivo,
  nivelActivo: nivelActivoProp,
  consultaActiva = '',
  onCambioDeporte,
  onCambioNivel,
  onCambioDias,
  onCambioFranja,
}: CatalogoEventosProps = {}) {
  const [estado, setEstado] = useState<Estado>(
    eventosIniciales ? { tipo: 'listo', eventos: eventosIniciales } : { tipo: 'cargando' },
  );
  const [deporteActivo, setDeporteActivo] = useState<Deporte | 'todos'>(deporteInicial);
  const [nivelEstado, setNivelEstado] = useState<Nivel | 'todos'>(nivelActivoProp ?? nivelInicial);
  const [diasActivos, setDiasActivos] = useState<DiaSemana[]>(diasIniciales);
  const [franjaActiva, setFranjaActiva] = useState<FranjaHoraria | 'todas'>(franjaInicial);
  const nivelActivo = nivelActivoProp !== undefined ? nivelActivoProp : nivelEstado;

  const cargar = useCallback(() => {
    if (eventosIniciales) return;
    setEstado({ tipo: 'cargando' });
    cargarEventos()
      .then((eventos) => setEstado({ tipo: 'listo', eventos }))
      .catch(() => setEstado({ tipo: 'error' }));
  }, [eventosIniciales]);

  useEffect(cargar, [cargar]);

  const seleccionarDeporte = (deporte: Deporte | 'todos') => {
    const siguiente = alternarFiltroDeporte(deporteActivo, deporte);
    setDeporteActivo(siguiente);
    onCambioDeporte?.(siguiente);
  };

  const seleccionarNivel = (nivel: Nivel | 'todos') => {
    const siguiente = alternarFiltroNivel(nivelActivo, nivel);
    setNivelEstado(siguiente);
    onCambioNivel?.(siguiente);
  };

  const seleccionarDia = (dia: DiaSemana | 'todos') => {
    const siguiente = alternarFiltroDia(diasActivos, dia);
    setDiasActivos(siguiente);
    onCambioDias?.(siguiente);
  };

  const seleccionarFranja = (franja: FranjaHoraria | 'todas') => {
    const siguiente = alternarFiltroFranja(franjaActiva, franja);
    setFranjaActiva(siguiente);
    onCambioFranja?.(siguiente);
  };

  const eventosFiltrados =
    estado.tipo === 'listo'
      ? filtrarEventosCatalogo(estado.eventos, {
          deporte: deporteActivo,
          campus: campusActivo,
          nivel: nivelActivo,
          dias: diasActivos,
          franja: franjaActiva,
          consulta: consultaActiva,
        })
      : [];
  const total = eventosFiltrados.length;

  return (
    <section className="catalogo" id="catalogo" aria-labelledby="titulo-catalogo">
      <div className="catalogo__cabecera">
        <div>
          <span className="catalogo__sobretitulo">Convocatorias Disponibles</span>
          <h2 id="titulo-catalogo" className="catalogo__titulo">
            Catálogo de Actividades
          </h2>
        </div>
        {estado.tipo === 'listo' && (
          <p className="catalogo__contador">
            <span className="punto punto--verde" />
            Mostrando <strong>{total}</strong> {total === 1 ? 'actividad abierta' : 'actividades abiertas'}
          </p>
        )}
      </div>

      <div className="filtros-seccion">
        <div className="filtros-grupo">
          <span className="filtros-grupo__etiqueta">Modalidad deportiva:</span>
          <div className="filtros-deporte" role="group" aria-label="Filtrar por deporte">
            {DEPORTES_FILTRO.map((deporte) => {
              const activo = deporteActivo === deporte;
              return (
                <button
                  key={deporte}
                  type="button"
                  className={activo ? 'filtro filtro--activo' : 'filtro'}
                  aria-pressed={activo}
                  onClick={() => seleccionarDeporte(deporte)}
                >
                  {deporte === 'todos' ? 'Todos los deportes' : NOMBRE_DEPORTE[deporte]}
                </button>
              );
            })}
          </div>
        </div>

        <div className="filtros-grupo">
          <span className="filtros-grupo__etiqueta">Nivel de exigencia física:</span>
          <div className="filtros-nivel" role="group" aria-label="Filtrar por nivel de exigencia">
            {NIVELES_FILTRO.map((nivel) => {
              const activo = nivelActivo === nivel;
              return (
                <button
                  key={nivel}
                  type="button"
                  className={activo ? 'filtro filtro--activo' : 'filtro'}
                  aria-pressed={activo}
                  onClick={() => seleccionarNivel(nivel)}
                >
                  {nivel === 'todos' ? 'Todos los niveles' : NOMBRE_NIVEL[nivel]}
                </button>
              );
            })}
          </div>
        </div>

        <div className="filtros-grupo">
          <span className="filtros-grupo__etiqueta">Días de la semana:</span>
          <div className="filtros-dias" role="group" aria-label="Filtrar por días de la semana">
            {DIAS_SEMANA_FILTRO.map((dia) => {
              const activo = dia === 'todos' ? diasActivos.length === 0 : diasActivos.includes(dia);
              return (
                <button
                  key={dia}
                  type="button"
                  className={activo ? 'filtro filtro--activo' : 'filtro'}
                  aria-pressed={activo}
                  onClick={() => seleccionarDia(dia)}
                >
                  {dia === 'todos' ? 'Todos los días' : NOMBRE_DIA_SEMANA[dia]}
                </button>
              );
            })}
          </div>
        </div>

        <div className="filtros-grupo">
          <span className="filtros-grupo__etiqueta">Franja horaria:</span>
          <div className="filtros-franja" role="group" aria-label="Filtrar por franja horaria">
            {FRANJAS_HORARIAS_FILTRO.map((franja) => {
              const activo = franjaActiva === franja;
              return (
                <button
                  key={franja}
                  type="button"
                  className={activo ? 'filtro filtro--activo' : 'filtro'}
                  aria-pressed={activo}
                  onClick={() => seleccionarFranja(franja)}
                >
                  {franja === 'todas' ? 'Todas las franjas' : NOMBRE_FRANJA_HORARIA[franja]}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {estado.tipo === 'cargando' && (
        <p className="mensaje" role="status">
          Cargando actividades…
        </p>
      )}

      {estado.tipo === 'error' && (
        <div className="mensaje mensaje--error" role="alert">
          <p>No se han podido cargar las actividades. Comprueba tu conexión e inténtalo de nuevo.</p>
          <button type="button" className="boton boton--primario boton--auto" onClick={cargar}>
            Reintentar
          </button>
        </div>
      )}

      {estado.tipo === 'listo' && total === 0 && (
        <div className="mensaje estado-pagina" role="status">
          <p>
            {diasActivos.length > 0 || franjaActiva !== 'todas'
              ? MENSAJE_SIN_EVENTOS_HORARIO
              : nivelActivo !== 'todos'
                ? MENSAJE_SIN_EVENTOS_NIVEL
                : MENSAJE_SIN_EVENTOS_CATEGORIA}
          </p>
          <div className="acciones-estado-vacio">
            {diasActivos.length > 0 && (
              <button
                type="button"
                className="boton boton--secundario boton--auto"
                onClick={() => seleccionarDia('todos')}
              >
                Ver todos los días
              </button>
            )}
            {franjaActiva !== 'todas' && (
              <button
                type="button"
                className="boton boton--secundario boton--auto"
                onClick={() => seleccionarFranja('todas')}
              >
                Ver todas las franjas
              </button>
            )}
            {nivelActivo !== 'todos' && (
              <button
                type="button"
                className="boton boton--secundario boton--auto"
                onClick={() => seleccionarNivel('todos')}
              >
                Ver todos los niveles
              </button>
            )}
            {deporteActivo !== 'todos' && (
              <button
                type="button"
                className="boton boton--secundario boton--auto"
                onClick={() => seleccionarDeporte('todos')}
              >
                Ver todos los deportes
              </button>
            )}
            {(nivelActivo !== 'todos' || deporteActivo !== 'todos' || diasActivos.length > 0 || franjaActiva !== 'todas') && (
              <button
                type="button"
                className="boton boton--primario boton--auto"
                onClick={() => {
                  seleccionarNivel('todos');
                  seleccionarDeporte('todos');
                  seleccionarDia('todos');
                  seleccionarFranja('todas');
                }}
              >
                Restablecer todos los filtros
              </button>
            )}
          </div>
        </div>
      )}

      {estado.tipo === 'listo' && total > 0 && (
        <div className="rejilla">
          {eventosFiltrados.map((evento) => (
            <TarjetaEvento key={evento.id} evento={evento} />
          ))}
        </div>
      )}
    </section>
  );
}
