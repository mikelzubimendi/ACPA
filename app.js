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

const centroTotal = {
  id: "centroTotal",
  afterDraw(grafico) {
    const opciones = grafico.options.plugins.centroTotal;
    if (!opciones?.activo) return;
    const { ctx, chartArea } = grafico;
    const x = (chartArea.left + chartArea.right) / 2;
    const y = (chartArea.top + chartArea.bottom) / 2;
    const c = colores();
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = c.texto;
    ctx.font = "700 2.4rem ui-serif, Georgia, serif";
    ctx.fillText(numero.format(opciones.valor), x, y - 8);
    ctx.font = "600 0.82rem ui-sans-serif, system-ui, sans-serif";
    ctx.fillText(opciones.etiqueta, x, y + 26);
    ctx.restore();
  },
};

if (typeof Chart !== "undefined" && Chart.register) {
  Chart.register(etiquetasDeValor, centroTotal);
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
        cutout: grafico.centro ? "72%" : "58%",
        plugins: {
          centroTotal: {
            activo: grafico.centro,
            valor: total,
            etiqueta: grafico.centroEtiqueta,
          },
          legend: {
            display: !grafico.centro,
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

function redibujarGraficos() {
  for (const grafico of graficos) {
    if (grafico.instancia) grafico.instancia.destroy();
    dibujarGrafico(grafico);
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
    barraOpciones.setAttribute("aria-label", "Agrupar por período");
    for (const clave of claves) {
      const boton = document.createElement("button");
      boton.type = "button";
      boton.className = "opcion";
      boton.dataset.clave = clave;
      boton.textContent = ETIQUETAS_PERIODO[clave] || clave;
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
    ejeX: series ? EJES_PERIODO[activa] || "" : meta.ejeX || "",
    ejeY: meta.ejeY || "",
    centro: Boolean(meta.centro),
    centroEtiqueta: meta.centroEtiqueta || "trabajos",
    instancia: null,
  };
  graficos.push(grafico);
  dibujarGrafico(grafico);

  if (barraOpciones) {
    barraOpciones.addEventListener("click", (evento) => {
      const boton = evento.target.closest("button");
      if (!boton || boton.dataset.clave === grafico.clave) return;
      const clave = boton.dataset.clave;
      grafico.clave = clave;
      grafico.filas = series[clave];
      grafico.ejeX = EJES_PERIODO[clave] || "";
      for (const otro of barraOpciones.children) {
        otro.setAttribute("aria-pressed", String(otro.dataset.clave === clave));
      }
      if (grafico.instancia) grafico.instancia.destroy();
      dibujarGrafico(grafico);
    });
  }

  const tarjeta = contenedor.closest(".tarjeta");
  tarjeta.querySelector(".tarjeta__conteo").textContent = `${numero.format(
    meta.total,
  )} en total`;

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
    datos.meta.tipo === "torta" || datos.meta.ancho === "mitad",
  );
  contenedor.append(tarjeta);
  const cuerpo = tarjeta.querySelector(".tarjeta__cuerpo");

  if (datos.meta.tipo === "tabla") {
    renderTabla(cuerpo, datos, datos.meta);
  } else {
    renderGrafico(cuerpo, datos, datos.meta);
  }

  tarjeta.insertAdjacentHTML("beforeend", bloqueConsulta(datos.meta));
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
