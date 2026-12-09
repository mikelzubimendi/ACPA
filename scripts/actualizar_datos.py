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
import datetime as dt
import json
import pathlib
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


def derivar(vista: dict, filas: list[dict]) -> list[dict]:
    """Genera una serie agregada a partir de las filas de otra vista."""
    por = vista["por"]
    campo = vista["campo"]
    conteo: dict[str, int] = {}
    total = 0

    for registro in filas:
        if por == "lista":
            valores = registro.get(campo) or []
            if not isinstance(valores, list):
                valores = [valores]
            for valor in valores:
                conteo[str(valor)] = conteo.get(str(valor), 0) + 1
            total += 1
        else:
            valor = anio(registro, campo)
            if valor is None:
                continue
            clave = str((valor // 10) * 10) if por == "decada" else str(valor)
            conteo[clave] = conteo.get(clave, 0) + 1
            total += 1

    if por == "lista":
        ordenadas = sorted(conteo.items(), key=lambda par: (-par[1], par[0]))
    else:
        if por == "decada" and conteo:
            # Completar las décadas sin trabajos para que el eje sea continuo.
            for decada in range(min(int(k) for k in conteo), max(int(k) for k in conteo) + 1, 10):
                conteo.setdefault(str(decada), 0)
        ordenadas = sorted(conteo.items(), key=lambda par: int(par[0]))

    return {
        "filas": [{"etiqueta": etiqueta, "valor": valor} for etiqueta, valor in ordenadas],
        "omitidos": len(filas) - total if por != "lista" else 0,
    }


def leer_consulta(archivo: str) -> str:
    ruta = CONSULTAS / archivo
    if not ruta.exists():
        raise SystemExit(f"No existe la consulta: {ruta}")
    return ruta.read_text(encoding="utf-8")


def actualizar(vista: dict, derivadas: list[dict]) -> dict:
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

    filas = fusionar(conjuntos, clave)
    if vista.get("ordenarPor"):
        campo = vista["ordenarPor"]
        filas.sort(key=lambda r: r.get(campo, ""), reverse=True)

    datos = {
        "meta": {
            "id": vista["id"],
            "titulo": vista["titulo"],
            "descripcion": vista.get("descripcion", ""),
            "tipo": vista.get("tipo", "tabla"),
            "generado": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
            "total": len(filas),
            "consulta": consulta,
            "fuentes": fuentes_meta,
        },
        "columnas": vista.get("columnas", []),
        "filas": filas,
    }

    for derivada in derivadas:
        if derivada.get("de") != vista["id"]:
            continue
        serie = derivar(derivada, filas)
        derivada_datos = {
            "meta": {
                "id": derivada["id"],
                "titulo": derivada["titulo"],
                "descripcion": derivada.get("descripcion", ""),
                "tipo": derivada.get("tipo", "barras"),
                "generado": datos["meta"]["generado"],
                "total": sum(fila["valor"] for fila in serie["filas"]),
                "ejeX": derivada.get("ejeX", ""),
                "ejeY": derivada.get("ejeY", ""),
                "origen": vista["id"],
                "omitidos": serie["omitidos"],
            },
            "filas": serie["filas"],
        }
        escribir(derivada["id"], derivada_datos)

    print(f"  ✓ {len(filas)} registros únicos\n")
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

    for vista in vistas:
        datos = actualizar(vista, derivadas)
        escribir(vista["id"], datos)
        resumen["vistas"].append(
            {
                "id": vista["id"],
                "titulo": vista["titulo"],
                "descripcion": datos["meta"]["descripcion"],
                "tipo": datos["meta"]["tipo"],
                "total": datos["meta"]["total"],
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
                }
            )

    (DATOS / "resumen.json").write_text(
        json.dumps(resumen, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(f"Listo: {len(resumen['vistas'])} vistas en {DATOS}/")
    return 0


if __name__ == "__main__":
    sys.exit(main())
