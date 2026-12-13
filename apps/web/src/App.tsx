import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ApiError, actualizarEvento, buscarEventosPorUbicacion, cancelarEvento, cancelarInscripcion, cargarEventos, consultarInscripcionesUsuario, reservarPlaza } from "./api";
import type { BusquedaUbicacion, Deporte, DiaSemana, Evento, EventoConDistancia, FranjaHoraria, Nivel, ReservaUsuario } from "./tipos";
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
  RADIO_POR_DEFECTO_KM,
  alternarFiltroDeporte,
  alternarFiltroDia,
  alternarFiltroFranja,
  alternarFiltroNivel,
  filtrarEventosCatalogo,
  textoBusquedaActiva,
  textoDistancia,
  textoSinResultadosUbicacion,
  validarBusquedaUbicacion,
} from "./formato";
import { FormularioEvento } from "./FormularioEvento";
import { BotonCancelarEvento } from "./components/BotonCancelarEvento";
import { inscripcionCerrada } from "./cancelacion";
import { combinarReservasConPromocion, formatearAvisoPromocion } from "./promocion";
import { esErrorDeSolapamiento, mensajeErrorReserva } from "./solapamiento";
import { AvisoSolapamiento } from "./components/AvisoSolapamiento";
import { BotonCancelarInscripcion } from "./components/BotonCancelarInscripcion";
import { BotonExportarCalendario } from "./components/BotonExportarCalendario";
import { puedeExportarCalendario } from "./calendario";
import { BotonReserva, formatearTurnoListaEspera } from "./components/BotonReserva";
import { FormularioEdicionEvento } from "./components/FormularioEdicionEvento";
import { PanelAccionesEvento } from "./components/PanelAccionesEvento";
import { PanelHistorico } from "./components/PanelHistorico";
import { PanelMisActividades } from "./components/PanelMisActividades";
import { PanelPaseLista } from "./components/PanelPaseLista";
import { BotonAvisos, PanelNotificaciones, useNotificaciones } from "./components/PanelNotificaciones";



const USUARIO_DEMO = import.meta.env.VITE_DEMO_USER_ID ?? "usr_mock_010";
const IMAGEN_DEMO: Partial<Record<Deporte, string>> = {
  padel: "/img/eventos/padel-demo.jpg",
  running: "/img/eventos/running-demo.jpg",
};
const DEPORTES = DEPORTES_FILTRO;

type Aviso = { tipo: "exito" | "error"; texto: string };

function fechaCompleta(valor: string): string {
  return new Intl.DateTimeFormat("es-ES", {
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(new Date(valor));
}

function hora(valor: string): string {
  return new Intl.DateTimeFormat("es-ES", { hour: "2-digit", minute: "2-digit" }).format(new Date(valor));
}

function App() {
  const [eventos, setEventos] = useState<Evento[]>([]);
  const [cargando, setCargando] = useState(true);
  const [errorCarga, setErrorCarga] = useState("");
  const [consulta, setConsulta] = useState("");
  const [deporteActivo, setDeporteActivo] = useState<Deporte | "todos">("todos");
  const [nivelActivo, setNivelActivo] = useState<Nivel | "todos">("todos");
  const [diasActivos, setDiasActivos] = useState<DiaSemana[]>([]);
  const [franjaActiva, setFranjaActiva] = useState<FranjaHoraria | "todas">("todas");
  const [eventoSeleccionado, setEventoSeleccionado] = useState<Evento | null>(null);
  const [creandoEvento, setCreandoEvento] = useState(false);
  const [editandoId, setEditandoId] = useState<string | null>(null);
  const [viendoMisActividades, setViendoMisActividades] = useState(false);
  const [viendoHistorico, setViendoHistorico] = useState(false);
  const [viendoAvisos, setViendoAvisos] = useState(false);
  const botonAvisosRef = useRef<HTMLButtonElement>(null);
  // HU-18 / G3P-86: carga los avisos al entrar y los vuelve a pedir cada 60 s (limpieza al desmontar).
  const avisos = useNotificaciones(USUARIO_DEMO);
  const [reservandoId, setReservandoId] = useState("");
  const [reservas, setReservas] = useState<Record<string, ReservaUsuario>>({});
  const reservasRef = useRef<Record<string, ReservaUsuario>>({});
  const eventosRef = useRef<Evento[]>([]);
  const [solapamientoPorEvento, setSolapamientoPorEvento] = useState<Record<string, string>>({});
  const [aviso, setAviso] = useState<Aviso | null>(null);
  const [scrollPrevio, setScrollPrevio] = useState(0);
  const [ubicacionTexto, setUbicacionTexto] = useState("");
  const [radioTexto, setRadioTexto] = useState(RADIO_POR_DEFECTO_KM);
  const [buscando, setBuscando] = useState(false);
  const [errorBusqueda, setErrorBusqueda] = useState("");
  const [resultadosUbicacion, setResultadosUbicacion] = useState<EventoConDistancia[] | null>(null);
  const [busquedaActiva, setBusquedaActiva] = useState<BusquedaUbicacion | null>(null);

  async function actualizarCatalogo() {
    setCargando(true);
    setErrorCarga("");
    try {
      const lista = await cargarEventos();
      setEventos(lista);
      setEventoSeleccionado((actual) => (actual ? lista.find((evento) => evento.id === actual.id) ?? null : null));
    } catch {
      setErrorCarga("No se pudo conectar con el servicio de actividades. Comprueba que la API esté iniciada.");
    } finally {
      setCargando(false);
    }
  }

  // HU-05: busca por municipio o código postal y radio en km. Los textos los valida la API.
  async function buscarPorUbicacion(envio: FormEvent<HTMLFormElement>) {
    envio.preventDefault();
    if (buscando) return;
    const problema = validarBusquedaUbicacion(ubicacionTexto, radioTexto);
    if (problema) {
      setErrorBusqueda(problema);
      return;
    }
    setBuscando(true);
    setErrorBusqueda("");
    try {
      const resultado = await buscarEventosPorUbicacion(ubicacionTexto, radioTexto);
      setResultadosUbicacion(resultado.eventos);
      setBusquedaActiva(resultado.busqueda);
    } catch (error) {
      setResultadosUbicacion(null);
      setBusquedaActiva(null);
      setErrorBusqueda(
        error instanceof ApiError ? error.message : "No se pudo conectar con el servicio de actividades. Comprueba que la API esté iniciada.",
      );
    } finally {
      setBuscando(false);
    }
  }

  function quitarBusquedaUbicacion() {
    setResultadosUbicacion(null);
    setBusquedaActiva(null);
    setErrorBusqueda("");
  }

  useEffect(() => {
    reservasRef.current = reservas;
  }, [reservas]);

  useEffect(() => {
    eventosRef.current = eventos;
  }, [eventos]);

  // HU-15 / G3P-121: sincroniza las inscripciones activas y detecta promociones de lista de espera a plaza confirmada.
  const sincronizarReservas = useCallback(async () => {
    const mapa = await consultarInscripcionesUsuario(USUARIO_DEMO);
    if (!mapa) return;
    const { reservas: combinadas, eventosPromovidos } = combinarReservasConPromocion(reservasRef.current, mapa);
    reservasRef.current = combinadas;
    setReservas(combinadas);

    if (eventosPromovidos.length > 0) {
      const lista = await cargarEventos().catch(() => null);
      const catalogoActual = lista ?? eventosRef.current;
      if (lista) {
        setEventos(lista);
        setEventoSeleccionado((actual) => (actual ? lista.find((evento) => evento.id === actual.id) ?? null : null));
      }
      const eventosConTitulo = eventosPromovidos.map((id) => {
        const encontrado = catalogoActual.find((evento) => evento.id === id);
        return { id, titulo: encontrado?.titulo ?? "tu actividad" };
      });
      const textoAviso = formatearAvisoPromocion(eventosConTitulo);
      if (textoAviso) {
        setAviso({ tipo: "exito", texto: textoAviso });
      }
    }
  }, []);

  useEffect(() => {
    void actualizarCatalogo();
    void sincronizarReservas();
  }, [sincronizarReservas]);

  const tieneEnEspera = Object.values(reservas).some((reserva) => reserva.estado === "en_espera");

  useEffect(() => {
    if (!tieneEnEspera) return;
    const alVolver = () => {
      if (document.visibilityState === "visible") {
        void sincronizarReservas();
      }
    };
    const alEnfocar = () => {
      void sincronizarReservas();
    };
    const intervalo = window.setInterval(() => {
      void sincronizarReservas();
    }, 15_000);
    window.addEventListener("focus", alEnfocar);
    document.addEventListener("visibilitychange", alVolver);
    return () => {
      window.clearInterval(intervalo);
      window.removeEventListener("focus", alEnfocar);
      document.removeEventListener("visibilitychange", alVolver);
    };
  }, [tieneEnEspera, sincronizarReservas]);

  useEffect(() => {
    if (!aviso) return;
    const temporizador = window.setTimeout(() => setAviso(null), 5000);
    return () => window.clearTimeout(temporizador);
  }, [aviso]);

  async function gestionarReserva(evento: Evento) {
    if (reservandoId || reservas[evento.id] || inscripcionCerrada(evento.fechaLimiteInscripcion)) return;
    setReservandoId(evento.id);
    setAviso(null);
    setSolapamientoPorEvento((actuales) => {
      if (!(evento.id in actuales)) return actuales;
      const siguientes = { ...actuales };
      delete siguientes[evento.id];
      return siguientes;
    });

    try {
      const resultado = await reservarPlaza(evento.id, USUARIO_DEMO);
      const nuevaReserva: ReservaUsuario = {
        estado: resultado.estado,
        turno: resultado.turno ?? null,
      };
      setEventos((actuales) =>
        actuales.map((actual) =>
          actual.id === evento.id ? { ...actual, plazasDisponibles: resultado.plazasDisponibles } : actual,
        ),
      );
      setEventoSeleccionado((actual) =>
        actual?.id === evento.id ? { ...actual, plazasDisponibles: resultado.plazasDisponibles } : actual,
      );
      setReservas((actuales) => ({ ...actuales, [evento.id]: nuevaReserva }));
      const textoTurno = formatearTurnoListaEspera(nuevaReserva.turno);
      setAviso({
        tipo: "exito",
        texto:
          resultado.estado === "confirmada"
            ? `Plaza confirmada para «${evento.titulo}».`
            : textoTurno
              ? `Reserva registrada como «En Espera» en «${evento.titulo}» (${textoTurno}).`
              : `Reserva registrada como «En Espera» en «${evento.titulo}».`,
      });
    } catch (error) {
      if (esErrorDeSolapamiento(error)) {
        const texto = mensajeErrorReserva(error);
        setSolapamientoPorEvento((actuales) => ({ ...actuales, [evento.id]: texto }));
        setAviso({ tipo: "error", texto });
      } else if (error instanceof ApiError && error.status === 409) {
        setAviso({
          tipo: "error",
          texto: error.message || "El aforo ha cambiado. Hemos actualizado las plazas disponibles.",
        });
        await actualizarCatalogo();
        await sincronizarReservas();
      } else {
        setAviso({
          tipo: "error",
          texto: mensajeErrorReserva(error),
        });
      }
    } finally {
      setReservandoId("");
    }
  }

  async function gestionarCancelacion(eventoId: string) {
    setAviso(null);
    try {
      const resultado = await cancelarInscripcion(eventoId, USUARIO_DEMO);
      setReservas((actuales) => {
        const nuevo = { ...actuales };
        delete nuevo[eventoId];
        return nuevo;
      });
      setSolapamientoPorEvento({});
      setEventos((actuales) =>
        actuales.map((actual) =>
          actual.id === eventoId ? { ...actual, plazasDisponibles: resultado.plazasDisponibles } : actual,
        ),
      );
      setEventoSeleccionado((actual) =>
        actual?.id === eventoId ? { ...actual, plazasDisponibles: resultado.plazasDisponibles } : actual,
      );
      setAviso({
        tipo: "exito",
        texto: resultado.mensaje || "Inscripción cancelada correctamente.",
      });
    } catch (error) {
      setAviso({
        tipo: "error",
        texto: error instanceof ApiError ? error.message : "No se ha podido cancelar la inscripción.",
      });
    }
  }

  // HU-09 / G3P-80: el organizador cancela con motivo. Si la API falla, el error sube al modal, que sigue abierto.
  async function gestionarCancelacionEvento(eventoId: string, motivo: string) {
    const cancelado = await cancelarEvento(eventoId, motivo, USUARIO_DEMO);
    // Se oculta del catálogo activo y se olvida la inscripción local: la API libera las plazas.
    setEventos((actuales) => actuales.filter((actual) => actual.id !== eventoId));
    // Con una búsqueda por ubicación activa, la lista sale de sus resultados: también se quita de ahí.
    setResultadosUbicacion((actuales) => actuales && actuales.filter((actual) => actual.id !== eventoId));
    setReservas((actuales) => {
      const nuevo = { ...actuales };
      delete nuevo[eventoId];
      return nuevo;
    });
    setEventoSeleccionado(null);
    setAviso({ tipo: "exito", texto: `Actividad «${cancelado.titulo}» cancelada. Se ha informado a los inscritos.` });
  }

  // Con una búsqueda por ubicación activa, la lista parte de sus resultados, pero con los datos
  // más recientes del catálogo (plazas tras reservar o cancelar) y conservando la distancia.
  const eventosBase: Array<Evento & { distanciaKm?: number }> = resultadosUbicacion
    ? resultadosUbicacion.map((resultado) => ({
        ...(eventos.find((actual) => actual.id === resultado.id) ?? resultado),
        distanciaKm: resultado.distanciaKm,
      }))
    : eventos;
  const eventosFiltrados = filtrarEventosCatalogo(eventosBase, {
    deporte: deporteActivo,
    nivel: nivelActivo,
    dias: diasActivos,
    franja: franjaActiva,
    consulta,
  });
  const plazasTotales = eventos.reduce((suma, evento) => suma + evento.plazasDisponibles, 0);

  return (
    <div className="app-shell">
      <header className="barra-superior">
        <a className="marca" href="#catalogo" onClick={() => { setEventoSeleccionado(null); setViendoMisActividades(false); setViendoHistorico(false); setViendoAvisos(false); }} aria-label="URJC Healthy Life, catálogo">
          <span className="marca__siglas">URJC</span>
          <span className="marca__separador" />
          <span className="marca__nombre">Healthy Life</span>
        </a>
        <nav className="navegacion" aria-label="Navegación principal">
          <a className={!eventoSeleccionado && !creandoEvento && !viendoMisActividades && !viendoHistorico && !viendoAvisos ? "navegacion__activo" : ""} href="#catalogo" onClick={() => { setEventoSeleccionado(null); setCreandoEvento(false); setEditandoId(null); setViendoMisActividades(false); setViendoHistorico(false); setViendoAvisos(false); }}>
            Actividades
          </a>
          <a className={!eventoSeleccionado && !creandoEvento && viendoMisActividades ? "navegacion__activo" : ""} href="#mis-actividades" onClick={() => { setEventoSeleccionado(null); setCreandoEvento(false); setEditandoId(null); setViendoHistorico(false); setViendoAvisos(false); setViendoMisActividades(true); }}>
            Mis actividades
          </a>
          <a className={!eventoSeleccionado && !creandoEvento && viendoHistorico ? "navegacion__activo" : ""} href="#historico" onClick={() => { setEventoSeleccionado(null); setCreandoEvento(false); setEditandoId(null); setViendoMisActividades(false); setViendoAvisos(false); setViendoHistorico(true); }}>
            Histórico
          </a>
          <BotonAvisos
            ref={botonAvisosRef}
            estado={avisos.estado}
            activo={!eventoSeleccionado && !creandoEvento && !editandoId && viendoAvisos}
            onAbrir={() => { setEventoSeleccionado(null); setCreandoEvento(false); setEditandoId(null); setViendoMisActividades(false); setViendoHistorico(false); setViendoAvisos(true); }}
          />
          <button className="boton boton--primario" style={{ minHeight: '34px', padding: '6px 12px', fontSize: '13px' }} onClick={() => { setEventoSeleccionado(null); setEditandoId(null); setViendoMisActividades(false); setViendoHistorico(false); setViendoAvisos(false); setCreandoEvento(true); }}>
            Publicar actividad
          </button>
        </nav>
        <span className="entorno-demo">Entorno de demostración</span>
      </header>

      {editandoId ? (
        <FormularioEdicionEvento
          eventoId={editandoId}
          onGuardar={async (eventoId, cuerpo) => {
            // Si la API rechaza el cambio, el error sube al formulario, que muestra el modal o la alerta.
            const actualizado = await actualizarEvento(eventoId, cuerpo, USUARIO_DEMO);
            setEventos((actuales) =>
              actuales
                .map((actual) => (actual.id === actualizado.id ? actualizado : actual))
                .sort((a, b) => new Date(a.inicio).getTime() - new Date(b.inicio).getTime()),
            );
            setEventoSeleccionado((actual) => (actual?.id === actualizado.id ? actualizado : actual));
            setEditandoId(null);
            setAviso({ tipo: "exito", texto: `Cambios guardados en «${actualizado.titulo}».` });
          }}
          onCancelar={() => setEditandoId(null)}
        />
      ) : creandoEvento ? (
        <FormularioEvento 
          onCreado={(nuevos) => {
            setEventos(prev => [...prev, ...nuevos].sort((a, b) => new Date(a.inicio).getTime() - new Date(b.inicio).getTime()));
            setCreandoEvento(false);
            setAviso({
              tipo: "exito",
              texto: nuevos.length > 1
                ? `Se han publicado ${nuevos.length} sesiones de «${nuevos[0].titulo}».`
                : "¡Actividad publicada correctamente!",
            });
          }} 
          onCancelar={() => setCreandoEvento(false)} 
        />
      ) : eventoSeleccionado ? (
        <main className="contenido contenido--ficha">
          <button className="enlace-volver" type="button" onClick={() => { setEventoSeleccionado(null); if (!viendoMisActividades && !viendoHistorico) requestAnimationFrame(() => window.scrollTo(0, scrollPrevio)); }}>
            {viendoHistorico ? "Volver al histórico" : viendoMisActividades ? "Volver a mis actividades" : "Volver al catálogo"}
          </button>
          <div className="ficha-cabecera">
            <div className="ficha-foto-wrap">
              <img className="ficha-foto" src={eventoSeleccionado.imagenUrl ?? IMAGEN_DEMO[eventoSeleccionado.deporte] ?? `/img/eventos/${eventoSeleccionado.deporte}.jpg`} alt={`Actividad de ${NOMBRE_DEPORTE[eventoSeleccionado.deporte]}`} />
              <span className="etiqueta-foto">{NOMBRE_DEPORTE[eventoSeleccionado.deporte]}</span>
            </div>

            <div className="ficha-titulo">
              <p className="ceja">Ficha de actividad</p>
              <h1>{eventoSeleccionado.titulo}</h1>
              <p>{eventoSeleccionado.descripcion}</p>
              <span className="nivel">Nivel {eventoSeleccionado.nivel}</span>
              <div className="ficha-titulo__acciones">
                {!viendoHistorico && (
                  <button className="boton boton--secundario" type="button" onClick={() => setEditandoId(eventoSeleccionado.id)}>
                    Editar actividad
                  </button>
                )}
                {/* En el histórico la actividad ya terminó: el botón sale desactivado con la razón (criterio 2 de HU-09). */}
                <BotonCancelarEvento evento={eventoSeleccionado} onCancelar={gestionarCancelacionEvento} />
              </div>
            </div>
          </div>
          <div className="ficha-cuerpo">
            <section className="datos-evento" aria-label="Información de la actividad">
              <div className="dato-evento">
                <span className="dato-evento__etiqueta">Fecha y hora</span>
                <strong>{fechaCompleta(eventoSeleccionado.inicio)}</strong>
                <span>{hora(eventoSeleccionado.inicio)} - {hora(eventoSeleccionado.fin)}</span>
              </div>
              <div className="dato-evento">
                <span className="dato-evento__etiqueta">Instalación</span>
                <strong>{eventoSeleccionado.lugar.nombre}</strong>
                <span>{eventoSeleccionado.lugar.municipio}</span>
              </div>
              <div className="dato-evento">
                <span className="dato-evento__etiqueta">Punto de encuentro</span>
                <strong>{eventoSeleccionado.lugar.puntoEncuentro}</strong>
                <span>{eventoSeleccionado.lugar.direccion}</span>
              </div>
              <div className="dato-evento">
                <span className="dato-evento__etiqueta">Material</span>
                <strong>{eventoSeleccionado.material.length ? eventoSeleccionado.material.join(", ") : "No se requiere material"}</strong>
              </div>
              {eventoSeleccionado.aforoMinimo != null && (
                <div className="dato-evento">
                  <span className="dato-evento__etiqueta">Aforo mínimo</span>
                  <strong>
                    {eventoSeleccionado.aforoMinimo}{" "}
                    {eventoSeleccionado.aforoMinimo === 1 ? "participante" : "participantes"}
                  </strong>
                  <span>Cupo mínimo para garantizar la actividad</span>
                </div>
              )}
              {eventoSeleccionado.fechaLimiteInscripcion && (
                <div className="dato-evento">
                  <span className="dato-evento__etiqueta">Límite de inscripción</span>
                  <strong>{fechaCompleta(eventoSeleccionado.fechaLimiteInscripcion)}</strong>
                  <span>Hasta las {hora(eventoSeleccionado.fechaLimiteInscripcion)}</span>
                </div>
              )}
            </section>
            <PanelAccionesEvento soloLectura={viendoHistorico}>
              <aside className="reserva-panel" aria-label="Reserva de plaza">
                <p className="ceja">Plazas disponibles</p>
                <div className="contador-grande">
                  <strong>{eventoSeleccionado.plazasDisponibles}</strong>
                  <span>de {eventoSeleccionado.aforoMaximo}</span>
                </div>
                <div className="barra-aforo" role="img" aria-label={`${eventoSeleccionado.aforoMaximo - eventoSeleccionado.plazasDisponibles} de ${eventoSeleccionado.aforoMaximo} plazas ocupadas`}>
                  <span style={{ width: `${Math.min(100, ((eventoSeleccionado.aforoMaximo - eventoSeleccionado.plazasDisponibles) / eventoSeleccionado.aforoMaximo) * 100)}%` }} />
                </div>
                <BotonReserva
                  evento={eventoSeleccionado}
                  reservando={reservandoId === eventoSeleccionado.id}
                  reserva={reservas[eventoSeleccionado.id]}
                  onReservar={() => void gestionarReserva(eventoSeleccionado)}
                />
                <AvisoSolapamiento mensaje={solapamientoPorEvento[eventoSeleccionado.id]} />
                {reservas[eventoSeleccionado.id] && (
                  <BotonCancelarInscripcion
                    eventoId={eventoSeleccionado.id}
                    inicioIso={eventoSeleccionado.inicio}
                    fechaLimiteInscripcion={eventoSeleccionado.fechaLimiteInscripcion}
                    tituloEvento={eventoSeleccionado.titulo}
                    onConfirmarCancelacion={gestionarCancelacion}
                  />
                )}
                {puedeExportarCalendario(eventoSeleccionado, reservas[eventoSeleccionado.id], viendoHistorico) && (
                  <BotonExportarCalendario evento={eventoSeleccionado} usuarioId={USUARIO_DEMO} />
                )}
                <p className="nota-reserva">
                  {inscripcionCerrada(eventoSeleccionado.fechaLimiteInscripcion)
                    ? "Inscripción cerrada: se ha superado la hora límite y no se admiten altas ni cancelaciones directas."
                    : reservas[eventoSeleccionado.id]?.estado === "confirmada" && reservas[eventoSeleccionado.id]?.promovida
                      ? "Has pasado automáticamente de la lista de espera a plaza confirmada."
                      : reservas[eventoSeleccionado.id]?.estado === "confirmada"
                        ? "Tienes plaza confirmada para esta actividad."
                        : reservas[eventoSeleccionado.id]?.estado === "en_espera"
                          ? "Estás en lista de espera por orden de llegada. Si alguien cancela, pasarás automáticamente a plaza confirmada según tu turno."
                          : eventoSeleccionado.plazasDisponibles <= 0
                            ? "Sin plazas libres. Puedes apuntarte a la lista de espera por orden de llegada."
                            : "La confirmación se realiza en el momento."}
                </p>
              </aside>
            </PanelAccionesEvento>

          </div>
          {!viendoHistorico && eventoSeleccionado.organizadorId === USUARIO_DEMO && (
            <PanelPaseLista
              eventoId={eventoSeleccionado.id}
              inicio={eventoSeleccionado.inicio}
              fin={eventoSeleccionado.fin}
              usuarioId={USUARIO_DEMO}
            />
          )}
        </main>
      ) : viendoAvisos ? (
        <PanelNotificaciones
          estado={avisos.estado}
          onReintentar={avisos.reintentar}
          onCerrar={() => {
            setViendoAvisos(false);
            requestAnimationFrame(() => botonAvisosRef.current?.focus());
          }}
        />
      ) : viendoHistorico ? (
        <PanelHistorico
          usuarioId={USUARIO_DEMO}
          onAbrir={setEventoSeleccionado}
          onExplorarCatalogo={() => setViendoHistorico(false)}
        />
      ) : viendoMisActividades ? (
        <PanelMisActividades
          usuarioId={USUARIO_DEMO}
          onAbrir={setEventoSeleccionado}
          onExplorarCatalogo={() => setViendoMisActividades(false)}
        />
      ) : (
        <main id="catalogo" className="contenido">
          <section className="presentacion">
            <div>
              <p className="ceja">Deporte universitario · URJC</p>
              <h1>Actividades deportivas</h1>
              <p className="presentacion__bajada">Consulta las próximas sesiones y reserva tu plaza.</p>
            </div>
            <div className="resumen-catalogo" aria-label="Resumen de actividades">
              <div><strong>{eventos.length}</strong><span>actividades abiertas</span></div>
              <div><strong>{plazasTotales}</strong><span>plazas disponibles</span></div>
            </div>
          </section>

          <section className="controles" aria-label="Buscar actividades">
            <label className="busqueda">
              <span className="sr-only">Buscar actividad, instalación o campus</span>
              <input value={consulta} onChange={(evento) => setConsulta(evento.target.value)} placeholder="Buscar actividad, instalación o campus" />
            </label>
            <form className="busqueda-ubicacion" onSubmit={(envio) => void buscarPorUbicacion(envio)} noValidate aria-label="Buscar por ubicación">
              <label className="campo">
                <span className="campo__etiqueta">Municipio o código postal</span>
                <input
                  value={ubicacionTexto}
                  onChange={(cambio) => setUbicacionTexto(cambio.target.value)}
                  placeholder="Ej. Alcorcón o 28922"
                  autoComplete="off"
                  aria-invalid={errorBusqueda !== ""}
                  aria-describedby={errorBusqueda ? "error-busqueda-ubicacion" : undefined}
                />
              </label>
              <label className="campo">
                <span className="campo__etiqueta">Radio (km)</span>
                <input
                  type="number"
                  inputMode="decimal"
                  step="any"
                  value={radioTexto}
                  onChange={(cambio) => setRadioTexto(cambio.target.value)}
                  aria-invalid={errorBusqueda !== ""}
                  aria-describedby={errorBusqueda ? "error-busqueda-ubicacion" : undefined}
                />
              </label>
              <div className="busqueda-ubicacion__acciones">
                <button className="boton boton--primario" type="submit" disabled={buscando || ubicacionTexto.trim() === ""}>
                  {buscando ? "Buscando..." : "Buscar"}
                </button>
                {busquedaActiva && (
                  <button className="boton boton--secundario" type="button" onClick={quitarBusquedaUbicacion}>
                    Quitar búsqueda
                  </button>
                )}
              </div>
            </form>
            {errorBusqueda && (
              <p id="error-busqueda-ubicacion" className="busqueda-ubicacion__error" role="alert">{errorBusqueda}</p>
            )}
            {busquedaActiva && (
              <p className="busqueda-ubicacion__activa" role="status">{textoBusquedaActiva(busquedaActiva)}</p>
            )}

            <div className="filtros-seccion">
              <div className="filtros-grupo">
                <span className="filtros-grupo__etiqueta">Modalidad deportiva:</span>
                <div className="filtros-deporte" role="group" aria-label="Filtrar por deporte">
                  {DEPORTES.map((deporte) => (
                    <button
                      key={deporte}
                      className={deporteActivo === deporte ? "filtro filtro--activo" : "filtro"}
                      type="button"
                      aria-pressed={deporteActivo === deporte}
                      onClick={() => setDeporteActivo((actual) => alternarFiltroDeporte(actual, deporte))}
                    >
                      {deporte === "todos" ? "Todos los deportes" : NOMBRE_DEPORTE[deporte]}
                    </button>
                  ))}
                </div>
              </div>

              <div className="filtros-grupo">
                <span className="filtros-grupo__etiqueta">Nivel de exigencia física:</span>
                <div className="filtros-nivel" role="group" aria-label="Filtrar por nivel de exigencia">
                  {NIVELES_FILTRO.map((nivel) => (
                    <button
                      key={nivel}
                      className={nivelActivo === nivel ? "filtro filtro--activo" : "filtro"}
                      type="button"
                      aria-pressed={nivelActivo === nivel}
                      onClick={() => setNivelActivo((actual) => alternarFiltroNivel(actual, nivel))}
                    >
                      {nivel === "todos" ? "Todos los niveles" : NOMBRE_NIVEL[nivel]}
                    </button>
                  ))}
                </div>
              </div>

              <div className="filtros-grupo">
                <span className="filtros-grupo__etiqueta">Días de la semana:</span>
                <div className="filtros-dias" role="group" aria-label="Filtrar por días de la semana">
                  {DIAS_SEMANA_FILTRO.map((dia) => {
                    const activo = dia === "todos" ? diasActivos.length === 0 : diasActivos.includes(dia);
                    return (
                      <button
                        key={dia}
                        className={activo ? "filtro filtro--activo" : "filtro"}
                        type="button"
                        aria-pressed={activo}
                        onClick={() => setDiasActivos((actual) => alternarFiltroDia(actual, dia))}
                      >
                        {dia === "todos" ? "Todos los días" : NOMBRE_DIA_SEMANA[dia]}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="filtros-grupo">
                <span className="filtros-grupo__etiqueta">Franja horaria:</span>
                <div className="filtros-franja" role="group" aria-label="Filtrar por franja horaria">
                  {FRANJAS_HORARIAS_FILTRO.map((franja) => (
                    <button
                      key={franja}
                      className={franjaActiva === franja ? "filtro filtro--activo" : "filtro"}
                      type="button"
                      aria-pressed={franjaActiva === franja}
                      onClick={() => setFranjaActiva((actual) => alternarFiltroFranja(actual, franja))}
                    >
                      {franja === "todas" ? "Todas las franjas" : NOMBRE_FRANJA_HORARIA[franja]}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </section>

          <section className="seccion-catalogo" aria-labelledby="titulo-catalogo">
            <div className="seccion-cabecera">
              <div><p className="ceja">Próximas convocatorias</p><h2 id="titulo-catalogo">Encuentra tu actividad</h2></div>
              {!cargando && <span className="contador-resultados">{eventosFiltrados.length} resultados</span>}
            </div>

            {cargando ? (
              <div className="estado-pagina" role="status">Cargando actividades...</div>
            ) : errorCarga ? (
              <div className="estado-pagina estado-pagina--error" role="alert">
                <p>{errorCarga}</p>
                <button className="boton boton--secundario" type="button" onClick={() => void actualizarCatalogo()}>Reintentar</button>
              </div>
            ) : eventosFiltrados.length ? (
              <div className="rejilla-eventos">
                {eventosFiltrados.map((evento) => (
                  <TarjetaEvento
                    key={evento.id}
                    evento={evento}
                    reservando={reservandoId === evento.id}
                    reserva={reservas[evento.id]}
                    avisoSolapamiento={solapamientoPorEvento[evento.id]}
                    onAbrir={() => { setScrollPrevio(window.scrollY); setEventoSeleccionado(evento); }}
                    onReservar={() => void gestionarReserva(evento)}
                    onConfirmarCancelacion={gestionarCancelacion}
                  />
                ))}
              </div>
            ) : (
              <div className="estado-pagina" role="status">
                <p>
                  {busquedaActiva && resultadosUbicacion?.length === 0
                    ? textoSinResultadosUbicacion(busquedaActiva)
                    : diasActivos.length > 0 || franjaActiva !== "todas"
                      ? MENSAJE_SIN_EVENTOS_HORARIO
                      : nivelActivo !== "todos"
                        ? MENSAJE_SIN_EVENTOS_NIVEL
                        : MENSAJE_SIN_EVENTOS_CATEGORIA}
                </p>
                {(deporteActivo !== "todos" || nivelActivo !== "todos" || diasActivos.length > 0 || franjaActiva !== "todas" || consulta.trim() !== "" || busquedaActiva !== null) && (
                  <div className="acciones-estado-vacio">
                    {busquedaActiva && (
                      <button className="boton boton--secundario" type="button" onClick={quitarBusquedaUbicacion}>
                        Quitar búsqueda
                      </button>
                    )}
                    {diasActivos.length > 0 && (
                      <button
                        className="boton boton--secundario"
                        type="button"
                        onClick={() => setDiasActivos([])}
                      >
                        Ver todos los días
                      </button>
                    )}
                    {franjaActiva !== "todas" && (
                      <button
                        className="boton boton--secundario"
                        type="button"
                        onClick={() => setFranjaActiva("todas")}
                      >
                        Ver todas las franjas
                      </button>
                    )}
                    {nivelActivo !== "todos" && (
                      <button
                        className="boton boton--secundario"
                        type="button"
                        onClick={() => setNivelActivo("todos")}
                      >
                        Ver todos los niveles
                      </button>
                    )}
                    {deporteActivo !== "todos" && (
                      <button
                        className="boton boton--secundario"
                        type="button"
                        onClick={() => setDeporteActivo("todos")}
                      >
                        Ver todos los deportes
                      </button>
                    )}
                    {(deporteActivo !== "todos" || nivelActivo !== "todos" || diasActivos.length > 0 || franjaActiva !== "todas" || consulta.trim() !== "") && (
                      <button
                        className="boton boton--primario"
                        type="button"
                        onClick={() => {
                          setDeporteActivo("todos");
                          setNivelActivo("todos");
                          setDiasActivos([]);
                          setFranjaActiva("todas");
                          setConsulta("");
                        }}
                      >
                        Restablecer todos los filtros
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </section>
          <footer className="pie">Universidad Rey Juan Carlos · Healthy Life</footer>
        </main>
      )}

      {aviso && (
        <div className={`aviso aviso--${aviso.tipo}`} role={aviso.tipo === "error" ? "alert" : "status"} aria-live="polite">
          <span>{aviso.texto}</span>
          <button type="button" aria-label="Cerrar aviso" onClick={() => setAviso(null)}>×</button>
        </div>
      )}
    </div>
  );
}

function TarjetaEvento({
  evento,
  reservando,
  reserva,
  avisoSolapamiento,
  onAbrir,
  onReservar,
  onConfirmarCancelacion,
}: {
  evento: Evento & { distanciaKm?: number };
  reservando: boolean;
  reserva?: ReservaUsuario;
  avisoSolapamiento?: string;
  onAbrir: () => void;
  onReservar: () => void;
  onConfirmarCancelacion?: (eventoId: string) => void;
}) {
  const porcentajeOcupacion = Math.min(100, Math.max(0, ((evento.aforoMaximo - evento.plazasDisponibles) / evento.aforoMaximo) * 100));

  return (
    <article className="tarjeta-evento">
      <button className="tarjeta-evento__foto" type="button" onClick={onAbrir} aria-label={`Ver ficha de ${evento.titulo}`}>
        <img src={evento.imagenUrl ?? IMAGEN_DEMO[evento.deporte] ?? `/img/eventos/${evento.deporte}.jpg`} alt={`Actividad de ${NOMBRE_DEPORTE[evento.deporte]}`} loading="lazy" />
        <span className="etiqueta-foto">{NOMBRE_DEPORTE[evento.deporte]}</span>
      </button>

      <div className="tarjeta-evento__contenido">
        <div className="tarjeta-evento__lugar">{evento.lugar.municipio} <span>·</span> {evento.nivel}</div>
        <h3>{evento.titulo}</h3>
        <div className="detalle-breve">
          <span>{fechaCompleta(evento.inicio)} · {hora(evento.inicio)}</span>
          <span>{evento.lugar.nombre}</span>
          {evento.distanciaKm !== undefined && <span className="distancia">{textoDistancia(evento.distanciaKm)}</span>}
        </div>
        <div className="ocupacion">
          <div className="ocupacion__texto"><span>Plazas disponibles</span><strong>{evento.plazasDisponibles} de {evento.aforoMaximo}</strong></div>
          <div className="barra-aforo" role="img" aria-label={`${evento.aforoMaximo - evento.plazasDisponibles} de ${evento.aforoMaximo} plazas ocupadas`}>
            <span style={{ width: `${porcentajeOcupacion}%` }} />
          </div>
        </div>
      </div>
      {reserva && (
        <div className="tarjeta-evento__estado-reserva">
          <BotonReserva evento={evento} reservando={reservando} reserva={reserva} onReservar={onReservar} />
        </div>
      )}
      <div className="tarjeta-evento__acciones">
        <button className="boton boton--secundario" type="button" onClick={onAbrir}>Ver ficha</button>
        {reserva ? (
          <BotonCancelarInscripcion
            eventoId={evento.id}
            inicioIso={evento.inicio}
            fechaLimiteInscripcion={evento.fechaLimiteInscripcion}
            tituloEvento={evento.titulo}
            onConfirmarCancelacion={onConfirmarCancelacion}
          />
        ) : (
          <BotonReserva evento={evento} reservando={reservando} onReservar={onReservar} />
        )}
      </div>
      {avisoSolapamiento && (
        <div className="tarjeta-evento__solapamiento">
          <AvisoSolapamiento mensaje={avisoSolapamiento} />
        </div>
      )}
    </article>
  );
}

export default App;

