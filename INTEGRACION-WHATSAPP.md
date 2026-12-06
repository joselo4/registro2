# WhatsApp, pedidos y actualizaciones

El bot de WhatsApp (en el NAS) y esta web trabajan juntos:

- **Pedidos:** cada pedido que cierra el bot entra aquí como **Por validar**, con la etiqueta **WhatsApp**. Se valida, prepara y despacha igual que los pedidos de la web (también desde la app Android). Cada cambio de estado le llega al cliente por WhatsApp: confirmado, pago recibido, en camino, entregado (con pedido de calificación) o cancelado.
- **Chats:** la sección **Chats WhatsApp** del panel (Administrador y Cajero) muestra las conversaciones del bot: leer, responder, atender tú o devolver al bot, marcar atendido y sugerir una respuesta con IA. La insignia roja cuenta los clientes que esperan respuesta. En la lista de pedidos, **Abrir chat** lleva a la conversación de ese pedido.
- **Módulo «Bot WhatsApp»:** el panel completo del bot dentro de esta web (Administrador y Cajero), sin otra contraseña. La web firma un pase de un minuto y un solo uso con `BOT_SECRET`; el bot abre una sesión de 12 h con el nombre de la persona. El Cajero no ve *Sistema* ni los ajustes de conexión (WhatsApp, IA, avisos, integración).
- **Actualizaciones:** la web avisa «Hay una versión nueva del panel» después de cada publicación. La app Android avisa cuando publicas un APK nuevo en **Todos los ajustes → Actualizaciones**.

## Configuración (una sola vez)

1. En el panel del bot → **Ajustes → Integración con tu web** → **Generar clave**. Cópiala.
2. En Cloudflare → Workers y Pages → este proyecto → Configuración → Variables y secretos (Producción):
   - `BOT_SECRET` = la clave copiada (tipo **Secreto**).
   - `BOT_PANEL_URL` = `https://panel.pideanda.com` (la dirección del panel del bot).
3. Vuelve a implementar la web (Implementaciones → Reintentar la última) para que tome las variables.
4. En el panel del bot → **Probar conexión** → debe decir «Conectado con la web · chats listos». Luego activa **Gestionar los pedidos de WhatsApp en tu web** y guarda.

La clave nunca llega al navegador: el panel habla con `/api/bot-chats`, que comprueba la sesión y el rol (Administrador o Cajero) y recién entonces consulta al bot.

## API para el bot (`/api/bot`, con `Authorization: Bearer BOT_SECRET`)

| Llamada | Qué hace |
|---|---|
| `GET ?action=ping` | Prueba la conexión. |
| `POST {action:'create', order}` | Crea el pedido `PED-WA-…` en estado «Por Corroborar». Si el bot reintenta, devuelve el mismo pedido. |
| `GET ?action=orders&since=ISO` | Pedidos de WhatsApp que cambiaron desde esa fecha (el bot pregunta cada 20 s). |

## App Android: publicar una versión

1. Sube el `versionCode` y `versionName` en `android/app/build.gradle` (esta entrega ya está en **1.2 / código 3**).
2. En tu PC: `npm run android:assemble` → `android/app/build/outputs/apk/debug/app-debug.apk`.
3. Panel → **Todos los ajustes → Actualizaciones** → elige el APK, versión y código → **Publicar versión**. El archivo se guarda en R2 (bucket `HELADERIA_BUCKET`).
4. Cada teléfono con la app 1.2 o superior verá «Nueva versión de la app · Descargar e instalar».

La **primera vez** hay que instalar la 1.2 a mano en cada teléfono (la 1.1 no sabe buscar actualizaciones). Android no instala una versión con código menor: si una versión sale mal, **Retírala** (los que no actualizaron ya no la verán) y publica una corregida con un código mayor.

**Web:** se publica sola al subir a GitHub. Para volver atrás: Cloudflare → Implementaciones → la anterior → **Revertir**.
