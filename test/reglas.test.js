import test, { after, before } from 'node:test';
import { readFileSync } from 'node:fs';
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { Bytes, collection, deleteDoc, doc, getDoc, getDocs, setDoc, updateDoc } from 'firebase/firestore';

let env, ana, luis, extrano, sinVerificar, anonimo;
const actual = new Date().getUTCFullYear();
const proposito = { anio: 2027, texto: 'Aprender a bailar', de: 'juntos', creado: new Date(), cumplidoEl: null };
const foto = (n) => ({ proposito: 'p', anio: 2027, datos: Bytes.fromUint8Array(new Uint8Array(n)), tipo: 'idea', creado: new Date() });

before(async () => {
  env = await initializeTestEnvironment({
    // Proyecto distinto al del recorrido: así los datos no se mezclan.
    projectId: 'demo-reglas',
    firestore: { rules: readFileSync('firestore.rules', 'utf8'), host: '127.0.0.1', port: 8080 },
  });
  await env.clearFirestore();
  const db = (uid, email, email_verified = true) => env.authenticatedContext(uid, { email, email_verified }).firestore();
  ana = db('ana', 'Ana@example.com');
  luis = db('luis', 'luis@example.com');
  extrano = db('x', 'x@example.com');
  sinVerificar = db('falso', 'ana@example.com', false);
  anonimo = env.unauthenticatedContext().firestore();
  await env.withSecurityRulesDisabled(async (c) => {
    await setDoc(doc(c.firestore(), 'config/pareja'), { correos: ['ana@example.com', 'luis@example.com'] });
    await setDoc(doc(c.firestore(), 'propositos/p'), proposito);
    await setDoc(doc(c.firestore(), `cartas/${actual - 1}/de/ana`), { texto: 'ya abierta' });
  });
});
after(() => env.cleanup());

test('solo la pareja con correo verificado entra', async () => {
  await assertSucceeds(getDoc(doc(ana, 'propositos/p')));
  await assertSucceeds(getDocs(collection(luis, 'propositos')));
  for (const db of [extrano, sinVerificar, anonimo]) {
    for (const ruta of ['propositos/p', 'fotos/f', 'bienvenida/carta', 'miembros/ana', `cartas/${actual - 1}/de/ana`])
      await assertFails(getDoc(doc(db, ruta)));
    await assertFails(setDoc(doc(db, 'propositos/q'), proposito));
  }
});

test('nadie cambia quién es la pareja', async () => {
  await assertFails(setDoc(doc(ana, 'config/pareja'), { correos: ['x@example.com'] }));
  await assertFails(getDoc(doc(ana, 'config/pareja')));
  await assertFails(setDoc(doc(ana, 'miembros/luis'), { nombre: 'Otro' }));
});

test('propósitos y fotos se validan', async () => {
  await assertSucceeds(setDoc(doc(ana, 'propositos/q'), proposito));
  await assertSucceeds(updateDoc(doc(luis, 'propositos/q'), { cumplidoEl: new Date() }));
  await assertFails(setDoc(doc(ana, 'propositos/r'), { ...proposito, texto: '' }));
  await assertFails(setDoc(doc(ana, 'propositos/r'), { ...proposito, anio: '2027' }));
  await assertFails(setDoc(doc(ana, 'propositos/r'), { ...proposito, otro: 1 }));
  await assertSucceeds(setDoc(doc(ana, 'fotos/f'), foto(300_000)));
  await assertFails(setDoc(doc(ana, 'fotos/g'), foto(400_001)));
  await assertSucceeds(deleteDoc(doc(luis, 'fotos/f')));
});

test('la cápsula queda sellada hasta su fecha', async () => {
  const mia = `cartas/${actual + 1}/de/ana`;
  await assertSucceeds(setDoc(doc(ana, mia), { texto: 'Te quiero' }));
  await assertSucceeds(getDoc(doc(ana, mia)));
  await assertFails(getDoc(doc(luis, mia)));
  await assertFails(getDocs(collection(luis, `cartas/${actual + 1}/de`)));
  await assertFails(setDoc(doc(ana, mia), { texto: 'cambiada' }));
  await assertFails(deleteDoc(doc(ana, mia)));
  await assertFails(setDoc(doc(luis, `cartas/${actual + 2}/de/ana`), { texto: 'suplantada' }));
  await assertSucceeds(getDocs(collection(luis, `cartas/${actual - 1}/de`)));
});

test('la bienvenida la escribe su autor; quien la recibe solo la marca vista', async () => {
  const carta = { texto: 'Hola', de: 'luis', vista: false };
  await assertSucceeds(getDoc(doc(luis, 'bienvenida/carta')));
  await assertSucceeds(setDoc(doc(luis, 'bienvenida/carta'), carta));
  await assertFails(updateDoc(doc(ana, 'bienvenida/carta'), { texto: 'otra' }));
  await assertFails(setDoc(doc(ana, 'bienvenida/carta'), { ...carta, de: 'ana' }));
  await assertSucceeds(updateDoc(doc(ana, 'bienvenida/carta'), { vista: true }));
});
