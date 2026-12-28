import test from 'node:test';
import assert from 'node:assert/strict';
import { apertura, conteo, filtrar, portada, rangoAnios } from '../public/logica.js';

const p = (anio, cumplidoEl = null) => ({ anio, cumplidoEl });

test('filtra por estado', () => {
  const lista = [p(2026, new Date()), p(2026)];
  assert.equal(filtrar(lista, 'todos').length, 2);
  assert.deepEqual(filtrar(lista, 'cumplidos'), [lista[0]]);
  assert.deepEqual(filtrar(lista, 'pendientes'), [lista[1]]);
});

test('cuenta los cumplidos', () => {
  const si = p(2026, new Date()), no = p(2026);
  assert.equal(conteo([]), 'Esta página está en blanco');
  assert.equal(conteo([no, no]), '0 de 2 cumplidos');
  assert.equal(conteo([si, no]), '1 de 2 cumplido');
  assert.equal(conteo([si]), 'Cumplido el único propósito');
  assert.equal(conteo([si, si]), 'Cumplidos los 2');
});

test('el próximo año aparece solo en diciembre', () => {
  assert.deepEqual(rangoAnios([], new Date(2026, 10, 30)), { min: 2025, max: 2026 });
  assert.deepEqual(rangoAnios([], new Date(2026, 11, 1)), { min: 2025, max: 2027 });
  assert.deepEqual(rangoAnios([p(2021), p(2028)], new Date(2026, 5, 1)), { min: 2020, max: 2028 });
});

test('la portada prefiere la foto del logro', () => {
  const idea = { tipo: 'idea' }, logro = { tipo: 'logro' };
  assert.equal(portada([logro, idea]), logro);
  assert.equal(portada([idea]), idea);
  assert.equal(portada([]), undefined);
});

test('las cartas se abren el 31 de diciembre a las 12:00 UTC', () =>
  assert.equal(apertura(2027).toISOString(), '2027-12-31T12:00:00.000Z'));
