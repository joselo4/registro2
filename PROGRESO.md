# PIDEANDA – FRIOZO

## Línea base del 9 de diciembre de 2026

El árbol del ZIP coincide con `origin/main` en `740c9a6ccac1ed6e357f605b7e8948dc363f6bf4`. La rama de trabajo es `friozo/auditoria-y-mejoras`.

La línea base se registró antes de calificar los requisitos de entrega.

| Comprobación inicial | Resultado |
| --- | --- |
| `npm test` | 222 aprobadas |
| `npm run test:views` | 46 aprobadas |
| `npm run lint` | 0 errores, 3 advertencias |
| `npm run build` | Vite compiló. El prerender exigió un catálogo real configurado. |
| `npm audit` | 3 avisos iniciales. Tras actualizar el lockfile y fijar las dos dependencias transitivas incompatibles con sus rangos originales, 0 avisos en el registro consultado. |

## Avance por requisito

**Avance del alcance vigente 76,7 %**. Se acreditaron 89 de 116 comprobaciones. Cada requisito vale cuatro comprobaciones de igual peso. En la entrega anterior se habían acreditado 74. SUNAT está aplazado por decisión del usuario y queda fuera del denominador vigente. Sobre los 30 requisitos originales, el avance acreditado es 74,2 %.

| N.º | Requisito | Avance | Comprobado | Pendiente |
| --- | --- | ---: | --- | --- |
| 1 | Auditoría integral | 50 % | Origen exacto y línea base; revisión de arquitectura y rutas críticas. | Cobertura de todo el código e integraciones; contraste con la infraestructura desplegada. |
| 2 | Errores y vulnerabilidades | 75 % | Dependencias; proyección del catálogo y controles RLS en PostgreSQL local; CSV y autorización ante fallo de lectura. | Matriz completa de seguridad y regresión en preproducción. |
| 3 | Rendimiento | 75 % | Lighthouse local superior a 90; descarga adaptativa de la portada; exportadores diferidos y consulta de pedidos acotada. | Métricas de campo bajo carga representativa. |
| 4 | Rediseño de tienda | 50 % | Controles del catálogo y agrupación visual; interacción responsive y foco en navegadores probados. | Rediseño integral de las pantallas restantes; revisión manual WCAG 2.2 AA. |
| 5 | Catálogo avanzado | 50 % | Productos comerciales reales y fichas; sincronización y proyección pública local. | Variantes con SKU y existencias asociadas; administración integral del surtido avanzado. |
| 6 | Búsqueda, filtros y compra rápida | 100 % | Búsqueda por palabras y tildes; filtros combinados; orden por categoría; agregar al carrito verificado en escritorio y móvil emulado. | |
| 7 | Carrito y checkout | 75 % | Carrito y cantidades; validaciones de precios y envío; idempotencia y persistencia de pedidos en pruebas del servidor. | Compra de extremo a extremo con Supabase de preproducción y canal de pago habilitado. |
| 8 | Personalización | 75 % | Sabores; toppings; envases y litros verificados por las pruebas existentes. | Recorrido completo con persistencia y comprobante en preproducción. |
| 9 | Panel avanzado | 75 % | Navegación por roles, almacenes, Kardex y altas administrativas persistentes. Incluye accesos a venta con inventario, cuentas por pagar, reparto, fidelización y editor. | Integración autenticada con Supabase en preproducción y recorridos completos por rol. |
| 10 | Inventario multialmacén y Kardex | 75 % | Saldos, historial, autor y enlace transaccional con compras, producción y el nuevo punto de venta. | Asociación de variantes web con SKU y conciliación automática de pedidos web y POS anterior. |
| 11 | Lotes, vencimientos y mermas | 100 % | Identificación por SKU y lote; fecha local y prioridad de consulta; bloqueo de salida vencida; merma transaccional comprobada. | |
| 12 | Producción, recetas e insumos | 75 % | Recetas versionadas, órdenes planificadas y elaboración con rendimiento real, consumo por vencimiento y Kardex transaccional. | Sustituciones y conversiones de unidades de insumos en preproducción. |
| 13 | Costos y rentabilidad | 75 % | Margen del catálogo, costo de insumos consumidos, costo por lote y margen de la venta con inventario. | Costos indirectos distribuidos por período y rentabilidad consolidada de pedidos web y POS anterior. |
| 14 | Compras y proveedores | 75 % | Órdenes multítem, recepción parcial valorizada, conciliación contra recepciones y cuenta por pagar con abonos auditados. | Devoluciones, notas de crédito de proveedor y conciliación bancaria. |
| 15 | Ventas mayoristas y minoristas | 75 % | Venta de ambos canales en el POS con inventario, tarifas por cantidad, validación y reporte de cada canal. | Autoservicio mayorista web y conciliación con el canal heredado. |
| 16 | Punto de venta y caja | 75 % | Venta con inventario contabilizada por turno, arqueo, diferencia, cierre persistente y aplicación de abonos. | Periféricos, operación nativa y compatibilidad integral con los cierres heredados. |
| 17 | Facturación electrónica SUNAT | Aplazado | Fuera del alcance vigente por decisión del usuario. | |
| 18 | Créditos y cobranzas | 100 % | Límite por cuenta, deuda documentada o creada desde el POS de inventario, abonos en céntimos, reporte de vencidos y conciliación con ese turno. Verificado en PostgreSQL local. | |
| 19 | Distribución y rutas | 75 % | Planificación y orden de paradas, pedidos del repartidor, transiciones auditadas y cierre contra estados persistidos. | Optimización geográfica y prueba de reparto de campo con Android. |
| 20 | Congeladoras y carritos | 75 % | Inventario, custodia, devolución, mantenimiento e historial. Vínculo del carrito físico al GPS heredado y a una ruta. | Conciliación con las liquidaciones heredadas y verificación GPS en campo. |
| 21 | Reservas y eventos | 100 % | Agenda en hora de Lima, aforo y bloqueo de solapamientos, formulario público y confirmación administrativa verificados localmente. | |
| 22 | Promociones, cupones y combos | 75 % | Ventanas de campañas; validación y concurrencia de cupones; packs en catálogo. | Recorrido comercial completo con reglas y catálogo de preproducción. |
| 23 | Referidos y comisiones | 75 % | Atribución por código, comisión por primer pedido elegible, reversos y liquidación registrada por el administrador. | Devengo automático entre ambos circuitos de venta y validación de liquidaciones en preproducción. |
| 24 | Fidelización | 75 % | Alta con consentimiento documentado, reglas versionadas, puntos, vencimiento, reversión y canje de cupón ligado al titular. | Portal de autoservicio, comunicación y conexión con el POS nuevo. |
| 25 | Reportes financieros y comerciales | 75 % | Métricas de pedidos, reporte de ventas por canal y por fechas con costo, margen, cierres y saldos de cuentas. | Conciliación financiera consolidada, reportes de períodos con costos indirectos y pruebas sobre cierres comerciales. |
| 26 | Excel, CSV y PDF | 75 % | Los tres formatos se comprobaron en inventario y Kardex. El reporte de ventas del POS nuevo exporta hasta 2.000 filas del intervalo filtrado. | Exportar rangos completos en los informes restantes. |
| 27 | Editor visual de tienda | 100 % | Textos y secciones, vista previa móvil, borrador por administrador, publicación protegida por versión, historial y recuperación mediante republicación. Verificado localmente. | |
| 28 | Usuarios, roles y permisos | 75 % | Usuarios activos, roles del servidor y permisos por módulo; rechazos en API local. | Mapa completo de roles y permisos, incluida interacción de Auth, RLS y Realtime en un proyecto aislado. |
| 29 | Auditoría de operaciones | 75 % | Bitácora, Kardex y trazas individuales de compras, turnos, rutas, pagos, puntos, comisiones y versiones del editor. | Retención, consulta consolidada y cobertura de operaciones pendientes. |
| 30 | Copias de seguridad y recuperación | 75 % | Creación cifrada, autenticación y recuperación probadas con PostgreSQL 18 local y las migraciones 001–010. | Automatización en infraestructura autorizada, copia de objetos y verificación de RPO y RTO operativos. |

## Pruebas de la rama

| Comprobación | Resultado |
| --- | --- |
| Código y SQL | 246 pruebas aprobadas. Las siete nuevas cubren ventas y caja, fidelización, rutas, editor, cuentas por pagar y autenticación de copias. |
| Vistas | 46 pruebas aprobadas. |
| Navegador | Chrome de escritorio a 1440 px y Chrome móvil emulado a 393 y 320 px. Pasaron búsqueda, precio, orden, compra rápida, detalle, restauración de foco y ancho de página. |
| Almacenes en navegador | Se registró una entrada a través de la interfaz a 393 px, pasando por el handler HTTP y PostgreSQL local. El Kardex devolvió el movimiento y descargó un CSV, un XLSX y un PDF válidos. Fixtures aisladas de pruebas. |
| Operaciones nuevas en navegador | Chrome emulado a 393 px. Pasaron compra y elaboración, cuentas por pagar con conciliación e historial, agenda, créditos y editor visual con publicación y recuperación. Las escrituras utilizaron los handlers HTTP de la aplicación sobre PostgreSQL local. La tienda compilada aplicó el orden recuperado y ocultó la sección deshabilitada. |
| Lighthouse móvil en la portada local compilada | Tras el rediseño de portada, rendimiento 98, accesibilidad automatizada 100, buenas prácticas 100 y SEO 100. LCP 2,00 s, TBT 91,5 ms y CLS 0,003. |
| Navegación de tienda y centro de gestión | Chrome de escritorio a 1.440 px y móvil a 393 y 320 px. Pasaron categorías, foco, filtro, carrito y acceso `/#admin`. En una sesión local de prueba se verificaron seis accesos a subsecciones reales y que el rol de Cocina conserva su entrada habitual. |
| Compilación con catálogo comercial | `npm run build` y `npm run build:sites` aprobadas. Se generaron 15 páginas públicas y se verificaron recursos. |
| Lint | 0 errores y 3 advertencias heredadas, en `public/sw.js` y `AdminPanel.jsx`. |
| Android | Sincronización de Capacitor y `assembleDebug --offline --no-daemon` correctos. ADB respondió con cero dispositivos conectados. |
| Dependencias | 0 avisos en la auditoría de npm del árbol final. |
| Recuperación | PostgreSQL 18.7 nativo. Las diez migraciones se aplicaron juntas y se creó y restauró una copia real de la base local de pruebas. Se comprobaron filas, proyección pública, RLS y grants. Se rechazaron la clave incorrecta, el destino de origen y el destino ocupado. |

## Registro de cambios

- La imagen de portada admite un ancho en píxeles para computadora y otro para celular. Ajustes muestra la vista previa y permite restaurar los tamaños predeterminados. Las imágenes personalizadas parten de 510 px y 190 px, respectivamente, dentro del espacio disponible. La página inicial usa la imagen HTTPS y las medidas publicadas desde su HTML. Chrome comprobó el guardado, la restauración y el tamaño a 320, 393 y 1440 px. Pasaron 253 pruebas de código y 50 de vistas.
- La carta vuelve a mostrar Fresa con Crema, Mango Maracuyá y Lúcuma & Chocolate cuando Supabase carece de la lista de paletas. El catálogo, la validación del carrito y la compilación usan las fichas originales del proyecto. Las listas guardadas, incluso vacías o con productos ocultos, tienen prioridad. Pasaron 252 pruebas de código y 49 de vistas.
- Añadí miniaturas de las imágenes de portada, logotipo, ícono, promociones y productos. Las imágenes con URL se abren en una pestaña nueva. La portada identifica el cono incluido y tiene un acceso directo en Ajustes. El selector de APK, la versión y el código ocupan espacios independientes. Chrome verificó las vistas a 320, 393, 800 y 1440 px con un nombre largo de APK y una carga de imagen simulada en el entorno local. Pasaron 251 pruebas de código y 49 de vistas.
- Se corrigió el contraste de los títulos, el menú lateral y el estado de sincronización del panel. Los estilos usan la estructura real de administración. La prueba de Chrome con axe pasó 18 combinaciones de pantalla y tema, incluidas rutas, caja, editor, tienda, personalizador, checkout y el panel sin conexión. Pasaron 251 pruebas de código, 46 de vistas, lint y la compilación.
- La portada usa una paleta azul clara y más espacio para el producto. La carta muestra fondos suaves tras las fotos y el personalizador refuerza la vista previa y el botón de compra. La versión móvil se comprobó en Chrome a 393 y 320 px. Lighthouse móvil local obtuvo 96 en rendimiento y 100 en accesibilidad automatizada.
- El centro de gestión incorpora ventas del día, pedidos cobrados, ticket promedio, barras de siete días y productos más vendidos. La utilidad bruta de caja se calcula por separado con los costos registrados en el POS. Las fechas usan la zona horaria de Lima.
- Se retiró la excepción de permisos por correo antiguo. El seguimiento por código oculta el contacto del repartidor y el autor de los cambios. El comprobante privado conserva el contacto. Checkout, cupones y analítica validan el tamaño de entrada al leer el cuerpo. Las notificaciones abren URLs del sitio.
- El mapa escapa los rótulos de Leaflet. El catálogo y la migración 011 limitan la proyección pública a carritos activos con coordenadas válidas, sin correos ni identificadores operativos. La migración conserva la fila original para el personal y pasó dos ejecuciones en PostgreSQL aislado mediante PGlite.
- Pasaron 251 pruebas de código, 46 de vistas, lint y la compilación con el catálogo público real de 15 páginas. El panel se comprobó en Chrome con datos de prueba aislados. La API pública de reservas respondió HTTP 200 en producción.
- La portada pública estrena una presentación granate con acceso directo a la carta, al personalizador y a las categorías visibles. La interfaz inicial y React comparten los textos predeterminados. Probado con el catálogo público y Chrome a 1440, 393 y 320 px. Pasaron 246 pruebas de código, 46 de vistas y la compilación con 15 páginas públicas.
- Los paneles identifican el proyecto Supabase configurado cuando falta un esquema. Rutas de reparto muestra una sola vez el aviso si la configuración y el listado devuelven el mismo error.
- La portada incorpora navegación visual por categoría con los recursos de FRIOZO. Los accesos usan el catálogo disponible y abren el filtro correspondiente. El prerender incluye las mismas categorías y el enlace de eventos cuando está habilitado.
- El Centro de gestión abre al ingresar como administrador. Sus accesos llevan a los módulos y a las secciones internas de Kardex, Compras, Recetas, Producción, Cuentas por pagar, Tarifas, Turnos y Equipos. El acceso directo `/#admin` admite recarga y exige autenticación.
- Ventas con inventario incorpora tarifas minoristas y mayoristas por cantidad, salidas valorizadas del Kardex, costo por venta, ventas a crédito, cobros vinculados al turno y arqueo. Los pedidos web existentes conservan su circuito operativo.
- Fidelización y referidos incorpora socios por celular, puntos por pedidos entregados y cobrados, canjes vinculados al titular, vencimiento, comisiones y reversos. La liquidación registra pagos efectuados por el equipo.
- Rutas de reparto guarda el orden de paradas, lo muestra al repartidor autorizado y concilia el cierre con los estados de los pedidos. Los carritos físicos pueden vincularse al mapa existente.
- Editor de tienda incorpora reordenamiento real, visibilidad de secciones, textos de portada y carta, vista previa, borrador por administrador e historial que permite volver a publicar una versión.
- Cuentas por pagar vincula un documento de proveedor a recepciones pendientes, conserva la diferencia aprobada y registra abonos auditados sin sobrepago.
- El respaldo lógico utiliza `pg_dump` y cifrado autenticado. El ensayo de recuperación se limitó a PostgreSQL local y una base vacía.

- Compras y producción incorpora proveedores, órdenes con recepción parcial al Kardex, recetas versionadas, planificación, consumo por fecha de vencimiento y costo por lote.
- Reservas y equipos añade agenda, aforo, control de solapamientos, custodia, devoluciones y mantenimiento. El formulario en `/#reservas` muestra solo recursos publicados y registra solicitudes pendientes de confirmación.
- Créditos y cobranzas incorpora registro documental de deudas, límite por cuenta, abonos, saldos vencidos y exportación. La originación y el arqueo integrados se comprobaron en el nuevo circuito de venta con inventario.

- Se importó y verificó el código adjunto, se estableció la línea base y se actualizó el árbol de dependencias de desarrollo para resolver los avisos de `glob`, `minimatch` y `tar`.
- Se unificó el escape CSV y se protegieron las exportaciones de pedidos, CRM y liquidaciones.
- Las respuestas públicas de catálogo, la caché y el prerender retiran costos y otros campos internos. La migración 001 agrega una vista de lectura y restringe el acceso directo de visitantes a filas de productos y datos operativos. Se corrigió el teléfono del WhatsApp estático y el prerender admite una fuente pública HTTPS real.
- La carta combina búsqueda por términos, filtros por categoría y precio máximo, y orden alfabético o por precio dentro de cada categoría, con controles para teclado y pantallas estrechas.
- Almacenes y Kardex incorpora alta de artículos, entradas, salidas, traslados y mermas con idempotencia, trazas de autor, vencimientos en hora de Lima y saldos transaccionales. La migración 002 conserva las tablas existentes. Pendiente validar en Supabase aislado.
- Existencias y Kardex exportan la página consultada a CSV, Excel `.xlsx` y PDF. Las bibliotecas se cargan al solicitar la descarga. La auditoría de dependencias sigue sin avisos.
- Se añadieron variantes del recurso gráfico principal a 256 y 512 píxeles. El navegador puede precargar la misma variante que mostrará el prerender y que reutiliza React.
- La consulta de pedidos separa el historial, los permisos y las filas de pedidos del resto de la configuración. Si falla la lectura de permisos, las operaciones afectadas dejan de aplicar permisos predeterminados por error.

## Bloqueos

- El usuario confirmó que aplicó el paquete 001–010. La API pública de reservas respondió correctamente en producción. Sigue pendiente comprobar la migración 011 en el proyecto Supabase de producción `thalyjewinfnatwntsqi`.
- Instancia Supabase de preproducción y cuentas de roles para probar Auth, PostgREST, RLS y Realtime integrados. El prerender usa los datos comerciales públicos leídos mediante GET.
- Hace falta un dispositivo o emulador Android con aceleración habilitada para verificar el WebView.
- Quedan por definir las reglas operativas de asociación de variantes y presentaciones web a SKU, y de la conciliación contable de ventas de ambos circuitos. Esas funciones permanecen pendientes en la matriz, junto con la revisión manual WCAG 2.2 AA y la habilitación y programación de copias de infraestructura.
