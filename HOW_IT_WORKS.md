# 📚 ESP32 Monitor — How It Works (Learning Guide)

This document explains **every part** of the ESP32 Monitor project so you can understand
how real-time web dashboards work. Read it from top to bottom!

---

## 🏗️ The Big Picture

```
┌──────────┐      USB Serial       ┌──────────────────────────────────────────┐
│  ESP32   │  ──── CSV data ────>  │ Python Backend         (server.py)      │
│ (Arduino)│    COM5 @ 115200      │                                          │
│          │                       │  ┌─────────────┐   ┌──────────────────┐  │
│ SHT21    │    1441594,TEMP,25.7  │  │ Serial      │   │ Flask Web Server │  │
│ Sensor   │    1441594,HUMID,71.8 │  │ Reader      │──>│ (port 5000)      │  │
│ Touch    │    1442479,LED,1      │  │ (thread)    │   │                  │  │
│ Sensor   │                       │  └─────────────┘   │ • Serves HTML    │  │
└──────────┘                       │                    │ • REST API       │  │
                                   │                    │ • WebSocket push │  │
                                   │                    └──────┬───────────┘  │
                                   └───────────────────────────┼──────────────┘
                                                               │
                                                     HTTP + WebSocket
                                                               │
                                                    ┌──────────▼──────────┐
                                                    │  Browser            │
                                                    │  (index.html)       │
                                                    │                     │
                                                    │  • Live sensor      │
                                                    │    cards            │
                                                    │  • Chart.js graphs  │
                                                    │  • Event log table  │
                                                    └─────────────────────┘
```

**Single server architecture:**
- Python reads USB serial data (browsers can't access USB ports for security reasons).
- Flask serves **both** the HTML/CSS/JS files **and** the REST + WebSocket APIs.
- Everything runs on **one port (5000)** — no CORS, no proxy, no npm needed.

---

## 📁 Project Structure

```
ESP32-Monitor/
├── server.py          ← Python backend (reads serial + serves everything)
├── requirements.txt   ← Python libraries needed
├── static/            ← Frontend files (WHAT THE USER SEES)
│   ├── index.html     ← Dashboard HTML structure
│   ├── style.css      ← All styles (dark theme, cards, charts, animations)
│   └── app.js         ← ⭐ JavaScript logic (Socket.IO + Chart.js + DOM updates)
└── test_e2e.py        ← End-to-end test script
```

---

# Part 1: Python Backend (server.py)

## 1.1 — Why Flask + SocketIO?

```python
from flask import Flask, jsonify, send_from_directory
from flask_socketio import SocketIO
```

- **Flask** = A simple Python web framework. It lets us create API endpoints
  (URLs that return data) AND serve static files (HTML, CSS, JS).
- **Flask-SocketIO** = Adds WebSocket support to Flask.

**What is a WebSocket?**
Normal HTTP is like sending a letter — you send a request, get a response, done.
WebSocket is like a phone call — once connected, both sides can talk anytime.
This is why the dashboard updates instantly without refreshing!

```
HTTP (normal):     Browser asks → Server responds → Connection closed
WebSocket:         Browser connects → Both can send data anytime → Stays open
```

## 1.2 — App Configuration

```python
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
app = Flask(__name__, static_folder=os.path.join(BASE_DIR, "static"), static_url_path="")
app.config["SECRET_KEY"] = "esp32-monitor-secret"
socketio = SocketIO(app, cors_allowed_origins="*", async_mode="threading")
```

- `Flask(__name__, static_folder=..., static_url_path="")` — Creates the web app
  and tells Flask to serve files from the `static/` folder. Setting `static_url_path=""`
  means files are served at the root URL (e.g., `/style.css` instead of `/static/style.css`).
- `SECRET_KEY` — Required by Flask for security (sessions, cookies).
- `cors_allowed_origins="*"` — **CORS** = Cross-Origin Resource Sharing.
  The `"*"` allows connections from any origin (useful if testing from different devices).
- `async_mode="threading"` — Tells SocketIO to use Python threads. This means
  the serial reader can run in a background thread while the web server handles
  HTTP requests in the main thread.

## 1.3 — Serving the Frontend

```python
@app.route("/")
def serve_index():
    return send_from_directory(app.static_folder, "index.html")
```

When you visit `http://localhost:5000`, Flask returns `index.html`.
The browser then automatically requests `style.css` and `app.js` (via `<link>`
and `<script>` tags in the HTML), and Flask serves those from `static/` too.

## 1.4 — Data Storage (In-Memory Buffer)

```python
MAX_HISTORY = 600
data_history = deque(maxlen=MAX_HISTORY)
latest = {"temp": None, "humid": None, "led": None}
```

- `deque(maxlen=600)` — A **circular buffer**. It stores the last 600 entries.
  When it's full and you add a new item, the oldest item is automatically removed.
  At 1 reading every 2 seconds, 600 entries = 20 minutes of history.
- `latest` — Stores only the most recent values for quick access.

**Why not a database?** For this project, we only need the last ~10 minutes
of data. A database would be overkill. The deque is fast, simple, and stored
in RAM.

## 1.5 — REST API Endpoints

```python
@app.route("/api/history")
def api_history():
    return jsonify(list(data_history))
```

- `@app.route("/api/history")` — This is a **decorator**. It tells Flask:
  "When someone visits /api/history, run this function."
- `jsonify()` — Converts Python data to JSON format (what JavaScript understands).
- When the frontend first loads, it calls this endpoint to get all existing data
  and populate the charts immediately.

**The other endpoints:**
- `/api/ports` — Lists available COM ports (USB devices)
- `/api/latest` — Returns just the most recent temp/humid/led values

## 1.6 — Serial Reader (Background Thread)

```python
def serial_reader(port: str, baud: int):
    import serial
    while True:
        try:
            ser = serial.Serial(port, baud, timeout=2)
            while True:
                raw = ser.readline()
                line = raw.decode("utf-8", errors="replace").strip()
                if line:
                    process_line(line)
        except serial.SerialException as e:
            time.sleep(3)  # retry after 3 seconds
```

- `serial.Serial(port, baud)` — Opens the USB serial connection to ESP32.
  Same as what Arduino Serial Monitor does!
- `ser.readline()` — Reads one line (waits until it sees `\n`).
- `timeout=2` — If no data arrives in 2 seconds, `readline()` returns empty
  instead of waiting forever.
- `while True` with `try/except` — If the ESP32 disconnects, it catches the
  error and retries every 3 seconds instead of crashing.

**Why a background thread?** The web server needs to handle browser requests
on the main thread. The serial reader runs in a separate thread so both can
work simultaneously.

## 1.7 — Parsing CSV and Broadcasting

```python
def process_line(line: str):
    parts = line.split(",")           # "1441594,TEMP,25.7" → ["1441594", "TEMP", "25.7"]
    esp_ts = parts[0].strip()         # "1441594" (millis from ESP32)
    dtype = parts[1].strip().upper()  # "TEMP"
    value = parts[2].strip()          # "25.7"

    entry = {
        "esp_ts": esp_ts,
        "server_ts": datetime.now().isoformat(),  # Server's clock time
        "type": dtype,
        "value": value,
    }

    data_history.append(entry)        # Save to buffer
    socketio.emit("sensor_data", entry)  # ⭐ Push to ALL connected browsers
```

- `line.split(",")` — Splits the CSV string by commas.
- `socketio.emit("sensor_data", entry)` — **This is the magic!** It sends the
  data to every connected browser instantly via WebSocket. The browser doesn't
  need to ask — the server pushes it.

## 1.8 — Starting the Server

```python
if __name__ == "__main__":
    t = threading.Thread(target=serial_reader, args=(args.port, args.baud), daemon=True)
    t.start()
    socketio.run(app, host="0.0.0.0", port=5000)
```

- `if __name__ == "__main__"` — Only runs when you execute `python server.py`
  directly (not when imported).
- `daemon=True` — The thread will automatically stop when the main program exits.
- `host="0.0.0.0"` — Listen on all network interfaces (not just localhost),
  so other devices on your network can also access the dashboard.

---

# Part 2: Frontend (HTML + CSS + JavaScript)

## 2.1 — How It Works Without a Framework

Instead of React/Next.js, we use the **browser's built-in APIs** directly:

| React Concept | Vanilla JS Equivalent |
|---|---|
| `useState()` | Regular variables + manual DOM updates |
| `useEffect()` | Code runs when the `<script>` loads |
| JSX `<div>` | `document.createElement("div")` |
| Component re-render | Directly update `element.textContent` |
| CSS Modules | Regular CSS class names |

**The trade-off:** We write more code to update the DOM manually, but we have
**zero dependencies** to install — no npm, no node_modules, no build step.

## 2.2 — index.html (The Page Structure)

```html
<header class="header">
    <h1 class="title">ESP32 Monitor</h1>
    <div class="connection-badge">
        <span id="statusDot" class="status-dot disconnected"></span>
        <span id="statusText">Connecting…</span>
    </div>
</header>
```

- Every dynamic element has an **`id`** attribute (like `id="tempValue"`) so
  JavaScript can find and update it.
- The page structure mirrors the original: header, 3 sensor cards, 2 charts,
  event log table, and footer.

**CDN scripts at the bottom:**
```html
<script src="https://cdn.socket.io/4.7.5/socket.io.min.js"></script>
<script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js"></script>
<script src="https://cdn.jsdelivr.net/npm/chartjs-adapter-date-fns@3.0.0/dist/chartjs-adapter-date-fns.bundle.min.js"></script>
<script src="/app.js"></script>
```

- **Socket.IO** client — connects to the Flask-SocketIO backend
- **Chart.js** — draws the line charts
- **chartjs-adapter-date-fns** — lets Chart.js understand time-based X axes
- These are loaded from **CDN** (Content Delivery Network) — fast external hosting,
  no need to install anything locally.

## 2.3 — style.css (The Design)

### CSS Custom Properties (Variables)

```css
:root {
    --bg-primary: #0a0e1a;
    --accent-temp: #f97316;
    --accent-humid: #06b6d4;
    --font-main: 'Inter', sans-serif;
}
```

CSS variables (also called "custom properties") let you define colors and
values once, then reuse them everywhere. Change `--bg-primary` in one place
and the entire app updates.

### Glassmorphism Effect

```css
.card {
    background: rgba(17, 24, 39, 0.7);     /* Semi-transparent */
    backdrop-filter: blur(16px);            /* Blur whatever is behind */
    border: 1px solid rgba(99, 102, 241, 0.15);  /* Subtle border */
}
```

This creates the frosted-glass look popular in modern UI design.

### Animations

```css
@keyframes pulse-dot {
    0%, 100% { opacity: 1; }
    50% { opacity: 0.4; }
}

.connected {
    animation: pulse-dot 2s infinite;  /* Green dot pulses when connected */
}
```

`@keyframes` defines how an animation progresses over time.
`animation` applies it to an element — here, the connection status dot
pulsates to show the connection is alive.

## 2.4 — app.js (The Brain)

### Getting DOM References

```javascript
const $tempValue = document.getElementById("tempValue");
const $humidValue = document.getElementById("humidValue");
const $ledValue = document.getElementById("ledValue");
```

`document.getElementById()` finds an HTML element by its `id` and returns
a reference we can use to update it later. The `$` prefix is just a naming
convention to mark DOM element variables.

### Creating Charts

```javascript
const tempChart = new Chart(document.getElementById("tempChart"), {
    type: "line",
    data: {
        datasets: [{
            label: "Temperature (°C)",
            data: tempData,          // Array of {x: timestamp, y: value}
            borderColor: "#f97316",
            fill: true,
            tension: 0.35,           // Makes the line smooth/curved
        }],
    },
    options: { /* axis config, tooltip styling, etc. */ },
});
```

Chart.js takes a `<canvas>` element and draws a chart on it. We create two
charts — one for temperature, one for humidity. The `data` array is passed
by reference, so when we push new points and call `chart.update()`, the
chart redraws.

### Socket.IO Connection

```javascript
const socket = io(window.location.origin, {
    transports: ["polling", "websocket"],
});

socket.on("connect", () => {
    $statusDot.className = "status-dot connected";
    $statusText.textContent = "Connected";

    fetch("/api/history")
        .then((r) => r.json())
        .then((history) => { /* populate charts from history */ });
});

socket.on("sensor_data", (data) => processEntry(data));
```

- `io(window.location.origin)` — Connects to the same server that served the page
  (port 5000). No CORS issues since everything is on the same origin!
- `socket.on("connect", ...)` — When connected, update the status badge and
  fetch historical data to fill the charts.
- `socket.on("sensor_data", ...)` — When the server pushes new sensor data,
  process it immediately.

### Processing Incoming Data

```javascript
function processEntry(entry) {
    const v = parseFloat(entry.value);

    if (entry.type === "TEMP" && !isNaN(v)) {
        $tempValue.textContent = v.toFixed(1);  // Update the card
        popValue($tempValue);                     // Trigger pop animation
        tempData.push({ x: timestamp, y: v });    // Add chart point
        tempData = trimData(tempData);             // Keep last 10 min
    }

    events.unshift(entry);           // Add to event log (newest first)
    renderLog();                      // Rebuild the log table
    updateCharts();                   // Redraw charts
}
```

This is the core of the real-time update loop:
1. Parse the incoming value
2. Update the card text directly (`element.textContent = ...`)
3. Add the data point to the chart array
4. Trim old data beyond 10 minutes
5. Update the event log table
6. Redraw charts

### Pop Animation (Value Change Feedback)

```javascript
function popValue(el) {
    el.classList.remove("pop");
    void el.offsetWidth;          // Force browser to "notice" the removal
    el.classList.add("pop");      // Re-add triggers the animation again
}
```

This makes the value briefly scale up when it changes. The trick with
`void el.offsetWidth` forces a **browser reflow** — without it, removing
and re-adding the class in the same frame would be ignored.

### Rendering the Event Log

```javascript
function renderLog() {
    const fragment = document.createDocumentFragment();
    for (const e of events) {
        const tr = document.createElement("tr");
        // ... create td elements ...
        fragment.appendChild(tr);
    }
    $logBody.innerHTML = "";
    $logBody.appendChild(fragment);
}
```

- `document.createDocumentFragment()` — A lightweight container to build
  DOM elements off-screen. This is more efficient than adding rows one-by-one,
  which would cause the browser to re-render after each addition.
- We rebuild the entire `<tbody>` each time. For ≤100 rows, this is fast enough.

---

# Part 3: Key Concepts Summary

| Concept | What it does | Where it's used |
|---------|-------------|-----------------|
| **Serial Port** | USB communication with ESP32 | `server.py` — pyserial |
| **WebSocket** | Real-time push from server to browser | Socket.IO (both sides) |
| **REST API** | Request/response data fetching | Flask routes, `fetch()` |
| **DOM Manipulation** | Directly update HTML elements | `app.js` — `getElementById()`, `.textContent` |
| **Chart.js** | Draw line charts on `<canvas>` | `app.js` — temperature & humidity graphs |
| **CSS Variables** | Reusable design tokens | `style.css` — `:root { --color: ... }` |
| **CSS Animations** | Visual feedback (pulse, pop, fade) | `style.css` — `@keyframes` |
| **CDN** | Load libraries without npm install | `<script src="cdn.jsdelivr.net/...">` |
| **DocumentFragment** | Efficient batch DOM updates | `app.js` — `renderLog()` |
| **Circular Buffer** | Fixed-size data storage | `deque(maxlen=600)` in `server.py` |
| **Threading** | Run serial reader + web server together | `threading.Thread` in `server.py` |

---

# Part 4: Data Flow (Step by Step)

```
1. ESP32 reads SHT21 sensor → Serial.println("1441594,TEMP,25.7")

2. Python serial_reader thread reads the line from COM5

3. process_line() parses it → { type: "TEMP", value: "25.7", server_ts: "..." }

4. data_history.append(entry)     ← saved to buffer
   socketio.emit("sensor_data")   ← pushed to all browsers

5. Browser receives "sensor_data" event via WebSocket

6. processEntry() runs → $tempValue.textContent = "25.7"

7. tempData.push({x: timestamp, y: 25.7}) → updateCharts()

8. Chart.js redraws the graph, pop animation plays on the value

9. The user sees the temperature update and a new point on the chart! ✨
```

---

# Part 5: How to Run

```bash
# 1. Install Python dependencies (one time only)
pip install -r requirements.txt

# 2. Start the server (replace COM5 with your port)
python server.py --port COM5

# 3. Open in browser
# http://localhost:5000
```

That's it! No npm, no node_modules, no build step. Just Python + a browser.

---

# Part 6: Glossary

- **CSV** — Comma-Separated Values, a simple text format: `value1,value2,value3`
- **JSON** — JavaScript Object Notation: `{"key": "value"}`, the universal data format for web
- **API** — Application Programming Interface, a URL that returns data instead of a web page
- **DOM** — Document Object Model, the browser's tree representation of HTML that JavaScript can manipulate
- **CDN** — Content Delivery Network, external hosting for JS/CSS libraries (fast, reliable, no install)
- **Render** — Drawing/updating the UI on screen
- **Reflow** — Browser recalculating layout after DOM changes
- **Decorator** — In Python, `@app.route(...)` — modifies a function's behavior
- **Circular Buffer** — A fixed-size container that overwrites the oldest data when full
