# Impresora de tickets para la cocina

Mantha puede imprimir la comanda de cada pedido en una impresora térmica de tickets (la de punto de venta, de rollo
de 58 u 80 mm). Solo se necesita una computadora con Windows y Google Chrome, con la impresora conectada por USB
(o en red) y su controlador instalado.

## 1. Instalar la impresora en Windows
1. Instala el controlador que trae la impresora (CD o página del fabricante) y conéctala.
2. Ve a **Configuración → Bluetooth y dispositivos → Impresoras y escáneres**, elige la impresora y marca
   **Establecer como predeterminada**. (Si Windows la administra solo, primero desactiva
   "Permitir que Windows administre mi impresora predeterminada".)
3. En **Preferencias de impresión** de la impresora, deja el papel en el ancho del rollo (80 mm o 58 mm) y, si lo
   ofrece, el corte automático al final de cada página.
4. Imprime una página de prueba para confirmar que funciona.

## 2. Acceso directo "Cocina" que imprime sin preguntar
Chrome normalmente muestra la ventana de "Imprimir". Con la opción `--kiosk-printing` imprime directo en la
impresora predeterminada.

1. Clic derecho en el escritorio → **Nuevo → Acceso directo**.
2. En la ubicación pega (cambia la dirección por la del panel del restaurante):
   ```
   "C:\Program Files\Google\Chrome\Application\chrome.exe" --kiosk-printing --user-data-dir="C:\ManthaCocina" --app=https://TU-DOMINIO/panel/crunchi-sushi
   ```
   - `--user-data-dir` hace que esta ventana sea un Chrome aparte: así la opción funciona aunque ya haya otro Chrome abierto.
   - `--app` abre el panel como una aplicación, sin pestañas ni barra de direcciones.
3. Ponle de nombre **Cocina** y termina.

## 3. Dejarlo funcionando
1. Abre el acceso directo **Cocina** y entra con la contraseña del panel.
2. Toca **🔔 Sonido** para activar el aviso sonoro.
3. Toca **🧻 80 mm** si tu rollo es de 58 mm (el botón cambia entre los dos).
4. Toca **🖨️ Imprimir solo: no** para que cambie a **sí**. Desde ese momento cada pedido nuevo se imprime solo
   (los que ya estaban no se imprimen).
5. Deja la ventana abierta y **sin minimizar**: si se minimiza, Chrome revisa los pedidos más despacio.

En cualquier pedido está el botón **🖨️ Imprimir comanda** (o **Volver a imprimir**) por si se atora el papel.

## Qué trae el ticket
Folio en grande, hora, **A DOMICILIO / PARA RECOGER**, cliente y teléfono, dirección y referencias, productos con sus
opciones, extras y notas en mayúsculas ("!! SIN PEPINO"), subtotal, envío y total, y la forma de pago. Si es por
transferencia y todavía no llega el comprobante, sale un recuadro **PAGO PENDIENTE**.

## Sin impresora térmica
Funciona igual con una impresora normal de hojas: el ticket sale angosto en la parte de arriba de la hoja.
