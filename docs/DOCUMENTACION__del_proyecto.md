# Documentación técnica de HidroTrack

Esta guía cubre la implementación React/Vite de `project/`. El repositorio también contiene una implementación anterior en Django.

## Propósito y alcance

HidroTrack es una aplicación web para explorar escenarios de dispersión de hidrocarburos en la Sonda de Campeche, Laguna de Términos y Ciudad del Carmen. Permite configurar un derrame, estimar trayectorias, varamiento, evaporación, concentración, probabilidad de contacto y exposición de receptores durante un horizonte de 96 horas. El uso operativo requiere calibración local y validación de campo.

La aplicación y sus capas cartográficas principales se sirven como archivos estáticos. El navegador ejecuta el modelo y consulta Open-Meteo cuando se selecciona **Pronóstico**.

## Arranque y operación

Usa Node.js 24 LTS y ejecuta estos comandos desde `project/`.

```sh
npm ci
npm run typecheck
npm run test:rwpt
npm run build
npm run dev -- --host 127.0.0.1
```

Abre `http://127.0.0.1:5173/`. En **Derrame** configura producto, volumen y tipo de fuga. Fija las coordenadas o pulsa **Elegir en mapa** y selecciona el origen. En **Forzantes**, escoge datos manuales o, en modo marino, **Pronóstico**. Pulsa **Simular** para aplicar cambios. La barra inferior permite reproducir, pausar, cambiar velocidad y recorrer la línea de tiempo. **Resultados** muestra balance de masa, receptores y series. En **Más opciones** se encuentran los parámetros avanzados, capas, oleaje histórico y descarga de logs. Un resultado marcado como desactualizado corresponde a la última configuración simulada.

## Arquitectura y recorrido del cálculo

- [`src/main.tsx`](../project/src/main.tsx) monta `App` dentro de React `StrictMode`. [`src/App.tsx`](../project/src/App.tsx) coordina estado, validación, selección del origen, reproducción y resultados.
- [`src/ScenarioToolbar.tsx`](../project/src/ScenarioToolbar.tsx) expone los controles. [`src/lib/MapCanvas.tsx`](../project/src/lib/MapCanvas.tsx) dibuja el mapa y las capas locales. [`src/DashboardPanels.tsx`](../project/src/DashboardPanels.tsx) y [`src/Report.tsx`](../project/src/Report.tsx) presentan resultados y exportan un reporte HTML imprimible/descargable.
- Al simular, `App` crea un Web Worker de módulo (`src/lib/simulation.worker.ts`) y envía la configuración. El Worker llama a [`src/lib/sim.ts`](../project/src/lib/sim.ts), puede mostrar el marco inicial como vista previa y devuelve el resultado. Transfiere los buffers de las trayectorias y los campos para evitar copias. La interfaz permanece disponible durante el cálculo.
- El motor usa [`src/lib/rwpt.ts`](../project/src/lib/rwpt.ts) para movimiento lagrangiano y caminata aleatoria, [`src/lib/hydrodynamics.ts`](../project/src/lib/hydrodynamics.ts) para forzantes, [`src/lib/geo.ts`](../project/src/lib/geo.ts) y [`src/lib/urban.ts`](../project/src/lib/urban.ts) para costa, receptores y drenajes, y [`src/lib/fieldGrid.ts`](../project/src/lib/fieldGrid.ts) para los campos espaciales.
- Los datos cartográficos están empaquetados en [`src/lib/data/`](../project/src/lib/data/README.md): costa, hidrografía, drenaje y capas urbanas. El modelo genera trayectorias, campos de concentración y probabilidad, balances de masa y estadísticas de receptores. La interfaz interpola la visualización entre marcos y permite inspeccionar puntos y series temporales.

El paso interno es de 300 s y los campos se registran cada 10 min. Una simulación genera la trayectoria base y un ensamble de 12 miembros con variaciones de viento y corriente. El aceite se representa mediante partículas con masa asignada; el cálculo incluye difusión, evaporación, contacto con costa y, para el modo urbano, el drenaje de escenario. El cálculo considera un umbral de 0,1 g/m² para el área de la pluma y el contacto por concentración. También registra el hidrocarburo depositado en receptores. La probabilidad de contacto es la proporción de miembros del ensamble que registran contacto.

## Modos, datos y límites

**Marino-costero** ofrece forzantes manuales o pronóstico. Con datos manuales combina corriente y viento, deriva de viento (windage del 3 % con giro de 15°), marea armónica editable y deriva de Stokes. Si está habilitado el archivo de oleaje, Stokes se estima a partir de la altura y un período estimado. Esa contribución vale cero en áreas u horas sin datos. La marea de escenario y sus ajustes cerca de las bocas son aproximaciones que requieren validación.

**Urbano / Puerto** emplea forzantes manuales y capas de drenaje de escenario. El origen en tierra puede modelarse como depósito local; en marino, un punto terrestre también se trata como depósito.

**Pronóstico.** El navegador consulta viento en la API meteorológica de Open-Meteo y corriente y nivel en su API marina para la coordenada de origen. La simulación requiere 96 h de datos horarios y la consulta tiene un tiempo límite de 15 s. El nivel se muestra cuando está disponible. Para la corriente marina se usa el valor integrado del proveedor. [Implementación del pronóstico](../project/src/lib/scenario.ts). La disponibilidad depende del proveedor y del acceso del navegador a Internet.

**Oleaje histórico.** [`src/lib/data/dirmarea.txt`](../project/src/lib/data/dirmarea.txt) se incluye en la compilación, se carga en el navegador y se interpreta con [`src/lib/waves.ts`](../project/src/lib/waves.ts). Es un archivo regional con ciclo fechado **01OCT2026 00:00**, hasta 120 h. Puede cargarse un archivo de texto compatible de hasta 15 MB, con una cuadrícula regular y cobertura mínima de 96 h. La convención «Desde» y el período inicial de 7 s son supuestos editables de la simulación manual.

El origen debe estar dentro del encuadre regional. Los controles admiten 150–2500 partículas, un volumen de 1 a 1 000 000 bbl (también expresable en m³), viento de hasta 40 m/s, corriente de hasta 5 m/s, rumbo de 0° a 359°, difusión de 0–120 m²/s e intemperismo de 0–4×. La intensidad de marea admite 0–2 m/s, la amplitud 0–3 m, el período 2–48 h y el desfase de −48 a 48 h. El período estimado del oleaje admite 2–30 s y el inicio se ajusta dentro de las horas del archivo para conservar 96 h de cobertura. La fuga continua libera durante 24 h y la instantánea libera al inicio.

La cartografía y las referencias de escenario son datos locales simplificados. Las instalaciones, los ductos y las tomas se muestran como referencias de escenario. Consulta [`src/lib/data/README.md`](../project/src/lib/data/README.md) y el aviso [`src/lib/data/GSHHG-LICENSE.txt`](../project/src/lib/data/GSHHG-LICENSE.txt) para conocer las fuentes y atribuciones.

## Pruebas y comprobaciones

Ejecuta estos comandos desde `project/`.

- `npm run typecheck`: comprueba los tipos de la aplicación.
- `npm run test:rwpt`: ejecuta [`tests/rwpt.test.mjs`](../project/tests/rwpt.test.mjs) con el runner integrado de Node y Vite. Cubre convenciones y unidades del movimiento, difusión, marea, oleaje, pronóstico, interpolación de trayectorias, costa, masa y receptores.
- `npm run lint`: ejecuta ESLint.
- `npm run build`: genera la compilación estática en `project/dist/`.

## Despliegue estático en Apache

En `project/`, instala dependencias (`npm ci`) y genera la compilación (`npm run build`). Publica **el contenido completo** de `project/dist/`, incluido `assets/`, en el directorio servido por Apache. `vite.config.ts` establece `base: './'`, por lo que las referencias a recursos compilados son relativas y la misma compilación sirve desde la raíz o una subcarpeta. Puedes generar la compilación en otra máquina y copiarla al servidor.

Este bloque configura un sitio HTTP en la raíz del dominio.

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

Si Apache ya sirve un sitio en `/var/www/html/`, puedes copiar los archivos a `/var/www/html/hidrotrack/` y abrir `/hidrotrack/`. Verifica permisos, que `index.html` y `assets/` se sirvan correctamente y que las llamadas del modo Pronóstico puedan salir del navegador. Antes de recargar Apache, valida la configuración con `apachectl configtest`.

## Dependencias externas e integraciones

Las dependencias de interfaz y compilación están declaradas en [`package.json`](../project/package.json): React 18, React DOM, Vite, TypeScript, Lucide y herramientas de CSS/lint. Node.js se usa al generar `dist/`. En producción, Apache sirve los archivos de esa carpeta.

La única consulta de datos remota activa del flujo documentado es Open-Meteo cuando se selecciona Pronóstico. El mapa utiliza archivos de datos locales; sus créditos y fuentes se muestran en la interfaz y en la guía de datos. El simulador se ejecuta con la configuración incluida. El cliente de Supabase y la migración se conservan en `project/` fuera del flujo activo.

## Diagnóstico

Si no aparece el mapa o falla el cálculo, comprueba en la consola y en la pestaña **Red** del navegador que se carguen `index.html`, los recursos de `assets/` y el archivo regional de oleaje empaquetado. Si falla el Web Worker, revisa la consola y vuelve a calcular. Si el origen está fuera del encuadre, corrige las coordenadas. El pronóstico exige un origen en agua y datos completos del proveedor. Prueba con forzantes manuales si Open-Meteo falla o vence el timeout. Si no se carga el oleaje, revisa el mensaje en **Más opciones → Oleaje histórico** y, si tienes un archivo válido, cárgalo ahí.

En **Más opciones → Diagnóstico → Descargar logs** se descargan hasta los últimos 150 eventos de la pestaña como `hidrotrack-logs.json`. Los eventos aparecen en consola con el prefijo `[HidroTrack]` y se guardan localmente en `sessionStorage` cuando está disponible. Para problemas de publicación, revisa por separado los logs de acceso y error de Apache, las rutas y mayúsculas/minúsculas de los archivos copiados y la configuración del sitio.

## Referencias del proyecto

- [README de desarrollo y despliegue](../project/README.md)
- [Configuración Vite](../project/vite.config.ts)
- [Entrada React](../project/src/main.tsx)
- [Motor](../project/src/lib/sim.ts) y [Worker](../project/src/lib/simulation.worker.ts)
- [Fuentes cartográficas](../project/src/lib/data/README.md)
