import { initializeApp } from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-app.js';
import {
  GoogleAuthProvider, connectAuthEmulator, getAuth, onAuthStateChanged, signInWithPopup, signOut,
} from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js';
import {
  Bytes, collection, connectFirestoreEmulator, deleteDoc, doc, getDoc, getDocs, initializeFirestore, onSnapshot,
  persistentLocalCache, persistentMultipleTabManager, query, setDoc, updateDoc, where, writeBatch,
} from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js';
import { apertura, conteo, filtrar, portada, rangoAnios } from './logica.js';

const MAX_FOTO = 300_000; // firestore.rules rechaza a partir de 400 000
const $pantalla = document.querySelector('#pantalla');
const $aviso = document.querySelector('#aviso');
const quieto = matchMedia('(prefers-reduced-motion: reduce)');

let auth, db, yo;
const estado = {
  anio: new Date().getFullYear(), filtro: 'todos',
  propositos: [], fotos: [], nombres: {}, bienvenida: null, capsula: null,
  abierto: null, recien: null,
};

/* ---------- utilidades ---------- */

function h(etiqueta, props = {}, ...hijos) {
  const el = document.createElement(etiqueta);
  for (const [k, v] of Object.entries(props)) {
    if (k in el) el[k] = v;
    else if (v !== undefined && v !== false) el.setAttribute(k, v);
  }
  el.append(...hijos.flat().filter((x) => x || x === 0));
  return el;
}

let relojAviso;
function avisar(texto) {
  $aviso.textContent = texto;
  // Se vuelve a mostrar para que quede por encima del último diálogo abierto.
  $aviso.hidePopover();
  $aviso.showPopover();
  clearTimeout(relojAviso);
  relojAviso = setTimeout(() => $aviso.hidePopover(), 6000);
}

// Sin conexión, Firestore guarda en el teléfono y envía después: no se espera a la red, solo se avisa si falla.
const guardar = (promesa) => promesa.catch((e) => {
  console.error(e);
  avisar('No se guardó el último cambio. Inténtalo de nuevo.');
});

const fecha = (d) => d.toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric' });
const otraPersona = () => Object.keys(estado.nombres).find((uid) => uid !== yo.uid);
const nombreOtro = () => estado.nombres[otraPersona()] ?? 'tu pareja';
const deQuien = (de) => (de === 'juntos' ? 'Juntos' : `De ${estado.nombres[de] ?? '…'}`);
const fotosDe = (id) => estado.fotos.filter((f) => f.proposito === id);

function dialogo(clase, ...hijos) {
  const d = h('dialog', { className: clase }, ...hijos);
  d.addEventListener('close', () => d.remove());
  document.body.append(d);
  d.showModal();
  return d;
}

const urls = new Map();
function urlDe(foto) {
  if (!urls.has(foto.id))
    urls.set(foto.id, URL.createObjectURL(new Blob([foto.datos.toUint8Array()], { type: 'image/jpeg' })));
  return urls.get(foto.id);
}

async function reducir(archivo) {
  const mapa = await createImageBitmap(archivo);
  for (let lado = 1280; ; lado *= 0.75) {
    const escala = Math.min(1, lado / Math.max(mapa.width, mapa.height));
    const lienzo = h('canvas', {
      width: Math.max(1, Math.round(mapa.width * escala)), height: Math.max(1, Math.round(mapa.height * escala)),
    });
    const c = lienzo.getContext('2d');
    c.fillStyle = '#fff'; // el JPEG no tiene transparencia
    c.fillRect(0, 0, lienzo.width, lienzo.height);
    c.drawImage(mapa, 0, 0, lienzo.width, lienzo.height);
    for (const calidad of [0.82, 0.65, 0.5]) {
      const blob = await new Promise((ok) => lienzo.toBlob(ok, 'image/jpeg', calidad));
      if (!blob) throw new Error('No se pudo convertir la imagen');
      if (blob.size <= MAX_FOTO) return Bytes.fromUint8Array(new Uint8Array(await blob.arrayBuffer()));
    }
  }
}

// Devuelve false si alguna imagen no se pudo leer; las demás se guardan igual.
async function subirFotos(p, archivos) {
  let todas = true;
  for (const archivo of archivos) {
    try {
      const datos = await reducir(archivo);
      guardar(setDoc(doc(collection(db, 'fotos')), {
        proposito: p.id, anio: p.anio, datos, tipo: p.cumplidoEl ? 'logro' : 'idea', creado: new Date(),
      }));
    } catch (e) {
      console.error(e);
      todas = false;
    }
  }
  if (!todas) avisar('No pudimos leer una de las imágenes. Prueba con una foto JPEG o PNG.');
  return todas;
}

/* ---------- entrada ---------- */

function pantallaEntrar() {
  const entrar = async () => {
    try {
      await signInWithPopup(auth, new GoogleAuthProvider());
    } catch (e) {
      if (['auth/popup-closed-by-user', 'auth/cancelled-popup-request'].includes(e.code)) return;
      console.error(e);
      avisar(e.code === 'auth/popup-blocked'
        ? 'El navegador bloqueó la ventana de Google. Permite las ventanas emergentes y vuelve a intentarlo.'
        : 'No se pudo entrar con Google. Abre esta página en Safari o Chrome y vuelve a intentarlo.');
    }
  };
  $pantalla.replaceChildren(tapa(h('button', { className: 'boton', onclick: entrar }, 'Entrar con Google')));
}

const tapa = (boton) => h('section', { className: 'tapa' },
  h('div', { className: 'portada' },
    h('span', { className: 'suelta', 'aria-hidden': 'true' }), h('span', { className: 'suelta', 'aria-hidden': 'true' }),
    h('div', { className: 'etiqueta' },
      h('h1', {}, 'Nuestros propósitos'),
      h('p', {}, 'Un álbum para dos'))),
  boton);

// Pasa la página del álbum; donde no se puede animar, cambia sin más.
function pasarPagina(cambio, atras = false) {
  if (!document.startViewTransition || quieto.matches || document.hidden) return cambio();
  document.documentElement.dataset.paso = atras ? 'atras' : 'adelante';
  const t = document.startViewTransition(cambio);
  t.ready.catch(() => {}); // otra vuelta de página la interrumpió
  return t.finished.catch(() => {});
}

function pantallaMensaje(texto, boton, accion) {
  $pantalla.replaceChildren(h('section', { className: 'centro' },
    h('p', {}, texto), h('button', { className: 'boton', onclick: accion }, boton)));
}

const salir = async () => { await signOut(auth); location.reload(); };

async function alEntrar(usuario) {
  yo = usuario;
  const mio = doc(db, 'miembros', yo.uid);
  try {
    if (!(await getDoc(mio)).exists())
      await setDoc(mio, { nombre: (yo.displayName || yo.email).split(/[ @]/)[0].slice(0, 60) });
    const carta = await getDoc(doc(db, 'bienvenida/carta'));
    estado.bienvenida = carta.data() ?? null;
  } catch (e) {
    console.error(e);
    return e.code === 'permission-denied'
      ? pantallaMensaje(`Este álbum es privado y la cuenta ${yo.email} no está en él.`, 'Entrar con otra cuenta', salir)
      : pantallaMensaje('No se pudo abrir el álbum. Revisa tu conexión.', 'Reintentar', () => location.reload());
  }
  const { bienvenida } = estado;
  if (bienvenida && bienvenida.de !== yo.uid && !bienvenida.vista) {
    const autor = await getDoc(doc(db, 'miembros', bienvenida.de)).catch(() => null);
    $pantalla.replaceChildren(tapa());
    abrirSobre(bienvenida.texto, autor?.data()?.nombre, () => {
      guardar(updateDoc(doc(db, 'bienvenida/carta'), { vista: true }));
      abrirAlbum();
    });
  } else abrirAlbum();
  if (location.hash === '#escribir-carta') escribirBienvenida();
}

/* ---------- cartas ---------- */

const hojaDeCarta = (texto, firma) =>
  h('div', { className: 'hoja' }, h('p', {}, texto), firma && h('p', { className: 'firma' }, firma));

// El lacre lleva la inicial de quien escribe. Son dos mitades para poder partirlo.
const sobre = (etiqueta, props, inicial = '', ...dentro) => h(etiqueta, props,
  h('span', { className: 'forro' }), h('span', { className: 'papel' }), h('span', { className: 'bolsillo' }), ...dentro,
  h('span', { className: 'solapa' }, h('i')),
  h('span', { className: 'lacre' }, h('i', {}, inicial[0] ?? ''), h('i', {}, inicial[0] ?? '')));

function abrirSobre(texto, autor, alCerrar) {
  const nombre = (yo.displayName || '').split(' ')[0];
  const cerrar = h('button', { className: 'boton', onclick: () => d.close(), hidden: true }, 'Abrir nuestro álbum');
  const pista = h('p', { className: 'pista' }, 'Toca el sobre');
  const $sobre = sobre('button', { className: 'sobre', 'aria-label': 'Abrir la carta' }, autor,
    h('span', { className: 'nombre' }, nombre ? `Para ${nombre}` : 'Para ti'));
  const d = dialogo('pleno carta', $sobre, pista, cerrar);
  d.tabIndex = -1;
  d.focus(); // sin esto el sobre nace con el marco de foco puesto
  d.addEventListener('close', () => alCerrar?.());

  const parte = (clase) => $sobre.querySelector(clase);
  const enCurso = [];
  let empezo = false, prisa = quieto.matches;
  const mover = (el, cuadros, duration, easing, delay = 0) => {
    const m = el.animate(cuadros, { duration, easing, delay, fill: 'both' });
    enCurso.push(m);
    if (prisa) m.finish();
    return m.finished;
  };
  const llegar = 'cubic-bezier(.16, 1, .3, 1)';

  $sobre.onclick = async () => {
    if (empezo) { // un segundo toque salta al final
      prisa = true;
      return enCurso.forEach((m) => m.finish());
    }
    empezo = true;
    pista.style.visibility = 'hidden';

    // 1. El lacre se parte y cae.
    const [izq, der] = parte('.lacre').children;
    mover(izq, [{}, { transform: 'translate(-34px, 110px) rotate(-70deg)', opacity: 0 }], 620, 'cubic-bezier(.5, 0, .9, .6)', 90);
    mover(der, [{}, { transform: 'translate(30px, 130px) rotate(58deg)', opacity: 0 }], 660, 'cubic-bezier(.5, 0, .9, .6)', 90);

    // 2. La solapa gira; de canto, a mitad de camino, pasa a enseñar el forro y queda detrás de la carta.
    const solapa = parte('.solapa');
    await mover(solapa, [{ transform: 'rotateX(0)' }, { transform: 'rotateX(90deg)' }], 300, 'ease-in', 260);
    solapa.classList.add('vuelta');
    mover(solapa, [{ transform: 'rotateX(90deg)' }, { transform: 'rotateX(180deg)' }], 460, llegar);

    // 3. La carta sale entera mientras el sobre baja para hacerle sitio.
    const papel = parte('.papel');
    const bajada = $sobre.offsetHeight * 0.5;
    mover($sobre, [{ transform: 'none' }, { transform: `translateY(${bajada}px)` }], 900, 'cubic-bezier(.6, 0, .2, 1)', 160);
    await mover(papel, [{ transform: 'none' }, { transform: 'translateY(-108%)' }], 900, 'cubic-bezier(.6, 0, .2, 1)', 160);

    // 4. El sobre se retira y la hoja, en el mismo sitio que ocupaba doblada, se despliega.
    const desde = papel.getBoundingClientRect(), s = $sobre.getBoundingClientRect();
    const hoja = hojaDeCarta(texto);
    Object.assign($sobre.style, { position: 'fixed', left: `${s.left}px`, top: `${s.top - bajada}px`, width: `${s.width}px` });
    papel.style.visibility = 'hidden';
    pista.replaceWith(hoja);
    d.scrollTop = 0;
    const hasta = hoja.getBoundingClientRect();
    const escala = desde.width / hasta.width;
    const doblez = Math.max(0, 100 - (desde.height / escala / hasta.height) * 100);
    mover($sobre, [{ transform: `translateY(${bajada}px)` }, { transform: 'translateY(110vh) rotate(5deg)' }], 620, 'cubic-bezier(.5, 0, .9, .5)');
    hoja.classList.add('tinta');
    await mover(hoja, [
      { transformOrigin: '0 0', transform: `translate(${desde.left - hasta.left}px, ${desde.top - hasta.top}px) scale(${escala})`, clipPath: `inset(0 -40px ${doblez}% -40px)` },
      { transformOrigin: '0 0', transform: 'none', clipPath: 'inset(0 -40px -60px -40px)' },
    ], 900, llegar);
    $sobre.remove();
    cerrar.hidden = false;
    cerrar.focus({ preventScroll: true });
  };
}

// No se cierra hasta que el servidor confirma, para no perder el texto.
function editorCarta({ titulo, nota, boton, texto = '', extra, enviar }) {
  const campo = h('textarea', { rows: 10, maxLength: 5000, required: true, value: texto, 'aria-label': titulo });
  const listo = h('button', { className: 'boton' }, boton);
  const puedeCerrar = () => campo.value === texto || confirm('¿Cerrar sin guardar lo que escribiste?');
  const d = dialogo('ficha', h('form', {
    async onsubmit(ev) {
      ev.preventDefault();
      if (!campo.value.trim()) return avisar('Escribe algo antes de guardar.');
      listo.disabled = true;
      try {
        if (await enviar(campo.value.trim())) d.close();
      } catch (e) {
        console.error(e);
        avisar('No se guardó la carta. Tu texto sigue aquí; inténtalo de nuevo.');
      }
      listo.disabled = false;
    },
  }, h('h2', {}, titulo), h('p', {}, nota), campo,
  h('div', { className: 'acciones' }, listo, extra?.(campo),
    h('button', { type: 'button', className: 'plano', onclick: () => puedeCerrar() && d.close() }, 'Cerrar'))));
  d.addEventListener('cancel', (ev) => { if (!puedeCerrar()) ev.preventDefault(); });
}

function escribirBienvenida() {
  const previa = estado.bienvenida;
  if (previa && previa.de !== yo.uid) return;
  editorCarta({
    titulo: 'Tu carta de bienvenida',
    nota: 'Tu pareja la verá dentro de un sobre la primera vez que entre.',
    boton: 'Guardar carta',
    texto: previa?.texto,
    extra: (campo) => h('button', { type: 'button', className: 'plano', onclick: () => abrirSobre(campo.value, estado.nombres[yo.uid] ?? yo.displayName) }, 'Vista previa'),
    async enviar(texto) {
      const carta = { texto, de: yo.uid, vista: false };
      await setDoc(doc(db, 'bienvenida/carta'), carta);
      estado.bienvenida = carta;
      history.replaceState(null, '', '/');
      avisar('Carta guardada.');
      return true;
    },
  });
}

const cartasDe = (anio) => collection(db, 'cartas', String(anio), 'de');

async function cargarCapsula() {
  const { anio } = estado;
  estado.capsula = null;
  try {
    const abierta = new Date() >= apertura(anio);
    const capsula = abierta
      ? { abierta, cartas: (await getDocs(cartasDe(anio))).docs.map((d) => ({ de: d.id, texto: d.data().texto })) }
      : { abierta, sellada: (await getDoc(doc(cartasDe(anio), yo.uid))).exists() };
    if (anio !== estado.anio) return; // cambió de página mientras cargaba
    estado.capsula = capsula;
    pintar();
  } catch (e) {
    console.error(e); // sin conexión: la cápsula no aparece y el resto del álbum sigue funcionando
  }
}

function escribirCapsula() {
  const { anio } = estado;
  editorCarta({
    titulo: `Carta para ${nombreOtro()}`,
    nota: `Se abrirá el 31 de diciembre de ${anio}. Una vez sellada, no se puede cambiar.`,
    boton: 'Sellar carta',
    async enviar(texto) {
      if (!confirm('¿Sellar la carta? Ya no podrás cambiarla.')) return false;
      await setDoc(doc(cartasDe(anio), yo.uid), { texto });
      estado.sellando = true;
      setTimeout(() => { estado.sellando = false; }, 2500);
      cargarCapsula();
      return true;
    },
  });
}

function pintarCapsula() {
  const { capsula: c, anio } = estado;
  if (!c || (c.abierta && !c.cartas.length)) return null;
  const leer = () => dialogo('pleno carta',
    c.cartas.map((x) => hojaDeCarta(x.texto, estado.nombres[x.de])),
    h('form', { method: 'dialog' }, h('button', { className: 'boton' }, 'Volver al álbum')));
  return h('section', { className: 'capsula' },
    sobre('div', { className: `sobre mini ${c.sellada ? 'sellado' : 'destapado'}${estado.sellando ? ' sellando' : ''}`, 'aria-hidden': 'true' }, estado.nombres[yo.uid]),
    h('h2', {}, 'Cápsula del tiempo'),
    c.abierta ? h('p', {}, `Las cartas de ${anio} ya se pueden leer.`)
      : c.sellada ? h('p', {}, `Tu carta para ${nombreOtro()} está sellada hasta el 31 de diciembre de ${anio}.`)
        : h('p', {}, `Escribe a ${nombreOtro()} una carta que solo podrá leer el 31 de diciembre de ${anio}.`),
    c.abierta ? h('button', { className: 'boton', onclick: leer }, 'Leer las cartas')
      : !c.sellada && h('button', { className: 'boton', onclick: escribirCapsula }, 'Escribir carta'));
}

/* ---------- álbum ---------- */

let dejarFotos;
// Se cumple cuando llegan las primeras fotos del año.
const escucharFotos = () => new Promise((listas) => {
  dejarFotos?.();
  estado.fotos = [];
  dejarFotos = onSnapshot(query(collection(db, 'fotos'), where('anio', '==', estado.anio)), (s) => {
    for (const c of s.docChanges()) if (c.type === 'removed') {
      URL.revokeObjectURL(urls.get(c.doc.id));
      urls.delete(c.doc.id);
    }
    estado.fotos = s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => a.creado.toMillis() - b.creado.toMillis());
    pintar();
    listas();
  }, fallo);
});

function fallo(e) {
  console.error(e);
  avisar('El álbum dejó de actualizarse. Vuelve a cargar la página.');
}

function abrirAlbum() {
  onSnapshot(collection(db, 'miembros'), (s) => {
    estado.nombres = Object.fromEntries(s.docs.map((d) => [d.id, d.data().nombre]));
    pintar();
  }, fallo);
  // La primera página se pinta cuando ya hay datos, para no enseñar un álbum vacío que no lo está.
  onSnapshot(collection(db, 'propositos'), (s) => {
    estado.propositos = s.docs.map((d) => ({ id: d.id, ...d.data(), cumplidoEl: d.data().cumplidoEl?.toDate() ?? null }))
      .sort((a, b) => a.creado.toMillis() - b.creado.toMillis());
    if (estado.listo) return pintar();
    irA(estado.anio);
  }, fallo);
}

// Mientras la página gira no se repinta: el navegador cancelaría la animación.
let vuelta = 0, girando = false;
async function irA(anio) {
  const esta = ++vuelta, atras = anio < estado.anio;
  estado.anio = anio;
  estado.filtro = 'todos';
  girando = true;
  cargarCapsula();
  await Promise.race([escucharFotos(), new Promise((ok) => setTimeout(ok, 400))]);
  if (esta !== vuelta) return;
  await pasarPagina(() => {
    estado.listo = true;
    girando = false;
    pintar();
    girando = true;
    scrollTo(0, 0);
  }, atras);
  if (esta !== vuelta) return;
  girando = false;
  pintar();
}

function polaroid(p, etiqueta = 'button') {
  const foto = portada(fotosDe(p.id));
  // Cada persona tiene siempre el mismo color, mire quien mire.
  const quien = p.de === 'juntos' ? 'juntos' : Object.keys(estado.nombres).sort().indexOf(p.de) === 0 ? 'una' : 'otra';
  return h(etiqueta, {
    className: `polaroid ${quien} ${p.cumplidoEl ? 'cumplido' : 'pendiente'}${estado.recien === p.id ? ' revelando' : ''}`,
    onclick: etiqueta === 'button' ? () => abrirDetalle(p.id) : null,
  },
  h('span', { className: 'cinta' }, deQuien(p.de)),
  h('span', { className: 'foto' }, foto && h('img', { src: urlDe(foto), alt: '' }),
    p.cumplidoEl && h('span', { className: 'sello' }, 'Cumplido',
      // Al cargar años pasados la fecha de hoy no diría nada.
      p.cumplidoEl.getFullYear() === p.anio && h('small', {}, p.cumplidoEl.toLocaleDateString('es', { day: 'numeric', month: 'short' })))),
  h('span', { className: 'texto' }, p.texto),
  !p.cumplidoEl && h('span', { className: 'solo-lector' }, 'Por cumplir'));
}

const conFoto = (lista) => lista.filter((p) => p.cumplidoEl && fotosDe(p.id).length);

function pintar() {
  if (!estado.listo || girando) return;
  const { anio, filtro } = estado;
  const delAnio = estado.propositos.filter((p) => p.anio === anio);
  const visibles = filtrar(delAnio, filtro);
  const { min, max } = rangoAnios(estado.propositos, new Date());
  const hoy = new Date();
  const hayResumen = delAnio.some((p) => p.cumplidoEl) && (anio < hoy.getFullYear() || (anio === hoy.getFullYear() && hoy.getMonth() === 11));
  const foco = document.activeElement?.dataset?.foco;
  const boton = (id, props, ...hijos) => {
    const b = h('button', props, ...hijos);
    b.dataset.foco = id;
    return b;
  };

  $pantalla.replaceChildren(
    h('header', {},
      h('nav', { className: 'anios', 'aria-label': 'Año' },
        boton('antes', { className: 'pasar', disabled: anio <= min, 'aria-label': `Ir a ${anio - 1}`, onclick: () => irA(anio - 1) }, '‹'),
        h('h1', {}, String(anio)),
        boton('despues', { className: 'pasar', disabled: anio >= max, 'aria-label': `Ir a ${anio + 1}`, onclick: () => irA(anio + 1) }, '›')),
      h('p', { className: 'conteo' }, conteo(delAnio)),
      hayResumen && h('button', { className: 'recuerdo', onclick: abrirResumen },
        conFoto(delAnio).slice(-2).map((p) => h('img', { src: urlDe(portada(fotosDe(p.id))), alt: '' })),
        h('span', {}, `Ver nuestro ${anio}`))),
    delAnio.length ? h('div', { className: 'filtros', role: 'group', 'aria-label': 'Mostrar' },
      [['todos', 'Todos'], ['pendientes', 'Por cumplir'], ['cumplidos', 'Cumplidos']].map(([id, texto]) =>
        boton(id, { 'aria-pressed': String(filtro === id), onclick: () => { estado.filtro = id; pintar(); } }, texto))) : '',
    visibles.length ? h('div', { className: 'pagina' }, visibles.map((p) => polaroid(p)))
      : h('p', { className: 'vacio' }, !delAnio.length ? `¿Qué quieren vivir en ${anio}? Peguen aquí el primero.`
        : filtro === 'cumplidos' ? 'Todavía no hay cumplidos en esta página.' : 'No queda nada por cumplir en esta página.'),
    pintarCapsula() ?? '',
    boton('agregar', { className: 'boton agregar', onclick: () => formulario() }, 'Agregar propósito'),
    h('footer', {},
      estado.bienvenida && h('button', { className: 'plano', onclick: () =>
        dialogo('pleno carta', hojaDeCarta(estado.bienvenida.texto),
          h('form', { method: 'dialog' }, h('button', { className: 'boton' }, 'Volver al álbum'))) }, 'Leer la carta de bienvenida'),
      h('button', { className: 'plano', onclick: salir }, 'Cerrar sesión')));

  if (foco) $pantalla.querySelector(`[data-foco="${foco}"]`)?.focus({ preventScroll: true });
  pintarDetalle();
}

/* ---------- agregar y editar ---------- */

function selectorFotos(texto, alElegir) {
  const campo = h('input', { type: 'file', accept: 'image/*', multiple: true, className: 'solo-lector' });
  const rotulo = h('span', {}, texto);
  campo.onchange = () => {
    if (alElegir) alElegir(campo);
    else rotulo.textContent = campo.files.length === 1 ? '1 foto elegida' : `${campo.files.length} fotos elegidas`;
  };
  return h('label', { className: 'elegir' }, campo, rotulo);
}

const diaISO = (d) => [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');

function formulario(p) {
  const anio = p?.anio ?? estado.anio;
  const texto = h('input', {
    name: 'texto', value: p?.texto ?? '', required: true, maxLength: 200, autocomplete: 'off',
    placeholder: 'Aprender a bailar salsa',
  });
  const opciones = [['juntos', 'De los dos'], [yo.uid, 'Mío'], otraPersona() && [otraPersona(), `De ${nombreOtro()}`]].filter(Boolean);
  const fotos = !p && selectorFotos('Elegir fotos');
  const hoy = diaISO(new Date()), finDeAnio = `${anio}-12-31`;
  const dia = p?.cumplidoEl && `${anio}-01-01` <= hoy && h('input', {
    type: 'date', name: 'dia', min: `${anio}-01-01`, max: finDeAnio < hoy ? finDeAnio : hoy,
    value: p.cumplidoEl.getFullYear() === anio ? diaISO(p.cumplidoEl) : '',
  });
  const borrar = () => {
    if (!confirm(`¿Borrar «${p.texto}» y sus fotos? No se puede deshacer.`)) return;
    const lote = writeBatch(db);
    lote.delete(doc(db, 'propositos', p.id));
    fotosDe(p.id).forEach((f) => lote.delete(doc(db, 'fotos', f.id)));
    guardar(lote.commit());
    d.close();
  };
  const listo = h('button', { className: 'boton' }, p ? 'Guardar cambios' : 'Pegar en el álbum');
  const d = dialogo('ficha', h('form', {
    async onsubmit(ev) {
      ev.preventDefault();
      const datos = { texto: texto.value.trim(), de: new FormData(ev.target).get('de') };
      if (!datos.texto) return avisar('Escribe el propósito antes de guardarlo.');
      if (p) {
        // A mediodía, para que el día no cambie con la zona horaria.
        if (dia?.value) datos.cumplidoEl = new Date(`${dia.value}T12:00`);
        guardar(updateDoc(doc(db, 'propositos', p.id), datos));
        return d.close();
      }
      listo.disabled = true;
      const nuevo = { anio, ...datos, creado: new Date(), cumplidoEl: null };
      const ref = doc(collection(db, 'propositos'));
      guardar(setDoc(ref, nuevo));
      await subirFotos({ id: ref.id, ...nuevo }, fotos.querySelector('input').files);
      d.close();
    },
  },
  h('h2', {}, p ? 'Editar propósito' : `Nuevo propósito para ${anio}`),
  h('label', {}, p || anio < new Date().getFullYear() ? 'Propósito' : '¿Qué quieren empezar a hacer?', texto),
  h('fieldset', {}, h('legend', {}, '¿De quién es?'),
    opciones.map(([valor, nombre]) => h('label', { className: 'opcion' },
      h('input', { type: 'radio', name: 'de', value: valor, checked: valor === (p?.de ?? 'juntos') }), h('span', {}, nombre)))),
  dia && h('label', {}, '¿Qué día lo cumplieron?', dia),
  fotos,
  h('div', { className: 'acciones' }, listo,
    h('button', { type: 'button', className: 'plano', onclick: () => d.close() }, 'Cancelar'),
    p && h('button', { type: 'button', className: 'plano borrar', onclick: borrar }, 'Borrar propósito'))));
}

/* ---------- detalle ---------- */

let $detalle;
function abrirDetalle(id) {
  estado.abierto = id;
  $detalle = dialogo('ficha detalle');
  $detalle.addEventListener('click', (ev) => {
    // El fondo oscuro también cuenta como el diálogo: se distingue por la posición.
    const r = $detalle.getBoundingClientRect();
    if (ev.target === $detalle && (ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom)) $detalle.close();
  });
  $detalle.addEventListener('close', () => { estado.abierto = null; estado.recien = null; pintar(); });
  pintarDetalle();
}

function pintarDetalle() {
  if (!estado.abierto) return;
  const p = estado.propositos.find((x) => x.id === estado.abierto);
  if (!p) return $detalle.close(); // la otra persona lo borró
  // Primero las iniciales y luego las del momento, aunque se hayan subido en otro orden.
  const fotos = fotosDe(p.id).sort((a, b) => (a.tipo === 'logro') - (b.tipo === 'logro'));
  const ref = doc(db, 'propositos', p.id);

  const cumplir = () => {
    estado.recien = p.id;
    guardar(updateDoc(ref, { cumplidoEl: new Date() }));
    confeti($detalle);
  };
  const reabrir = () => { estado.recien = null; guardar(updateDoc(ref, { cumplidoEl: null })); };

  const tarjeta = polaroid(p, 'div');
  if (fotos.length) tarjeta.querySelector('.foto').onclick = () => abrirVisor(p, fotos, fotos.indexOf(portada(fotosDe(p.id))));

  $detalle.replaceChildren(
    h('button', { className: 'equis', 'aria-label': 'Cerrar', onclick: () => $detalle.close() }),
    tarjeta,
    fotos.length ? h('ul', { className: 'tira' }, fotos.map((f, i) => h('li', {},
      h('button', { className: 'miniatura', 'aria-label': `Ver ${tituloFoto(f).toLowerCase()}, ${i + 1} de ${fotos.length}`, onclick: () => abrirVisor(p, fotos, i) },
        h('img', { src: urlDe(f), alt: '' }), h('span', {}, tituloFoto(f)))))) : '',
    p.cumplidoEl ? h('p', { className: 'cuando' }, p.cumplidoEl.getFullYear() === p.anio && `Cumplido el ${fecha(p.cumplidoEl)}. `,
      h('button', { className: 'plano', onclick: () => formulario(p) }, 'Cambiar fecha')) : '',
    p.cumplidoEl ? '' : h('button', { className: 'boton', onclick: cumplir }, '¡Lo logramos!'),
    selectorFotos(p.cumplidoEl ? 'Agregar la foto del momento' : 'Agregar fotos', (campo) => subirFotos(p, [...campo.files])),
    h('div', { className: 'acciones' },
      h('button', { className: 'plano', onclick: () => formulario(p) }, 'Editar'),
      p.cumplidoEl ? h('button', { className: 'plano', onclick: reabrir }, 'Marcar por cumplir') : ''));
}

const tituloFoto = (f) => (f.tipo === 'logro' ? 'Foto del momento' : 'Foto inicial');

function abrirVisor(p, fotos, inicio) {
  let i = inicio;
  const titulo = h('p', { className: 'titulo-foto', 'aria-live': 'polite' });
  const pista = h('div', { className: 'carrete' }, fotos.map((f) =>
    h('img', { src: urlDe(f), alt: `${tituloFoto(f)} de «${p.texto}»` })));
  const antes = h('button', { className: 'pasar', 'aria-label': 'Foto anterior', onclick: () => mover(-1) }, '‹');
  const despues = h('button', { className: 'pasar', 'aria-label': 'Foto siguiente', onclick: () => mover(1) }, '›');
  const borrar = () => {
    if (!confirm('¿Borrar esta foto? No se puede deshacer.')) return;
    guardar(deleteDoc(doc(db, 'fotos', fotos[i].id)));
    d.close();
  };
  const d = dialogo('pleno visor',
    h('div', { className: 'barra' },
      h('button', { className: 'plano', onclick: () => d.close() }, 'Volver'),
      h('button', { className: 'plano borrar', onclick: borrar }, 'Borrar foto')), pista,
    h('div', { className: 'pie' }, fotos.length > 1 && antes, titulo, fotos.length > 1 && despues));
  const mostrar = () => {
    titulo.textContent = tituloFoto(fotos[i]) + (fotos.length > 1 ? ` (${i + 1} de ${fotos.length})` : '');
    antes.disabled = i === 0;
    despues.disabled = i === fotos.length - 1;
  };
  const irAFoto = (behavior) => pista.scrollTo({ left: i * pista.clientWidth, behavior });
  function mover(paso) {
    i = Math.min(fotos.length - 1, Math.max(0, i + paso));
    mostrar();
    irAFoto(quieto.matches ? 'instant' : 'smooth');
  }
  // Al deslizar con el dedo, el pie sigue a la foto que queda centrada.
  let reposo;
  pista.onscroll = () => {
    clearTimeout(reposo);
    reposo = setTimeout(() => { i = Math.round(pista.scrollLeft / pista.clientWidth); mostrar(); }, 90);
  };
  d.addEventListener('keydown', (ev) => {
    const paso = { ArrowLeft: -1, ArrowRight: 1 }[ev.key];
    if (paso) { ev.preventDefault(); mover(paso); }
  });
  const alGirar = () => irAFoto('instant');
  addEventListener('resize', alGirar);
  d.addEventListener('close', () => removeEventListener('resize', alGirar));
  mostrar();
  irAFoto('instant');
}

function confeti(donde) {
  if (quieto.matches) return;
  const capa = h('div', { className: 'confeti', 'aria-hidden': 'true' });
  // Fuera de $detalle, que se vuelve a pintar; como popover queda por encima del diálogo.
  capa.popover = 'manual';
  donde.after(capa);
  capa.showPopover();
  const colores = ['#f2c14e', '#f4a9b8', '#9fd3c0', '#fffdf8'];
  for (let i = 0; i < 90; i++) {
    const papel = h('i', {});
    papel.style.cssText = `left:${Math.random() * 100}%;background:${colores[i % 4]}`;
    capa.append(papel);
    papel.animate([
      { transform: 'translateY(-10vh) rotate(0)' },
      { transform: `translate(${Math.random() * 30 - 15}vw, 110vh) rotate(${Math.random() * 1400 - 700}deg)` },
    ], { duration: 2000 + Math.random() * 1800, delay: Math.random() * 500, easing: 'cubic-bezier(.2,.6,.6,1)', fill: 'both' });
  }
  setTimeout(() => capa.remove(), 4500);
}

/* ---------- resumen del año ---------- */

function abrirResumen() {
  const { anio, capsula } = estado;
  const lista = estado.propositos.filter((p) => p.anio === anio);
  const hechos = filtrar(lista, 'cumplidos');
  const pendientes = filtrar(lista, 'pendientes');
  const paginas = [
    () => [h('div', { className: 'abanico', 'aria-hidden': 'true' }, conFoto(hechos).slice(-3).map((p) => polaroid(p, 'div'))),
      h('h2', { className: 'gigante' }, String(anio)),
      h('p', { className: 'suenos' }, hechos.length === 1 ? 'Un sueño cumplido' : `${hechos.length} sueños cumplidos`)],
    ...hechos.map((p) => () => [polaroid(p, 'div')]),
    pendientes.length && (() => [h('h2', {}, 'Quedaron para otro año'), h('ul', {}, pendientes.map((p) => h('li', {}, p.texto)))]),
    ...(capsula?.cartas ?? []).map((c) => () => [hojaDeCarta(c.texto, estado.nombres[c.de])]),
    () => [h('h2', {}, 'Y lo que viene'), h('p', {}, `${anio + 1} ya tiene su página.`)],
  ].filter(Boolean);

  const siguiente = anio + 1;
  const haySiguiente = siguiente <= rangoAnios(estado.propositos, new Date()).max;
  const enBlanco = !estado.propositos.some((p) => p.anio === siguiente);
  const final = !haySiguiente ? 'Terminar' : enBlanco ? `Empezar nuestro ${siguiente}` : `Ir a nuestro ${siguiente}`;

  let i = 0;
  const escena = h('div', { className: 'escena', 'aria-live': 'polite' });
  const avance = h('p', { className: 'avance' });
  const atras = h('button', { className: 'plano', onclick: () => mover(-1) }, 'Anterior');
  const sigue = h('button', { className: 'boton', onclick: () => mover(1) });
  const d = dialogo('pleno resumen',
    h('button', { className: 'plano cerrar', onclick: () => d.close() }, 'Cerrar'), escena,
    h('div', { className: 'acciones' }, atras, avance, sigue));
  function mover(paso) {
    if (i + paso === paginas.length) {
      d.close();
      if (haySiguiente) irA(siguiente);
      return;
    }
    i = Math.max(0, i + paso);
    escena.replaceChildren(...paginas[i]());
    escena.scrollTop = 0;
    escena.querySelector(':scope > .polaroid')?.classList.add('revelando');
    if (paso && !quieto.matches) escena.animate([{ transform: `translateX(${paso * 48}px)`, opacity: 0 }, {}], { duration: 420, easing: 'cubic-bezier(.16, 1, .3, 1)' });
    avance.textContent = `${i + 1} de ${paginas.length}`;
    atras.disabled = i === 0;
    sigue.textContent = i === paginas.length - 1 ? final : 'Siguiente';
  }
  d.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowRight' && i < paginas.length - 1) mover(1);
    if (ev.key === 'ArrowLeft') mover(-1);
  });
  mover(0);
  sigue.focus();
}

/* ---------- arranque ---------- */

try {
  const app = initializeApp(await (await fetch('/__/firebase/init.json')).json());
  auth = getAuth(app);
  auth.languageCode = 'es';
  db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
  if (location.hostname === 'localhost') {
    connectAuthEmulator(auth, 'http://localhost:9099', { disableWarnings: true });
    connectFirestoreEmulator(db, 'localhost', 8080);
  }
  onAuthStateChanged(auth, (u) => (u ? alEntrar(u) : pantallaEntrar()));
} catch (e) {
  console.error(e);
  pantallaMensaje('No se pudo abrir el álbum. Revisa tu conexión.', 'Reintentar', () => location.reload());
}
