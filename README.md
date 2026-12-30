# Nuestros propósitos

Un álbum privado para dos: propósitos de cada año con fotos, cuáles se cumplieron, cartas que se abren el 31 de diciembre y un resumen para verlo juntos.

HTML, CSS y JavaScript sin compilación, sobre el plan gratuito (Spark) de Firebase.

## Ponerlo en marcha

Todo se hace una sola vez, en [console.firebase.google.com](https://console.firebase.google.com).

1. **Crea el proyecto.** El nombre que elijas aparece en la dirección (`https://TU-PROYECTO.firebaseapp.com`). Google Analytics no hace falta.
2. **Registra la app web.** En *Configuración del proyecto → Tus apps*, elige *Web* (`</>`) y ponle un nombre. No copies el código que te muestra: la app lee su configuración sola.
3. **Activa el acceso con Google.** *Authentication → Método de acceso → Google → Habilitar*.
4. **Crea la base de datos.** *Firestore Database → Crear base de datos*, en **modo de producción**. La ubicación no se puede cambiar después; elige la más cercana.
5. **Di quiénes son.** En Firestore, crea la colección `config` con un documento de ID `pareja` y un campo `correos` de tipo *array*, con dos textos: los dos correos de Google, **en minúsculas**. Solo esas cuentas podrán entrar.
6. **Publica.** Necesitas [Node.js](https://nodejs.org), o usa [Cloud Shell](https://shell.cloud.google.com), una terminal en el navegador que ya lo trae. En la carpeta de este repositorio:

   ```sh
   npx firebase-tools login
   npx firebase-tools deploy --project TU-PROYECTO
   ```

   En Cloud Shell, usa `login --no-localhost`.

Comparte siempre la dirección que termina en **`.firebaseapp.com`**, no la de `.web.app`: es la misma que usa el acceso con Google, y así Safari no lo bloquea.

## Antes de la sorpresa

1. Entra **tú primero** con tu cuenta.
2. Abre `https://TU-PROYECTO.firebaseapp.com/#escribir-carta` y escribe la carta de bienvenida. *Vista previa* te la enseña como se verá.
3. Carga algunos logros de este año con sus fotos y márcalos con *¡Lo logramos!*. Así habrá un resumen que ver.
4. Prueba en los dos tipos de teléfono que usen. En el suyo, solo hasta ver el botón de Google: **la carta se enseña una sola vez**, al entrar con su cuenta. Si se abriera antes de tiempo, vuelve a guardarla desde `#escribir-carta` y el sobre reaparece.
5. Para tenerla como app: en iPhone, *Compartir → Añadir a pantalla de inicio*; en Android, *menú → Instalar app*.

## Cómo funciona

- El próximo año aparece en diciembre. Hacia atrás siempre hay una página libre para cargar años pasados.
- Las cartas de la cápsula se abren el 31 de diciembre a las 12:00 UTC. Hasta entonces el servidor no deja leerlas a la otra persona, y nadie puede cambiarlas. Quien administra el proyecto sí puede verlas en la consola de Firebase.
- Las fotos se reducen en el teléfono a 300 KB como máximo y se guardan en Firestore. En el espacio gratuito (1 GiB) caben unas 3 000.
- **No hay copia de seguridad automática.** Guarda aparte las fotos originales.

## Pruebas

Necesitan Java 21, y Playwright con Chromium.

```sh
npm install
npm test
```
