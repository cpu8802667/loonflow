"""SP initiated logins. Only the configured public origin is used in return URLs."""

import json
import secrets
from urllib.parse import urlsplit, urlencode

import requests
from django.conf import settings
from service.format_response import api_response
from apps.manage.models import IdentitySource
from .directory import cache

CALLBACK = "/api/v1.0/manage/auth/enterprise"


def checked(url):
    u = urlsplit(url)
    if (
        u.scheme != "https"
        or u.netloc not in settings.SSO_ALLOWED_HOSTS
        or u.username
        or u.query
        or u.fragment
        or "\\" in url
    ):
        raise ValueError
    return url.rstrip("/")


def callback():
    origin = settings.SSO_PUBLIC_ORIGIN
    if not origin.startswith("https://") or urlsplit(origin).path:
        raise ValueError
    return origin + CALLBACK


def saml(c, post=None):
    from onelogin.saml2.auth import OneLogin_Saml2_Auth
    from cryptography import x509

    x509.load_pem_x509_certificate(c["cert"].encode())
    url = urlsplit(callback())
    req = dict(https="on", http_host=url.netloc, script_name=url.path, get_data={}, post_data=post or {})
    if not c["client"] or not c["entity"]:
        raise ValueError
    return OneLogin_Saml2_Auth(
        req,
        old_settings={
            "strict": True,
            "debug": False,
            "sp": {"entityId": c["client"], "assertionConsumerService": {"url": callback()}},
            "idp": {
                "entityId": c["entity"],
                "singleSignOnService": {"url": checked(c["issuer"])},
                "x509cert": c["cert"],
            },
            "security": {
                "wantAssertionsSigned": True,
                "rejectDeprecatedAlgorithm": True,
                "wantAttributeStatement": False,
                "wantNameId": True,
            },
        },
    )


def validate(kind, c):
    checked(c["issuer"])
    callback()
    if kind == "saml":
        saml(c)


def begin_login(source):
    c = source.config
    state, browser = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
    rid = None
    if source.kind == "cas":
        service = callback() + "?" + urlencode({"state": state})
        url = checked(c["issuer"]) + "/login?" + urlencode({"service": service})
    else:
        auth = saml(c)
        url = auth.login(return_to=state)
        rid = auth.get_last_request_id()
    cache().setex(
        "enterprise:" + state, 300, json.dumps([str(source.pk), str(source.revision), browser, rid])
    )
    response = api_response(0, "", dict(auth_url=url))
    response.set_cookie("lf_enterprise", browser, max_age=300, secure=True, httponly=True, samesite="None")
    return response


def cas_identity(c, state, ticket):
    if not ticket.startswith("ST-"):
        raise ValueError
    service = callback() + "?" + urlencode({"state": state})
    r = requests.get(
        checked(c["issuer"]) + "/p3/serviceValidate",
        params=dict(service=service, ticket=ticket, format="JSON"),
        timeout=10,
        allow_redirects=False,
    )
    if r.status_code != 200:
        raise ValueError
    ok = r.json()["serviceResponse"]["authenticationSuccess"]
    return ok["user"], ok.get("attributes", {})


def finish(request):
    post = request.method == "POST"
    state = request.POST["RelayState"] if post else request.GET["state"]
    key = "enterprise:" + state
    with cache().pipeline() as pipe:
        raw, _ = pipe.get(key).delete(key).execute()
    pk, revision, browser, rid = json.loads(raw)
    if not secrets.compare_digest(request.COOKIES["lf_enterprise"], browser):
        raise ValueError
    s = IdentitySource.objects.get(pk=pk, revision=revision, enabled=True, kind="saml" if post else "cas")
    if post:
        auth = saml(s.config, request.POST.dict())
        auth.process_response(request_id=rid)
        if not rid or not auth.is_authenticated() or auth.get_last_response_in_response_to() != rid:
            raise ValueError
        uid, attrs = auth.get_nameid(), auth.get_attributes()
        if not cache().set(
            "saml-used:" + str(s.id) + ":" + auth.get_last_assertion_id(), "1", nx=True, ex=86400
        ):
            raise ValueError
    else:
        uid, attrs = cas_identity(s.config, state, request.GET["ticket"])
    if not isinstance(uid, str) or not uid.strip():
        raise ValueError
    data = {k: (v[0] if isinstance(v, list) and v else v) for k, v in attrs.items()}
    data["subject"] = uid
    return s, uid, data
