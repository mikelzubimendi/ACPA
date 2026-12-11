const CLAVE_TEMA = "acp-tema";
const numero = new Intl.NumberFormat("es-AR");
const graficos = [];

const $ = (selector, raiz = document) => raiz.querySelector(selector);

/* ---------- utilidades ---------- */

function esc(texto) {
  return String(texto ?? "").replace(
    /[&<>"']/g,
    (caracter) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[caracter],
  );
}

async function cargarJSON(ruta) {
  const respuesta = await fetch(ruta);
  if (!respuesta.ok) {
    throw new Error(`No se pudo cargar ${ruta} (HTTP ${respuesta.status})`);
  }
  return respuesta.json();
}

function qidDe(uri) {
  if (!uri) return "";
  return uri.replace(/^.*\//, "");
}

function formatoFecha(valor) {
  if (!valor) return "—";
  const iso = String(valor).slice(0, 10);
  const partes = iso.split("-");
  if (partes.length !== 3) return esc(valor);
  const [anio, mes, dia] = partes;
  if (mes === "01" && dia === "01") return anio;
  return `${dia}/${mes}/${anio}`;
}

function formatoFechaHora(iso) {
  if (!iso) return "";
  const fecha = new Date(iso);
  if (Number.isNaN(fecha.getTime())) return iso;
  return fecha.toLocaleString("es-AR", {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/* ---------- tema ---------- */

function temaPreferido() {
  const guardado = localStorage.getItem(CLAVE_TEMA);
  if (guardado === "claro" || guardado === "oscuro") return guardado;
  return matchMedia("(prefers-color-scheme: dark)").matches ? "oscuro" : "claro";
}

function aplicarTema(tema) {
  document.documentElement.dataset.tema = tema;
  localStorage.setItem(CLAVE_TEMA, tema);
  const boton = $("#tema");
  boton.textContent = tema === "oscuro" ? "☀️" : "🌙";
  boton.setAttribute(
    "aria-label",
    tema === "oscuro" ? "Cambiar a tema claro" : "Cambiar a tema oscuro",
  );
  redibujarGraficos();
}

/* ---------- gráficos ---------- */

function colores() {
  const estilos = getComputedStyle(document.documentElement);
  const leer = (nombre) => estilos.getPropertyValue(nombre).trim();
  return {
    principal: leer("--grafico"),
    secundario: leer("--grafico-2"),
    terciario: leer("--grafico-3"),
    texto: leer("--suave"),
    borde: leer("--borde"),
    panel: leer("--panel"),
  };
}

/* Escribe la cantidad arriba de cada barra. */
const etiquetasDeValor = {
  id: "etiquetasDeValor",
  afterDatasetsDraw(grafico) {
    if (grafico.data.labels.length > 40) return;
    const { ctx } = grafico;
    const conjunto = grafico.getDatasetMeta(0);
    ctx.save();
    ctx.fillStyle = colores().texto;
    ctx.font = "600 11px ui-sans-serif, system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    conjunto.data.forEach((barra, indice) => {
      const valor = grafico.data.datasets[0].data[indice];
      if (!valor) return;
      ctx.fillText(numero.format(valor), barra.x, barra.y - 4);
    });
    ctx.restore();
  },
};

if (typeof Chart !== "undefined" && Chart.register) {
  Chart.register(etiquetasDeValor);
}

function paleta() {
  const estilos = getComputedStyle(document.documentElement);
  return [1, 2, 3, 4, 5, 6]
    .map((indice) => estilos.getPropertyValue(`--grafico-${indice}`).trim())
    .filter(Boolean);
}

function dibujarGrafico(grafico) {
  const { canvas, filas, tipo, ejeX, ejeY } = grafico;
  const c = colores();
  const etiquetas = filas.map((fila) => String(fila.etiqueta));
  const valores = filas.map((fila) => Number(fila.valor));
  const total = valores.reduce((suma, valor) => suma + valor, 0);

  if (tipo === "torta") {
    grafico.instancia = new Chart(canvas, {
      type: "doughnut",
      data: {
        labels: etiquetas,
        datasets: [
          {
            data: valores,
            backgroundColor: paleta(),
            borderColor: c.panel,
            borderWidth: 2,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 350 },
        cutout: "58%",
        plugins: {
          legend: {
            position: "bottom",
            labels: {
              color: c.texto,
              boxWidth: 10,
              boxHeight: 10,
              font: { size: 11 },
              padding: 10,
            },
          },
          tooltip: {
            callbacks: {
              label(contexto) {
                const porcentaje = total
                  ? ((contexto.parsed / total) * 100).toFixed(1).replace(".", ",")
                  : "0";
                return ` ${contexto.label}: ${numero.format(
                  contexto.parsed,
                )} (${porcentaje}%)`;
              },
            },
          },
        },
      },
    });
    return;
  }

  const maximo = Math.max(...valores, 0);
  const denso = etiquetas.length > 45;
  grafico.instancia = new Chart(canvas, {
    type: "bar",
    data: {
      labels: etiquetas,
      datasets: [
        {
          data: valores,
          backgroundColor: c.principal,
          hoverBackgroundColor: c.secundario,
          borderRadius: denso ? 2 : 4,
          maxBarThickness: denso ? 12 : 52,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 350 },
      layout: { padding: { top: 22 } },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (contexto) => ` ${numero.format(contexto.parsed.y)}`,
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: {
            color: c.texto,
            maxRotation: 0,
            autoSkip: denso,
            maxTicksLimit: denso ? 18 : undefined,
            font: { size: denso ? 10 : 11 },
          },
          title: {
            display: Boolean(ejeX),
            text: ejeX,
            color: c.texto,
            font: { size: 11, weight: "600" },
          },
        },
        y: {
          beginAtZero: true,
          suggestedMax: maximo ? maximo * 1.1 : 1,
          grid: { color: c.borde },
          ticks: { color: c.texto, precision: 0 },
          title: {
            display: Boolean(ejeY),
            text: ejeY,
            color: c.texto,
            font: { size: 11, weight: "600" },
          },
        },
      },
    },
  });
}

/* ---------- barras apiladas (cruce de categorías en el tiempo) ---------- */

function dibujarApiladas(grafico) {
  const c = colores();
  const coloresSerie = paleta();
  const proporcional = grafico.modo === "proporcionales";
  const totales = grafico.etiquetas.map((_, indice) =>
    grafico.series.reduce((suma, serie) => suma + serie.valores[indice], 0),
  );
  const formatoPorcentaje = (valor) =>
    `${valor.toFixed(1).replace(".", ",")}%`;

  const conjuntos = grafico.series.map((serie, indice) => ({
    label: serie.etiqueta,
    data: serie.valores.map((valor, posicion) =>
      proporcional
        ? totales[posicion]
          ? (valor / totales[posicion]) * 100
          : 0
        : valor,
    ),
    backgroundColor: coloresSerie[indice % coloresSerie.length],
    stack: "serie",
    maxBarThickness: grafico.etiquetas.length > 20 ? 26 : 46,
    borderRadius: 2,
  }));

  grafico.instancia = new Chart(grafico.canvas, {
    type: "bar",
    data: { labels: grafico.etiquetas, datasets: conjuntos },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 350 },
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: {
          position: "bottom",
          labels: {
            color: c.texto,
            boxWidth: 10,
            boxHeight: 10,
            font: { size: 11 },
            padding: 10,
          },
        },
        tooltip: {
          callbacks: {
            label(contexto) {
              const absoluto =
                grafico.series[contexto.datasetIndex].valores[contexto.dataIndex];
              if (proporcional) {
                return ` ${contexto.dataset.label}: ${formatoPorcentaje(
                  contexto.parsed.y,
                )} (${numero.format(absoluto)})`;
              }
              return ` ${contexto.dataset.label}: ${numero.format(absoluto)}`;
            },
            footer(elementos) {
              const total = totales[elementos[0].dataIndex];
              return proporcional
                ? `Total: ${formatoPorcentaje(100)} (${numero.format(total)})`
                : `Total: ${numero.format(total)}`;
            },
          },
        },
      },
      scales: {
        x: {
          stacked: true,
          grid: { display: false },
          ticks: {
            color: c.texto,
            maxRotation: 0,
            autoSkip: true,
            font: { size: 11 },
          },
          title: {
            display: Boolean(grafico.ejeX),
            text: grafico.ejeX,
            color: c.texto,
            font: { size: 11, weight: "600" },
          },
        },
        y: {
          stacked: true,
          beginAtZero: true,
          max: proporcional ? 100 : undefined,
          grid: { color: c.borde },
          ticks: {
            color: c.texto,
            precision: 0,
            callback: proporcional ? (valor) => `${valor}%` : undefined,
          },
          title: {
            display: true,
            text: proporcional ? "Porcentaje" : grafico.ejeY,
            color: c.texto,
            font: { size: 11, weight: "600" },
          },
        },
      },
    },
  });
}

function renderApiladas(contenedor, datos, meta) {
  const modos =
    Array.isArray(meta.modos) && meta.modos.length
      ? meta.modos
      : ["totales", "proporcionales"];
  const nombresModo = { totales: "Totales", proporcionales: "Proporcionales (%)" };

  const grupos = datos.conjuntos || null;
  const clavesGrupo = grupos
    ? (Array.isArray(meta.series) && meta.series.length
        ? meta.series.filter((clave) => grupos[clave])
        : Object.keys(grupos))
    : [];
  const grupoActivo = clavesGrupo.includes(meta.conjuntoPorDefecto)
    ? meta.conjuntoPorDefecto
    : clavesGrupo[0] || "";

  let disponibles = grupos
    ? grupos[grupoActivo]?.periodos || {}
    : datos.periodos || {};
  const periodos =
    Array.isArray(meta.periodos) && meta.periodos.length
      ? meta.periodos.filter((clave) => disponibles[clave])
      : Object.keys(disponibles);
  const porDefecto = periodos.includes(meta.porDefecto)
    ? meta.porDefecto
    : periodos[0];

  const controles = document.createElement("div");
  controles.className = "opciones-fila";

  let barraGrupos = null;
  if (clavesGrupo.length > 1) {
    barraGrupos = document.createElement("div");
    barraGrupos.className = "opciones";
    barraGrupos.setAttribute("role", "group");
    barraGrupos.setAttribute("aria-label", "Elegir autores");
    for (const clave of clavesGrupo) {
      const boton = document.createElement("button");
      boton.type = "button";
      boton.className = "opcion";
      boton.dataset.conjunto = clave;
      boton.textContent =
        (meta.etiquetasSeries || {})[clave] || clave;
      boton.setAttribute("aria-pressed", String(clave === grupoActivo));
      barraGrupos.append(boton);
    }
    controles.append(barraGrupos);
  }

  let barraPeriodos = null;
  if (periodos.length > 1) {
    barraPeriodos = document.createElement("div");
    barraPeriodos.className = "opciones";
    barraPeriodos.setAttribute("role", "group");
    barraPeriodos.setAttribute("aria-label", "Agrupar por período");
    for (const clave of periodos) {
      const boton = document.createElement("button");
      boton.type = "button";
      boton.className = "opcion";
      boton.dataset.periodo = clave;
      boton.textContent = ETIQUETAS_PERIODO[clave] || clave;
      boton.setAttribute("aria-pressed", String(clave === porDefecto));
      barraPeriodos.append(boton);
    }
    controles.append(barraPeriodos);
  }

  const barraModos = document.createElement("div");
  barraModos.className = "opciones";
  barraModos.setAttribute("role", "group");
  barraModos.setAttribute("aria-label", "Ver valores");
  for (const modo of modos) {
    const boton = document.createElement("button");
    boton.type = "button";
    boton.className = "opcion";
    boton.dataset.modo = modo;
    boton.textContent = nombresModo[modo] || modo;
    boton.setAttribute("aria-pressed", String(modo === "totales"));
    barraModos.append(boton);
  }
  controles.append(barraModos);
  contenedor.append(controles);

  const envoltura = document.createElement("div");
  envoltura.className = "grafico grafico--alto";
  const canvas = document.createElement("canvas");
  envoltura.append(canvas);
  contenedor.append(envoltura);

  const fuente = disponibles[porDefecto] || { etiquetas: [], series: [] };
  const grafico = {
    canvas,
    conjunto: grupoActivo,
    periodo: porDefecto,
    etiquetas: fuente.etiquetas,
    series: fuente.series,
    modo: "totales",
    ejeX: EJES_PERIODO[porDefecto] || meta.ejeX || "",
    ejeY: meta.ejeY || "Trabajos",
    tipo: "barras-apiladas",
    instancia: null,
  };
  graficos.push(grafico);
  dibujarApiladas(grafico);

  const tarjeta = contenedor.closest(".tarjeta");
  const actualizarConteo = () => {
    const suma = grafico.series.reduce(
      (total, serie) =>
        total + serie.valores.reduce((parcial, valor) => parcial + valor, 0),
      0,
    );
    // Cuando la vista cuenta personas únicas, el total del encabezado es la
    // cantidad de personas, no la suma de las barras de cada período. Solo se
    // aplica a la serie por defecto: las demás (por ejemplo, «Primer autor»)
    // mantienen la suma de sus barras.
    const cantidad =
      meta.conteoUnico &&
      grafico.conjunto === meta.conjuntoPorDefecto &&
      Number.isFinite(Number(meta.total))
        ? Number(meta.total)
        : suma;
    const unidad =
      (meta.unidades || {})[grafico.conjunto] || meta.unidad || "en total";
    tarjeta.querySelector(".tarjeta__conteo").textContent = `${numero.format(
      cantidad,
    )} ${unidad}`;
  };
  actualizarConteo();

  const refrescar = () => {
    if (grafico.instancia) grafico.instancia.destroy();
    dibujarApiladas(grafico);
  };

  const cargarFuente = (clave) => {
    const fuente = disponibles[clave];
    if (!fuente) return;
    grafico.periodo = clave;
    grafico.etiquetas = fuente.etiquetas;
    grafico.series = fuente.series;
    grafico.ejeX = EJES_PERIODO[clave] || meta.ejeX || "";
  };

  if (barraGrupos) {
    barraGrupos.addEventListener("click", (evento) => {
      const boton = evento.target.closest("button");
      if (!boton || boton.dataset.conjunto === grafico.conjunto) return;
      const clave = boton.dataset.conjunto;
      if (!grupos[clave]) return;
      grafico.conjunto = clave;
      disponibles = grupos[clave].periodos || {};
      for (const otro of barraGrupos.children) {
        otro.setAttribute(
          "aria-pressed",
          String(otro.dataset.conjunto === clave),
        );
      }
      cargarFuente(grafico.periodo);
      refrescar();
      actualizarConteo();
    });
  }

  if (barraPeriodos) {
    barraPeriodos.addEventListener("click", (evento) => {
      const boton = evento.target.closest("button");
      if (!boton || boton.dataset.periodo === grafico.periodo) return;
      const clave = boton.dataset.periodo;
      if (!disponibles[clave]) return;
      for (const otro of barraPeriodos.children) {
        otro.setAttribute(
          "aria-pressed",
          String(otro.dataset.periodo === clave),
        );
      }
      cargarFuente(clave);
      refrescar();
      actualizarConteo();
    });
  }

  barraModos.addEventListener("click", (evento) => {
    const boton = evento.target.closest("button");
    if (!boton || boton.dataset.modo === grafico.modo) return;
    grafico.modo = boton.dataset.modo;
    for (const otro of barraModos.children) {
      otro.setAttribute(
        "aria-pressed",
        String(otro.dataset.modo === grafico.modo),
      );
    }
    refrescar();
  });

  if (meta.nota) {
    const nota = document.createElement("p");
    nota.className = "nota";
    nota.textContent = meta.nota;
    contenedor.append(nota);
  }
}

function redibujarGraficos() {
  for (const grafico of graficos) {
    if (grafico.instancia) grafico.instancia.destroy();
    if (grafico.tipo === "barras-apiladas") dibujarApiladas(grafico);
    else dibujarGrafico(grafico);
  }
}

/* ---------- tarjetas ---------- */

function crearTarjeta(meta, ancho) {
  const tarjeta = document.createElement("section");
  tarjeta.className = "tarjeta" + (ancho ? " tarjeta--mitad" : "");
  tarjeta.innerHTML = `
    <div class="tarjeta__cabecera">
      <h2>${esc(meta.titulo)}</h2>
      <span class="tarjeta__conteo"></span>
    </div>
    <p class="tarjeta__descripcion">${esc(meta.descripcion || "")}</p>
    <div class="tarjeta__cuerpo"></div>
  `;
  return tarjeta;
}

function bloqueConsulta(meta) {
  if (!meta.consulta) return "";
  const fuentes = meta.fuentes || [];
  const enlaces = fuentes
    .map((fuente) => {
      const base = fuente.endpoint.replace(/\/sparql$/, "");
      const url = `${base}/#${encodeURIComponent(meta.consulta || "")}`;
      return `<li><a href="${esc(url)}" target="_blank" rel="noopener">${esc(
        fuente.nombre,
      )}</a> · ${numero.format(fuente.filas)} filas</li>`;
    })
    .join("");

  return `
    <details class="consulta">
      <summary>Consulta SPARQL</summary>
      <pre><code>${esc(meta.consulta || "")}</code></pre>
      <ul>${enlaces}</ul>
    </details>
  `;
}

function bloqueAcciones(meta) {
  return `
    <div class="acciones-datos">
      ${bloqueConsulta(meta)}
      <button type="button" class="accion-datos" data-csv title="Descargar los datos de esta vista en CSV">Descargar CSV</button>
    </div>
  `;
}

/* ---------- descarga CSV ---------- */

function csvCampo(valor) {
  const texto = Array.isArray(valor)
    ? valor.join("; ")
    : valor === null || valor === undefined
      ? ""
      : String(valor);
  return /[",\r\n]/.test(texto) ? `"${texto.replace(/"/g, '""')}"` : texto;
}

function csvDeDatos(datos) {
  const meta = datos.meta;
  const columnas = [];
  const filas = [];

  if (meta.tipo === "tabla") {
    const cols = datos.columnas || [];
    for (const columna of cols) columnas.push(columna.titulo || columna.campo);
    for (const fila of datos.filas || []) {
      filas.push(cols.map((columna) => fila[columna.campo]));
    }
    return { columnas, filas };
  }

  if (datos.conjuntos) {
    columnas.push("Agrupación", "Período", "Conjunto", "Categoría", "Valor");
    for (const [clave, conjunto] of Object.entries(datos.conjuntos)) {
      const nombre = (meta.etiquetasSeries || {})[clave] || clave;
      for (const [tipo, bloque] of Object.entries(conjunto.periodos || {})) {
        const agrupacion = ETIQUETAS_PERIODO[tipo] || tipo;
        (bloque.etiquetas || []).forEach((periodo, indice) => {
          for (const serie of bloque.series || []) {
            filas.push([
              agrupacion,
              periodo,
              nombre,
              serie.etiqueta,
              serie.valores[indice],
            ]);
          }
        });
      }
    }
    return { columnas, filas };
  }

  if (datos.periodos) {
    columnas.push("Agrupación", "Período", "Categoría", "Valor");
    for (const [tipo, bloque] of Object.entries(datos.periodos)) {
      const agrupacion = ETIQUETAS_PERIODO[tipo] || tipo;
      (bloque.etiquetas || []).forEach((periodo, indice) => {
        for (const serie of bloque.series || []) {
          filas.push([agrupacion, periodo, serie.etiqueta, serie.valores[indice]]);
        }
      });
    }
    return { columnas, filas };
  }

  if (datos.series) {
    const claves = Object.keys(datos.series);
    const porPeriodo = claves.some((clave) => clave in ETIQUETAS_PERIODO);
    if (porPeriodo) columnas.push("Agrupación", "Período", "Valor");
    else columnas.push("Serie", "Categoría", "Valor");

    for (const [clave, serie] of Object.entries(datos.series)) {
      const etiqueta = porPeriodo
        ? ETIQUETAS_PERIODO[clave] || clave
        : (meta.etiquetasSeries || {})[clave] || clave;
      for (const fila of serie || []) {
        filas.push([etiqueta, fila.etiqueta, fila.valor]);
      }
    }
    return { columnas, filas };
  }

  columnas.push("Etiqueta", "Valor");
  for (const fila of datos.filas || []) {
    filas.push([fila.etiqueta, fila.valor]);
  }
  return { columnas, filas };
}

function descargarCSV(datos, meta) {
  const { columnas, filas } = csvDeDatos(datos);
  const lineas = [columnas, ...filas].map((fila) => fila.map(csvCampo).join(","));
  const contenido = "\ufeff" + lineas.join("\r\n") + "\r\n";
  const blob = new Blob([contenido], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const enlace = document.createElement("a");
  enlace.href = url;
  enlace.download = `${meta.id || "datos"}.csv`;
  document.body.append(enlace);
  enlace.click();
  enlace.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ---------- vista tabla ---------- */

function renderTabla(contenedor, datos, meta) {
  const columnas = datos.columnas || [];
  const estado = {
    filas: [...datos.filas],
    filtro: "",
    campo: "fecha",
    ascendente: false,
  };

  const buscador = document.createElement("input");
  buscador.type = "search";
  buscador.className = "buscador";
  buscador.placeholder = `Buscar entre ${numero.format(datos.filas.length)} registros…`;
  buscador.setAttribute("aria-label", "Buscar en la tabla");

  const envoltura = document.createElement("div");
  envoltura.className = "tabla-envoltura";

  contenedor.append(buscador, envoltura);

  function textoVisible(fila) {
    return columnas
      .map((columna) => {
        const valor = fila[columna.campo];
        return Array.isArray(valor) ? valor.join(" ") : String(valor ?? "");
      })
      .join(" ")
      .toLowerCase();
  }

  function celda(fila, columna) {
    const valor = fila[columna.campo];
    if (valor === undefined || valor === null || valor === "") return "—";

    if (columna.tipo === "lista") {
      const valores = Array.isArray(valor) ? valor : [valor];
      return esc(valores.join(", "));
    }
    if (columna.tipo === "doi") {
      return `<a href="https://doi.org/${encodeURIComponent(
        valor,
      )}" target="_blank" rel="noopener">${esc(valor)}</a>`;
    }
    if (columna.tipo === "fecha") return formatoFecha(valor);
    if (columna.enlace) {
      const qid = qidDe(fila[columna.enlace]);
      return `<a href="https://www.wikidata.org/wiki/${esc(
        qid,
      )}" target="_blank" rel="noopener">${esc(valor)}</a>`;
    }
    return esc(valor);
  }

  function dibujar() {
    const visibles = estado.filas
      .filter((fila) => textoVisible(fila).includes(estado.filtro))
      .sort((a, b) => {
        const va = String(a[estado.campo] ?? "");
        const vb = String(b[estado.campo] ?? "");
        return estado.ascendente
          ? va.localeCompare(vb, "es", { numeric: true })
          : vb.localeCompare(va, "es", { numeric: true });
      });

    const encabezados = columnas
      .map((columna) => {
        const flecha =
          estado.campo === columna.campo ? (estado.ascendente ? " ↑" : " ↓") : "";
        return `<th data-campo="${esc(columna.campo)}">${esc(
          columna.titulo,
        )}${flecha}</th>`;
      })
      .join("");

    const filas = visibles
      .map(
        (fila) =>
          `<tr>${columnas
            .map((columna) => {
              const clase =
                columna.tipo === "fecha"
                  ? "fecha"
                  : columna.tipo === "lista"
                    ? "fuente"
                    : "";
              return `<td class="${clase}">${celda(fila, columna)}</td>`;
            })
            .join("")}</tr>`,
      )
      .join("");

    envoltura.innerHTML = visibles.length
      ? `<table><thead><tr>${encabezados}</tr></thead><tbody>${filas}</tbody></table>`
      : `<p class="vacio">No hay resultados para «${esc(estado.filtro)}».</p>`;

    envoltura.querySelectorAll("th").forEach((th) => {
      th.addEventListener("click", () => {
        const campo = th.dataset.campo;
        if (estado.campo === campo) estado.ascendente = !estado.ascendente;
        else {
          estado.campo = campo;
          estado.ascendente = true;
        }
        dibujar();
      });
    });

    const conteo = contenedor.closest(".tarjeta").querySelector(".tarjeta__conteo");
    conteo.textContent =
      visibles.length === estado.filas.length
        ? `${numero.format(visibles.length)} registros`
        : `${numero.format(visibles.length)} de ${numero.format(
            estado.filas.length,
          )}`;
  }

  buscador.addEventListener("input", () => {
    estado.filtro = buscador.value.trim().toLowerCase();
    dibujar();
  });

  dibujar();
}

/* ---------- vista gráfico ---------- */

const ETIQUETAS_PERIODO = {
  anio: "Año",
  lustro: "Lustro",
  decada: "Década",
};

const EJES_PERIODO = {
  anio: "Año",
  lustro: "Lustro (año inicial)",
  decada: "Década (año inicial)",
};

function renderGrafico(contenedor, datos, meta) {
  const series = datos.series || null;
  const claves = series ? meta.series || Object.keys(series) : [];
  const activa = series ? meta.porDefecto || claves[0] : "";

  let barraOpciones = null;
  if (series) {
    barraOpciones = document.createElement("div");
    barraOpciones.className = "opciones";
    barraOpciones.setAttribute("role", "group");
    barraOpciones.setAttribute("aria-label", "Elegir conjunto de datos");
    for (const clave of claves) {
      const boton = document.createElement("button");
      boton.type = "button";
      boton.className = "opcion";
      boton.dataset.clave = clave;
      boton.textContent =
        (meta.etiquetasSeries || {})[clave] ||
        ETIQUETAS_PERIODO[clave] ||
        clave;
      boton.setAttribute("aria-pressed", String(clave === activa));
      barraOpciones.append(boton);
    }
    contenedor.append(barraOpciones);
  }

  const envoltura = document.createElement("div");
  envoltura.className =
    "grafico" + (meta.tipo === "barras" ? " grafico--alto" : "");
  const canvas = document.createElement("canvas");
  envoltura.append(canvas);
  contenedor.append(envoltura);

  const grafico = {
    canvas,
    clave: activa,
    filas: series ? series[activa] : datos.filas,
    tipo: meta.tipo,
    ejeX: series ? EJES_PERIODO[activa] || meta.ejeX || "" : meta.ejeX || "",
    ejeY: meta.ejeY || "",
    instancia: null,
  };
  graficos.push(grafico);
  dibujarGrafico(grafico);

  const tarjeta = contenedor.closest(".tarjeta");
  const actualizarConteo = () => {
    const suma = grafico.filas.reduce(
      (total, fila) => total + Number(fila.valor || 0),
      0,
    );
    const unidad =
      (meta.unidades || {})[grafico.clave] || meta.unidad || "en total";
    tarjeta.querySelector(".tarjeta__conteo").textContent = `${numero.format(
      suma,
    )} ${unidad}`;
  };
  actualizarConteo();

  if (barraOpciones) {
    barraOpciones.addEventListener("click", (evento) => {
      const boton = evento.target.closest("button");
      if (!boton || boton.dataset.clave === grafico.clave) return;
      const clave = boton.dataset.clave;
      grafico.clave = clave;
      grafico.filas = series[clave];
      grafico.ejeX = EJES_PERIODO[clave] || meta.ejeX || "";
      for (const otro of barraOpciones.children) {
        otro.setAttribute("aria-pressed", String(otro.dataset.clave === clave));
      }
      if (grafico.instancia) grafico.instancia.destroy();
      dibujarGrafico(grafico);
      actualizarConteo();
    });
  }

  const notas = [];
  if (meta.nota) notas.push(meta.nota);
  if (meta.omitidos) {
    notas.push(
      `${numero.format(
        meta.omitidos,
      )} registros sin fecha válida no se incluyen en el gráfico.`,
    );
  }
  for (const texto of notas) {
    const nota = document.createElement("p");
    nota.className = "nota";
    nota.textContent = texto;
    contenedor.append(nota);
  }
}

/* ---------- orquestación ---------- */

async function renderVista(contenedor, meta) {
  const datos = await cargarJSON(`datos/${meta.id}.json`);
  const tarjeta = crearTarjeta(
    { ...datos.meta, titulo: meta.titulo, descripcion: meta.descripcion },
    datos.meta.ancho === "mitad" ||
      (datos.meta.tipo === "torta" && datos.meta.ancho !== "completo"),
  );
  contenedor.append(tarjeta);
  const cuerpo = tarjeta.querySelector(".tarjeta__cuerpo");

  if (datos.meta.tipo === "tabla") {
    renderTabla(cuerpo, datos, datos.meta);
  } else if (datos.meta.tipo === "barras-apiladas") {
    renderApiladas(cuerpo, datos, datos.meta);
  } else {
    renderGrafico(cuerpo, datos, datos.meta);
  }

  tarjeta.insertAdjacentHTML("beforeend", bloqueAcciones(datos.meta));
  tarjeta.querySelector("[data-csv]").addEventListener("click", () => {
    descargarCSV(datos, datos.meta);
  });
  return tarjeta;
}

async function iniciar() {
  aplicarTema(temaPreferido());
  $("#tema").addEventListener("click", () => {
    aplicarTema(
      document.documentElement.dataset.tema === "oscuro" ? "claro" : "oscuro",
    );
  });

  const contenedor = $("#vistas");
  try {
    const resumen = await cargarJSON("datos/resumen.json");
    const totales = $("#totales");
    const obra = resumen.vistas.find((vista) => vista.id === "obras");
    const tipos = resumen.vistas.find((vista) => vista.id === "obras-tipos");

    const tarjetas = [
      {
        valor: numero.format(obra ? obra.total : 0),
        texto: "trabajos registrados",
      },
      {
        valor: numero.format(tipos ? tipos.categorias : 0),
        texto: "tipos de publicación",
      },
    ];

    totales.innerHTML = tarjetas
      .map(
        (total) => `
          <div class="total">
            <span class="total__valor">${esc(total.valor)}</span>
            <span class="total__texto">${esc(total.texto)}</span>
          </div>`,
      )
      .join("");

    contenedor.innerHTML = "";
    const vistas = [...resumen.vistas].sort(
      (a, b) => (a.orden ?? 100) - (b.orden ?? 100),
    );

    for (const vista of vistas) {
      await renderVista(contenedor, vista);
    }

    $("#actualizado").textContent = `Datos actualizados el ${formatoFechaHora(
      resumen.generado,
    )}.`;
  } catch (error) {
    contenedor.innerHTML = `
      <div class="error">
        <strong>No se pudieron cargar los datos.</strong>
        <p>${esc(error.message)}</p>
        <p>Si abriste el archivo directamente, probá servir el sitio con
        <code>python3 -m http.server</code>.</p>
      </div>`;
  }
}

iniciar();
