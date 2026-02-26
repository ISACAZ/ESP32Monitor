const $tempValue = document.getElementById("tempValue");
const $humidValue = document.getElementById("humidValue");
const $ledValue = document.getElementById("ledValue");
const $tempBar = document.getElementById("tempBar");
const $humidBar = document.getElementById("humidBar");
const $ledIndicator = document.getElementById("ledIndicator");
const $statusDot = document.getElementById("statusDot");
const $statusText = document.getElementById("statusText");
const $logBody = document.getElementById("logBody");
const $btnClear = document.getElementById("btnClear");

let tempData = [];
let humidData = [];
let events = [];

const BADGE_CLASS = {
    TEMP: "badge-temp",
    HUMID: "badge-humid",
    LED: "badge-led",
    SYSTEM: "badge-system",
};


function makeChartOptions(label) {
    return {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: "index", intersect: false },
        plugins: {
            legend: { display: false },
            tooltip: {
                backgroundColor: "rgba(17, 24, 39, 0.95)",
                titleColor: "#f1f5f9",
                bodyColor: "#94a3b8",
                borderColor: "rgba(99, 102, 241, 0.2)",
                borderWidth: 1,
                cornerRadius: 8,
                padding: 10,
                titleFont: { family: "'Inter', sans-serif", weight: "600" },
                bodyFont: { family: "'JetBrains Mono', monospace", size: 12 },
                displayColors: false,
                callbacks: {
                    label: (ctx) => `${label}: ${ctx.parsed.y.toFixed(1)}`,
                },
            },
        },
        scales: {
            x: {
                type: "time",
                time: {
                    unit: "minute",
                    displayFormats: { minute: "HH:mm", second: "HH:mm:ss" },
                    tooltipFormat: "HH:mm:ss",
                },
                grid: { color: "rgba(255, 255, 255, 0.04)", drawBorder: false },
                ticks: {
                    color: "#64748b",
                    font: { size: 11, family: "'Inter', sans-serif" },
                    maxTicksLimit: 8,
                },
            },
            y: {
                grid: { color: "rgba(255, 255, 255, 0.04)", drawBorder: false },
                ticks: {
                    color: "#64748b",
                    font: { size: 11, family: "'Inter', sans-serif" },
                },
            },
        },
        animation: { duration: 0 },
    };
}

const tempChart = new Chart(document.getElementById("tempChart"), {
    type: "line",
    data: {
        datasets: [{
            label: "Temperature (°C)",
            data: tempData,
            borderColor: "#f97316",
            backgroundColor: "rgba(249, 115, 22, 0.08)",
            borderWidth: 2.5,
            pointRadius: 0,
            pointHoverRadius: 5,
            pointHoverBackgroundColor: "#f97316",
            fill: true,
            tension: 0.35,
        }],
    },
    options: makeChartOptions("Temperature (°C)"),
});

const humidChart = new Chart(document.getElementById("humidChart"), {
    type: "line",
    data: {
        datasets: [{
            label: "Humidity (%)",
            data: humidData,
            borderColor: "#06b6d4",
            backgroundColor: "rgba(6, 182, 212, 0.08)",
            borderWidth: 2.5,
            pointRadius: 0,
            pointHoverRadius: 5,
            pointHoverBackgroundColor: "#06b6d4",
            fill: true,
            tension: 0.35,
        }],
    },
    options: makeChartOptions("Humidity (%)"),
});

function trimData(arr) {
    const cutoff = Date.now() - CHART_WINDOW_MS;
    const filtered = arr.filter((d) => d.x > cutoff);
    return filtered.length > MAX_POINTS ? filtered.slice(-MAX_POINTS) : filtered;
}

function popValue(el) {
    el.classList.remove("pop");
    void el.offsetWidth; // trigger reflow
    el.classList.add("pop");
}

function formatTime(isoStr) {
    const d = new Date(isoStr);
    return d.toLocaleTimeString("en-GB", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
    });
}

function renderLog() {
    if (events.length === 0) {
        $logBody.innerHTML = '<tr class="log-empty"><td colspan="3">Waiting for data…</td></tr>';
        return;
    }

    const fragment = document.createDocumentFragment();
    for (const e of events) {
        const tr = document.createElement("tr");
        const tdTime = document.createElement("td");
        tdTime.textContent = formatTime(e.server_ts);

        const tdType = document.createElement("td");
        const badge = document.createElement("span");
        badge.className = "type-badge " + (BADGE_CLASS[e.type] || "");
        badge.textContent = e.type;
        tdType.appendChild(badge);

        const tdValue = document.createElement("td");
        tdValue.textContent = e.value;

        tr.append(tdTime, tdType, tdValue);
        fragment.appendChild(tr);
    }
    $logBody.innerHTML = "";
    $logBody.appendChild(fragment);
}

function updateCharts() {
    tempChart.data.datasets[0].data = tempData;
    humidChart.data.datasets[0].data = humidData;
    tempChart.update("none");
    humidChart.update("none");
}

function processEntry(entry) {
    const t = new Date(entry.server_ts).getTime();
    const v = parseFloat(entry.value);

    if (entry.type === "TEMP" && !isNaN(v)) {
        $tempValue.textContent = v.toFixed(1);
        popValue($tempValue);
        const pct = Math.min(100, Math.max(0, (v / 50) * 100));
        $tempBar.style.width = pct + "%";
        tempData.push({ x: t, y: v });
        tempData = trimData(tempData);
    } else if (entry.type === "HUMID" && !isNaN(v)) {
        $humidValue.textContent = v.toFixed(1);
        popValue($humidValue);
        const pct = Math.min(100, Math.max(0, v));
        $humidBar.style.width = pct + "%";
        humidData.push({ x: t, y: v });
        humidData = trimData(humidData);
    } else if (entry.type === "LED") {
        const isOn = entry.value === "1";
        $ledValue.textContent = isOn ? "ON" : "OFF";
        $ledValue.style.color = isOn ? "var(--accent-led-on)" : "var(--accent-led-off)";
        popValue($ledValue);
        $ledIndicator.classList.remove("led-on", "led-off");
        $ledIndicator.classList.add(isOn ? "led-on" : "led-off");
    }

    events.unshift(entry);
    if (events.length > MAX_LOG_ROWS) events.length = MAX_LOG_ROWS;
    renderLog();

    updateCharts();
}

const socket = io(window.location.origin, {
    transports: ["polling", "websocket"],
});

socket.on("connect", () => {
    $statusDot.className = "status-dot connected";
    $statusText.textContent = "Connected";

    // Load history on connect
    fetch("/api/history")
        .then((r) => r.json())
        .then((history) => {
            let lastT = null, lastH = null, lastL = null;

            for (const entry of history) {
                const t = new Date(entry.server_ts).getTime();
                const v = parseFloat(entry.value);

                if (entry.type === "TEMP" && !isNaN(v)) {
                    tempData.push({ x: t, y: v });
                    lastT = v;
                } else if (entry.type === "HUMID" && !isNaN(v)) {
                    humidData.push({ x: t, y: v });
                    lastH = v;
                } else if (entry.type === "LED") {
                    lastL = entry.value === "1";
                }
            }

            if (lastT !== null) {
                $tempValue.textContent = lastT.toFixed(1);
                $tempBar.style.width = Math.min(100, Math.max(0, (lastT / 50) * 100)) + "%";
            }
            if (lastH !== null) {
                $humidValue.textContent = lastH.toFixed(1);
                $humidBar.style.width = Math.min(100, Math.max(0, lastH)) + "%";
            }
            if (lastL !== null) {
                $ledValue.textContent = lastL ? "ON" : "OFF";
                $ledValue.style.color = lastL ? "var(--accent-led-on)" : "var(--accent-led-off)";
                $ledIndicator.classList.remove("led-on", "led-off");
                $ledIndicator.classList.add(lastL ? "led-on" : "led-off");
            }

            events = history.slice(-20).reverse();
            renderLog();
            updateCharts();
        })
        .catch(console.error);
});

socket.on("disconnect", () => {
    $statusDot.className = "status-dot disconnected";
    $statusText.textContent = "Connecting…";
});

socket.on("sensor_data", (data) => processEntry(data));

$btnClear.addEventListener("click", () => {
    events = [];
    renderLog();
});
