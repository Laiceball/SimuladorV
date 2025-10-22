from flask import Flask, request, jsonify, render_template
import sqlite3
import os
import json
from datetime import datetime
import string
import random

def generar_codigo_sala(longitud=6):
    letras = string.ascii_uppercase + string.digits
    return ''.join(random.choices(letras, k=longitud))

app = Flask(__name__)

# DB helpers
DB_PATH = "votaciones.db"

def get_db_connection():
    # Conecta a SQLite con mejoras de concurrencia
    conn = sqlite3.connect(DB_PATH, timeout=10.0)
    conn.row_factory = sqlite3.Row
    
    #WAL mode: permite lecturas mientras hay escrituras
    conn.execute('PRAGMA journal_mode=WAL')
    
    #Espera hasta 5 segundos si la BD está ocupada
    conn.execute('PRAGMA busy_timeout=5000')
    
    return conn

def init_db():
    # Crea tablas básicas si no existen
    conn = get_db_connection()
    cur = conn.cursor()

    # Tabla para guardar cada simulación completa
    cur.execute("""
    CREATE TABLE IF NOT EXISTS simulaciones (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        fecha TEXT NOT NULL,
        num_votantes INTEGER NOT NULL,
        candidatos_json TEXT NOT NULL,
        probabilidades_json TEXT,
        resultados_json TEXT NOT NULL,
        ganador TEXT NOT NULL
    );
    """)
 # Tabla de salas
    cur.execute("""
    CREATE TABLE IF NOT EXISTS salas (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        codigo TEXT UNIQUE NOT NULL,
        nombre TEXT NOT NULL,
        num_votantes INTEGER NOT NULL,
        metodo TEXT NOT NULL,
        estado TEXT NOT NULL DEFAULT 'abierta',
        fecha_creacion TEXT NOT NULL
    );
    """)

    # Tabla de candidatos por sala
    cur.execute("""
    CREATE TABLE IF NOT EXISTS candidatos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        nombre TEXT NOT NULL,
        sala_id INTEGER NOT NULL,
        votos INTEGER DEFAULT 0,
        FOREIGN KEY (sala_id) REFERENCES salas(id)
    );
    """)

    # Tabla de votos individuales
    cur.execute("""
CREATE TABLE IF NOT EXISTS votos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sala_id INTEGER NOT NULL,
    candidato_id INTEGER NOT NULL,
    alias TEXT NOT NULL,
    timestamp TEXT NOT NULL,
    FOREIGN KEY (sala_id) REFERENCES salas(id),
    FOREIGN KEY (candidato_id) REFERENCES candidatos(id)
);
""")
    conn.commit()
    conn.close()

# Inicializar DB al arrancar (si no existe crea archivo y tablas)
if not os.path.exists(DB_PATH):
    print("Creando base de datos:", DB_PATH)
init_db()

# ==================== SIMULACIÓN CON DISTRIBUCIÓN EXACTA ====================
@app.route("/simular", methods=["POST"])
def simular():
    data = request.get_json()

    # Extraer parámetros
    num_votantes = data.get("num_votantes", 30)
    candidatos = data.get("candidatos", ["Ana", "Bruno", "Carla"])
    probabilidades = data.get("probabilidades", None)

    # VALIDACIONES
    if not isinstance(num_votantes, int) or num_votantes < 30:
        return jsonify({"error": "Número mínimo de votantes es 30 y debe ser un entero"}), 400

    if not candidatos or len(candidatos) < 2:
        return jsonify({"error": "Debe haber al menos 2 candidatos"}), 400

    candidatos = [c.strip() for c in candidatos]
    if len(candidatos) != len(set(candidatos)):
        return jsonify({"error": "No se permiten nombres de candidatos duplicados"}), 400

    if probabilidades:
        if len(probabilidades) != len(candidatos):
            return jsonify({"error": "El número de probabilidades no coincide con el número de candidatos"}), 400
        total_prob = sum(probabilidades)
        if total_prob <= 0:
            return jsonify({"error": "La suma de probabilidades debe ser mayor a 0"}), 400
        # Normalizar probabilidades
        probabilidades = [p/total_prob for p in probabilidades]
    else:
        # Si no hay probabilidades, distribución equitativa
        probabilidades = [1/len(candidatos)] * len(candidatos)

    # DISTRIBUCIÓN EXACTA DE VOTOS 
    votos_exactos = []
    votos_asignados = 0
    
    # Paso 1: Calcular votos base para cada candidato
    for prob in probabilidades:
        votos_base = int(prob * num_votantes)
        votos_exactos.append(votos_base)
        votos_asignados += votos_base
    
    # Paso 2: Distribuir los votos restantes (por redondeo)
    votos_restantes = num_votantes - votos_asignados
    
    if votos_restantes > 0:
        # Calcular los residuos (parte decimal de cada probabilidad)
        residuos = [(prob * num_votantes) - int(prob * num_votantes) for prob in probabilidades]
        
        # Ordenar candidatos por residuo descendente (mayor residuo = mayor prioridad)
        indices_ordenados = sorted(range(len(residuos)), key=lambda i: residuos[i], reverse=True)
        
        # Asignar los votos restantes a los candidatos con mayor residuo
        for i in range(votos_restantes):
            votos_exactos[indices_ordenados[i]] += 1
    
    # Paso 3: Crear diccionario de resultados (mantiene el orden)
    resultados = {}
    for i, candidato in enumerate(candidatos):
        resultados[candidato] = votos_exactos[i]
    
    # Paso 4: Ordenar por votos (ranking)
    ranking = sorted(resultados.items(), key=lambda x: x[1], reverse=True)
    
    # Paso 5: Determinar ganador(es)
    max_votos = ranking[0][1]
    ganadores = [c for c, v in ranking if v == max_votos]
    
    if len(ganadores) == 1:
        ganador = ganadores[0]
    else:
        ganador = f"Empate: {', '.join(ganadores)}"
    
    # Paso 6: Calcular porcentajes exactos
    porcentajes = {c: round((resultados[c] / num_votantes) * 100, 2) for c in candidatos}

    return jsonify({
        "num_votantes": num_votantes,
        "resultados": resultados,
        "ranking": ranking,
        "ganador": ganador,
        "porcentajes": porcentajes
    })


# Nuevo endpoint: guardar una simulación en la DB
@app.route("/api/guardar_simulacion", methods=["POST"])
def guardar_simulacion():
    """
    POST JSON esperado:
    {
      "num_votantes": 30,
      "candidatos": ["Ana","Bruno","Carla"],
      "probabilidades": [0.33,0.33,0.34],    # opcional
      "resultados": {"Ana":10,"Bruno":10,"Carla":10},
      "ganador": "Ana"
    }
    """
    payload = request.get_json()
    # validación mínima
    if not payload or "resultados" not in payload or "ganador" not in payload:
        return jsonify({"error": "payload inválido; debe incluir 'resultados' y 'ganador'"}), 400

    num_votantes = payload.get("num_votantes", None)
    candidatos = payload.get("candidatos", [])
    probabilidades = payload.get("probabilidades", None)
    resultados = payload.get("resultados")
    ganador = payload.get("ganador")

    # Guardar como JSON strings
    candidatos_json = json.dumps(candidatos, ensure_ascii=False)
    probabilidades_json = json.dumps(probabilidades, ensure_ascii=False) if probabilidades is not None else None
    resultados_json = json.dumps(resultados, ensure_ascii=False)

    conn = get_db_connection()
    cur = conn.cursor()
    cur.execute("""
        INSERT INTO simulaciones (fecha, num_votantes, candidatos_json, probabilidades_json, resultados_json, ganador)
        VALUES (?, ?, ?, ?, ?, ?)
    """, (datetime.now().isoformat(sep=' ', timespec='seconds'), num_votantes, candidatos_json, probabilidades_json, resultados_json, ganador))
    conn.commit()
    nuevo_id = cur.lastrowid
    conn.close()

    return jsonify({"status": "ok", "id": nuevo_id}), 201


# Endpoint: obtener historial (últimas N simulaciones)
@app.route("/api/simulaciones", methods=["GET"])
def listar_simulaciones():
    limit = int(request.args.get("limit", 20))
    conn = get_db_connection()
    cur = conn.cursor()
    cur.execute("SELECT id, fecha, num_votantes, candidatos_json, resultados_json, ganador FROM simulaciones ORDER BY id DESC LIMIT ?", (limit,))
    filas = cur.fetchall()
    conn.close()

    # convertir filas a lista de dicts y parsear JSON
    out = []
    for f in filas:
        out.append({
            "id": f["id"],
            "fecha": f["fecha"],
            "num_votantes": f["num_votantes"],
            "candidatos": json.loads(f["candidatos_json"]),
            "resultados": json.loads(f["resultados_json"]),
            "ganador": f["ganador"]
        })

    return jsonify(out)

# Manejo de errores global para devolver siempre JSON
@app.errorhandler(Exception)
def handle_exception(e):
    return jsonify({"error": str(e)}), 500

#Endpoint: crear sala
@app.route("/api/crear_sala", methods=["POST"])
def crear_sala():
    """
    Espera JSON:
    {
      "nombre": "Mi sala",
      "num_votantes": 30,
      "metodo": "mayoria_simple"  # o "borda"
    }
    """
    data = request.get_json()
    nombre = data.get("nombre", "").strip()
    num_votantes = data.get("num_votantes", 0)
    metodo = data.get("metodo", "mayoria_simple")
    metodos_validos = ["mayoria_simple", "borda"]
    

    # Validaciones adicionales
    if not nombre:
        return jsonify({"error": "El nombre de la sala no puede estar vacío."}), 400
    if len(nombre) > 50:
        return jsonify({"error": "El nombre de la sala es demasiado largo (máx. 50 caracteres)."}), 400
    if not isinstance(num_votantes, int) or num_votantes < 2:
        return jsonify({"error": "El número de votantes debe ser un entero mayor o igual a 2."}), 400
    if metodo not in metodos_validos:
        return jsonify({"error": f"Método de conteo no válido. Opciones: {', '.join(metodos_validos)}"}), 400

    codigo = generar_codigo_sala()
    fecha_creacion = datetime.now().isoformat(sep=' ', timespec='seconds')

    conn = get_db_connection()
    cur = conn.cursor()
    try:
        cur.execute("""
            INSERT INTO salas (codigo, nombre, num_votantes, metodo, fecha_creacion)
            VALUES (?, ?, ?, ?, ?)
        """, (codigo, nombre, num_votantes, metodo, fecha_creacion))
        conn.commit()
        sala_id = cur.lastrowid
    except sqlite3.IntegrityError:
        conn.close()
        return jsonify({"error": "No se pudo crear la sala, intente de nuevo"}), 500
    finally:
        conn.close()

    return jsonify({
        "status": "ok",
        "codigo": codigo,
        "sala_id": sala_id,
        "nombre": nombre,
        "num_votantes": num_votantes,
        "metodo": metodo,
        "fecha_creacion": fecha_creacion
    }), 201

#Endpoint modo multijugador:
# Unirse a una sala existente
@app.route("/api/unirse_sala", methods=["POST"])
def unirse_sala():
    """
    POST JSON esperado:
    {
        "codigo": "ABC123"
    }
    Devuelve info básica de la sala y sus candidatos.
    """
    data = request.get_json()
    codigo = data.get("codigo", "").strip().upper()

    if not codigo:
        return jsonify({"error": "Debe proporcionar un código de sala"}), 400

    conn = get_db_connection()
    cur = conn.cursor()
    cur.execute("SELECT * FROM salas WHERE codigo = ?", (codigo,))
    sala = cur.fetchone()

    if not sala:
        conn.close()
        return jsonify({"error": "Sala no encontrada"}), 404

    # Obtener candidatos asociados
    cur.execute("SELECT id, nombre, votos FROM candidatos WHERE sala_id = ?", (sala["id"],))
    candidatos = [dict(row) for row in cur.fetchall()]
    conn.close()

    return jsonify({
        "status": "ok",
        "sala_id": sala["id"],
        "codigo": sala["codigo"],
        "nombre": sala["nombre"],
        "num_votantes": sala["num_votantes"],
        "metodo": sala["metodo"],
        "estado": sala["estado"],
        "fecha_creacion": sala["fecha_creacion"],
        "candidatos": candidatos
    }), 200

#Agregar candidatos a una sala (solo anfitrión)
@app.route("/api/agregar_candidatos", methods=["POST"])
def agregar_candidatos():
    """
    POST JSON esperado:
    {
        "sala_id": 1,
        "candidatos": ["Ana", "Bruno", "Carla"]
    }
    """
    data = request.get_json()
    sala_id = data.get("sala_id")
    candidatos = data.get("candidatos", [])

    if not sala_id or not isinstance(candidatos, list) or len(candidatos) < 2:
        return jsonify({"error": "Datos inválidos. Debe incluir sala_id y al menos 2 candidatos"}), 400

    # Validar candidatos únicos y no vacíos
    candidatos = [c.strip() for c in candidatos if c.strip()]
    if len(candidatos) != len(set(candidatos)):
        return jsonify({"error": "No se permiten nombres de candidatos duplicados o vacíos"}), 400

    conn = get_db_connection()
    cur = conn.cursor()
    cur.execute("SELECT id FROM salas WHERE id = ?", (sala_id,))
    if not cur.fetchone():
        conn.close()
        return jsonify({"error": "Sala no encontrada"}), 404

    for nombre in candidatos:
        cur.execute("INSERT INTO candidatos (nombre, sala_id, votos) VALUES (?, ?, 0)", (nombre, sala_id))
    conn.commit()
    conn.close()

    return jsonify({"status": "ok", "mensaje": "Candidatos agregados correctamente"}), 201

#Registrar voto de un participante
@app.route("/api/registrar_voto", methods=["POST"])
def registrar_voto():
    """
    POST JSON esperado:
    {
        "sala_id": 1,
        "candidato_id": 2,
        "alias": "Juan"
    }
    """
    data = request.get_json()
    sala_id = data.get("sala_id")
    candidato_id = data.get("candidato_id")
    alias = data.get("alias", "").strip()

    if not sala_id or not candidato_id or not alias:
        return jsonify({"error": "Faltan parámetros sala_id, candidato_id o alias"}), 400

    conn = get_db_connection()
    cur = conn.cursor()

    # Validar sala y estado
    cur.execute("SELECT estado FROM salas WHERE id = ?", (sala_id,))
    sala = cur.fetchone()
    if not sala:
        conn.close()
        return jsonify({"error": "Sala no encontrada"}), 404
    if sala["estado"] == "finalizada":
        conn.close()
        return jsonify({"error": "La sala ya está cerrada"}), 400
    
     # Verificar si el alias ya votó en esta sala
    cur.execute("SELECT id FROM votos WHERE sala_id = ? AND alias = ?", (sala_id, alias))
    if cur.fetchone():
        conn.close()
        return jsonify({"error": "Este usuario ya votó en esta sala"}), 400

    # Registrar voto
    timestamp = datetime.now().isoformat(sep=' ', timespec='seconds')
    cur.execute("INSERT INTO votos (sala_id, candidato_id, alias, timestamp) VALUES (?, ?, ?, ?)",
                (sala_id, candidato_id, alias, timestamp))

    # Sumar 1 voto al candidato
    cur.execute("UPDATE candidatos SET votos = votos + 1 WHERE id = ?", (candidato_id,))
    conn.commit()
    conn.close()

    return jsonify({"status": "ok", "mensaje": "Voto registrado correctamente"}), 201

# Nuevo endpoint: registrar voto con ranking (Método de Borda)
@app.route("/api/registrar_voto_borda", methods=["POST"])
def registrar_voto_borda():
    """
    POST JSON esperado:
    {
        "sala_id": 1,
        "alias": "Juan",
        "ranking": [candidato_id_1, candidato_id_2, candidato_id_3]
        // ranking[0] = 1° preferencia, ranking[1] = 2°, etc.
    }
    """
    data = request.get_json()
    sala_id = data.get("sala_id")
    alias = data.get("alias", "").strip()
    ranking = data.get("ranking", [])

    if not sala_id or not alias or not ranking:
        return jsonify({"error": "Faltan parámetros"}), 400

    conn = get_db_connection()
    cur = conn.cursor()

    # Validar sala
    cur.execute("SELECT estado, metodo FROM salas WHERE id = ?", (sala_id,))
    sala = cur.fetchone()
    if not sala:
        conn.close()
        return jsonify({"error": "Sala no encontrada"}), 404
    if sala["estado"] == "finalizada":
        conn.close()
        return jsonify({"error": "La sala ya está cerrada"}), 400
    if sala["metodo"] != "borda":
        conn.close()
        return jsonify({"error": "Esta sala no usa método Borda"}), 400

    # Verificar que no haya votado
    cur.execute("SELECT id FROM votos WHERE sala_id = ? AND alias LIKE ?", (sala_id, f"{alias}%"))
    if cur.fetchone():
        conn.close()
        return jsonify({"error": "Ya votaste en esta sala"}), 400

    # Obtener número de candidatos
    cur.execute("SELECT COUNT(*) as total FROM candidatos WHERE sala_id = ?", (sala_id,))
    num_candidatos = cur.fetchone()["total"]

    # Validar que el ranking incluya todos los candidatos
    if len(ranking) != num_candidatos:
        conn.close()
        return jsonify({"error": f"Debes rankear los {num_candidatos} candidatos"}), 400

    # Calcular puntos Borda (n-1 para el 1°, n-2 para el 2°, etc.)
    timestamp = datetime.now().isoformat(sep=' ', timespec='seconds')
    
    for posicion, candidato_id in enumerate(ranking):
        puntos = num_candidatos - posicion - 1
        
        # Registrar voto con puntos (alias único por posición)
        cur.execute("""
            INSERT INTO votos (sala_id, candidato_id, alias, timestamp) 
            VALUES (?, ?, ?, ?)
        """, (sala_id, candidato_id, f"{alias}_pos{posicion}", timestamp))
        
        # Sumar puntos al candidato
        cur.execute("UPDATE candidatos SET votos = votos + ? WHERE id = ?", 
                   (puntos, candidato_id))

    conn.commit()
    conn.close()

    return jsonify({"status": "ok", "mensaje": "Voto Borda registrado correctamente"}), 201

# Obtener resultados de una sala (conteo en tiempo real)
@app.route("/api/obtener_resultados", methods=["GET"])
def obtener_resultados():
    """
    Parámetro GET:
      /api/obtener_resultados?sala_id=1
    Devuelve el estado actual de la sala y el conteo de votos por candidato.
    """
    sala_id = request.args.get("sala_id", type=int)
    if not sala_id:
        return jsonify({"error": "Debe incluir sala_id"}), 400

    conn = get_db_connection()
    cur = conn.cursor()
    cur.execute("SELECT * FROM salas WHERE id = ?", (sala_id,))
    sala = cur.fetchone()
    if not sala:
        conn.close()
        return jsonify({"error": "Sala no encontrada"}), 404

    # Obtener votos y porcentajes
    cur.execute("SELECT id, nombre, votos FROM candidatos WHERE sala_id = ?", (sala_id,))
    candidatos = [dict(row) for row in cur.fetchall()]
    total_votos = sum(c["votos"] for c in candidatos)
    for c in candidatos:
        c["porcentaje"] = round((c["votos"] / total_votos) * 100, 2) if total_votos > 0 else 0.0

    # Ordenar de mayor a menor
    candidatos.sort(key=lambda x: x["votos"], reverse=True)
    ganador = candidatos[0]["nombre"] if candidatos else None
    conn.close()

    return jsonify({
        "status": "ok",
        "sala": {
            "id": sala["id"],
            "nombre": sala["nombre"],
            "codigo": sala["codigo"],
            "metodo": sala["metodo"],
            "estado": sala["estado"]
        },
        "candidatos": candidatos,
        "total_votos": total_votos,
        "ganador_actual": ganador
    }), 200
    
# Ruta principal que sirve el frontend
@app.route("/")
def index():
    return render_template("index.html")


# Ejecutar app
if __name__ == "__main__":
    print("Iniciando Flask...")
    port = int(os.environ.get("PORT", 5000))
    app.run(host='0.0.0.0', port=port, debug=False)



        
