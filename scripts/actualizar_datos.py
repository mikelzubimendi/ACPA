#!/usr/bin/env python3
"""Actualiza los datos del sitio consultando Wikidata Query Service (WDQS).

Lee ``consultas/manifest.json``, ejecuta cada consulta en sus endpoints,
une los resultados por la clave indicada y guarda un snapshot en ``datos/``.

Uso:
    python3 scripts/actualizar_datos.py
    python3 scripts/actualizar_datos.py --vista obras
    python3 scripts/actualizar_datos.py --listar

No usa dependencias externas: solo la biblioteca estándar.
"""

from __future__ import annotations

import argparse
import collections
import datetime as dt
import json
import pathlib
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

RAIZ = pathlib.Path(__file__).resolve().parent.parent
CONSULTAS = RAIZ / "consultas"
DATOS = RAIZ / "datos"

# Wikimedia pide un User-Agent descriptivo con datos de contacto.
USER_AGENT = (
    "ACPA/0.1 "
    "(https://github.com/mikelzubimendi/ACPA)"
)

FORMATO = "application/sparql-results+json"
ESPERA_MAX = 120
API_WIKIDATA = "https://www.wikidata.org/w/api.php"
QID = re.compile(r"^Q\d+$")


def consultar(endpoint: str, consulta: str, intentos: int = 3) -> dict:
    """Ejecuta una consulta SPARQL y devuelve el JSON de resultados."""
    cuerpo = urllib.parse.urlencode(
        {"query": consulta, "format": "json"}
    ).encode("utf-8")
    pedido = urllib.request.Request(
        endpoint,
        data=cuerpo,
        headers={
            "User-Agent": USER_AGENT,
            "Accept": FORMATO,
            "Content-Type": "application/x-www-form-urlencoded",
        },
    )
    for intento in range(1, intentos + 1):
        try:
            with urllib.request.urlopen(pedido, timeout=ESPERA_MAX) as respuesta:
                return json.load(respuesta)
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as error:
            if intento == intentos:
                raise RuntimeError(
                    f"Falló la consulta en {endpoint}: {error}"
                ) from error
            espera = 5 * intento
            print(f"  reintento {intento}/{intentos - 1} en {espera}s…")
            time.sleep(espera)
    raise AssertionError("inalcanzable")


def extraer(resultado: dict) -> tuple[list[str], list[dict[str, str]]]:
    """Convierte un resultado SPARQL en una lista de diccionarios simples."""
    variables = resultado.get("head", {}).get("vars", [])
    filas = []
    for enlace in resultado.get("results", {}).get("bindings", []):
        filas.append(
            {
                variable: dato["value"]
                for variable, dato in enlace.items()
                if "value" in dato
            }
        )
    return variables, filas


def fusionar(
    conjuntos: list[tuple[str, list[dict[str, str]]]], clave: str
) -> list[dict]:
    """Une los resultados de varios endpoints sin duplicar la clave.

    Para cada campo conserva el primer valor no vacío y, si es una fecha,
    la más antigua. Agrega la lista ``fuentes`` con los endpoints de origen.
    """
    acumulado: dict[str, dict] = {}
    for fuente, filas in conjuntos:
        for fila in filas:
            identificador = fila.get(clave)
            if not identificador:
                continue
            registro = acumulado.setdefault(identificador, {})
            for campo, valor in fila.items():
                if not valor:
                    continue
                previo = registro.get(campo)
                if not previo:
                    registro[campo] = valor
                elif campo == "fecha":
                    registro[campo] = min(previo[:10], valor[:10])
            fuentes = registro.setdefault("fuentes", [])
            if fuente not in fuentes:
                fuentes.append(fuente)
    return list(acumulado.values())


def anio(registro: dict, campo: str) -> int | None:
    """Extrae el año de un valor tipo fecha (ISO 8601)."""
    valor = registro.get(campo, "")
    if isinstance(valor, str) and len(valor) >= 4 and valor[:4].isdigit():
        return int(valor[:4])
    return None


def serie_temporal(
    filas: list[dict], campo: str, paso: int
) -> tuple[list[dict], int]:
    """Cuenta trabajos por período (año, lustro o década) y completa los vacíos."""
    conteo: dict[int, int] = {}
    usados = 0
    for registro in filas:
        valor = anio(registro, campo)
        if valor is None:
            continue
        inicio = valor - valor % paso
        conteo[inicio] = conteo.get(inicio, 0) + 1
        usados += 1

    if conteo:
        for inicio in range(min(conteo), max(conteo) + 1, paso):
            conteo.setdefault(inicio, 0)

    return [
        {"etiqueta": str(inicio), "valor": conteo[inicio]}
        for inicio in sorted(conteo)
    ], usados


def derivar(vista: dict, filas: list[dict]) -> dict:
    """Genera una serie agregada a partir de las filas de otra vista."""
    por = vista["por"]
    campo = vista.get("campo", "")

    if por == "total":
        return {
            "filas": [
                {"etiqueta": vista.get("etiqueta", "Trabajos"), "valor": len(filas)}
            ],
            "omitidos": 0,
        }

    if por == "tiempo":
        granularidades = vista.get("granularidades", ["anio", "lustro", "decada"])
        pasos = {"anio": 1, "lustro": 5, "decada": 10}
        series = {}
        omitidos = 0
        for granularidad in granularidades:
            series[granularidad], usados = serie_temporal(
                filas, campo, pasos[granularidad]
            )
            omitidos = len(filas) - usados
        return {"series": series, "omitidos": omitidos}

    if por == "lista":
        conteo: dict[str, int] = {}
        for registro in filas:
            valores = registro.get(campo) or []
            if not isinstance(valores, list):
                valores = [valores]
            for valor in valores:
                conteo[str(valor)] = conteo.get(str(valor), 0) + 1
        ordenadas = sorted(conteo.items(), key=lambda par: (-par[1], par[0]))
        return {
            "filas": [
                {"etiqueta": etiqueta, "valor": valor} for etiqueta, valor in ordenadas
            ],
            "omitidos": 0,
        }

    paso = {"anio": 1, "lustro": 5, "decada": 10}[por]
    serie, usados = serie_temporal(filas, campo, paso)
    return {"filas": serie, "omitidos": len(filas) - usados}


def pedir_json(url: str) -> dict:
    """Hace un pedido GET y devuelve el JSON de respuesta."""
    pedido = urllib.request.Request(
        url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"}
    )
    with urllib.request.urlopen(pedido, timeout=ESPERA_MAX) as respuesta:
        return json.load(respuesta)


def etiquetas_wikidata(ids: set[str]) -> dict[str, str]:
    """Resuelve etiquetas (es, luego en) para un conjunto de QID."""
    etiquetas: dict[str, str] = {}
    pendientes = sorted(ids)
    for inicio in range(0, len(pendientes), 50):
        parametros = urllib.parse.urlencode(
            {
                "action": "wbgetentities",
                "ids": "|".join(pendientes[inicio : inicio + 50]),
                "props": "labels",
                "languages": "es|en",
                "format": "json",
            }
        )
        datos = pedir_json(f"{API_WIKIDATA}?{parametros}")
        for qid, entidad in datos.get("entities", {}).items():
            textos = entidad.get("labels", {})
            etiqueta = (textos.get("es") or textos.get("en") or {}).get("value")
            if etiqueta:
                etiquetas[qid] = etiqueta
    return etiquetas


def resolver_etiquetas(etiquetas: dict[str, str]) -> None:
    """Traduce in place las etiquetas que llegaron como QID."""
    sin_traducir = {etiqueta for etiqueta in etiquetas.values() if QID.match(etiqueta)}
    if not sin_traducir:
        return
    resueltas = etiquetas_wikidata(sin_traducir)
    for clave, etiqueta in list(etiquetas.items()):
        if QID.match(etiqueta) and etiqueta in resueltas:
            etiquetas[clave] = resueltas[etiqueta]


def agregar_por_propiedad(
    conjuntos: list[tuple[str, list[dict[str, str]]]], vista: dict
) -> tuple[list[dict], int, int, str]:
    """Cuenta trabajos por una propiedad (P31, P407…) sin duplicar pares.

    La vista define el campo en ``agregar`` (por ejemplo ``tipo`` o ``idioma``)
    y puede excluir valores con ``excluir`` (lista de QID). Algunos endpoints
    no traducen las etiquetas, así que las que llegan como QID se resuelven
    contra la API de Wikidata.
    """
    campo = vista.get("agregar", "tipo")
    campo_etiqueta = f"{campo}Label"
    excluir = set(vista.get("excluir", []))
    incluir = set(vista.get("incluir", []))

    pares: set[tuple[str, str]] = set()
    items: set[str] = set()
    etiquetas: dict[str, str] = {}

    for _, filas in conjuntos:
        for fila in filas:
            item, valor = fila.get("item"), fila.get(campo)
            if not item or not valor:
                continue
            qid = valor.rsplit("/", 1)[-1]
            if qid in excluir:
                continue
            if incluir and qid not in incluir:
                continue
            pares.add((item, valor))
            items.add(item)
            etiqueta = fila.get(campo_etiqueta, "")
            if etiqueta and not QID.match(etiqueta):
                etiquetas[valor] = etiqueta
            else:
                etiquetas.setdefault(valor, valor.rsplit("/", 1)[-1])

    resolver_etiquetas(etiquetas)

    # Permitir nombres alternativos definidos en el manifest (por QID).
    for qid, texto in vista.get("etiquetas", {}).items():
        for valor in etiquetas:
            if valor.rsplit("/", 1)[-1] == qid:
                etiquetas[valor] = texto

    conteo = collections.Counter(valor for _, valor in pares)
    categorias = len(conteo)
    filas = [
        {"etiqueta": etiquetas.get(valor, valor), "valor": cantidad}
        for valor, cantidad in conteo.most_common()
    ]

    maximo = vista.get("maxCategorias")
    if maximo and len(filas) > maximo:
        resto = filas[maximo - 1 :]
        filas = filas[: maximo - 1] + [
            {"etiqueta": "Otros", "valor": sum(fila["valor"] for fila in resto)}
        ]

    nota = ""
    if len(pares) > len(items):
        nota = (
            f"{len(items)} trabajos suman {len(pares)} clasificaciones: "
            "algunos tienen más de un valor."
        )
    return filas, len(items), categorias, nota


def generos_wikidata(ids: set[str]) -> dict[str, str]:
    """Devuelve el QID de género (P21) de cada entidad, si lo tiene.

    El endpoint scholarly no devuelve P21, así que los géneros se resuelven
    contra la API de Wikidata para todas las autorías.
    """
    generos: dict[str, str] = {}
    pendientes = sorted(ids)
    for inicio in range(0, len(pendientes), 50):
        parametros = urllib.parse.urlencode(
            {
                "action": "wbgetentities",
                "ids": "|".join(pendientes[inicio : inicio + 50]),
                "props": "claims",
                "format": "json",
            }
        )
        datos = pedir_json(f"{API_WIKIDATA}?{parametros}")
        for qid, entidad in datos.get("entities", {}).items():
            for declaracion in entidad.get("claims", {}).get("P21", []):
                valor = declaracion.get("mainsnak", {}).get("datavalue", {}).get(
                    "value"
                )
                if isinstance(valor, dict) and valor.get("id"):
                    generos[qid] = valor["id"]
                    break
    return generos


def agregar_genero(
    conjuntos: list[tuple[str, list[dict[str, str]]]], vista: dict
) -> tuple[dict[str, list[dict]], int, int, str]:
    """Cuenta autores únicos por género (P21) y el primer autor de cada obra."""
    pares: set[tuple[str, str]] = set()
    primeros: set[tuple[str, str]] = set()
    items: set[str] = set()
    primero = str(vista.get("ordenPrimero", "1"))

    for _, filas in conjuntos:
        for fila in filas:
            item, autor = fila.get("item"), fila.get("autor")
            if not item or not autor:
                continue
            autor = autor.rsplit("/", 1)[-1]
            pares.add((item, autor))
            items.add(item)
            if (fila.get("orden") or "").strip() == primero:
                primeros.add((item, autor))

    autores = {autor for _, autor in pares}

    generos = generos_wikidata(autores)
    etiquetas = etiquetas_wikidata(set(generos.values()))

    conteo_total = collections.Counter(
        generos[autor] for autor in autores if autor in generos
    )
    conteo_primer = collections.Counter(
        generos[autor] for _, autor in primeros if autor in generos
    )

    def armar(conteo: collections.Counter[str]) -> list[dict]:
        ordenados = sorted(
            (qid for qid in conteo if conteo[qid]),
            key=lambda qid: (-conteo[qid], etiquetas.get(qid, qid)),
        )
        return [
            {"etiqueta": etiquetas.get(qid, qid), "valor": conteo[qid]}
            for qid in ordenados
        ]

    series = {"total": armar(conteo_total), "primer": armar(conteo_primer)}
    sin_genero = sum(1 for autor in autores if autor not in generos)
    con_primer = {item for item, _ in primeros}
    primeros_sin_genero = len(
        {item for item, autor in primeros if autor not in generos}
    )

    notas = []
    if vista.get("nota"):
        notas.append(vista["nota"])
    if sin_genero == 1:
        notas.append("1 autor no tiene género declarado y no se incluye.")
    elif sin_genero:
        notas.append(
            f"{sin_genero} autores no tienen género declarado y no se incluyen."
        )
    if len(items) > len(con_primer):
        notas.append(
            f"{len(items) - len(con_primer)} trabajos no tienen primer autor "
            "identificado (P1545 = 1)."
        )
    if primeros_sin_genero == 1:
        notas.append("1 primer autor no tiene género declarado.")
    elif primeros_sin_genero:
        notas.append(
            f"{primeros_sin_genero} primeros autores no tienen género declarado."
        )

    return (
        series,
        sum(conteo_total.values()),
        len(etiquetas),
        " ".join(notas),
    )


def _periodos_por_genero(
    pares: set[tuple[str, str]],
    anios: dict[str, int],
    generos: dict[str, str],
    etiquetas: dict[str, str],
    orden: list[str],
    periodos: dict[str, int],
    unico: bool = False,
) -> dict[str, dict]:
    """Arma, para cada período, la serie apilada por género.

    Con ``unico=True`` cada autor se cuenta una sola vez por período, aunque
    firme varias obras en el mismo período, y aparece en cada período en el
    que publicó. Con ``unico=False`` se cuenta cada par obra-autor.
    """
    salida: dict[str, dict] = {}
    for clave, paso in periodos.items():
        paso = int(paso)
        conteo: collections.Counter[tuple[int, str]] = collections.Counter()
        vistos: set[tuple[int, str]] = set()
        for item, autor in pares:
            genero, valor = generos.get(autor), anios.get(item)
            if genero is None or valor is None:
                continue
            corte = valor - valor % paso
            if unico:
                if (corte, autor) in vistos:
                    continue
                vistos.add((corte, autor))
            conteo[(corte, genero)] += 1

        cortes = sorted({corte for corte, _ in conteo})
        if cortes:
            cortes = list(range(cortes[0], cortes[-1] + 1, paso))

        series = [
            {
                "etiqueta": etiquetas.get(qid, qid),
                "valores": [conteo[(corte, qid)] for corte in cortes],
            }
            for qid in orden
        ]
        salida[clave] = {
            "etiquetas": [str(corte) for corte in cortes],
            "series": series,
        }
    return salida


def cruzar_genero_tiempo(
    conjuntos: list[tuple[str, list[dict[str, str]]]], vista: dict
) -> dict:
    """Cruza el género de los autores con el año de publicación.

    Cuenta personas únicas por período y arma dos conjuntos: todos los autores
    y el primer autor de cada obra (P1545 = "1"). El género se resuelve vía API
    porque el endpoint scholarly no devuelve P21.
    """
    cruce = vista.get("cruceGenero", {})
    periodos = cruce.get("periodos") or {"decada": 10}

    pares: set[tuple[str, str]] = set()
    primeros: set[tuple[str, str]] = set()
    anios: dict[str, int] = {}

    for _, filas in conjuntos:
        for fila in filas:
            item, autor = fila.get("item"), fila.get("autor")
            if not item or not autor:
                continue
            autor = autor.rsplit("/", 1)[-1]
            pares.add((item, autor))
            if (fila.get("orden") or "").strip() == "1":
                primeros.add((item, autor))
            valor = anio(fila, "fecha")
            if valor is not None:
                anios[item] = min(anios.get(item, 9999), valor)

    autores = {autor for _, autor in pares}
    autores_con_fecha = {autor for item, autor in pares if item in anios}

    generos = generos_wikidata(autores)
    etiquetas = etiquetas_wikidata(set(generos.values()))
    conteo_total = collections.Counter(
        generos[autor] for autor in autores_con_fecha if autor in generos
    )
    orden = sorted(
        conteo_total,
        key=lambda qid: (-conteo_total[qid], etiquetas.get(qid, qid)),
    )

    conjuntos_series = {
        "total": {
            "periodos": _periodos_por_genero(
                pares, anios, generos, etiquetas, orden, periodos, unico=True
            )
        },
        "primer": {
            "periodos": _periodos_por_genero(
                primeros, anios, generos, etiquetas, orden, periodos
            )
        },
    }
    total = sum(
        1 for autor in autores_con_fecha if autor in generos
    )

    sin_genero = sum(1 for autor in autores if autor not in generos)
    sin_fecha = len({item for item, _ in pares if item not in anios})
    sin_primer = len({item for item, _ in pares}) - len(
        {item for item, _ in primeros}
    )
    notas = []
    if vista.get("nota"):
        notas.append(vista["nota"])
    if sin_genero == 1:
        notas.append("1 autor no tiene género declarado y no se incluye.")
    elif sin_genero:
        notas.append(
            f"{sin_genero} autores no tienen género declarado y no se incluyen."
        )
    if sin_fecha:
        notas.append(
            f"{sin_fecha} trabajos no tienen fecha válida y no se incluyen."
        )
    if sin_primer:
        notas.append(
            f"{sin_primer} trabajos no tienen primer autor identificado "
            "(P1545 = 1)."
        )

    return {
        "conjuntos": conjuntos_series,
        "total": total,
        "categorias": len(orden),
        "items": len({item for item, _ in pares}),
        "nota": " ".join(notas),
    }


def cruzar_tiempo(
    conjuntos: list[tuple[str, list[dict[str, str]]]], vista: dict
) -> dict:
    """Cruza una propiedad categórica con el año de publicación.

    Toma la fecha más antigua de cada trabajo, une los pares ítem-valor de
    los dos endpoints y devuelve una serie por período y categoría.
    """
    cruce = vista["cruce"]
    campo = cruce["campo"]
    periodos = cruce.get("periodos") or {"decada": 10}
    periodos = {clave: int(paso) for clave, paso in periodos.items()}
    incluir = set(vista.get("incluir", []))

    pares: set[tuple[str, str]] = set()
    items: set[str] = set()
    etiquetas: dict[str, str] = {}
    anios: dict[str, int] = {}

    for _, filas in conjuntos:
        for fila in filas:
            item, valor = fila.get("item"), fila.get(campo)
            if not item or not valor:
                continue
            if incluir and valor.rsplit("/", 1)[-1] not in incluir:
                continue
            pares.add((item, valor))
            items.add(item)
            etiqueta = fila.get(f"{campo}Label", "")
            if etiqueta and not QID.match(etiqueta):
                etiquetas[valor] = etiqueta
            else:
                etiquetas.setdefault(valor, valor.rsplit("/", 1)[-1])
            fecha = fila.get("fecha", "")
            if len(fecha) >= 4 and fecha[:4].isdigit():
                anios[item] = min(anios.get(item, 9999), int(fecha[:4]))

    resolver_etiquetas(etiquetas)

    valores = {valor for _, valor in pares}
    conteo_total = collections.Counter(
        valor for item, valor in pares if item in anios
    )
    orden = sorted(
        valores,
        key=lambda valor: (-conteo_total[valor], etiquetas.get(valor, valor)),
    )

    salida: dict[str, dict] = {}
    total = 0
    for clave, paso in periodos.items():
        conteo: collections.Counter[tuple[int, str]] = collections.Counter()
        for item, valor in pares:
            anio = anios.get(item)
            if anio is None:
                continue
            conteo[(anio - anio % paso, valor)] += 1

        cortes = sorted({corte for corte, _ in conteo})
        if cortes:
            cortes = list(range(cortes[0], cortes[-1] + 1, paso))

        series = [
            {
                "etiqueta": etiquetas.get(valor, valor),
                "valores": [conteo[(corte, valor)] for corte in cortes],
            }
            for valor in orden
        ]
        if clave == next(iter(periodos)):
            total = sum(sum(serie["valores"]) for serie in series)
        salida[clave] = {
            "etiquetas": [str(corte) for corte in cortes],
            "series": series,
        }

    nota = ""
    if len(pares) > total:
        nota = "Algunos trabajos no tienen fecha válida y no se incluyen."

    return {
        "periodos": salida,
        "total": total,
        "categorias": len(orden),
        "items": len(items),
        "nota": nota,
    }


def leer_consulta(archivo: str) -> str:
    ruta = CONSULTAS / archivo
    if not ruta.exists():
        raise SystemExit(f"No existe la consulta: {ruta}")
    return ruta.read_text(encoding="utf-8")


def actualizar(vista: dict, derivadas: list[dict], totales: dict | None = None) -> dict:
    totales = totales or {}
    consulta = leer_consulta(vista["archivo"])
    clave = vista.get("clave", "item")
    conjuntos = []
    fuentes_meta = []

    print(f"• {vista['titulo']}")
    for fuente in vista["fuentes"]:
        print(f"  → {fuente['nombre']} ({fuente['endpoint']})")
        resultado = consultar(fuente["endpoint"], consulta)
        _, filas = extraer(resultado)
        print(f"    {len(filas)} filas")
        conjuntos.append((fuente["nombre"], filas))
        fuentes_meta.append(
            {
                "nombre": fuente["nombre"],
                "endpoint": fuente["endpoint"],
                "filas": len(filas),
            }
        )

    nota = ""
    categorias = 0
    extra = {}
    items_con_dato = 0
    if vista.get("cruce"):
        cruce = cruzar_tiempo(conjuntos, vista)
        filas = []
        total = cruce["total"]
        categorias = cruce["categorias"]
        items_con_dato = cruce["items"]
        nota = cruce["nota"]
        if vista.get("nota"):
            nota = f"{vista['nota']} {nota}".strip()
        extra = {"periodos": cruce["periodos"]}
    elif vista.get("cruceGenero"):
        cruce = cruzar_genero_tiempo(conjuntos, vista)
        filas = []
        total = cruce["total"]
        categorias = cruce["categorias"]
        items_con_dato = cruce["items"]
        nota = cruce["nota"]
        extra = {"conjuntos": cruce["conjuntos"]}
    elif vista.get("genero"):
        series, total, categorias, nota = agregar_genero(conjuntos, vista)
        filas = []
        items_con_dato = total
        extra = {"series": series}
    elif vista.get("agregar"):
        filas, total, categorias, nota = agregar_por_propiedad(conjuntos, vista)
        items_con_dato = total
        if vista.get("nota"):
            nota = f"{vista['nota']} {nota}".strip()
    else:
        filas = fusionar(conjuntos, clave)
        total = len(filas)
        items_con_dato = total
        if vista.get("ordenarPor"):
            campo = vista["ordenarPor"]
            filas.sort(key=lambda r: r.get(campo, ""), reverse=True)

    base = vista.get("base")
    if base and base in totales:
        faltan = totales[base] - items_con_dato
        if faltan > 0:
            aviso = (
                f"{faltan} trabajos no tienen este dato declarado y no se incluyen."
            )
            nota = f"{nota} {aviso}".strip()

    datos = {
        "meta": {
            "id": vista["id"],
            "titulo": vista["titulo"],
            "descripcion": vista.get("descripcion", ""),
            "tipo": vista.get("tipo", "tabla"),
            "generado": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
            "total": total,
            "categorias": categorias,
            "nota": nota,
            "ancho": vista.get("ancho", ""),
            "orden": vista.get("orden", 100),
            "ejeX": vista.get("ejeX", ""),
            "ejeY": vista.get("ejeY", ""),
            "modos": vista.get("modos", []),
            "periodos": vista.get("periodos", []),
            "porDefecto": vista.get("porDefecto", ""),
            "conjuntoPorDefecto": vista.get("conjuntoPorDefecto", ""),
            "series": vista.get("series", []),
            "etiquetasSeries": vista.get("etiquetasSeries", {}),
            "unidades": vista.get("unidades", {}),
            "conteoUnico": vista.get("conteoUnico", False),
            "unidad": vista.get("unidad", ""),
            "consulta": consulta,
            "fuentes": fuentes_meta,
        },
        "columnas": vista.get("columnas", []),
        "filas": filas,
    }
    datos.update(extra)

    for derivada in derivadas:
        if derivada.get("de") != vista["id"]:
            continue
        serie = derivar(derivada, filas)
        series = serie.get("series")
        por_defecto = derivada.get("porDefecto", "")
        if series:
            por_defecto = por_defecto or next(iter(series))
            filas_serie = series[por_defecto]
        else:
            filas_serie = serie["filas"]

        derivada_datos = {
            "meta": {
                "id": derivada["id"],
                "titulo": derivada["titulo"],
                "descripcion": derivada.get("descripcion", ""),
                "tipo": derivada.get("tipo", "barras"),
                "generado": datos["meta"]["generado"],
                "total": sum(fila["valor"] for fila in filas_serie),
                "ejeX": derivada.get("ejeX", ""),
                "ejeY": derivada.get("ejeY", ""),
                "origen": vista["id"],
                "omitidos": serie["omitidos"],
                "series": list(series) if series else [],
                "porDefecto": por_defecto,
                "ancho": derivada.get("ancho", ""),
                "orden": derivada.get("orden", 100),
                "consulta": datos["meta"]["consulta"],
                "fuentes": datos["meta"]["fuentes"],
            },
            "filas": filas_serie,
        }
        if series:
            derivada_datos["series"] = series
        escribir(derivada["id"], derivada_datos)

    print(f"  ✓ {total} registros únicos\n")
    return datos


def escribir(identificador: str, datos: dict) -> None:
    DATOS.mkdir(exist_ok=True)
    ruta = DATOS / f"{identificador}.json"
    ruta.write_text(
        json.dumps(datos, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--vista", help="actualizar solo la vista indicada")
    parser.add_argument("--listar", action="store_true", help="listar las vistas")
    argumentos = parser.parse_args()

    manifest = json.loads((CONSULTAS / "manifest.json").read_text(encoding="utf-8"))
    vistas = manifest["vistas"]
    derivadas = manifest.get("derivadas", [])

    if argumentos.listar:
        for vista in vistas:
            print(f"{vista['id']}: {vista['titulo']}")
        return 0

    if argumentos.vista:
        vistas = [v for v in vistas if v["id"] == argumentos.vista]
        if not vistas:
            print(f"No existe la vista «{argumentos.vista}».", file=sys.stderr)
            return 1

    resumen = {
        "titulo": manifest["titulo"],
        "descripcion": manifest.get("descripcion", ""),
        "generado": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "vistas": [],
    }
    totales: dict[str, int] = {}

    for vista in vistas:
        datos = actualizar(vista, derivadas, totales)
        totales[vista["id"]] = datos["meta"]["total"]
        escribir(vista["id"], datos)
        resumen["vistas"].append(
            {
                "id": vista["id"],
                "titulo": vista["titulo"],
                "descripcion": datos["meta"]["descripcion"],
                "tipo": datos["meta"]["tipo"],
                "total": datos["meta"]["total"],
                "categorias": datos["meta"].get("categorias", 0),
                "orden": datos["meta"].get("orden", 100),
            }
        )

    for derivada in derivadas:
        if any(v["id"] == derivada["id"] for v in resumen["vistas"]):
            continue
        ruta = DATOS / f"{derivada['id']}.json"
        if ruta.exists():
            metas = json.loads(ruta.read_text(encoding="utf-8"))["meta"]
            resumen["vistas"].append(
                {
                    "id": derivada["id"],
                    "titulo": metas["titulo"],
                    "descripcion": metas.get("descripcion", ""),
                    "tipo": metas["tipo"],
                    "total": metas["total"],
                    "orden": metas.get("orden", 100),
                }
            )

    (DATOS / "resumen.json").write_text(
        json.dumps(resumen, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(f"Listo: {len(resumen['vistas'])} vistas en {DATOS}/")
    return 0


if __name__ == "__main__":
    sys.exit(main())
