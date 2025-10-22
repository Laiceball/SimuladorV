document.addEventListener("DOMContentLoaded", () => {
  console.log("✅ JS cargado - main.js con Método de Borda");

  // ==================== REFERENCIAS DEL DOM ====================
  // Simulación offline
  const simularBtn = document.getElementById("simularBtn");
  const numVotantesInput = document.getElementById("numVotantes");
  const candidatesList = document.getElementById("candidatesList");
  const useProbabilitiesCheckbox = document.getElementById("useProbabilities");
  const probContainer = document.getElementById("probabilitiesContainer");
  const probInputsDiv = document.getElementById("probInputs");
  const addCandidateBtn = document.getElementById("addCandidateBtn");
  const removeCandidateBtn = document.getElementById("removeCandidateBtn");

  // Resultados
  const resultsSection = document.getElementById("results");
  const resultadosTextElem = document.getElementById("resultadosText");
  const resultTableContainer = document.getElementById("resultTableContainer");
  const graficoCanvas = document.getElementById("graficoVotos");
  const exportCsvBtn = document.getElementById("exportCsvBtn");
  const newSimBtn = document.getElementById("newSimBtn");

  // Multijugador
  const createRoomBtn = document.getElementById("createRoomBtn");
  const roomNameInput = document.getElementById("roomName");
  const roomVotersInput = document.getElementById("roomVoters");
  const countMethodSelect = document.getElementById("countMethod");
  const joinRoomBtn = document.getElementById("joinRoomBtn");
  const joinCodeInput = document.getElementById("joinCode");
  const activeRoomDiv = document.getElementById("activeRoom");
  const activeRoomName = document.getElementById("activeRoomName");
  const roomCodeSpan = document.getElementById("roomCode");
  const roomStatusSpan = document.getElementById("roomStatus");
  const voteAreaDiv = document.getElementById("voteArea");
  const voteButtonsDiv = document.getElementById("voteButtons");
  const getResultsBtn = document.getElementById("getResultsBtn");
  const liveResultsDiv = document.getElementById("liveResults");

  // ==================== ESTADO CENTRALIZADO ====================
  const appState = {
    sala: null, // {id, codigo, isHost, candidatos[], metodo}
    pollingId: null,
    chartInstance: null,
    ultimaSimulacion: null // {candidatos[], votos[]}
  };

  // ==================== HELPERS DE FETCH ====================
  async function postJSON(url, payload) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = data?.error || data?.mensaje || res.statusText;
      throw new Error(msg || "Error en petición POST");
    }
    return data;
  }

  async function getJSON(url) {
    const res = await fetch(url);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = data?.error || res.statusText;
      throw new Error(msg || "Error en petición GET");
    }
    return data;
  }

  // ==================== SISTEMA DE NOTIFICACIONES ====================
  function mostrarNotificacion(mensaje, tipo = 'info') {
    const notif = document.createElement('div');
    notif.className = `notificacion ${tipo}`;
    notif.textContent = mensaje;
    document.body.appendChild(notif);
    setTimeout(() => notif.remove(), 4000);
  }

  // ==================== MANEJO DE CANDIDATOS ====================
  function actualizarProbabilidades() {
    if (useProbabilitiesCheckbox?.checked) {
      generarProbInputs();
    }
  }

  function generarProbInputs() {
    probInputsDiv.innerHTML = "";
    const candidateInputs = candidatesList.querySelectorAll(".candidate-input");
    candidateInputs.forEach((c, idx) => {
      const input = document.createElement("input");
      input.type = "number";
      input.step = "0.01";
      input.min = "0";
      input.max = "1";
      input.placeholder = `Prob ${idx + 1}`;
      input.classList.add("prob-input");
      probInputsDiv.appendChild(input);
    });
  }

  addCandidateBtn?.addEventListener("click", () => {
    const candidateRows = candidatesList.querySelectorAll(".candidate-row");
    const newIdx = candidateRows.length + 1;
    const div = document.createElement("div");
    div.classList.add("candidate-row");
    const input = document.createElement("input");
    input.classList.add("candidate-input");
    input.placeholder = `Candidato ${newIdx}`;
    div.appendChild(input);
    candidatesList.appendChild(div);
    actualizarProbabilidades();
  });

  removeCandidateBtn?.addEventListener("click", () => {
    const candidateRows = candidatesList.querySelectorAll(".candidate-row");
    if (candidateRows.length > 2) {
      candidateRows[candidateRows.length - 1].remove();
      actualizarProbabilidades();
    }
  });

  useProbabilitiesCheckbox?.addEventListener("change", () => {
    if (useProbabilitiesCheckbox.checked) {
      probContainer.style.display = "block";
      generarProbInputs();
    } else {
      probContainer.style.display = "none";
      probInputsDiv.innerHTML = "";
    }
  });

  // ==================== SIMULACIÓN OFFLINE ====================
  function obtenerDatosConfiguracion() {
    const numVotantes = parseInt(numVotantesInput.value, 10);
    if (isNaN(numVotantes) || numVotantes < 30) {
      throw new Error("Debes ingresar al menos 30 votantes");
    }

    const candidatos = [];
    const candidateInputs = candidatesList.querySelectorAll(".candidate-input");
    candidateInputs.forEach(c => {
      const nombre = c.value.trim();
      if (nombre) candidatos.push(nombre);
    });

    if (candidatos.length < 2) {
      throw new Error("Debes ingresar al menos 2 candidatos");
    }

    if (new Set(candidatos).size !== candidatos.length) {
      throw new Error("Los nombres de candidatos deben ser únicos");
    }

    let probabilidades = null;
    if (useProbabilitiesCheckbox?.checked) {
      const probInputs = document.querySelectorAll(".prob-input");
      probabilidades = Array.from(probInputs).map(p => parseFloat(p.value) || 0);
      const suma = probabilidades.reduce((a, b) => a + b, 0);
      if (suma <= 0) {
        throw new Error("La suma de probabilidades debe ser mayor a 0");
      }
    }

    return { num_votantes: numVotantes, candidatos, probabilidades };
  }

  function generarTabla(candidatos, votos) {
    const total = votos.reduce((a, b) => a + b, 0) || 1;
    const maxVotos = Math.max(...votos);
    
    let htmlTable = `<table border="1" cellpadding="6" style="border-collapse:collapse; width:100%;">
      <tr><th>Candidato</th><th>Votos</th><th>%</th></tr>`;
    
    candidatos.forEach((c, i) => {
      const porcentaje = ((votos[i] / total) * 100).toFixed(1);
      const destaque = votos[i] === maxVotos ? ' style="background:#d4edda;font-weight:bold;"' : "";
      htmlTable += `<tr${destaque}><td>${c}</td><td>${votos[i]}</td><td>${porcentaje}%</td></tr>`;
    });
    
    htmlTable += "</table>";
    return htmlTable;
  }

  function generarChart(candidatos, votos) {
    if (!graficoCanvas) return;
    
    if (appState.chartInstance) {
      appState.chartInstance.destroy();
    }
    
    const ctx = graficoCanvas.getContext("2d");
    appState.chartInstance = new Chart(ctx, {
      type: "bar",
      data: {
        labels: candidatos,
        datasets: [{
          label: "Votos",
          data: votos,
          backgroundColor: "rgba(54,162,235,0.6)",
          borderColor: "rgba(54,162,235,1)",
          borderWidth: 2
        }]
      },
      options: {
        responsive: true,
        scales: { y: { beginAtZero: true, ticks: { precision: 0 } } }
      }
    });
  }

  async function simularYMostrar() {
    try {
      const datos = obtenerDatosConfiguracion();
      
      // USA EL SERVIDOR
      const resultado = await postJSON("/simular", datos);
      
      const nombres = resultado.ranking.map(r => r[0]);
      const votos = resultado.ranking.map(r => r[1]);
      
      appState.ultimaSimulacion = { candidatos: nombres, votos };
      
      const htmlTable = generarTabla(nombres, votos);
      resultTableContainer.innerHTML = htmlTable;
      
      resultadosTextElem.innerHTML = `
        <p class="ganador" style="color:#28a745;font-size:1.2rem;">
           El ganador es <strong>${resultado.ganador}</strong> con ${Math.max(...votos)} votos
        </p>
      `;
      
      generarChart(nombres, votos);
      resultsSection.style.display = "block";
      
      mostrarNotificacion("Simulación completada exitosamente", "success");
      
    } catch (err) {
      resultadosTextElem.innerHTML = `<p style="color:#dc3545;">❌ Error: ${err.message}</p>`;
      mostrarNotificacion(err.message, "error");
    }
  }

  simularBtn?.addEventListener("click", () => {
    resultsSection.style.display = "none";
    resultadosTextElem.innerHTML = "";
    resultTableContainer.innerHTML = "";
    simularYMostrar();
  });

  // ==================== EXPORTAR CSV ====================
  exportCsvBtn?.addEventListener("click", () => {
    if (!appState.ultimaSimulacion) {
      mostrarNotificacion("No hay resultados para exportar", "warning");
      return;
    }
    
    const { candidatos, votos } = appState.ultimaSimulacion;
    let csv = "Votante,Candidato\n";
    let index = 1;
    
    candidatos.forEach((c, idx) => {
      for (let k = 0; k < votos[idx]; k++) {
        csv += `${index},${c}\n`;
        index++;
      }
    });
    
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "simulacion_votos.csv";
    a.click();
    URL.revokeObjectURL(url);
    
    mostrarNotificacion("CSV exportado exitosamente", "success");
  });

  // ==================== RESET SIMULACIÓN ====================
  newSimBtn?.addEventListener("click", () => {
    resultsSection.style.display = "none";
    resultadosTextElem.innerHTML = "";
    resultTableContainer.innerHTML = "";
    if (appState.chartInstance) {
      appState.chartInstance.destroy();
      appState.chartInstance = null;
    }
    probInputsDiv.innerHTML = "";
    useProbabilitiesCheckbox.checked = false;
    probContainer.style.display = "none";
    numVotantesInput.value = 30;
    
    const candidateInputs = candidatesList.querySelectorAll(".candidate-input");
    const defaults = ["Ana", "Bruno", "Carla"];
    candidateInputs.forEach((input, i) => (input.value = defaults[i] || ""));
    
    mostrarNotificacion("Formulario reiniciado", "info");
  });

  // ==================== MULTIJUGADOR ====================
  
  // Crear sala (anfitrión)
  async function crearSala() {
    const nombre = roomNameInput?.value.trim();
    const num_votantes = parseInt(roomVotersInput?.value, 10) || 0;
    const metodo = countMethodSelect?.value || "mayoria_simple";

    if (!nombre) {
      mostrarNotificacion("Ingresa un nombre para la sala", "warning");
      return;
    }
    if (num_votantes < 2) {
      mostrarNotificacion("Mínimo 2 votantes", "warning");
      return;
    }

    // Obtener candidatos ONLINE (no los del modo offline)
    const candidateInputs = document.querySelectorAll(".online-candidate-input");
    const candidatos = Array.from(candidateInputs)
      .map(i => i.value.trim())
      .filter(Boolean);

    if (candidatos.length < 2) {
      mostrarNotificacion("Debes tener al menos 2 candidatos", "warning");
      return;
    }

    try {
      const data = await postJSON("/api/crear_sala", { nombre, num_votantes, metodo });
      
      // Agregar candidatos
      await postJSON("/api/agregar_candidatos", {
        sala_id: data.sala_id,
        candidatos
      });

      // Actualizar estado
      appState.sala = {
        id: data.sala_id,
        codigo: data.codigo,
        isHost: true,
        candidatos: [],
        metodo: metodo  // IMPORTANTE: guardar el método
      };

      // Actualizar UI
      mostrarSalaActiva(data.nombre, data.codigo, metodo);
      await obtenerYMostrarResultados();
      iniciarPolling();
      
      mostrarNotificacion(`Sala creada: ${data.codigo}`, "success");
      
    } catch (err) {
      mostrarNotificacion(`Error al crear sala: ${err.message}`, "error");
    }
  }

  // Unirse a sala
  async function unirseSala() {
    const codigo = joinCodeInput?.value.trim().toUpperCase();
    if (!codigo) {
      mostrarNotificacion("Ingresa un código de sala", "warning");
      return;
    }

    try {
      const data = await postJSON("/api/unirse_sala", { codigo });
      
      appState.sala = {
        id: data.sala_id,
        codigo: data.codigo,
        isHost: false,
        candidatos: data.candidatos || [],
        metodo: data.metodo  // IMPORTANTE: guardar el método
      };

      mostrarSalaActiva(data.nombre, data.codigo, data.metodo);
      renderizarBotonesVoto(data.candidatos);
      await obtenerYMostrarResultados();
      iniciarPolling();
      
      mostrarNotificacion(`Te uniste a: ${data.nombre}`, "success");
      
    } catch (err) {
      mostrarNotificacion(`Error al unirse: ${err.message}`, "error");
    }
  }

  function mostrarSalaActiva(nombre, codigo, metodo) {
    activeRoomDiv.style.display = "block";
    activeRoomName.textContent = nombre;
    roomCodeSpan.textContent = codigo;
    
    // Mostrar método de votación
    const metodoTexto = metodo === "borda" ? "Método de Borda" : "Mayoría Simple";
    roomStatusSpan.textContent = `abierta (${metodoTexto})`;
    
    getResultsBtn.style.display = "inline-block";
    
    // Crear botón salir si no existe
    if (!document.getElementById("btnSalirSala")) {
      const btnSalir = document.createElement("button");
      btnSalir.id = "btnSalirSala";
      btnSalir.textContent = "Salir de sala";
      btnSalir.style.marginLeft = "10px";
      btnSalir.addEventListener("click", salirDeSala);
      activeRoomDiv.appendChild(btnSalir);
    }
  }

  function renderizarBotonesVoto(candidatos) {
    voteButtonsDiv.innerHTML = "";
    
    // Input alias (común para ambos métodos)
    if (!document.getElementById("voterAlias")) {
      const aliasDiv = document.createElement("div");
      aliasDiv.style.marginBottom = "15px";
      aliasDiv.innerHTML = `
        <label for="voterAlias" style="font-weight: 600;">Tu alias:</label>
        <input id="voterAlias" type="text" placeholder="Ej: Juan123" style="margin-left:10px; padding: 8px;">
      `;
      voteAreaDiv.insertBefore(aliasDiv, voteAreaDiv.firstChild);
    }

    const metodo = appState.sala?.metodo || "mayoria_simple";

    if (metodo === "borda") {
      // INTERFAZ BORDA: Sistema de ranking
      const bordaContainer = document.createElement("div");
      bordaContainer.style.cssText = "background: #f8f9fa; padding: 20px; border-radius: 8px; margin-top: 15px;";
      
      let html = `
        <h4 style="margin-top: 0; color: #0d246e;">
           Ordena los candidatos (1° = favorito, último = menos favorito)
        </h4>
      `;
      
      candidatos.forEach((c, index) => {
        html += `
          <div style="margin: 12px 0; display: flex; align-items: center; gap: 10px;">
            <label style="min-width: 80px; font-weight: 600;">Posición ${index + 1}:</label>
            <select class="borda-select" style="flex: 1; padding: 8px; border: 2px solid #0d4077; border-radius: 6px;">
              <option value="">-- Elige candidato --</option>
              ${candidatos.map(cand => `<option value="${cand.id}">${cand.nombre}</option>`).join('')}
            </select>
          </div>
        `;
      });
      
      html += `
        <button id="btnVotarBorda" class="primary" style="margin-top: 15px; width: 100%;">
           Enviar mi ranking
        </button>
      `;
      
      bordaContainer.innerHTML = html;
      voteButtonsDiv.appendChild(bordaContainer);
      
      // Event listener
      setTimeout(() => {
        document.getElementById("btnVotarBorda")?.addEventListener("click", emitirVotoBorda);
      }, 100);
      
    } else {
      // INTERFAZ MAYORÍA SIMPLE: Botones normales
      candidatos.forEach(c => {
        const btn = document.createElement("button");
        btn.textContent = c.nombre;
        btn.className = "vote-btn";
        btn.addEventListener("click", () => emitirVoto(c.id));
        voteButtonsDiv.appendChild(btn);
      });
    }

    voteAreaDiv.style.display = "block";
  }

  async function emitirVoto(candidato_id) {
    if (!appState.sala) {
      mostrarNotificacion("No estás en ninguna sala", "error");
      return;
    }

    const aliasInput = document.getElementById("voterAlias");
    const alias = aliasInput?.value.trim();
    
    if (!alias) {
      mostrarNotificacion("Ingresa tu alias antes de votar", "warning");
      return;
    }

    try {
      const metodo = appState.sala.metodo || "mayoria_simple";
      
      if (metodo === "borda") {
        mostrarNotificacion("Usa el sistema de ranking para votar", "info");
        return;
      }
      
      // Modo mayoría simple
      await postJSON("/api/registrar_voto", {
        sala_id: appState.sala.id,
        candidato_id,
        alias
      });
      
      mostrarNotificacion("¡Voto registrado!", "success");
      document.querySelectorAll(".vote-btn").forEach(btn => btn.disabled = true);
      await obtenerYMostrarResultados();
      
    } catch (err) {
      mostrarNotificacion(`Error: ${err.message}`, "error");
    }
  }

  // NUEVA FUNCIÓN: Emitir voto Borda
  async function emitirVotoBorda() {
    if (!appState.sala) return;
    
    const aliasInput = document.getElementById("voterAlias");
    const alias = aliasInput?.value.trim();
    
    if (!alias) {
      mostrarNotificacion("Ingresa tu alias", "warning");
      return;
    }

    // Obtener el ranking del usuario
    const rankingSelects = document.querySelectorAll(".borda-select");
    const ranking = Array.from(rankingSelects).map(select => parseInt(select.value));
    
    // Validar que todos tengan valor
    if (ranking.some(isNaN)) {
      mostrarNotificacion("Debes completar todo el ranking", "warning");
      return;
    }
    
    // Validar que no haya duplicados
    if (new Set(ranking).size !== ranking.length) {
      mostrarNotificacion("No puedes repetir candidatos en el ranking", "error");
      return;
    }

    try {
      await postJSON("/api/registrar_voto_borda", {
        sala_id: appState.sala.id,
        alias,
        ranking
      });
      
      mostrarNotificacion("¡Voto Borda registrado!", "success");
      
      // Deshabilitar selects
      rankingSelects.forEach(select => select.disabled = true);
      const btnBorda = document.getElementById("btnVotarBorda");
      if (btnBorda) btnBorda.disabled = true;
      
      await obtenerYMostrarResultados();
      
    } catch (err) {
      mostrarNotificacion(`Error: ${err.message}`, "error");
    }
  }

  async function obtenerYMostrarResultados() {
    if (!appState.sala?.id) return;

    try {
      const data = await getJSON(`/api/obtener_resultados?sala_id=${appState.sala.id}`);
      
      roomStatusSpan.textContent = data.sala?.estado || "abierta";
      
      const candidatos = data.candidatos || [];
      const nombres = candidatos.map(c => c.nombre);
      const votos = candidatos.map(c => c.votos);
      
      // Resultados en vivo
      const metodoTexto = appState.sala.metodo === "borda" ? "Puntos Borda" : "Votos";
      let html = `<h4> Resultados en vivo (${metodoTexto})</h4>`;
      candidatos.forEach(c => {
        html += `<div><strong>${c.nombre}:</strong> ${c.votos} ${metodoTexto.toLowerCase()} (${c.porcentaje}%)</div>`;
      });
      html += `<div style="margin-top:10px;"><em>Total: ${data.total_votos || 0}</em></div>`;
      
      liveResultsDiv.innerHTML = html;
      liveResultsDiv.style.display = "block";
      
      // Actualizar tabla y gráfico
      if (nombres.length) {
        resultTableContainer.innerHTML = generarTabla(nombres, votos);
        generarChart(nombres, votos);
      }
      
      // Si sala cerrada, detener polling
      if (data.sala?.estado === "finalizada") {
        detenerPolling();
        mostrarNotificacion("Votación finalizada", "info");
      }
      
    } catch (err) {
      console.warn("Error obteniendo resultados:", err.message);
    }
  }

  function iniciarPolling() {
    if (appState.pollingId) return;
    
    obtenerYMostrarResultados();
    
    appState.pollingId = setInterval(() => {
      obtenerYMostrarResultados();
    }, 5000);
  }

  function detenerPolling() {
    if (appState.pollingId) {
      clearInterval(appState.pollingId);
      appState.pollingId = null;
    }
  }

  function salirDeSala() {
    detenerPolling();
    appState.sala = null;
    activeRoomDiv.style.display = "none";
    voteButtonsDiv.innerHTML = "";
    liveResultsDiv.innerHTML = "";
    document.getElementById("btnSalirSala")?.remove();
    mostrarNotificacion("Saliste de la sala", "info");
  }

  // Event listeners multijugador
  createRoomBtn?.addEventListener("click", crearSala);
  joinRoomBtn?.addEventListener("click", unirseSala);
  getResultsBtn?.addEventListener("click", obtenerYMostrarResultados);

  // Cleanup al cerrar página
  window.addEventListener("beforeunload", detenerPolling);

  // Inicialización
  activeRoomDiv.style.display = "none";
  getResultsBtn.style.display = "none";
  
  console.log("✅ Sistema inicializado con Método de Borda");
});






