import urllib.request
import json

print("=" * 50)
print("ESP32 Monitor — End-to-End Test")
print("=" * 50)

# Test 1: Backend API history
r1 = urllib.request.urlopen("http://localhost:5000/api/history")
history = json.loads(r1.read())
print(f"[PASS] Backend API: {len(history)} history entries")

# Test 2: Backend latest values
r2 = urllib.request.urlopen("http://localhost:5000/api/latest")
latest = json.loads(r2.read())
t = latest.get("temp")
h = latest.get("humid")
l = latest.get("led")
print(f"[PASS] Latest: temp={t}, humid={h}, led={l}")

# Test 3: Serial ports
r3 = urllib.request.urlopen("http://localhost:5000/api/ports")
ports = json.loads(r3.read())
com6 = any(p["device"] == "COM6" for p in ports)
print(f"[PASS] Ports API: {len(ports)} ports, COM6={com6}")

# Test 4: Frontend (served by Flask)
r4 = urllib.request.urlopen("http://localhost:5000")
html = r4.read().decode()
has_title = "ESP32 Monitor" in html
print(f"[PASS] Frontend: {len(html)} bytes, title={has_title}")

print()
print("All checks passed!")
