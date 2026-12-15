// version 2026.12.14
/* Núcleo: buscar memes, leer lo que escribió el espectador y dibujar el meme. */
(function () {
  "use strict";
  const N = {};

  // "Perro Tranquilo!!" -> "perro tranquilo"
  N.normalizar = function (s) {
    return String(s || "")
      .normalize("NFD").replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  };
  const compacto = (s) => N.normalizar(s).replace(/ /g, "");

  function levenshtein(a, b) {
    if (a === b) return 0;
    const m = a.length, n = b.length;
    if (!m) return n;
    if (!n) return m;
    let prev = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      for (let j = 1; j <= n; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      prev = cur;
    }
    return prev[n];
  }

  N.indexar = function (memes) {
    return (memes || [])
      .filter((m) => m && m.nombre && m.imagen)
      .map((m) => ({
        meme: m,
        claves: [m.nombre].concat(m.alias || []).map(compacto).filter(Boolean),
      }));
  };

  // estricto = solo coincidencia exacta (ignorando tildes, mayúsculas y espacios)
  N.buscarMeme = function (indice, texto, estricto) {
    const q = compacto(texto);
    if (!q) return null;
    // Memes por número: 21 = 021 = 0021, pero 066 NUNCA es 064 (sin tolerancia)
    if (/^\d+$/.test(q)) {
      const n = parseInt(q, 10);
      for (const e of indice) if (e.claves.some((k) => /^\d+$/.test(k) && parseInt(k, 10) === n)) return e.meme;
      return null;
    }
    for (const e of indice) if (e.claves.includes(q)) return e.meme;
    if (estricto) return null;

    // "meme drake" / "drake meme" -> "drake"
    const q2 = q.replace(/^meme|meme$/g, "") || q;
    for (const e of indice) if (e.claves.includes(q2)) return e.meme;

    // errores de tipeo: "drak", "perro tranqilo"
    let mejor = null, mejorDist = Infinity;
    for (const e of indice) {
      for (const k of e.claves) {
        if (/^\d+$/.test(k)) continue;
        const d = levenshtein(q2, k);
        const tolerancia = Math.max(1, Math.floor(k.length * 0.25));
        if (d <= tolerancia && d < mejorDist) { mejor = e.meme; mejorDist = d; }
      }
    }
    if (mejor) return mejor;

    // inicio del nombre: "perro" -> "perro tranquilo" (solo si hay uno)
    if (q2.length >= 4) {
      const cands = indice.filter((e) => e.claves.some((k) => !/^\d+$/.test(k) && k.startsWith(q2)));
      if (cands.length === 1) return cands[0].meme;
    }
    return null;
  };

  N.palabraBloqueada = function (texto, lista) {
    const t = " " + N.normalizar(texto) + " ";
    for (const p of lista || []) {
      const w = N.normalizar(p);
      if (w && t.includes(" " + w + " ")) return p;
    }
    return null;
  };

  function recortar(s, max) {
    s = String(s || "").replace(/\s+/g, " ").trim();
    return max && s.length > max ? s.slice(0, max - 1).trim() + "…" : s;
  }

  /* Lee "meme | arriba | abajo" y devuelve
     { ok:true, meme, arriba, abajo }  o  { ok:false, motivo, nombrePedido } */
  N.procesarEntrada = function (entrada, indice, cfg) {
    const texto = String(entrada || "").replace(/\s+/g, " ").trim();
    if (!texto) return { ok: false, motivo: "vacio" };

    const sep = (cfg.separadores || ["//", "|"]).find((s) => texto.includes(s));
    let meme = null, arriba = "", abajo = "", nombrePedido = "";
    const ponerUnico = (t) => { if (cfg.textoUnicoEn === "arriba") arriba = t; else abajo = t; };

    if (sep) {
      const partes = texto.split(sep).map((p) => p.trim());
      nombrePedido = partes[0];
      meme = N.buscarMeme(indice, nombrePedido, false);
      const textos = partes.slice(1);
      if (textos.length >= 2) { arriba = textos[0]; abajo = textos.slice(1).join(" ").trim(); }
      else if (textos.length === 1) ponerUnico(textos[0]);
    } else {
      // Sin separador: "drake estudiar vs jugar" -> busca el meme al inicio
      const palabras = texto.split(" ");
      for (let i = Math.min(4, palabras.length); i >= 1 && !meme; i--) {
        const m = N.buscarMeme(indice, palabras.slice(0, i).join(" "), true);
        if (m) { meme = m; ponerUnico(palabras.slice(i).join(" ")); }
      }
      if (!meme) {
        nombrePedido = palabras[0];
        meme = N.buscarMeme(indice, palabras[0], false);
        if (meme) ponerUnico(palabras.slice(1).join(" "));
      }
    }

    if (!meme) return { ok: false, motivo: "no_meme", nombrePedido: nombrePedido || texto };

    const mala = N.palabraBloqueada(texto, cfg.palabrasBloqueadas);
    if (mala) return { ok: false, motivo: "bloqueado", nombrePedido, palabra: mala };

    arriba = recortar(arriba, cfg.maxCaracteresLinea);
    abajo = recortar(abajo, cfg.maxCaracteresLinea);
    if (cfg.mayusculas) { arriba = arriba.toLocaleUpperCase("es"); abajo = abajo.toLocaleUpperCase("es"); }
    return { ok: true, meme, arriba, abajo };
  };

  /* Lista los memes directo desde una carpeta PÚBLICA de Google Drive.
     "079.jpg" -> meme "079". Necesita una API key de Google (gratis). */
  N.cargarListaDrive = async function (drive) {
    if (!drive || !drive.carpetaId || !drive.apiKey) return [];
    const lista = [];
    let pagina = "";
    do {
      const url = "https://www.googleapis.com/drive/v3/files?pageSize=1000" +
        "&q=" + encodeURIComponent("'" + drive.carpetaId + "' in parents and trashed=false and mimeType contains 'image/'") +
        "&fields=" + encodeURIComponent("nextPageToken,files(id,name,description,imageMediaMetadata(width,height))") +
        "&key=" + encodeURIComponent(drive.apiKey) + (pagina ? "&pageToken=" + pagina : "");
      const r = await fetch(url);
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error("Drive: " + ((d.error && d.error.message) || "HTTP " + r.status));
      for (const f of d.files || []) {
        const desc = N.leerDescripcion(f.description);
        const im = f.imageMediaMetadata || {};
        lista.push({
          nombre: f.name.replace(/\.[^.]+$/, ""),
          imagen: "https://drive.google.com/thumbnail?id=" + f.id + "&sz=w1600",
          drive: true,
          descripcion: desc.descripcion,
          etiquetas: desc.etiquetas,
          ancho: im.width || 0, alto: im.height || 0,
        });
      }
      pagina = d.nextPageToken || "";
    } while (pagina);
    return lista;
  };

  /* Descripción del archivo en Drive (la escribe el catálogo de memes):
     "Drake rechaza una cosa y prefiere otra\nEtiquetas: drake, comparar"  */
  N.leerDescripcion = function (txt) {
    const r = { descripcion: "", etiquetas: [] };
    const lineas = [];
    for (const l of String(txt || "").split(/\r?\n/)) {
      const m = l.match(/^\s*etiquetas?\s*:\s*(.*)$/i);
      if (m) r.etiquetas.push(...m[1].split(/[,;#]+/).map((x) => x.trim()).filter(Boolean));
      else if (l.trim()) lineas.push(l.trim());
    }
    r.descripcion = lineas.join(" ");
    return r;
  };

  /* Junta memes.js con la lista de Drive. Una entrada de memes.js con el
     mismo nombre y sin imagen sirve para ponerle alias a un meme de Drive. */
  N.combinarListas = function (locales, drive) {
    const porNombre = new Map();
    const clave = (n) => (/^\d+$/.test(compacto(n)) ? String(parseInt(compacto(n), 10)) : compacto(n));
    for (const m of drive) porNombre.set(clave(m.nombre), Object.assign({ alias: [] }, m));
    for (const m of locales || []) {
      const k = clave(m.nombre);
      const previo = porNombre.get(k);
      if (previo && !m.imagen) previo.alias = (m.alias || []).slice();
      else porNombre.set(k, Object.assign({}, previo || {}, m));
    }
    return Array.from(porNombre.values()).filter((m) => m.imagen);
  };

  // Enlaces compartidos de Google Drive -> enlace directo de imagen
  N.urlImagen = function (src) {
    const s = String(src || "").trim();
    if (/(drive|docs)\.google\.com/.test(s)) {
      const m = s.match(/\/d\/([\w-]{10,})/) || s.match(/[?&]id=([\w-]{10,})/);
      if (m) return "https://drive.google.com/thumbnail?id=" + m[1] + "&sz=w1600";
    }
    return s;
  };

  N.cargarImagen = function (src, ms) {
    return new Promise((resolver, rechazar) => {
      const img = new Image();
      const t = setTimeout(() => rechazar(new Error("La imagen tardó demasiado: " + src)), ms || 10000);
      img.onload = () => { clearTimeout(t); resolver(img); };
      img.onerror = () => { clearTimeout(t); rechazar(new Error("No se pudo cargar la imagen: " + src)); };
      img.src = N.urlImagen(src);
    });
  };

  // Achica la letra hasta que el texto quepa en ~1/3 de la imagen
  N.ajustarTexto = function (el, anchoImg, altoImg) {
    let fs = Math.max(18, Math.min(96, Math.round(anchoImg * 0.1)));
    const maxAlto = altoImg * 0.34;
    el.style.overflowWrap = "normal";     // primero: que las palabras largas no se corten
    el.style.fontSize = fs + "px";
    while ((el.scrollHeight > maxAlto || el.scrollWidth > el.clientWidth + 1) && fs > 14) {
      fs -= 2;
      el.style.fontSize = fs + "px";
    }
    if (el.scrollWidth > el.clientWidth + 1) el.style.overflowWrap = "anywhere";
  };

  /* Crea el meme dentro del contenedor (todavía invisible).
     item = { meme, arriba, abajo, usuario }
     Todas las imágenes quedan en un marco de proporción razonable (entre 3:4 y ~2:1):
     si la imagen es muy alta, muy ancha o muy chica, el espacio que sobra se rellena
     con la misma imagen difuminada, y el texto se ubica sobre el marco completo. */
  N.montarMeme = async function (contenedor, item, cfg) {
    const img = await N.cargarImagen(item.meme.imagen);
    const w0 = img.naturalWidth, h0 = img.naturalHeight;
    const AW = cfg.anchoMax || 700, AH = cfg.altoMax || 600;
    const pMin = cfg.proporcionMin || 0.75, pMax = cfg.proporcionMax || 1.9;
    const ampliar = cfg.maxAmpliar || 2.5;            // más que esto se ve borroso
    const prop = Math.max(pMin, Math.min(pMax, w0 / h0));
    let fw = Math.min(AW, AH * prop), fh = fw / prop;   // tamaño del marco
    let esc = Math.min(fw / w0, fh / h0);               // escala de la imagen dentro del marco
    if (esc > ampliar) {                                // imagen chica: no estirarla de más
      const k = Math.max(ampliar / esc, Math.min(1, (cfg.anchoMin || 380) / fw));
      fw *= k; fh *= k;
      esc = Math.min(ampliar, Math.min(fw / w0, fh / h0));
    }
    fw = Math.round(fw); fh = Math.round(fh);
    const iw = Math.round(w0 * esc), ih = Math.round(h0 * esc);
    img.width = iw; img.height = ih; img.alt = "";
    img.className = "meme-img";
    img.style.left = Math.round((fw - iw) / 2) + "px";
    img.style.top = Math.round((fh - ih) / 2) + "px";

    const el = document.createElement("div");
    el.className = "meme";
    const marco = document.createElement("div");
    marco.className = "meme-marco" + (cfg.bordeMeme === false ? " sin-borde" : "");
    marco.style.width = fw + "px";
    marco.style.height = fh + "px";
    if (fw - iw > 4 || fh - ih > 4) {
      const fondo = document.createElement("div");
      fondo.className = "meme-fondo";
      fondo.style.backgroundImage = 'url("' + img.src.replace(/"/g, "%22") + '")';
      marco.appendChild(fondo);
    }
    marco.appendChild(img);

    const textos = [];
    for (const [pos, txt] of [["arriba", item.arriba], ["abajo", item.abajo]]) {
      if (!txt) continue;
      const t = document.createElement("div");
      t.className = "meme-texto " + pos;
      t.textContent = txt;
      marco.appendChild(t);
      textos.push(t);
    }
    el.appendChild(marco);

    if (cfg.mostrarUsuario && item.usuario) {
      const u = document.createElement("div");
      u.className = "meme-usuario";
      u.style.fontSize = (cfg.tamanoUsuario || 30) + "px";
      u.style.maxWidth = Math.max(fw + 40, 360) + "px";     // nombres muy largos se cortan con "…"
      if (cfg.textoUsuario) { const t = document.createElement("span"); t.className = "pre"; t.textContent = cfg.textoUsuario; u.appendChild(t); }
      const n = document.createElement("b"); n.textContent = item.usuario; u.appendChild(n);
      el.appendChild(u);
    }
    contenedor.appendChild(el);
    textos.forEach((t) => N.ajustarTexto(t, fw, fh));
    return el;
  };

  window.Nucleo = N;
})();
