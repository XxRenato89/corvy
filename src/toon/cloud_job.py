"""Corvy — Se ejecuta en la máquina de Google Colab: prepara Chrome y Node, dibuja los tramos y los deja en un zip."""
import json
import os
import re
import subprocess
import tarfile
import urllib.request
import zipfile

HOME = "/content/corvy"
os.makedirs(HOME, exist_ok=True)
with zipfile.ZipFile("/content/corvy-in.zip") as z:
    z.extractall(HOME)


def sh(cmd):
    r = subprocess.run(cmd, shell=True, capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError((r.stderr or r.stdout).strip()[-500:])


print("Preparando la máquina", flush=True)
if not os.path.exists("/usr/bin/google-chrome"):
    sh("wget -q -O /tmp/chrome.deb https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb && apt-get -qq update && apt-get -qq install -y /tmp/chrome.deb")
node = "/content/node/bin/node"
if not os.path.exists(node):
    base = "https://nodejs.org/dist/latest-v22.x/"
    name = re.search(r"node-v[\d.]+-linux-x64\.tar\.xz", urllib.request.urlopen(base + "SHASUMS256.txt").read().decode()).group(0)
    urllib.request.urlretrieve(base + name, "/tmp/node.tar.xz")
    with tarfile.open("/tmp/node.tar.xz") as t:
        t.extractall("/content")
    os.rename("/content/" + name[:-7], "/content/node")
# Colab no le dice a Chrome dónde está el controlador de la tarjeta: sin esto dibuja con el procesador.
egl = "/usr/lib64-nvidia/libEGL_nvidia.so.0"
if os.path.exists(egl):
    with open("/content/egl.json", "w") as f:
        json.dump({"file_format_version": "1.0.0", "ICD": {"library_path": egl}}, f)
    os.environ["__EGL_VENDOR_LIBRARY_FILENAMES"] = "/content/egl.json"
env = {**os.environ, "CORVY_BROWSER": "/usr/bin/google-chrome", "LD_LIBRARY_PATH": "/usr/lib64-nvidia:" + os.environ.get("LD_LIBRARY_PATH", "")}
p = subprocess.Popen([node, HOME + "/src/toon/cloud-worker.js", HOME], env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
for line in p.stdout:
    print(line, end="", flush=True)
if p.wait():
    raise RuntimeError("El dibujo falló en la nube.")
with zipfile.ZipFile("/content/corvy-out.zip", "w") as z:
    for f in sorted(os.listdir(HOME + "/out")):
        z.write(f"{HOME}/out/{f}", f)
print("LISTO-NUBE", flush=True)
