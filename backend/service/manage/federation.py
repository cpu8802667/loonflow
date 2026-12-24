import base64
import hashlib
import json
import secrets
from urllib.parse import urlencode, urlsplit

import jwt
import requests
from django.conf import settings
from service.format_response import api_response
from .directory import cache


def endpoint(url, issuer):
    parsed = urlsplit(url)
    if parsed.scheme != "https" or parsed.username or parsed.fragment or not parsed.hostname:
        raise ValueError
    if (
        parsed.netloc not in getattr(settings, "OIDC_ALLOWED_HOSTS", [])
        and parsed.netloc != "login.microsoftonline.com"
    ):
        raise ValueError
    return url


def fetch(url, issuer, **post):
    r = requests.request(
        "POST" if post else "GET", endpoint(url, issuer), timeout=10, allow_redirects=False, data=post or None
    )
    if r.status_code != 200:
        raise ValueError
    return r.json()


def discover(c):
    issuer = c["issuer"]
    doc = fetch(issuer.rstrip("/") + "/.well-known/openid-configuration", issuer)
    if doc["issuer"] != issuer:
        raise ValueError
    for k in ("authorization_endpoint", "token_endpoint", "jwks_uri"):
        endpoint(doc[k], issuer)
    return doc


def begin(c, binding):
    doc = discover(c)
    state, browser, nonce, verifier = [secrets.token_urlsafe(40) for _ in range(4)]
    state = "lf_" + state
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    params = dict(
        client_id=c["client"],
        redirect_uri=c["redirect"],
        scope=c.get("scope") or "openid profile email",
        response_type="code",
        state=state,
        nonce=nonce,
        code_challenge=challenge,
        code_challenge_method="S256",
    )
    cache().setex("oidc:" + state, 300, json.dumps([browser, binding, nonce, verifier]))
    url = doc["authorization_endpoint"]
    response = api_response(0, "", dict(auth_url=url + ("&" if "?" in url else "?") + urlencode(params)))
    response.set_cookie(
        "lf_oidc",
        browser,
        max_age=300,
        secure=c["redirect"].startswith("https:"),
        httponly=True,
        samesite="Lax",
    )
    return response


def consume(request):
    state = request.GET["state"]
    key = "oidc:" + state
    with cache().pipeline() as pipe:
        raw, _ = pipe.get(key).delete(key).execute()
    browser, binding, nonce, verifier = json.loads(raw)
    if not secrets.compare_digest(browser, request.COOKIES["lf_oidc"]):
        raise ValueError
    return binding, nonce, verifier


def exchange(c, secret, code, nonce, verifier):
    doc = discover(c)
    issuer = c["issuer"]
    tokens = fetch(
        doc["token_endpoint"],
        issuer,
        grant_type="authorization_code",
        code=code,
        client_id=c["client"],
        client_secret=secret,
        redirect_uri=c["redirect"],
        code_verifier=verifier,
    )
    token = tokens["id_token"]
    header = jwt.get_unverified_header(token)
    keys = fetch(doc["jwks_uri"], issuer)["keys"]
    (key,) = [
        k
        for k in keys
        if k.get("kid") == header.get("kid")
        and k.get("use", "sig") == "sig"
        and k.get("kty") == "RSA"
        and k.get("alg", "RS256") == "RS256"
    ]
    claims = jwt.decode(
        token,
        jwt.algorithms.RSAAlgorithm.from_jwk(key),
        algorithms=["RS256"],
        issuer=issuer,
        audience=c["client"],
        options={"require": ["exp", "iat", "sub", "nonce"]},
    )
    if claims["nonce"] != nonce or claims.get("azp", c["client"]) != c["client"] or not claims["sub"]:
        raise ValueError
    if isinstance(claims["aud"], list) and len(claims["aud"]) > 1 and "azp" not in claims:
        raise ValueError
    return claims, tokens
