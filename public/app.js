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
  $pantalla.replaceChildren(h('section', { className: 'tapa' },
    h('div', { className: 'etiqueta' },
      h('h1', {}, 'Nuestros propósitos'),
      h('p', {}, 'Un álbum para dos')),
    h('button', { className: 'boton', onclick: entrar }, 'Entrar con Google')));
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
    $pantalla.replaceChildren();
    abrirSobre(bienvenida.texto, () => {
      guardar(updateDoc(doc(db, 'bienvenida/carta'), { vista: true }));
      abrirAlbum();
    });
  } else abrirAlbum();
  if (location.hash === '#escribir-carta') escribirBienvenida();
}

/* ---------- cartas ---------- */

const hojaDeCarta = (texto, firma) =>
  h('div', { className: 'hoja' }, h('p', {}, texto), firma && h('p', { className: 'firma' }, firma));

function abrirSobre(texto, alCerrar) {
  const nombre = (yo.displayName || '').split(' ')[0];
  const cerrar = h('button', { className: 'boton', onclick: () => d.close(), hidden: true }, 'Abrir nuestro álbum');
  const sobre = h('button', { className: 'sobre', 'aria-label': 'Abrir la carta' },
    h('span', { className: 'solapa' }), h('span', { className: 'nombre' }, nombre ? `Para ${nombre}` : 'Para ti'));
  const d = dialogo('pleno carta', sobre, h('p', { className: 'pista' }, 'Toca el sobre'), cerrar);
  sobre.onclick = () => {
    sobre.classList.add('abierto');
    setTimeout(() => {
      d.querySelector('.pista').remove();
      sobre.replaceWith(hojaDeCarta(texto));
      cerrar.hidden = false;
      cerrar.focus({ preventScroll: true });
      d.scrollTop = 0;
    }, quieto.matches ? 0 : 900);
  };
  d.addEventListener('close', () => alCerrar?.());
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
    extra: (campo) => h('button', { type: 'button', className: 'plano', onclick: () => abrirSobre(campo.value) }, 'Vista previa'),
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
    h('h2', {}, 'Cápsula del tiempo'),
    c.abierta ? h('p', {}, `Las cartas de ${anio} ya se pueden leer.`)
      : c.sellada ? h('p', {}, `Tu carta para ${nombreOtro()} está sellada hasta el 31 de diciembre de ${anio}.`)
        : h('p', {}, `Escribe a ${nombreOtro()} una carta que solo podrá leer el 31 de diciembre de ${anio}.`),
    c.abierta ? h('button', { className: 'boton', onclick: leer }, 'Leer las cartas')
      : !c.sellada && h('button', { className: 'boton', onclick: escribirCapsula }, 'Escribir carta'));
}

/* ---------- álbum ---------- */

let dejarFotos;
function escucharFotos() {
  dejarFotos?.();
  estado.fotos = [];
  dejarFotos = onSnapshot(query(collection(db, 'fotos'), where('anio', '==', estado.anio)), (s) => {
    for (const c of s.docChanges()) if (c.type === 'removed') {
      URL.revokeObjectURL(urls.get(c.doc.id));
      urls.delete(c.doc.id);
    }
    estado.fotos = s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => a.creado.toMillis() - b.creado.toMillis());
    pintar();
  }, fallo);
}

function fallo(e) {
  console.error(e);
  avisar('El álbum dejó de actualizarse. Vuelve a cargar la página.');
}

function abrirAlbum() {
  onSnapshot(collection(db, 'miembros'), (s) => {
    estado.nombres = Object.fromEntries(s.docs.map((d) => [d.id, d.data().nombre]));
    pintar();
  }, fallo);
  onSnapshot(collection(db, 'propositos'), (s) => {
    estado.propositos = s.docs.map((d) => ({ id: d.id, ...d.data(), cumplidoEl: d.data().cumplidoEl?.toDate() ?? null }))
      .sort((a, b) => a.creado.toMillis() - b.creado.toMillis());
    pintar();
  }, fallo);
  irA(estado.anio);
}

function irA(anio) {
  estado.anio = anio;
  estado.filtro = 'todos';
  escucharFotos();
  cargarCapsula();
  pintar();
}

function polaroid(p, etiqueta = 'button') {
  const foto = portada(fotosDe(p.id));
  const quien = p.de === 'juntos' ? 'juntos' : p.de === yo.uid ? 'mio' : 'suyo';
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

function pintar() {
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
      hayResumen && h('button', { className: 'plano', onclick: abrirResumen }, `Ver nuestro ${anio}`)),
    delAnio.length ? h('div', { className: 'filtros', role: 'group', 'aria-label': 'Mostrar' },
      [['todos', 'Todos'], ['pendientes', 'Por cumplir'], ['cumplidos', 'Cumplidos']].map(([id, texto]) =>
        boton(id, { 'aria-pressed': String(filtro === id), onclick: () => { estado.filtro = id; pintar(); } }, texto))) : '',
    visibles.length ? h('div', { className: 'pagina' }, visibles.map((p) => polaroid(p)))
      : h('p', { className: 'vacio' }, !delAnio.length ? `¿Qué quieren vivir en ${anio}? Peguen aquí el primero.`
        : filtro === 'cumplidos' ? 'Todavía no hay cumplidos en esta página.' : 'No queda nada por cumplir en esta página.'),
    pintarCapsula() ?? '',
    h('footer', {},
      estado.bienvenida && h('button', { className: 'plano', onclick: () =>
        dialogo('pleno carta', hojaDeCarta(estado.bienvenida.texto),
          h('form', { method: 'dialog' }, h('button', { className: 'boton' }, 'Volver al álbum'))) }, 'Leer la carta de bienvenida'),
      h('button', { className: 'plano', onclick: salir }, 'Cerrar sesión')),
    boton('agregar', { className: 'boton agregar', onclick: () => formulario() }, 'Agregar propósito'));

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

function formulario(p) {
  const anio = p?.anio ?? estado.anio;
  const texto = h('input', {
    name: 'texto', value: p?.texto ?? '', required: true, maxLength: 200, autocomplete: 'off',
    placeholder: 'Aprender a bailar salsa',
  });
  const opciones = [['juntos', 'De los dos'], [yo.uid, 'Mío'], otraPersona() && [otraPersona(), `De ${nombreOtro()}`]].filter(Boolean);
  const fotos = !p && selectorFotos('Elegir fotos');
  const listo = h('button', { className: 'boton' }, p ? 'Guardar cambios' : 'Pegar en el álbum');
  const d = dialogo('ficha', h('form', {
    async onsubmit(ev) {
      ev.preventDefault();
      const datos = { texto: texto.value.trim(), de: new FormData(ev.target).get('de') };
      if (!datos.texto) return avisar('Escribe el propósito antes de guardarlo.');
      if (p) {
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
  fotos,
  h('div', { className: 'acciones' }, listo,
    h('button', { type: 'button', className: 'plano', onclick: () => d.close() }, 'Cancelar'))));
}

/* ---------- detalle ---------- */

let $detalle;
function abrirDetalle(id) {
  estado.abierto = id;
  $detalle = dialogo('ficha detalle');
  $detalle.addEventListener('close', () => { estado.abierto = null; estado.recien = null; pintar(); });
  pintarDetalle();
}

function pintarDetalle() {
  if (!estado.abierto) return;
  const p = estado.propositos.find((x) => x.id === estado.abierto);
  if (!p) return $detalle.close(); // la otra persona lo borró
  const fotos = fotosDe(p.id);
  const ref = doc(db, 'propositos', p.id);

  const cumplir = () => {
    estado.recien = p.id;
    guardar(updateDoc(ref, { cumplidoEl: new Date() }));
    confeti($detalle);
  };
  const reabrir = () => { estado.recien = null; guardar(updateDoc(ref, { cumplidoEl: null })); };
  const borrar = async () => {
    if (!confirm(`¿Borrar «${p.texto}» y sus fotos? No se puede deshacer.`)) return;
    const lote = writeBatch(db);
    lote.delete(ref);
    fotos.forEach((f) => lote.delete(doc(db, 'fotos', f.id)));
    guardar(lote.commit());
  };
  const quitarFoto = (f) => confirm('¿Borrar esta foto? No se puede deshacer.') && guardar(deleteDoc(doc(db, 'fotos', f.id)));

  $detalle.replaceChildren(
    polaroid(p, 'div'),
    p.cumplidoEl && p.cumplidoEl.getFullYear() === p.anio ? h('p', {}, `Cumplido el ${fecha(p.cumplidoEl)}.`) : '',
    p.cumplidoEl ? '' : h('button', { className: 'boton', onclick: cumplir }, '¡Lo logramos!'),
    selectorFotos(p.cumplidoEl ? 'Agregar la foto del momento' : 'Agregar fotos', (campo) => subirFotos(p, [...campo.files])),
    fotos.length ? h('ul', { className: 'tira' }, fotos.map((f, i) => h('li', {},
      h('img', { src: urlDe(f), alt: `Foto ${i + 1} de «${p.texto}»` }),
      h('button', { className: 'plano', 'aria-label': `Borrar foto ${i + 1}`, onclick: () => quitarFoto(f) }, 'Borrar foto')))) : '',
    h('div', { className: 'acciones' },
      h('button', { className: 'plano', onclick: () => formulario(p) }, 'Editar'),
      p.cumplidoEl ? h('button', { className: 'plano', onclick: reabrir }, 'Marcar por cumplir') : '',
      h('button', { className: 'plano', onclick: borrar }, 'Borrar'),
      h('button', { className: 'plano', onclick: () => $detalle.close() }, 'Cerrar')));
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
    () => [h('h2', { className: 'gigante' }, String(anio)), h('p', {}, 'Lo que vivimos juntos')],
    () => [h('h2', {}, conteo(lista))],
    ...hechos.map((p) => () => [polaroid(p, 'div')]),
    pendientes.length && (() => [h('h2', {}, 'Quedaron para otro año'), h('ul', {}, pendientes.map((p) => h('li', {}, p.texto)))]),
    ...(capsula?.cartas ?? []).map((c) => () => [hojaDeCarta(c.texto, estado.nombres[c.de])]),
    () => [h('h2', {}, 'Y lo que viene'), h('p', {}, `${anio + 1} ya tiene su página.`)],
  ].filter(Boolean);

  let i = 0;
  const escena = h('div', { className: 'escena', 'aria-live': 'polite' });
  const avance = h('p', { className: 'avance' });
  const atras = h('button', { className: 'plano', onclick: () => mover(-1) }, 'Anterior');
  const sigue = h('button', { className: 'boton', onclick: () => mover(1) });
  const d = dialogo('pleno resumen',
    h('button', { className: 'plano cerrar', onclick: () => d.close() }, 'Cerrar'), escena,
    h('div', { className: 'acciones' }, atras, avance, sigue));
  function mover(paso) {
    if (i + paso === paginas.length) return d.close();
    i = Math.max(0, i + paso);
    escena.replaceChildren(...paginas[i]());
    escena.scrollTop = 0;
    escena.querySelector('.polaroid')?.classList.add('revelando');
    avance.textContent = `${i + 1} de ${paginas.length}`;
    atras.disabled = i === 0;
    sigue.textContent = i === paginas.length - 1 ? 'Terminar' : 'Siguiente';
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
