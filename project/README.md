# Motor de simulación de HidroTrack

## Desarrollo local

Instala Node.js 24 LTS y ejecuta estos comandos desde `project/`. En PowerShell puedes usar `npm.cmd` en lugar de `npm` si la política de ejecución bloquea `npm.ps1`.

```sh
npm ci
npm run typecheck
npm run test:rwpt
npm run build
npm run dev -- --host 127.0.0.1
```

Abre [HidroTrack](http://127.0.0.1:5173/). Elige **Sonda**, pulsa **Elegir en mapa**, fija un punto sobre el mar y pulsa **Simular** para probar un origen con cobertura de oleaje. En **Más opciones**, cambia un parámetro de **Marea** y pulsa **Simular** para aplicar el cambio. Para comprobar el varamiento, usa el escenario inicial y busca su marcador de impacto. Selecciona la pluma o un receptor en el mapa para abrir el inspector. **Resultados** reúne el balance de masa, los receptores y las series temporales.

## Despliegue en Apache 2.4

Desde `project/`, ejecuta `npm ci` y `npm run build`. Copia todo el contenido de `dist/`, incluido `assets/`, al directorio público que Apache sirve. Puedes compilar en tu computadora y copiar el resultado al VPS. Apache sirve esos archivos directamente y el cálculo se ejecuta en un navegador moderno. El simulador incluido funciona sin configurar un archivo `.env`. El modo **Pronóstico** necesita acceso a Open-Meteo desde el navegador.

Para servir HidroTrack en la raíz de un dominio, este bloque de `VirtualHost` muestra la configuración mínima por HTTP en Linux. Cambia el dominio y la ruta por los de tu servidor.

```apache
<VirtualHost *:80>
    ServerName hidrotrack.ejemplo.com
    DocumentRoot "/var/www/hidrotrack"

    <Directory "/var/www/hidrotrack">
        Options -Indexes
        AllowOverride None
        Require all granted
        DirectoryIndex index.html
    </Directory>
</VirtualHost>
```

Si ya tienes un sitio en Apache, también puedes copiar los archivos a una subcarpeta `hidrotrack/` dentro del directorio público y abrir `/hidrotrack/`. La misma compilación funciona en ambos destinos. Después de cambiar la configuración, valídala con `apachectl configtest` y recarga el servicio. En el navegador, comprueba que el escenario inicial termine de calcular y que **Simular** siga funcionando.

Consulta las guías de [despliegue estático de Vite](https://vite.dev/guide/static-deploy.html) y [configuración de sitios virtuales de Apache](https://httpd.apache.org/docs/2.4/vhosts/examples.html).

## Archivos y convenciones

- [sim.ts](src/lib/sim.ts) integra partículas, varamiento, masa, receptores y las 12 realizaciones del ensamble. [simulation.worker.ts](src/lib/simulation.worker.ts) calcula en segundo plano y transfiere matrices compactas.
- [rwpt.ts](src/lib/rwpt.ts) usa pasos fijos de 300 s, ruido gaussiano, unidades SI y desplazamientos geográficos con el radio de 6 371 000 m. Los rumbos internos indican **hacia dónde**, con 0° al norte y 90° al este. Windage de 0.03 y giro horario de 15°.
- [hydrodynamics.ts](src/lib/hydrodynamics.ts) combina corriente oceánica base, viento, marea y, en modo manual, deriva de Stokes. La marea armónica manual representa flujo, reflujo, estoa y nivel relativo. Las bocas del Carmen y Puerto Real aceleran y orientan el flujo con ejes y profundidades de escenario. La máscara cartográfica se conserva fija. El pronóstico marino de Open-Meteo usa la corriente integrada y muestra el nivel cuando está disponible. [Corrientes y nivel de Open-Meteo](https://open-meteo.com/en/docs/marine-weather-api).
- [trajectory.ts](src/lib/trajectory.ts) interpola posiciones y masa entre subpasos y detiene el movimiento en el instante de contacto calculado. Los campos de concentración y probabilidad se muestrean cada 10 min. El mapa interpola la representación entre muestras y reutiliza el resultado al mover el cursor.
- [waves.ts](src/lib/waves.ts) lee el recorte de fecha de modificación más reciente que acompañaba el proyecto, `dirmarea_longitud_-95_a_-89_latitud_17_a_23.txt`, integrado en [dirmarea.txt](src/lib/data/dirmarea.txt). El ciclo figura como **01OCT2026 00:00** en el archivo, con 41 bloques de 0 a 120 h separados por 3 h. Se usa como oleaje histórico. Los valores ausentes se filtran. El sentido por defecto **Desde** y el período de 7 s son supuestos editables porque el archivo incluye dirección y altura con metadatos limitados. El período permite estimar Stokes con una aproximación de aguas profundas. En huecos de cobertura, esa contribución de oleaje vale cero. El apartado de oleaje permite cargar otro fichero con el mismo formato.

Cada edición de la simulación marca los resultados como desactualizados. **Simular** aplica los cambios y conserva el resultado previo visible durante el cálculo. Si el mismo escenario tiene depósitos y aún queda tiempo por simular, los nuevos forzantes actúan desde el siguiente límite de subpaso y conservan la trayectoria previa. El modelo mareal de escenario requiere calibración local y validación de campo para un uso operativo.

## Registros de diagnóstico

**Más opciones → Diagnóstico → Descargar logs** guarda los últimos 150 eventos de la pestaña en `hidrotrack-logs.json`. La consola del navegador también muestra los eventos con el prefijo `[HidroTrack]`. Cada simulación registra su identificador, inicio, duración y resultado o motivo de fallo. El registro incluye incidencias de validación, pronóstico y oleaje.

Los registros del motor se guardan en el navegador. Para investigar solicitudes HTTP del despliegue, consulta por separado los registros de acceso y errores de Apache en el VPS.

