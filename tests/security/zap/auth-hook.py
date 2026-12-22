"""Hook des scans ZAP (zap-api-scan.py --hook) : authentification par jeton Keycloak.

Le jeton d'un compte de test est obtenu par le client collector-tests (grant password,
réservé aux tests), puis ajouté en en-tête Authorization par une règle du Replacer de ZAP,
limitée à l'hôte scanné. Les jetons du realm vivent 5 minutes : il est renouvelé toutes
les 4 minutes pendant le scan. Il n'est jamais écrit sur disque ni dans les rapports.

Variables : ZAP_TOKEN_URL (point de terminaison token du realm), ZAP_TEST_USER,
ZAP_TEST_PASSWORD, ZAP_AUTH_HOST (hôte auquel le jeton est envoyé), ZAP_CA_FILE (facultatif,
autorité qui signe le certificat de Keycloak).
"""

import json
import os
import re
import ssl
import threading
import urllib.parse
import urllib.request

RULE = "jeton-keycloak"
REFRESH_SECONDS = 240


def _token():
    context = ssl.create_default_context(cafile=os.environ.get("ZAP_CA_FILE") or None)
    data = urllib.parse.urlencode(
        {
            "client_id": "collector-tests",
            "grant_type": "password",
            "username": os.environ["ZAP_TEST_USER"],
            "password": os.environ["ZAP_TEST_PASSWORD"],
        }
    ).encode()
    request = urllib.request.Request(os.environ["ZAP_TOKEN_URL"], data=data)  # NOSONAR adresse fournie par le lanceur du scan
    with urllib.request.urlopen(request, context=context, timeout=30) as response:
        return json.load(response)["access_token"]


def _install(zap):
    token = _token()
    zap.replacer.remove_rule(RULE)
    zap.replacer.add_rule(
        description=RULE,
        enabled="true",
        matchtype="REQ_HEADER",
        matchregex="false",
        matchstring="Authorization",
        replacement="Bearer " + token,
        url="https?://" + re.escape(os.environ["ZAP_AUTH_HOST"]) + "(:[0-9]+)?/.*",
    )


def zap_started(zap, target):
    _install(zap)

    def refresh():
        while not stop.wait(REFRESH_SECONDS):
            try:
                _install(zap)
            except Exception as error:  # le scan continue ; le jeton suivant sera réessayé
                print("Renouvellement du jeton impossible :", error)

    stop = threading.Event()
    threading.Thread(target=refresh, daemon=True).start()
