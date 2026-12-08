# WhatsApp, pedidos y actualizaciones

El bot de WhatsApp (en el NAS) y esta web trabajan juntos:

- **Pedidos:** cada pedido que cierra el bot entra aquí como **Por validar**, con la etiqueta **WhatsApp**. Se valida, prepara y despacha igual que los pedidos de la web (también desde la app Android). Cada cambio de estado le llega al cliente por WhatsApp: confirmado, pago recibido, en camino, entregado (con pedido de calificación) o cancelado.
- **Chats:** la sección **Chats WhatsApp** del panel (Administrador y Cajero) muestra las conversaciones del bot: leer, responder, atender tú o devolver al bot, marcar atendido y sugerir una respuesta con IA. La insignia roja cuenta los clientes que esperan respuesta. En la lista de pedidos, **Abrir chat** lleva a la conversación de ese pedido.
- **Módulo «Bot WhatsApp» (nativo):** el bot se maneja aquí como cualquier parte de la tienda (Administrador y Cajero): encenderlo o apagarlo, abrir o cerrar ahora, ver quién espera respuesta, respuestas rápidas (crear, editar, pausar, probar), todos sus ajustes, números del periodo y un simulador para probarlo sin enviar nada. El Cajero no ve los ajustes de WhatsApp, IA, avisos ni conexiones. Solo queda en el panel propio del bot (botón **Sistema del bot**, solo Administrador): actualizar, contraseña, verificación en dos pasos, respaldos, registrar el número y las claves.
- **Una sola tienda:** el bot vende con la carta, los precios, el horario y el nombre de esta web (al guardar la carta aquí, el bot la vuelve a leer en segundos), y reconoce a quien ya compró en la web: sus pedidos, lo que más pide y la dirección que usó.
- **Avisos al instante:** al cambiar el estado de un pedido de WhatsApp (también desde cocina o el repartidor), la web avisa al bot y el cliente recibe el mensaje en el momento; la revisión cada 20 s queda de respaldo.
- **Teléfono del cliente:** todo pedido del bot llega con un teléfono. Si el cliente no dio uno (o no es un número), se usa el número de WhatsApp desde el que escribió; si dio otro, se guardan los dos. En Corroborar cada pedido muestra el teléfono para llamar o escribir, el número desde el que escribió (si es distinto), la zona, la referencia y la nota.
- **Escribir primero:** en Chats WhatsApp, **Nuevo chat** escribe a un número que no te ha escrito, y en un chat con más de 24 h sin mensajes del cliente aparece **Escribir con plantilla**. WhatsApp solo lo permite con plantillas aprobadas en Meta (WhatsApp Manager → Plantillas), y cada una tiene costo. Requiere el bot **v3.11.0** con el WABA ID configurado.
- **Seguimiento de ventas sin cerrar:** en Bot WhatsApp → Ajustes → Lo esencial eliges a quién escribir (solo pedidos sin terminar o también consultas) y después de cuántas horas (1 a 168). Hasta 21 h va gratis; más tarde usa la plantilla que elijas.
- **Comprobante en el pedido:** si el cliente manda la foto del pago por WhatsApp, se adjunta al pedido («Ver comprobante de pago») y el botón principal pasa a «Validar Yape/Plin · S/ …».
- **Zonas de delivery:** en Todos los ajustes → Delivery. El cliente elige su zona al pagar, el servidor cobra ese precio y el bot usa las mismas zonas (con sus otros nombres).
- **Productos reales:** los pedidos del bot llevan el producto de la carta (`productId`, `productType`, `productName`) y cuentan en «lo más pedido».
- **Actualizaciones:** la web avisa «Hay una versión nueva del panel» después de cada publicación. La app Android avisa cuando publicas un APK nuevo en **Todos los ajustes → Actualizaciones**.

## Configuración (una sola vez)

1. En el panel del bot → **Ajustes → Integración con tu web** → **Generar clave**. Cópiala.
2. En Cloudflare → Workers y Pages → este proyecto → Configuración → Variables y secretos (Producción):
   - `BOT_SECRET` = la clave copiada (tipo **Secreto**).
   - `BOT_PANEL_URL` = `https://panel.pideanda.com` (la dirección del panel del bot).
3. Vuelve a implementar la web (Implementaciones → Reintentar la última) para que tome las variables.
4. En el panel del bot → **Probar conexión** → debe decir «Conectado con la web · chats listos». Luego activa **Gestionar los pedidos de WhatsApp en tu web** y guarda.

La clave nunca llega al navegador: el panel habla con `/api/bot-chats` (chats) y `/api/bot-admin` (módulo del bot), que comprueban la sesión y el rol (Administrador o Cajero) y recién entonces consultan al bot. `/api/bot-admin` solo deja pasar las acciones del día a día; el bot las vuelve a revisar y aplica los límites del Cajero (cabecera `X-Rol`). Requiere el bot **v3.9.0** o posterior.

## API para el bot (`/api/bot`, con `Authorization: Bearer BOT_SECRET`)

| Llamada | Qué hace |
|---|---|
| `GET ?action=ping` | Prueba la conexión. |
| `POST {action:'create', order}` | Crea el pedido `PED-WA-…` en estado «Por Corroborar» con `submissionKey` único y devuelve `trackingCode`, `trackingUrl` (enlace privado con `?track=...&token=...`) y `publicTrackingUrl`. Si el bot reintenta, devuelve el mismo pedido y enlaces. |
| `GET ?action=orders&since=ISO` | Pedidos de WhatsApp que cambiaron desde esa fecha (el bot pregunta cada 20 s). Incluye `trackingCode`, `trackingUrl`, `publicTrackingUrl` y `driverName`. |
| `POST {action:'proof', id, mediaId}` | Adjunta al pedido la foto del pago que mandó el cliente. |
| `GET ?action=customer&phone=987654321` | Lo que la tienda sabe del cliente: cuántos pedidos, lo que más pide, el último pedido y su dirección (sin cancelados). El bot lo guarda 6 h. |

## App Android: publicar una versión

1. Sube el `versionCode` y `versionName` en `android/app/build.gradle` (esta entrega ya está en **1.2 / código 3**).
2. En tu PC: `npm run android:assemble` → `android/app/build/outputs/apk/debug/app-debug.apk`.
3. Panel → **Todos los ajustes → Actualizaciones** → elige el APK, versión y código → **Publicar versión**. El archivo se guarda en R2 (bucket `HELADERIA_BUCKET`).
4. Cada teléfono con la app 1.2 o superior verá «Nueva versión de la app · Descargar e instalar».

La **primera vez** hay que instalar la 1.2 a mano en cada teléfono (la 1.1 no sabe buscar actualizaciones). Android no instala una versión con código menor: si una versión sale mal, **Retírala** (los que no actualizaron ya no la verán) y publica una corregida con un código mayor.

**Web:** se publica sola al subir a GitHub. Para volver atrás: Cloudflare → Implementaciones → la anterior → **Revertir**.

## Opcional: búsqueda de clientes con índice

Ejecuta `supabase-clientes-whatsapp.sql` una vez en Supabase → SQL Editor. Les pone el teléfono indexado a los pedidos antiguos para que el bot reconozca clientes al instante aunque haya miles de pedidos (los nuevos ya lo traen).

## Panel del bot desde internet

Con la integración activa, panel.pideanda.com queda solo para lo técnico (ajustes de conexión y Sistema). Desde internet se entra con el botón **Sistema del bot** del panel de la web (Administrador) o con clave + verificación en dos pasos; la clave sola funciona solo desde tu red o Tailscale. Se cambia en el panel del bot → Ajustes → Integración → «Entrar a este panel desde internet».
