"""Corvy — Lanza la herramienta oficial de Google Colab en Windows. Su única diferencia: guarda la llave en el almacén de
contraseñas de Windows en varios pedazos, porque entera no cabe.
  colab_run.py has-login            1 si ya hay sesión de Google guardada
  colab_run.py pack <carpeta> <zip> | unpack <zip> <carpeta>
  colab_run.py <orden de colab…>"""
import os
import sys
import zipfile

import keyring
from keyring.backend import KeyringBackend

PART = 1000


class Split(KeyringBackend):
    priority = 10

    def __init__(self, base):
        super().__init__()
        self.base = base

    def get_password(self, service, user):
        n = self.base.get_password(service, f"{user}-n")
        if not n:
            return None
        parts = [self.base.get_password(service, f"{user}-{i}") for i in range(int(n))]
        return None if None in parts else "".join(parts)

    def set_password(self, service, user, secret):
        parts = [secret[i:i + PART] for i in range(0, len(secret), PART)]
        for i, p in enumerate(parts):
            self.base.set_password(service, f"{user}-{i}", p)
        self.base.set_password(service, f"{user}-n", str(len(parts)))

    def delete_password(self, service, user):
        for i in range(int(self.base.get_password(service, f"{user}-n") or 0)):
            self.base.delete_password(service, f"{user}-{i}")
        self.base.delete_password(service, f"{user}-n")


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if sys.platform == "win32":
        keyring.set_keyring(Split(keyring.get_keyring()))
    if cmd == "has-login":
        print(int(bool(keyring.get_password("google-colab-cli", "oauth_token"))))
    elif cmd == "pack":
        with zipfile.ZipFile(sys.argv[3], "w", zipfile.ZIP_DEFLATED) as z:
            for root, _, files in os.walk(sys.argv[2]):
                for f in files:
                    p = os.path.join(root, f)
                    z.write(p, os.path.relpath(p, sys.argv[2]))
    elif cmd == "unpack":
        with zipfile.ZipFile(sys.argv[2]) as z:
            z.extractall(sys.argv[3])
    else:
        from colab_cli.cli import app
        sys.argv[0] = "colab"
        app()
