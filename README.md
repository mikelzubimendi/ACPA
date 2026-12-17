# Arqueología de la costa patagónica argentina

**ACPA** · <https://mikelzubimendi.github.io/ACPA/>

Tablero de datos abiertos que reúne las **obras y publicaciones de Wikidata** cuyo
**tema principal** ([P921](https://www.wikidata.org/wiki/Property:P921)) es
[**arqueología de la costa patagónica argentina** (Q115632712)](https://www.wikidata.org/wiki/Q115632712).

Los datos se obtienen con SPARQL de **Wikidata Query Service (WDQS)**, se guardan como
*[snapshot](#actualizar-los-datos)* en el repositorio y se visualizan en un sitio estático
publicado con GitHub Pages.

## Por qué dos endpoints

La misma consulta se ejecuta en los dos servicios de consulta de Wikidata:

| Endpoint | Obras únicas |
| --- | ---: |
| [`query-next.wikidata.org`](https://query-next.wikidata.org/) (principal) | 102 |
| [`query-scholarly-next.wikidata.org`](https://query-scholarly-next.wikidata.org/) (scholarly) | 637 |
| **Unión por ítem (QID)** | **739** |

En la consulta de base los conjuntos resultaron **disjuntos**: ninguna obra aparece en
los dos endpoints. Por eso el script une los resultados por `?item` en lugar de elegir uno.

## Descargar los datos

Cada tarjeta tiene un botón **Descargar CSV** junto a la consulta SPARQL. El archivo se
genera en el navegador desde el snapshot, con codificación UTF-8 (con BOM para Excel):

- Las tablas exportan todas sus columnas y filas.
- Las tortas y barras simples exportan `Etiqueta, Valor`.
- Los gráficos con series o períodos exportan todas las combinaciones en formato largo
  (`Serie, Categoría, Valor`, `Agrupación, Período, Categoría, Valor` o
  `Agrupación, Período, Conjunto, Categoría, Valor`).

## Estructura

```
consultas/
  manifest.json        # qué consultas se ejecutan, en qué endpoints y cómo se grafican
  obras.rq             # consulta SPARQL base (P921 = Q115632712)
  tipos.rq             # tipo de publicación (P31) de cada trabajo
  idiomas.rq           # idioma de la obra o del nombre (P407)
  genero.rq            # autorías y primer autor (P50, P1545) por género (P21)
  genero-tiempo.rq     # autorías por género (P21) y fecha (P577)
  idiomas-tiempo.rq    # cruce de idioma (P407) y fecha (P577)
  provincias.rq        # provincias (P921) mencionadas por los trabajos
  provincias-tiempo.rq # provincias (P921) por fecha (P577)
img/                   # portada y versiones optimizadas (WebP/JPG)
scripts/
  actualizar_datos.py  # ejecuta las consultas y genera datos/*.json
datos/                 # snapshot de resultados (se versiona)
  obras.json
  obras-tipos.json
  obras-idiomas.json
  obras-idiomas-tiempo.json
  obras-genero.json
  obras-genero-tiempo.json
  obras-provincias.json
  obras-provincias-tiempo.json
  obras-por-tiempo.json
  obras-por-fuente.json
  resumen.json
index.html
styles.css
app.js                 # tablero (JS vanilla + Chart.js por CDN)
```

## Actualizar los datos

Requiere Python 3.9 o superior, sin dependencias externas:

```bash
python3 scripts/actualizar_datos.py
```

Opciones:

```bash
python3 scripts/actualizar_datos.py --listar        # ver las vistas disponibles
python3 scripts/actualizar_datos.py --vista obras   # actualizar una sola vista
```

El script:

1. lee `consultas/manifest.json`;
2. ejecuta cada consulta en sus endpoints, con reintentos y un `User-Agent` identificable;
3. une los resultados por la clave indicada (`item`), conservando la fecha más antigua y
   registrando de qué endpoint proviene cada obra;
4. escribe `datos/<vista>.json` y `datos/resumen.json`.

## Ver el sitio localmente

```bash
python3 -m http.server 8000
```

Luego abrir <http://localhost:8000>. No abrir `index.html` con `file://`: el navegador
bloquea la carga de los JSON.

## Agregar una consulta o visualización

1. Crear el archivo `.rq` en `consultas/` con la consulta SPARQL.
2. Agregar una vista en `consultas/manifest.json`:

```json
{
  "id": "sitios",
  "titulo": "Sitios arqueológicos",
  "descripcion": "…",
  "tipo": "tabla",
  "clave": "item",
  "archivo": "sitios.rq",
  "fuentes": [
    { "nombre": "WDQS principal", "endpoint": "https://query-next.wikidata.org/sparql" },
    { "nombre": "WDQS scholarly", "endpoint": "https://query-scholarly-next.wikidata.org/sparql" }
  ],
  "columnas": [
    { "campo": "itemLabel", "titulo": "Nombre", "enlace": "item" }
  ]
}
```

3. Ejecutar `python3 scripts/actualizar_datos.py`.

Tipos de vista disponibles: `tabla`, `barras`, `torta` y `barras-apiladas`. Los gráficos
se generan a partir de una vista existente, en la sección `derivadas`. Para distribuciones
por una propiedad de Wikidata, como `P31`, se agrega `"agregar": "tipo"` a la vista y la
consulta debe devolver `?item`, `?tipo` y `?tipoLabel`. Se pueden excluir valores con
`"excluir"` (lista de QID), limitar a un conjunto con `"incluir"` (lista de QID),
renombrar con `"etiquetas"` (QID → texto) y la distribución se ordena de mayor a menor.

Para un cruce de una categoría con el tiempo, se usa `"cruce": { "campo": "idioma",
"periodos": { "decada": 10, "lustro": 5 } }`; la consulta debe devolver `?item`,
`?idioma`, `?idiomaLabel` y `?fecha`. La vista declara `"periodos": ["lustro", "decada"]`
y `"porDefecto": "decada"` para armar los botones. El gráfico apilado permite alternar
el período y ver valores totales o proporcionales.

Para contar autores únicos por género se agrega `"genero": true` a la vista; la consulta
debe devolver `?item`, `?autor` y `?orden` (calificador P1545). El script resuelve el
género (P21) de cada autor contra la API de Wikidata, porque el endpoint scholarly no lo
devuelve, cuenta a cada persona una sola vez y genera dos series: todos los autores y
solo quienes figuran como primer autor (`P1545 = 1`).

Para cruzar el género de los autores con el tiempo se usa `"cruceGenero": { "periodos":
{ "decada": 10, "lustro": 5 } }`; la consulta debe devolver `?item`, `?autor`, `?orden`
y `?fecha`. El script resuelve los géneros y arma la serie apilada de personas únicas
por período: cada autor se cuenta una vez en cada período en el que publicó, y el primer
autor se cuenta una vez por obra. Con `"conteoUnico": true` el encabezado muestra el
total de personas únicas en lugar de la suma de las barras.

### Buenas prácticas con WDQS

- WDQS corta las consultas a los **60 segundos**. Conviene filtrar por área geográfica
  (`wikibase:box`), por país o por fecha, y usar `LIMIT` en las pruebas.
- Etiquetas: `SERVICE wikibase:label` solo cuando se necesiten, porque encarece la consulta.
- Un `User-Agent` descriptivo es obligatorio por la política de Wikimedia.
- Como el sitio usa un snapshot, una consulta lenta o caída de WDQS no rompe la página.

## Publicación

El flujo `.github/workflows/deploy.yml` publica el sitio en GitHub Pages en cada push a
`main`. El flujo `.github/workflows/actualizar-datos.yml` refresca el snapshot una vez por
mes (el día 1 a las 06:00 UTC), lo commitea y lanza el deploy. También se puede ejecutar a
mano desde **Actions → «Actualizar datos de Wikidata» → Run workflow**.

## Cuándo se actualizan los datos

El sitio no consulta WDQS en vivo: cada vista se calcula desde el snapshot versionado en
`datos/`. Los datos se refrescan:

- **automáticamente** el día 1 de cada mes a las 06:00 UTC (03:00 en Argentina);
- **a mano** desde Actions → «Actualizar datos de Wikidata» → Run workflow;
- **localmente** con `python3 scripts/actualizar_datos.py`, y luego commit y push.

Las ediciones en Wikidata suelen aparecer en WDQS a los pocos minutos; el endpoint
scholarly puede demorar más. Después de publicar, GitHub Pages y el navegador pueden
seguir mostrando el snapshot anterior por unos minutos: conviene recargar sin caché.

Para publicar por primera vez:

```bash
git init
git add .
git commit -m "Tablero base: obras de Wikidata sobre arqueología de la costa patagónica"
gh repo create ACPA --public --source=. --push
```

Después, en **Settings → Pages**, elegir **GitHub Actions** como fuente.
