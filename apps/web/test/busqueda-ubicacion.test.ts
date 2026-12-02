import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  RADIO_MAXIMO_KM,
  filtrarEventosCatalogo,
  textoBusquedaActiva,
  textoDistancia,
  textoSinResultadosUbicacion,
  validarBusquedaUbicacion,
} from '../src/formato';
import type { BusquedaUbicacion, EventoConDistancia } from '../src/tipos';

const BUSQUEDA: BusquedaUbicacion = {
  ubicacion: { tipo: 'municipio', municipio: 'Alcorcón', lat: 40.3406, lng: -3.8264 },
  radioKm: 5,
};

function evento(id: string, deporte: 'padel' | 'yoga', distanciaKm: number): EventoConDistancia {
  return {
    id,
    titulo: id,
    deporte,
    nivel: 'iniciacion',
    descripcion: '',
    inicio: '2028-10-18T10:00:00+02:00',
    fin: '2028-10-18T11:00:00+02:00',
    lugar: { nombre: 'Pistas', puntoEncuentro: 'Entrada', municipio: 'Alcorcón', direccion: 'Campus', lat: 40.3406, lng: -3.8264 },
    aforoMaximo: 8,
    plazasDisponibles: 3,
    material: [],
    estado: 'abierta',
    organizadorId: 'usr_mock_001',
    communityGroupId: null,
    routineId: null,
    distanciaKm,
  };
}

describe('validarBusquedaUbicacion (HU-05 ST4)', () => {
  it('acepta un municipio y un radio válido', () => {
    assert.equal(validarBusquedaUbicacion('Alcorcón', '5'), null);
    assert.equal(validarBusquedaUbicacion('28922', '2,5'), null);
    assert.equal(validarBusquedaUbicacion('Alcorcón', String(RADIO_MAXIMO_KM)), null);
  });

  it('rechaza la ubicación vacía', () => {
    assert.match(validarBusquedaUbicacion('', '5') ?? '', /municipio o un código postal/);
    assert.match(validarBusquedaUbicacion('   ', '5') ?? '', /municipio o un código postal/);
  });

  it('rechaza el radio 0 y los radios negativos', () => {
    assert.equal(validarBusquedaUbicacion('Alcorcón', '0'), 'El radio debe ser mayor que 0 km.');
    assert.equal(validarBusquedaUbicacion('Alcorcón', '0,0'), 'El radio debe ser mayor que 0 km.');
    assert.equal(validarBusquedaUbicacion('Alcorcón', '-3'), 'El radio debe ser mayor que 0 km.');
  });

  it('rechaza el radio vacío o que no es un número', () => {
    for (const radio of ['', '  ', 'abc', '5km', '1e3']) {
      assert.match(validarBusquedaUbicacion('Alcorcón', radio) ?? '', /número/, `radio "${radio}"`);
    }
  });

  it('rechaza un radio por encima del máximo', () => {
    assert.equal(validarBusquedaUbicacion('Alcorcón', String(RADIO_MAXIMO_KM + 1)), `El radio máximo es ${RADIO_MAXIMO_KM} km.`);
  });
});

describe('textos de la búsqueda por ubicación', () => {
  it('textoDistancia muestra km con coma decimal y el caso 0', () => {
    assert.equal(textoDistancia(4.2), 'A 4,2 km');
    assert.equal(textoDistancia(10), 'A 10 km');
    assert.equal(textoDistancia(0), 'En el punto de búsqueda');
  });

  it('textoBusquedaActiva nombra el radio y el municipio', () => {
    assert.equal(textoBusquedaActiva(BUSQUEDA), 'Actividades en un radio de 5 km de Alcorcón');
  });

  it('textoSinResultadosUbicacion explica el vacío y sugiere qué hacer', () => {
    const texto = textoSinResultadosUbicacion(BUSQUEDA);
    assert.match(texto, /No hay actividades en un radio de 5 km de Alcorcón/);
    assert.match(texto, /ampliar el radio/);
  });
});

describe('filtros del catálogo sobre resultados con distancia', () => {
  it('conservan distanciaKm al filtrar por deporte', () => {
    const resultados = [evento('evt_a', 'padel', 0), evento('evt_b', 'yoga', 4.2)];
    const soloYoga = filtrarEventosCatalogo(resultados, { deporte: 'yoga' });
    assert.deepEqual(soloYoga.map((e) => [e.id, e.distanciaKm]), [['evt_b', 4.2]]);
  });
});
