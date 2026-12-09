# Entrega técnica de PIDEANDA – FRIOZO

Rama local `friozo/auditoria-y-mejoras`. Base `740c9a6ccac1ed6e357f605b7e8948dc363f6bf4` de `joselo4/registro2`. Se verificó la coincidencia del árbol de la rama principal con el ZIP adjunto. La entrega incluye código fuente y cambios locales. El entorno comercial se consultó únicamente mediante lecturas públicas del catálogo y de la portada.

El ZIP contiene el árbol fuente completo. El archivo Git bundle contiene los commits de la entrega sobre la base indicada. Para traer esa rama a un clon que ya contiene la base, ejecutar `git fetch RUTA_DEL_BUNDLE refs/heads/friozo/auditoria-y-mejoras:refs/heads/friozo/auditoria-y-mejoras`.

## Ejecución y compilación

Se conservan React, Vite, Cloudflare Pages Functions, el adaptador Worker, Supabase y Capacitor. Las comprobaciones se ejecutaron con Node 24.18 y npm 11.16. El repositorio incluye su versión de Node en `.node-version`.

1. Ejecutar `npm ci` en la raíz. Copiar `.env.example` a `.env.local` para configurar un proyecto Supabase aislado.
2. Para el cliente, proporcionar `VITE_SUPABASE_URL` y la clave pública `VITE_SUPABASE_ANON_KEY` o `VITE_SUPABASE_KEY`. Para el servidor, proporcionar `SUPABASE_SERVICE_ROLE_KEY` y la URL del mismo proyecto, usando variables privadas. Configurar `VITE_API_BASE_URL` con la URL HTTPS del entorno que utilizará la APK.
3. Validar el esquema y ejecutar las migraciones según la sección siguiente. Crear una cuenta administrativa de preproducción con rol asignado en Supabase Auth `app_metadata` y registro activo con el mismo rol en `staff_users`.
4. Ejecutar `npm run dev`. Abrir la tienda para probar catálogo y carrito. El panel incluye **Ajustes → Almacenes y Kardex**, **Compras y producción** y **Reservas y equipos**. **Caja → Créditos y cobranzas** permite gestionar las cuentas pendientes.
5. Ejecutar `npm test`, `npm run test:views`, `npm run lint` y `npm audit`. Las pruebas de PostgreSQL embebido están incluidas en `npm test` y se pueden ejecutar por separado con `node --test tests/warehouse-database.test.mjs`.
6. Ejecutar `npm run build` para Pages o `npm run build:sites` para el empaquetado del Worker. Sin Supabase configurado se puede comprobar el prerender con `STATIC_CATALOG_URL` apuntando a una API HTTPS pública que devuelva el catálogo real. Esto genera HTML y permite revisar la tienda. La escritura de pedidos y el acceso administrativo requieren un backend configurado.
7. Para Android, instalar Java 21 y el SDK Android 36 que usa el proyecto. Con el build web terminado, ejecutar `npm run android:sync` y después `gradlew.bat assembleDebug` desde `android`. Validar una APK apuntando al entorno aislado en un dispositivo o emulador. Los resultados de compilación y de ejecución se registran por separado.

## Migraciones

Aplicar primero en un proyecto aislado con la estructura existente, PostgreSQL 15 o posterior, `public.helados_sync`, los roles de Supabase y la función vigente `public.current_app_role()`. Cada archivo se ejecuta en una transacción. Guardar el resultado y comparar políticas antes y después.

| Archivo | Cambio | Comprobación |
| --- | --- | --- |
| `migrations/001_catalogo_publico.sql` | Vista de catálogo de solo lectura, filtrado de campos internos y políticas restrictivas sobre la tabla actual. | Una sesión anónima lee la vista, carece de acceso a pedidos y a las filas de origen de productos, y realiza compras a través de la API. Un usuario activo conserva las operaciones permitidas. |
| `migrations/002_almacenes_y_kardex.sql` | Almacenes, artículos, lotes, saldos, movimientos, vista de existencias y RPC de movimientos. | Una cuenta administradora registra una entrada, un traslado y una merma. Un reintento con el mismo identificador retorna el mismo movimiento. Una salida sin saldo o sobre un lote vencido falla sin cambiar el stock. |
| `migrations/003_compras_y_produccion.sql` | Proveedores, órdenes de compra, recepciones, costo de lotes, recetas y elaboración. | Una recepción parcial aumenta el stock y el saldo recibido. La elaboración consume lotes valorizados vigentes, registra el rendimiento y revierte todos los movimientos si falta un insumo. |
| `migrations/004_reservas_y_equipos.sql` | Recursos de agenda, reservas, historial, inventario de equipos y custodia. | Publicar un recurso, solicitarlo en `/#reservas`, confirmarlo y comprobar el bloqueo de una confirmación superpuesta. Asignar y devolver un equipo, e inspeccionar su historial. |
| `migrations/005_creditos_y_cobranzas.sql` | Cuentas de crédito, deudas, límites, abonos y consulta de saldos. | Registrar una deuda, un abono y un cambio de límite. Una deuda que exceda el límite y un abono superior al saldo fallan sin afectar cantidades. |

En un proyecto existente, trabajar a partir de su esquema y de un respaldo verificado. El script histórico `setup_security_v2.sql` contiene operaciones de limpieza de claves y contraseñas antiguas y reemplaza políticas. Las migraciones 001–005 conservan las filas de la aplicación existentes.

En una eventual publicación aprobada, actualizar primero el código de lectura del catálogo y confirmar el funcionamiento del endpoint. Después, aplicar la migración 001 y revisar también las versiones anteriores de la APK que dependen de la lectura directa. Aplicar la 002 antes de habilitar el flujo administrativo de almacenes. Revalidar el catálogo anónimo, Meta/GA si están habilitados, compras, llamadas de mesa, permisos del personal y sincronización Realtime con identidades del entorno aislado.

## Arquitectura del inventario

`/api/inventory` recibe un token de Supabase, comprueba la cuenta activa en el servidor y limita la operación a administradores. El navegador no tiene acceso directo a las tablas de almacenes. La RPC bloquea el lote durante el movimiento, actualiza saldos y escribe el Kardex en una transacción. El identificador de operación evita la duplicación por reintento. Un traslado conserva las dos referencias de almacén y una sola entrada del Kardex. Las fechas se comparan con el calendario de Lima. La consulta de existencias ordena primero por vencimiento. Compras y producción usan los artículos operativos con SKU y unidad de medida. La descarga automática de existencias por venta permanece pendiente.

Los botones CSV, Excel y PDF exportan la página consultada para el almacén seleccionado. CSV trata como texto las entradas que se parecen a fórmulas. El XLSX escribe los valores de texto como celdas de texto y el PDF repite los encabezados al paginar. El Kardex conserva un identificador de usuario por movimiento. El registro histórico de auditoría general de la aplicación sigue en `audit_logs`.

## Operación de los módulos nuevos

- **Compras y producción.** Crear primero artículos y almacenes. Registrar el proveedor, los artículos de la orden y su costo unitario en soles. La recepción acepta cantidades parciales y guarda una referencia documental. Se usa un costo fijo por lote interno. Una entrada con un costo distinto requiere otro código de lote. Las recetas conservan cada versión. La elaboración elige lotes valorizados y vigentes por fecha de vencimiento, consume el saldo y valoriza el nuevo lote con costo de insumos más el gasto adicional indicado, dividido entre el rendimiento real. Los artículos previamente registrados sin costo requieren un procedimiento de valorización de apertura.
- **Reservas y equipos.** Registrar un recurso con aforo y vincular una congeladora o un carrito cuando corresponda. El formulario `/#reservas` solo ofrece recursos publicados individualmente. Una solicitud pública queda pendiente. La confirmación administrativa reserva el recurso para ese horario. El historial de un equipo registra asignación, devolución y mantenimiento con responsable, ubicación y motivo. Revisar las reglas de contacto y retención de datos con el operador antes de publicar recursos.
- **Créditos y cobranzas.** Los importes se guardan en céntimos de sol. Cada deuda requiere una referencia documental única. El abono conserva su método, referencia y fecha. Las deudas sin abonos admiten anulación con motivo. Los movimientos de este módulo son un subregistro financiero independiente hasta completar la integración con pedidos y turnos de caja. Los botones CSV, Excel y PDF exportan la página consultada.
- **Pruebas locales.** Los recorridos de navegador ejercitaron las escrituras de los endpoints mediante un adaptador sobre PostgreSQL local y datos de pruebas aislados. La validación de Supabase Auth, PostgREST y Realtime integrado requiere las cuentas y configuración de preproducción.

## Auditoría de código y evidencia

| Área | Hallazgo y resultado | Verificación restante |
| --- | --- | --- |
| Supabase / RLS | El catálogo heredado devuelve documentos JSON completos. La vista nueva proyecta productos y las restricciones acotan lecturas y escrituras directas. Los gastos, pedidos y tablas privadas quedan fuera del catálogo. Los permisos de escritura de almacenes operan por RPC. | Comparar `pg_policies`, grants y funciones desplegadas con la versión revisada. Verificar Realtime, permisos personalizados y roles sobre el proyecto aislado. |
| Autenticación y autorización | Los servicios administrativos utilizan tokens Bearer, rol de metadatos de aplicación y estado del registro de personal. Almacenes exige administrador activo. Una lectura fallida de permisos deja de conceder los valores predeterminados en las rutas afectadas. | Revisar Auth, caducidad y revocación de sesiones en el entorno real. Las políticas heredadas de lectura para empleados no expresan todo el detalle de los permisos por módulo. |
| Credenciales | El patrón de clave privada localizado en `ga4-report.js` corresponde al tratamiento del contenido PEM que llega por configuración del servidor. El ZIP carece de archivo de credenciales de producción. La rama usa variables privadas para las claves de servicio. | Revisar Cloudflare, Supabase, R2, copias e historial remoto con acceso autorizado. |
| XSS y exportaciones | Se revisaron el prerender HTML/JSON, las ventanas de impresión, las rutas de carga de recursos y la exportación CSV. Se corrigió escape de fórmulas en pedidos, clientes y liquidaciones. Las pruebas preservan comillas y saltos de línea. | Extender la revisión a plantillas y orígenes administrados fuera de este repositorio. |
| CSRF y CORS | Las rutas de escritura relevantes validan orígenes y las administrativas también requieren Bearer. El middleware declara `Vary: Origin` en respuestas API. El flujo Capacitor conserva sus orígenes autorizados. | Validar cabeceras de Cloudflare y el WebView del dispositivo en preproducción. |
| Entradas e inyecciones | El endpoint nuevo valida IDs, tamaño, cantidades, referencia de lote, fecha y unidad. Las operaciones de inventario usan RPC con parámetros y restricciones SQL. Se verificaron cantidades fraccionales, lotes vencidos, acceso directo denegado y reversión de traslados fallidos. | Revisar configuración de límites del borde y ejecutar matriz de regresión de entradas sobre las integraciones externas autorizadas. |
| Privacidad y disponibilidad | Se separó información de costos del catálogo de visitantes y se acotó la consulta de pedidos a filas necesarias. La aplicación heredada conserva datos de operación en el navegador. | Aplicar una política de retención, revisar almacenamiento local compartido, definir acceso a exportaciones y configurar límites de borde para endpoints públicos. |
| Dependencias | npm reportó tres avisos iniciales y cero tras la actualización, con comprobación del lockfile final. | Mantener revisión de avisos y pruebas de compatibilidad de Capacitor al actualizar sus dependencias. |

## Referencias comerciales

La organización de Artika por familias, la compra por categorías y packs de la tienda de D’Onofrio y la consulta de zonas de Ice Cream Factory orientaron la jerarquía del catálogo de FRIOZO. La carta conserva la marca, productos e imágenes propios. Las opciones de préstamo para eventos quedan en el alcance pendiente. [Artika](https://heladosartika.com.pe/) · [Tienda D’Onofrio](https://tiendadonofrio.com.pe/) · [Ice Cream Factory](https://icecreamfactory.com.pe/)

Shopify y MiTienda.pe sirvieron de referencia para organizar búsqueda y filtros junto a la compra rápida y mantener la gestión del catálogo separada del checkout. La entrega usa la configuración y el servicio de pedidos existentes. Los flujos avanzados de variantes de inventario, mayorista y facturación se detallan en la matriz de progreso. [Shopify](https://help.shopify.com/en/manual/products/variants/searching-filtering) · [MiTienda.pe](https://ayuda.mitienda.pe/)

## Reversión y recuperación

1. Antes de una futura publicación, conservar el commit y el artefacto de la versión estable y registrar el esquema, políticas y grants. Tomar un respaldo verificable de base de datos, registrar las referencias a secretos administrados y copiar los archivos de los buckets correspondientes. Las copias de la base de datos de Supabase incluyen metadatos de Storage, mientras que los archivos deben copiarse por su propio canal. R2 tiene su propio inventario. [Copias de Supabase](https://supabase.com/docs/guides/platform/backups)
2. Si falla el módulo de almacenes, volver al código anterior para retirarlo del menú, conservar sus filas y suspender temporalmente nuevas entradas. Para aislar la interfaz de escritura de la 002, revocar el permiso de ejecución de `service_role` sobre `public.friozo_record_stock_movement(uuid,text,uuid,text,date,uuid,uuid,numeric,text,uuid)`. Registrar la intervención y conservar la lectura administrativa para conciliar existencias.
3. Si falla la transición de catálogo, mantener la proyección pública y verificar que la versión desplegada consulte `/api/catalog` o `friozo_public_catalog`. Restaurar una política anterior requiere revisar si vuelve a exponer documentos internos. La alternativa operativa es mantener el código corregido de lectura y revertir en un commit separado la parte de la interfaz que falló.
4. Ante pérdida de datos, recuperar en un proyecto aislado, comprobar cantidades y permisos, conciliar pedidos, Kardex y archivos, y solo después decidir el cambio de destino. Definir un RPO y un RTO con el responsable del sistema y ensayar restauración antes de declarar el módulo cerrado. [RLS de Supabase](https://supabase.com/docs/guides/database/postgres/row-level-security)

Para revertir los módulos 003–005, restaurar el código anterior en un commit separado y conservar las tablas nuevas. Ocultar recursos publicados antes de retirar el formulario de reservas. Los movimientos ya ejecutados permanecen en Kardex, agenda y créditos para su conciliación. Revocar temporalmente el acceso a las RPC afectadas si es necesario detener nuevas operaciones.

## Dependencias externas de la entrega

- Validación integrada con Supabase Auth, PostgREST, Realtime y los roles de preproducción. Las pruebas locales usan un PostgreSQL embebido y un adaptador de pruebas. La credencial de servicio y las cuentas de prueba deben pertenecer al entorno aislado.
- SUNAT requiere seleccionar un proveedor autorizado, obtener credenciales de homologación, datos tributarios y series del emisor, y recorrer emisión y aceptación de los comprobantes. [Proveedores de servicios electrónicos de SUNAT](https://www.gob.pe/26399-proveedores-de-servicios-electronicos-pse)
- La comprobación de Android llegó a la compilación del APK. Faltan pruebas de ejecución con el backend HTTPS autorizado y un dispositivo o emulador habilitado.
- Lighthouse mide la portada local en condiciones emuladas. La evaluación WCAG 2.2 AA completa requiere validación manual de recorridos, tecnologías de asistencia y las demás vistas. [WCAG 2.2](https://www.w3.org/TR/WCAG22/)
