import argparse
import time
import random
import threading
from collections import deque
from datetime import datetime

from flask import Flask, jsonify, send_from_directory
from flask_socketio import SocketIO
import os


BASE_DIR = os.path.dirname(os.path.abspath(__file__))
app = Flask(__name__, static_folder=os.path.join(BASE_DIR, "static"), static_url_path="")
app.config["SECRET_KEY"] = "esp32-monitor-secret"
socketio = SocketIO(app, cors_allowed_origins="*", async_mode="threading")

MAX_HISTORY = 600
data_history = deque(maxlen=MAX_HISTORY)

latest = {"temp": None, "humid": None, "led": None}


@app.route("/")
def serve_index():
    """Serve the main dashboard page."""
    return send_from_directory(app.static_folder, "index.html")


@app.route("/api/history")
def api_history():
    """Return buffered sensor history as JSON."""
    return jsonify(list(data_history))


@app.route("/api/ports")
def api_ports():
    """List available serial ports."""
    try:
        import serial.tools.list_ports
        ports = [{"device": p.device, "description": p.description}
                 for p in serial.tools.list_ports.comports()]
    except Exception:
        ports = []
    return jsonify(ports)


@app.route("/api/latest")
def api_latest():
    return jsonify(latest)



# Serial reader


def serial_reader(port: str, baud: int):
    import serial

    while True:
        try:
            ser = serial.Serial(port, baud, timeout=2)
            print(f"[Serial] Connected to {port} @ {baud}")
            while True:
                raw = ser.readline()
                if not raw:
                    continue
                line = raw.decode("utf-8", errors="replace").strip()
                if not line:
                    continue
                process_line(line)
        except serial.SerialException as e:
            print(f"[Serial] Error: {e} — retrying in 3 s …")
            time.sleep(3)
        except Exception as e:
            print(f"[Serial] Unexpected error: {e} — retrying in 3 s …")
            time.sleep(3)


def process_line(line: str):
    parts = line.split(",")
    if len(parts) < 3:
        return

    esp_ts = parts[0].strip()
    dtype = parts[1].strip().upper()
    value = parts[2].strip()

    now = datetime.now().isoformat()

    entry = {
        "esp_ts": esp_ts,
        "server_ts": now,
        "type": dtype,
        "value": value,
    }

    # Update latest
    if dtype == "TEMP":
        try:
            latest["temp"] = float(value)
        except ValueError:
            latest["temp"] = None
    elif dtype == "HUMID":
        try:
            latest["humid"] = float(value)
        except ValueError:
            latest["humid"] = None
    elif dtype == "LED":
        latest["led"] = value

    data_history.append(entry)
    socketio.emit("sensor_data", entry)



if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="ESP32 Monitor Server")
    parser.add_argument("--port", help="See in Device Management")
    parser.add_argument("--baud", type=int, default=115200, help="Baud rate (default: 115200)")
    parser.add_argument("--host", default="0.0.0.0", help="Server host (default: 0.0.0.0)")
    parser.add_argument("--web-port", type=int, default=5000, help="Web server port (default: 5000)")
    args = parser.parse_args()

    print(f"[Serial] Will read from {args.port} @ {args.baud}")
    t = threading.Thread(target=serial_reader, args=(args.port, args.baud), daemon=True)
    t.start()

    print(f"[Web] Dashboard running on http://localhost:{args.web_port}")
    socketio.run(app, host=args.host, port=args.web_port, debug=False, allow_unsafe_werkzeug=True)
