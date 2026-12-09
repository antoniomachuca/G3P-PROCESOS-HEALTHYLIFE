import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToString } from 'react-dom/server';
import {
  DIAS_SEMANA_FILTRO,
  FRANJAS_HORARIAS_FILTRO,
  MENSAJE_SIN_EVENTOS_HORARIO,
  NOMBRE_DIA_SEMANA,
  NOMBRE_FRANJA_HORARIA,
  alternarFiltroDia,
  alternarFiltroFranja,
  coincideConFranja,
  filtrarEventosCatalogo,
  obtenerDiaYMinutosEnMadrid,
} from '../src/formato';
import { CatalogoEventos } from '../src/components/CatalogoEventos';
import type { Evento } from '../src/tipos';

const EVENTOS_PRUEBA_HORARIO: Evento[] = [
  {
    id: 'evt_domingo_manana',
    titulo: 'Pádel de iniciación en el campus',
    deporte: 'padel',
    nivel: 'iniciacion',
    descripcion: 'Sesión matinal de domingo',
    inicio: '2026-10-18T10:00:00+02:00', // Domingo 10:00 (Mañana)
    fin: '2026-10-18T11:30:00+02:00',
    lugar: {
      nombre: 'Pistas de pádel',
      puntoEncuentro: 'Entrada del pabellón',
      municipio: 'Alcorcón',
      direccion: 'Campus de Alcorcón',
      lat: 40.34,
      lng: -3.82,
    },
    aforoMaximo: 8,
    plazasDisponibles: 3,
    material: ['Pala'],
    estado: 'abierta',
    organizadorId: 'usr_mock_001',
    communityGroupId: null,
    routineId: null,
  },
  {
    id: 'evt_sabado_manana',
    titulo: 'Ruta en bici por el parque',
    deporte: 'ciclismo',
    nivel: 'iniciacion',
    descripcion: 'Salida de sábado por la mañana',
    inicio: '2026-10-24T08:00:00+02:00', // Sábado 08:00 (borde inferior Mañana)
    fin: '2026-10-24T10:30:00+02:00',
    lugar: {
      nombre: 'Aparcabicis del campus',
      puntoEncuentro: 'Entrada principal',
      municipio: 'Móstoles',
      direccion: 'Campus de Móstoles',
      lat: 40.33,
      lng: -3.87,
    },
    aforoMaximo: 15,
    plazasDisponibles: 4,
    material: ['Bicicleta', 'Casco'],
    estado: 'abierta',
    organizadorId: 'usr_mock_001',
    communityGroupId: null,
    routineId: null,
  },
  {
    id: 'evt_domingo_tarde',
    titulo: 'Torneo relámpago de pádel',
    deporte: 'padel',
    nivel: 'competicion',
    descripcion: 'Torneo de domingo por la tarde',
    inicio: '2026-10-25T18:00:00+02:00', // Domingo 18:00 (Tarde)
    fin: '2026-10-25T20:00:00+02:00',
    lugar: {
      nombre: 'Pistas centrales',
      puntoEncuentro: 'Entrada pistas',
      municipio: 'Fuenlabrada',
      direccion: 'Campus de Fuenlabrada',
      lat: 40.28,
      lng: -3.82,
    },
    aforoMaximo: 16,
    plazasDisponibles: 6,
    material: ['Pala'],
    estado: 'abierta',
    organizadorId: 'usr_mock_002',
    communityGroupId: null,
    routineId: null,
  },
  {
    id: 'evt_lunes_manana',
    titulo: 'Running por el campus',
    deporte: 'running',
    nivel: 'intermedio',
    descripcion: 'Salida matinal de lunes',
    inicio: '2026-10-19T09:00:00+02:00', // Lunes 09:00 (Mañana, fuera de fin de semana)
    fin: '2026-10-19T10:00:00+02:00',
    lugar: {
      nombre: 'Campus de Móstoles',
      puntoEncuentro: 'Puerta principal',
      municipio: 'Móstoles',
      direccion: 'Campus de Móstoles',
      lat: 40.33,
      lng: -3.87,
    },
    aforoMaximo: 20,
    plazasDisponibles: 5,
    material: ['Zapatillas'],
    estado: 'abierta',
    organizadorId: 'usr_mock_002',
    communityGroupId: null,
    routineId: null,
  },
  {
    id: 'evt_martes_noche',
    titulo: 'Liga universitaria de fútbol sala',
    deporte: 'futbol',
    nivel: 'competicion',
    descripcion: 'Partido nocturno de martes',
    inicio: '2026-10-20T19:30:00+02:00', // Martes 19:30 (Noche)
    fin: '2026-10-20T21:00:00+02:00',
    lugar: {
      nombre: 'Pabellón cubierto',
      puntoEncuentro: 'Puerta lateral',
      municipio: 'Vicálvaro',
      direccion: 'Campus de Vicálvaro',
      lat: 40.40,
      lng: -3.60,
    },
    aforoMaximo: 14,
    plazasDisponibles: 2,
    material: ['Botas de fútbol sala'],
    estado: 'abierta',
    organizadorId: 'usr_mock_002',
    communityGroupId: null,
    routineId: null,
  },
  {
    id: 'evt_jueves_tarde_borde',
    titulo: 'Natación: técnica de crol',
    deporte: 'natacion',
    nivel: 'intermedio',
    descripcion: 'Empieza exactamente a las 13:00 (inicio de tarde)',
    inicio: '2026-10-22T13:00:00+02:00', // Jueves 13:00 (Tarde)
    fin: '2026-10-22T14:00:00+02:00',
    lugar: {
      nombre: 'Piscina cubierta',
      puntoEncuentro: 'Recepción',
      municipio: 'Fuenlabrada',
      direccion: 'Campus de Fuenlabrada',
      lat: 40.28,
      lng: -3.82,
    },
    aforoMaximo: 12,
    plazasDisponibles: 5,
    material: ['Gorro', 'Gafas'],
    estado: 'abierta',
    organizadorId: 'usr_mock_002',
    communityGroupId: null,
    routineId: null,
  },
];

describe('HU-06 / G3P-17: Filtrado por rango de fechas y franjas horarias', () => {
  it('expone los siete días de la semana y las tres franjas horarias con sus etiquetas oficiales', () => {
    assert.deepEqual(DIAS_SEMANA_FILTRO, [
      'todos',
      'lunes',
      'martes',
      'miercoles',
      'jueves',
      'viernes',
      'sabado',
      'domingo',
    ]);
    assert.equal(NOMBRE_DIA_SEMANA.sabado, 'Sábado');
    assert.equal(NOMBRE_DIA_SEMANA.domingo, 'Domingo');
    assert.deepEqual(FRANJAS_HORARIAS_FILTRO, ['todas', 'manana', 'tarde', 'noche']);
    assert.equal(NOMBRE_FRANJA_HORARIA.manana, 'Mañana (08:00 - 13:00)');
    assert.equal(NOMBRE_FRANJA_HORARIA.tarde, 'Tarde (13:00 - 19:00)');
    assert.equal(NOMBRE_FRANJA_HORARIA.noche, 'Noche (19:00 - 23:00)');
  });

  it("Criterio principal: al elegir 'Sábado y Domingo' y 'Mañana (08:00 - 13:00)', muestra solo actividades que comiencen en ese marco temporal", () => {
    const resultado = filtrarEventosCatalogo(EVENTOS_PRUEBA_HORARIO, {
      dias: ['sabado', 'domingo'],
      franja: 'manana',
    });

    assert.deepEqual(
      resultado.map((e) => e.id),
      ['evt_domingo_manana', 'evt_sabado_manana'],
    );
  });

  it('respeta los límites exactos de cada franja horaria y convierte fechas UTC a hora local de Madrid', () => {
    assert.equal(coincideConFranja(7 * 60 + 59, 'manana'), false);
    assert.equal(coincideConFranja(8 * 60, 'manana'), true);
    assert.equal(coincideConFranja(12 * 60 + 59, 'manana'), true);
    assert.equal(coincideConFranja(13 * 60, 'manana'), false);

    assert.equal(coincideConFranja(13 * 60, 'tarde'), true);
    assert.equal(coincideConFranja(18 * 60 + 59, 'tarde'), true);
    assert.equal(coincideConFranja(19 * 60, 'tarde'), false);

    assert.equal(coincideConFranja(19 * 60, 'noche'), true);
    assert.equal(coincideConFranja(23 * 60, 'noche'), true);
    assert.equal(coincideConFranja(23 * 60 + 1, 'noche'), false);

    // 2026-10-18T08:00:00Z corresponde a domingo 10:00 en Europe/Madrid (+02:00)
    const marcaUtc = obtenerDiaYMinutosEnMadrid('2026-10-18T08:00:00Z');
    assert.deepEqual(marcaUtc, { dia: 'domingo', minutos: 10 * 60 });

    // 2026-10-17T22:30:00Z ya es domingo 00:30 en Europe/Madrid (+02:00), no sábado
    const medianocheUtc = obtenerDiaYMinutosEnMadrid('2026-10-17T22:30:00Z');
    assert.deepEqual(medianocheUtc, { dia: 'domingo', minutos: 30 });
  });

  it('permite selección múltiple de días, desmarcado individual y limpieza completa', () => {
    let seleccion = alternarFiltroDia([], 'domingo');
    assert.deepEqual(seleccion, ['domingo']);

    seleccion = alternarFiltroDia(seleccion, 'sabado');
    // Mantiene el orden canónico semanal
    assert.deepEqual(seleccion, ['sabado', 'domingo']);

    seleccion = alternarFiltroDia(seleccion, 'sabado');
    assert.deepEqual(seleccion, ['domingo']);

    seleccion = alternarFiltroDia(seleccion, 'todos');
    assert.deepEqual(seleccion, []);

    assert.equal(alternarFiltroFranja('todas', 'manana'), 'manana');
    assert.equal(alternarFiltroFranja('manana', 'manana'), 'todas');
    assert.equal(alternarFiltroFranja('tarde', 'todas'), 'todas');
  });

  it('opera de forma combinada con deporte, nivel, campus y búsqueda textual', () => {
    const padelFindeManana = filtrarEventosCatalogo(EVENTOS_PRUEBA_HORARIO, {
      deporte: 'padel',
      dias: ['sabado', 'domingo'],
      franja: 'manana',
    });
    assert.deepEqual(
      padelFindeManana.map((e) => e.id),
      ['evt_domingo_manana'],
    );

    const tardeFuenlabrada = filtrarEventosCatalogo(EVENTOS_PRUEBA_HORARIO, {
      campus: 'Fuenlabrada',
      franja: 'tarde',
    });
    assert.deepEqual(
      tardeFuenlabrada.map((e) => e.id),
      ['evt_domingo_tarde', 'evt_jueves_tarde_borde'],
    );

    const nocheCompeticion = filtrarEventosCatalogo(EVENTOS_PRUEBA_HORARIO, {
      nivel: 'competicion',
      dias: ['martes'],
      franja: 'noche',
      consulta: 'Vicálvaro',
    });
    assert.deepEqual(
      nocheCompeticion.map((e) => e.id),
      ['evt_martes_noche'],
    );
  });

  it('muestra estado vacío informativo con opciones para restablecer días, franja y todos los filtros', () => {
    const html = renderToString(
      React.createElement(CatalogoEventos, {
        eventosIniciales: EVENTOS_PRUEBA_HORARIO,
        diasIniciales: ['sabado', 'domingo'],
        franjaInicial: 'noche', // No hay actividades de noche en fin de semana
      }),
    );

    assert.ok(
      html.includes(MENSAJE_SIN_EVENTOS_HORARIO),
      `Debe mostrar el mensaje de estado vacío de horario: "${MENSAJE_SIN_EVENTOS_HORARIO}"`,
    );
    assert.ok(html.includes('Ver todos los días'), 'Debe ofrecer botón para limpiar los días');
    assert.ok(html.includes('Ver todas las franjas'), 'Debe ofrecer botón para limpiar la franja');
    assert.ok(html.includes('Restablecer todos los filtros'), 'Debe ofrecer botón para restablecer todos los filtros');
  });

  it('renderiza las botoneras de días y franjas con identidad URJC y accesibilidad aria-pressed', () => {
    const html = renderToString(
      React.createElement(CatalogoEventos, {
        eventosIniciales: EVENTOS_PRUEBA_HORARIO,
        diasIniciales: ['sabado', 'domingo'],
        franjaInicial: 'manana',
      }),
    );

    assert.ok(html.includes('aria-label="Filtrar por días de la semana"'));
    assert.ok(html.includes('aria-label="Filtrar por franja horaria"'));
    assert.ok(html.includes('Sábado'));
    assert.ok(html.includes('Domingo'));
    assert.ok(html.includes('Mañana (08:00 - 13:00)'));
    assert.ok(html.includes('Tarde (13:00 - 19:00)'));
    assert.ok(html.includes('Noche (19:00 - 23:00)'));
    assert.ok(html.includes('aria-pressed="true"'));
    assert.ok(html.includes('Pádel de iniciación en el campus'));
    assert.ok(html.includes('Ruta en bici por el parque'));
    assert.ok(!html.includes('Torneo relámpago de pádel'));
  });
});
