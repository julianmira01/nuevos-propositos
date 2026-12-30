// Dos personas usan el álbum en un teléfono, contra los emuladores de Firebase.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc } from 'firebase/firestore';

const { chromium } = createRequire(import.meta.url)('playwright');
const PROYECTO = 'demo-propositos';
const SDK = 'https://www.gstatic.com/firebasejs/12.19.0/';
const actual = new Date().getFullYear();
const errores = [];
let env, navegador, luis, ana;

mkdirSync('test/capturas', { recursive: true });
const captura = (p, n) => p.screenshot({ path: `test/capturas/${n}.png` });

async function telefono() {
  const ctx = await navegador.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, deviceScaleFactor: 2, locale: 'es' });
  // El mismo SDK que sirve gstatic, tomado de node_modules.
  await ctx.route(`${SDK}*`, (r) => r.fulfill({
    contentType: 'text/javascript', body: readFileSync(`node_modules/firebase/${new URL(r.request().url()).pathname.split('/').pop()}`),
  }));
  await ctx.route('**/__/firebase/init.json', (r) => r.fulfill({ json: { projectId: PROYECTO, apiKey: 'demo', authDomain: 'localhost' } }));
  const p = await ctx.newPage();
  p.setDefaultTimeout(8000);
  p.on('pageerror', (e) => errores.push(e.message));
  p.on('dialog', (d) => d.accept());
  return p;
}

async function entrar(p, nombre, hash = '') {
  await p.goto(`http://localhost:5000/${hash}`);
  await p.getByRole('button', { name: 'Entrar con Google' }).waitFor();
  // La ventana de Google no existe en pruebas: se entra con una credencial del emulador.
  await p.evaluate(async ([sdk, n]) => {
    const { getAuth, signInWithCredential, GoogleAuthProvider } = await import(`${sdk}firebase-auth.js`);
    await signInWithCredential(getAuth(), GoogleAuthProvider.credential(JSON.stringify(
      { sub: n, email: `${n.toLowerCase()}@example.com`, email_verified: true, name: `${n} Prueba` })));
  }, [SDK, nombre]);
}

const fotoPrueba = async (p, colores) => ({
  name: 'foto.png', mimeType: 'image/png',
  buffer: Buffer.from(await p.evaluate((c) => {
    const l = Object.assign(document.createElement('canvas'), { width: 3000, height: 2200 });
    const x = l.getContext('2d');
    const g = x.createLinearGradient(0, 0, 0, 2200);
    c.forEach((k, i) => g.addColorStop(i / (c.length - 1), k));
    x.fillStyle = g; x.fillRect(0, 0, 3000, 2200);
    x.fillStyle = '#fff4c8'; x.beginPath(); x.arc(1500, 1100, 330, 0, 7); x.fill();
    return l.toDataURL('image/png').split(',')[1];
  }, colores), 'base64'),
});

async function agregar(p, texto, de, foto) {
  await p.getByRole('button', { name: 'Agregar propósito' }).click();
  await p.locator('input[name=texto]').fill(texto);
  await p.getByRole('radio', { name: de }).check();
  if (foto) await p.locator('.ficha input[type=file]').setInputFiles(foto);
  await captura(p, '03-formulario');
  await p.getByRole('button', { name: 'Pegar en el álbum' }).click();
  await p.locator('.ficha').waitFor({ state: 'detached' });
  await p.locator('.polaroid', { hasText: texto }).waitFor();
}

before(async () => {
  env = await initializeTestEnvironment({
    projectId: PROYECTO, firestore: { rules: readFileSync('firestore.rules', 'utf8'), host: '127.0.0.1', port: 8080 },
  });
  await env.clearFirestore();
  await env.withSecurityRulesDisabled((c) =>
    setDoc(doc(c.firestore(), 'config/pareja'), { correos: ['ana@example.com', 'luis@example.com'] }));
  navegador = await chromium.launch();
  [luis, ana] = await Promise.all([telefono(), telefono()]);
});
after(async () => { await navegador?.close(); await env?.cleanup(); });

test('el recorrido completo', async (t) => {
  // Cada paso depende del anterior: tras un fallo, el resto se omite.
  let roto = false;
  const paso = (nombre, fn) => t.test(nombre, { skip: roto }, async () => {
    try { await fn(); } catch (e) { roto = true; throw e; }
  });

  await paso('una cuenta ajena no entra', async () => {
    const x = await telefono();
    await entrar(x, 'Intruso');
    await x.getByText('Este álbum es privado').waitFor();
    await x.context().close();
  });

  await paso('él escribe la carta de bienvenida', async () => {
    await entrar(luis, 'Luis', '#escribir-carta');
    await luis.locator('textarea').fill('Mi amor:\n\nEste álbum es para nosotros.\n<b>Te quiero.</b>\n\nLuis');
    await luis.getByRole('button', { name: 'Vista previa' }).click();
    await luis.getByRole('button', { name: 'Abrir la carta' }).click();
    await luis.getByRole('button', { name: 'Abrir la carta' }).click(); // el segundo toque salta la animación
    await luis.locator('.hoja').getByText('Mi amor:').waitFor();
    await luis.getByRole('button', { name: 'Abrir nuestro álbum' }).click({ timeout: 1000 });
    await luis.getByRole('button', { name: 'Guardar carta' }).click();
    await luis.locator('.ficha').waitFor({ state: 'detached' });
  });

  await paso('ella abre el sobre una sola vez', async () => {
    await entrar(ana, 'Ana');
    await ana.getByText('Para Ana').waitFor();
    await captura(ana, '01-sobre');
    await ana.getByRole('button', { name: 'Abrir la carta' }).click();
    await ana.getByText('<b>Te quiero.</b>').waitFor(); // el texto nunca se interpreta como HTML
    await captura(ana, '02-carta');
    await ana.getByRole('button', { name: 'Abrir nuestro álbum' }).click();
    await ana.getByRole('heading', { name: String(actual) }).waitFor();
    await ana.waitForTimeout(500);
    await ana.reload();
    await ana.getByRole('heading', { name: String(actual) }).waitFor();
    assert.equal(await ana.locator('button.sobre').count(), 0);
  });

  await paso('agregan propósitos y cada uno ve los del otro', async () => {
    await agregar(luis, 'Ver el amanecer en la playa', 'De los dos', await fotoPrueba(luis, ['#31447a', '#ef8f6b', '#2f7f8c']));
    await agregar(luis, 'Correr 10 kilómetros', 'Mío', await fotoPrueba(luis, ['#8cc7e8', '#4f9a56']));
    await agregar(ana, 'Aprender cerámica', 'Mío', await fotoPrueba(ana, ['#c98a5b', '#7d4b32']));
    await agregar(ana, 'Cocinar juntos los domingos', 'De los dos');
    await luis.getByText('De Ana').waitFor();
    await ana.locator('.polaroid', { hasText: 'amanecer' }).locator('img').waitFor();
    assert.equal(await ana.locator('.polaroid').count(), 4);
  });

  await paso('una imagen ilegible avisa', async () => {
    await luis.locator('.polaroid', { hasText: 'Correr' }).click();
    await luis.locator('.detalle input[type=file]').setInputFiles({ name: 'x.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('no') });
    await luis.getByText('No pudimos leer una de las imágenes').waitFor();
    await luis.getByRole('button', { name: 'Cerrar', exact: true }).click();
  });

  await paso('cumplen uno, con confeti y foto del momento', async () => {
    await ana.locator('.polaroid', { hasText: 'amanecer' }).click();
    await ana.getByRole('button', { name: '¡Lo logramos!' }).click();
    await ana.locator('.confeti i').first().waitFor({ state: 'attached' });
    await ana.waitForTimeout(1300);
    await captura(ana, '04-confeti');
    await ana.locator('.detalle input[type=file]').setInputFiles(await fotoPrueba(ana, ['#f7b267', '#f25c54', '#5b2a86']));
    await ana.locator('.tira li').nth(1).waitFor();
    await ana.getByRole('button', { name: 'Ver foto inicial, 1 de 2' }).click();
    await ana.getByText('Foto inicial (1 de 2)').waitFor();
    assert.equal(await ana.locator('.visor').getByRole('button', { name: 'Borrar foto' }).count(), 1);
    await ana.getByRole('button', { name: 'Foto siguiente' }).click();
    await ana.getByText('Foto del momento (2 de 2)').waitFor();
    await ana.waitForTimeout(700);
    assert.equal(await ana.locator('.carrete').evaluate((c) => Math.round(c.scrollLeft / c.clientWidth)), 1);
    await ana.getByRole('button', { name: 'Volver' }).click();
    await ana.locator('.visor').waitFor({ state: 'detached' });
    await ana.getByRole('button', { name: 'Cambiar fecha' }).click();
    await ana.getByLabel('¿Qué día lo cumplieron?').fill(`${actual}-01-01`);
    await ana.getByRole('button', { name: 'Guardar cambios' }).click();
    await ana.getByText(`Cumplido el 1 de enero de ${actual}`).waitFor();
    await ana.waitForTimeout(3500);
    await captura(ana, '05-detalle');
    await ana.getByRole('button', { name: 'Cerrar', exact: true }).click();
    await luis.getByText('1 de 4 cumplido').waitFor();
    await captura(luis, '06-album');
    await luis.locator('.filtros').getByText('Por cumplir').click();
    assert.equal(await luis.locator('.pagina .polaroid').count(), 3);
    await luis.getByRole('button', { name: 'Todos' }).click();
  });

  await paso('editan y borran', async () => {
    await agregar(luis, 'Uno de más', 'Mío', await fotoPrueba(luis, ['#000', '#fff']));
    await luis.locator('.polaroid', { hasText: 'Uno de más' }).click();
    await luis.locator('.detalle .texto').click(); // tocar dentro no cierra
    await luis.mouse.click(3, 3); // tocar fuera, sí
    await luis.locator('.detalle').waitFor({ state: 'detached' });
    await luis.locator('.polaroid', { hasText: 'Uno de más' }).click();
    await luis.getByRole('button', { name: 'Editar' }).click();
    await luis.locator('input[name=texto]').fill('Corregido');
    await luis.getByRole('button', { name: 'Guardar cambios' }).click();
    await luis.locator('.detalle').getByText('Corregido').waitFor();
    await luis.getByRole('button', { name: 'Editar' }).click();
    await luis.getByRole('button', { name: 'Borrar propósito' }).click();
    await luis.locator('.detalle').waitFor({ state: 'detached' });
    await ana.getByText('1 de 4 cumplido').waitFor();
  });

  await paso('sellan una carta y no se puede leer antes', async () => {
    if (await luis.getByRole('button', { name: `Ir a ${actual + 1}` }).isEnabled()) {
      await luis.getByRole('button', { name: `Ir a ${actual + 1}` }).click();
      await luis.getByRole('heading', { name: String(actual + 1) }).waitFor();
    }
    await luis.getByRole('button', { name: 'Escribir carta' }).click();
    await luis.locator('textarea').fill('Para leer dentro de un año');
    await luis.getByRole('button', { name: 'Sellar carta' }).click();
    await luis.getByText('Tu carta para Ana está sellada').waitFor();
    await captura(luis, '07-capsula');
  });

  await paso('pasan a un año anterior y ven el resumen con sus cartas', async () => {
    await env.withSecurityRulesDisabled(async (c) => {
      const uid = await ana.evaluate(async (sdk) => (await import(`${sdk}firebase-auth.js`)).getAuth().currentUser.uid, SDK);
      await setDoc(doc(c.firestore(), `cartas/${actual - 1}/de/${uid}`), { texto: 'Lo logramos, mi vida' });
    });
    await ana.getByRole('button', { name: `Ir a ${actual - 1}` }).click();
    await agregar(ana, 'Mudarnos', 'De los dos');
    await ana.locator('.polaroid', { hasText: 'Mudarnos' }).click();
    await ana.getByRole('button', { name: '¡Lo logramos!' }).click();
    await ana.getByRole('button', { name: 'Marcar por cumplir' }).waitFor();
    await ana.getByRole('button', { name: 'Cerrar', exact: true }).click();
    await ana.getByRole('button', { name: `Ver nuestro ${actual - 1}` }).click();
    await captura(ana, '08-resumen');
    const sigue = ana.getByRole('button', { name: 'Siguiente' });
    await ana.getByText('Un sueño cumplido').waitFor();
    await sigue.click();
    await ana.waitForTimeout(2600);
    await captura(ana, '09-resumen-foto');
    await sigue.click();
    await ana.locator('.escena').getByText('Lo logramos, mi vida').waitFor();
    await sigue.click();
    await ana.getByRole('button', { name: `Ir a nuestro ${actual}` }).click();
    await ana.locator('.resumen').waitFor({ state: 'detached' });
    await ana.getByRole('heading', { name: String(actual) }).waitFor();
  });

  await paso('nada se sale de la pantalla ni lanza errores', async () => {
    const ancho = await ana.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(ancho <= 0, `sobran ${ancho}px`);
    assert.deepEqual(errores, []);
  });
});
