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

**Avance global 61,7 %**. Se acreditaron 74 de 120 comprobaciones, frente a 55 en la entrega anterior. Cada requisito vale cuatro comprobaciones de igual peso. La tabla indica las capacidades verificadas, incluidas las heredadas cuando tienen evidencia, y lo que falta para completar cada requisito. Tres requisitos llegaron al 100 % en el entorno local.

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
| 9 | Panel avanzado | 75 % | Navegación por roles, almacenes y Kardex, tres módulos administrativos nuevos con recorridos de navegador y persistencia comprobada. | Integración autenticada con Supabase en preproducción y recorridos de los módulos pendientes. |
| 10 | Inventario multialmacén y Kardex | 75 % | Almacenes y artículos; movimientos transaccionales; saldos, historial, autor y enlace con compras y producción. | Consumo de inventario al vender y conciliación con pedidos. |
| 11 | Lotes, vencimientos y mermas | 100 % | Identificación por SKU y lote; fecha local y prioridad de consulta; bloqueo de salida vencida; merma transaccional comprobada. | |
| 12 | Producción, recetas e insumos | 75 % | Recetas versionadas, órdenes planificadas y elaboración con rendimiento real, consumo por vencimiento y Kardex transaccional. | Sustituciones y conversiones de unidades de insumos en preproducción. |
| 13 | Costos y rentabilidad | 75 % | Margen del catálogo, costo de insumos consumidos y costo real de elaboración por lote. | Costos indirectos distribuidos por período y rentabilidad conciliada por venta. |
| 14 | Compras y proveedores | 75 % | Alta de proveedores, órdenes multítem y recepción parcial de lotes con costo y referencia documental. | Conciliación de factura contra compra, devoluciones y cuentas por pagar. |
| 15 | Ventas mayoristas y minoristas | 25 % | Recorrido minorista heredado probado. | Tarifas, reglas y canal mayorista, y conciliación de ambos canales. |
| 16 | Punto de venta y caja | 50 % | Toma de pedido de operador y cobro; cálculo de arqueo y diferencias. | Cierre integrado por turno y pruebas de periféricos. |
| 17 | Facturación electrónica SUNAT | 0 % | | Proveedor autorizado y cuenta de homologación, integración, aceptación y tratamiento de errores. |
| 18 | Créditos y cobranzas | 75 % | Límite por cuenta, deuda documentada, abonos en céntimos y reporte de vencidos con exportación. | Originación desde pedidos y conciliación con los turnos de caja. |
| 19 | Distribución y rutas | 50 % | Asignación de pedidos y alcance de repartidor; estados de entrega y avisos. | Planificación de rutas y seguimiento operativo integrado. |
| 20 | Congeladoras y carritos | 75 % | Inventario de equipos, custodia y devolución, mantenimiento e historial vinculable a la agenda. | Enlace con la geolocalización, el recorrido de reparto y la liquidación heredados. |
| 21 | Reservas y eventos | 100 % | Agenda en hora de Lima, aforo y bloqueo de solapamientos, formulario público y confirmación administrativa verificados localmente. | |
| 22 | Promociones, cupones y combos | 75 % | Ventanas de campañas; validación y concurrencia de cupones; packs en catálogo. | Recorrido comercial completo con reglas y catálogo de preproducción. |
| 23 | Referidos y comisiones | 0 % | | Atribución, devengo, reversos y liquidación. |
| 24 | Fidelización | 25 % | Segmentación e historial del CRM. | Identidad del cliente, puntos, canjes y reglas de vencimiento. |
| 25 | Reportes financieros y comerciales | 50 % | Métricas de pedidos y reconocimiento de ventas; conversión y agregaciones probadas. | Conciliación financiera, informes por canal y pruebas sobre cierres reales. |
| 26 | Excel, CSV y PDF | 75 % | Descarga real de los tres formatos de inventario y Kardex; pruebas de contenido y protección CSV. | Extender formatos y rangos completos a los informes restantes. |
| 27 | Editor visual de tienda | 50 % | Ajustes de identidad existentes; editor de campañas y validación de sus recursos. | Editor de secciones, vista previa y publicación con historial de versiones. |
| 28 | Usuarios, roles y permisos | 75 % | Usuarios activos, roles del servidor y permisos por módulo; rechazos en API local. | Mapa completo de roles y permisos, incluida interacción de Auth, RLS y Realtime en un proyecto aislado. |
| 29 | Auditoría de operaciones | 75 % | Bitácora y Kardex, trazas de compras y producción, e historial de reservas, custodia, abonos y límites de crédito. | Retención, consulta consolidada y cobertura de operaciones pendientes. |
| 30 | Copias de seguridad y recuperación | 25 % | Procedimiento de devolución de versión, conservación de datos y restauración aislada. | Copia configurada, ensayo de restauración y comprobación de objetivos de recuperación. |

## Pruebas de la rama

| Comprobación | Resultado |
| --- | --- |
| Código y SQL | 239 pruebas aprobadas. Las 8 nuevas cubren permisos, costos y reversión de inventario, solapamientos, solicitud pública, límites, abonos y reportes de saldos. |
| Vistas | 46 pruebas aprobadas. |
| Navegador | Chrome de escritorio a 1440 px y Chrome móvil emulado a 393 y 320 px. Pasaron búsqueda, precio, orden, compra rápida, detalle, restauración de foco y ancho de página. |
| Almacenes en navegador | Se registró una entrada a través de la interfaz a 393 px, pasando por el handler HTTP y PostgreSQL local. El Kardex devolvió el movimiento y descargó un CSV, un XLSX y un PDF válidos. Fixtures aisladas de pruebas. |
| Operaciones nuevas en navegador | Chrome emulado a 393 px. Pasaron compra y elaboración con costo por lote, custodia y devolución, confirmación de agenda, solicitud pública y registro de deuda con abono y descarga CSV. Las escrituras utilizaron los handlers HTTP de la aplicación sobre PostgreSQL local. |
| Lighthouse móvil local anterior | 98 y 99 de rendimiento en dos pasadas posteriores a la optimización de la portada. Accesibilidad 100, buenas prácticas 96, SEO 100. Antes de la optimización gráfica se observaron 83 y 88. |
| Compilación con catálogo comercial | `npm run build` y `npm run build:sites` aprobadas. Se generaron 15 páginas públicas y se verificaron recursos. |
| Lint | 0 errores y 3 advertencias heredadas, en `public/sw.js` y `AdminPanel.jsx`. |
| Android | Sincronización de Capacitor y compilación final de APK de depuración correctas. ADB sin dispositivo conectado y sin configuración de emulador lista. |
| Dependencias | 0 avisos en la auditoría de npm del árbol final. |

## Registro de cambios

- Compras y producción incorpora proveedores, órdenes con recepción parcial al Kardex, recetas versionadas, planificación, consumo por fecha de vencimiento y costo por lote.
- Reservas y equipos añade agenda, aforo, control de solapamientos, custodia, devoluciones y mantenimiento. El formulario en `/#reservas` muestra solo recursos publicados y registra solicitudes pendientes de confirmación.
- Créditos y cobranzas incorpora registro documental de deudas, límite por cuenta, abonos, saldos vencidos y exportación. La conciliación automática con caja y órdenes permanece pendiente.

- Se importó y verificó el código adjunto, se estableció la línea base y se actualizó el árbol de dependencias de desarrollo para resolver los avisos de `glob`, `minimatch` y `tar`.
- Se unificó el escape CSV y se protegieron las exportaciones de pedidos, CRM y liquidaciones.
- Las respuestas públicas de catálogo, la caché y el prerender retiran costos y otros campos internos. La migración 001 agrega una vista de lectura y restringe el acceso directo de visitantes a filas de productos y datos operativos. Se corrigió el teléfono del WhatsApp estático y el prerender admite una fuente pública HTTPS real.
- La carta combina búsqueda por términos, filtros por categoría y precio máximo, y orden alfabético o por precio dentro de cada categoría, con controles para teclado y pantallas estrechas.
- Almacenes y Kardex incorpora alta de artículos, entradas, salidas, traslados y mermas con idempotencia, trazas de autor, vencimientos en hora de Lima y saldos transaccionales. La migración 002 conserva las tablas existentes. Pendiente validar en Supabase aislado.
- Existencias y Kardex exportan la página consultada a CSV, Excel `.xlsx` y PDF. Las bibliotecas se cargan al solicitar la descarga. La auditoría de dependencias sigue sin avisos.
- Se añadieron variantes del recurso gráfico principal a 256 y 512 píxeles. El navegador puede precargar la misma variante que mostrará el prerender y que reutiliza React.
- La consulta de pedidos separa el historial, los permisos y las filas de pedidos del resto de la configuración. Si falla la lectura de permisos, las operaciones afectadas dejan de aplicar permisos predeterminados por error.

## Bloqueos

- Instancia Supabase de preproducción y cuentas de roles para probar Auth, PostgREST, RLS y Realtime integrados. El prerender usa los datos comerciales públicos leídos mediante GET.
- No se recibió autorización ni cuenta de pruebas de un proveedor de facturación electrónica.
- Hace falta un dispositivo o emulador Android con aceleración habilitada para verificar el WebView.
