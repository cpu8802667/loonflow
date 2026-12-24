import base64
import hashlib
import ssl
import time
import uuid
from contextlib import contextmanager

import ldap3 as ld
from cryptography.fernet import Fernet
from django.conf import settings
from ldap3.utils.conv import escape_filter_chars
from ldap3.utils.dn import parse_dn
from redis import Redis


def cache():
    return Redis(
        host=settings.REDIS_HOST,
        port=int(settings.REDIS_PORT),
        db=settings.REDIS_DB,
        password=settings.REDIS_PASSWORD or None,
        socket_timeout=5,
    )


def cipher():
    key = hashlib.sha256(("identity-source:" + settings.ENCRYPTION_KEY).encode()).digest()
    return Fernet(base64.urlsafe_b64encode(key))


def secret(source):
    return cipher().decrypt(source.credential.encode()).decode()


def dn_parts(dn):
    return [(k.lower(), v.casefold()) for k, v, _ in parse_dn(dn, strip=True)]


def under(dn, base):
    suffix = dn_parts(base)
    return dn_parts(dn)[-len(suffix) :] == suffix


@contextmanager
def connection(c, host, dn, password):
    if not password or not dn or not isinstance(password, str) or not password.strip():
        raise ValueError
    secure = not c.get("starttls")
    tls = ld.Tls(validate=ssl.CERT_REQUIRED, ca_certs_data=c.get("ca") or None)
    server = ld.Server(
        host,
        port=int(c.get("port") or (636 if secure else 389)),
        tls=tls,
        use_ssl=secure,
        get_info=ld.NONE,
        connect_timeout=5,
    )
    conn = ld.Connection(
        server,
        user=dn,
        password=password,
        auto_referrals=False,
        receive_timeout=15,
        raise_exceptions=True,
        check_names=False,
    )
    try:
        conn.open()
        if not secure and not conn.start_tls():
            raise ValueError
        if not conn.bind():
            raise ValueError
        yield conn
    finally:
        conn.unbind()


def read(source, login="", password=None, cursor=None, ous=False):
    c = source.config
    for host in c["hosts"]:
        try:
            with connection(c, host, c["bind"], secret(source)) as conn:
                rows, mark = search(conn, source, host, login, cursor, ous)
        except (OSError, ld.core.exceptions.LDAPCommunicationError):
            continue
        if password is not None:
            if not login or len(rows) != 1:
                raise ValueError
            with connection(c, host, next(iter(rows.values()))["dn"], password):
                pass
        return rows, mark
    raise ConnectionError


def search(conn, source, host, login, cursor, ous):
    ad = source.kind == "ad"
    c = source.config
    key = "objectGUID" if ad else "entryUUID"
    attrs = {key, "mail", "displayName", "cn", "telephoneNumber"}
    filters = ["(objectCategory=person)(objectClass=user)" if ad else "(objectClass=inetOrgPerson)"]
    if ad:
        attrs.update(["userAccountControl", "accountExpires", "sAMAccountName"])
    for rule in c.get("fields", []) + c.get("rules", []):
        if rule.get("op") != "constant":
            attrs.update(rule["attr"].split(","))
    if login:
        if ad and c.get("domain") and "\\" in login:
            domain, login = login.split("\\", 1)
            if domain.casefold() != c["domain"].casefold() or not login:
                raise ValueError
        value = escape_filter_chars(login)
        names = ["sAMAccountName", "userPrincipalName", "mail"] if ad else ["uid", "mail"]
        filters.append("(|" + "".join(f"({name}={value})" for name in names) + ")")
    if c.get("group"):
        filters.append("(memberOf=" + escape_filter_chars(c["group"]) + ")")
    mark = {}
    if ad and cursor is not None:
        conn.search("", "(objectClass=*)", ld.BASE, attributes=["highestCommittedUSN", "dnsHostName"])
        root = conn.response[0]["raw_attributes"]
        dc = root["dnsHostName"][0].decode() + "@" + host
        high = int(root["highestCommittedUSN"][0])
        mark = dict(dc=dc, high=high)
        if dc == cursor.get("dc") and high >= cursor["high"]:
            filters.append(f"(uSNChanged>={cursor['high'] + 1})")
            mark["delta"] = True
    query = "(&" + "".join(filters) + ")"
    bases = c.get("include") or [c["base"]]
    if ous:
        bases, query, attrs = [c["base"]], "(objectClass=organizationalUnit)", {"ou"}
    rows = {}
    for base in bases:
        if not under(base, c["base"]):
            raise ValueError
        cookie = None
        while True:
            conn.search(
                base,
                query,
                ld.LEVEL if c.get("onelevel") and not ous else ld.SUBTREE,
                attributes=list(attrs),
                paged_size=500,
                paged_cookie=cookie,
                time_limit=15,
            )
            if conn.result["result"] != 0:
                raise ValueError
            for entry in conn.response:
                if entry["type"] != "searchResEntry":
                    raise ValueError
                dn = entry["dn"]
                if ous:
                    rows[dn] = {}
                    continue
                if any(under(dn, excluded) for excluded in c.get("exclude", [])):
                    continue
                raw = entry["raw_attributes"]
                subject = raw[key][0]
                uid = str(uuid.UUID(bytes_le=subject) if ad else uuid.UUID(subject.decode()))
                rows[uid] = {k: v[0].decode() for k, v in raw.items() if v and k != key}
                rows[uid]["dn"] = dn
            cookie = conn.result["controls"]["1.2.840.113556.1.4.319"]["value"]["cookie"]
            if not cookie:
                break
    return rows, mark


def mapped(source, data):
    c = source.config
    if source.kind == "ad":
        if int(data["userAccountControl"]) & 2:
            return {}, False
        expiry = int(data.get("accountExpires") or 0)
        if expiry and expiry <= (time.time() + 11644473600) * 10**7:
            return {}, False
    checks = []
    for rule in c.get("rules", []):
        value = str(data[rule["attr"]]).strip()
        if not value:
            raise ValueError
        match = value in rule["values"].split(",")
        checks.append(not match if rule.get("deny") else match)
    if checks and not (any if c.get("any") else all)(checks):
        return {}, False
    output = {}
    for f in c["fields"]:
        value = " ".join(str(data.get(k) or "") for k in f["attr"].split(",")).strip()
        op = f.get("op")
        if op == "constant":
            value = f["default"]
        elif op in ("lower", "upper"):
            value = getattr(value, op)()
        elif op == "enum":
            value = dict(item.split("=", 1) for item in f["options"].split(",")).get(value, "")
        elif op == "bit":
            value = str(bool(int(value) & int(f["mask"])))
        elif op == "date" and value:
            value = time.strftime("%Y-%m-%d", time.strptime(value[:8], "%Y%m%d"))
        output[f["target"]] = value or f.get("default", "")
    return output, True
