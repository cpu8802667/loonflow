import json
import uuid
from unittest.mock import MagicMock, patch

from django.test import TestCase, RequestFactory
from apps.account.models import User
from apps.manage.identity_views import Sources, issue
from apps.manage.models import IdentitySource, IdentityLink
from service.manage.directory import mapped, search, secret
from service.manage.federation import consume
from service.manage.identities import reconcile
from service.permission.app_permission import AppPermissionCheck


from django.test import override_settings


@override_settings(JWT_SALT="identity-test-key-000000000000000000")
class IdentityTests(TestCase):
    def setUp(self):
        self.c = dict(
            base="DC=example,DC=com",
            bind="reader",
            hosts=["dc.example.com"],
            minutes=30,
            create=True,
            fields=[dict(attr="displayName", target="name"), dict(attr="mail", target="email")],
            rules=[dict(attr="status", values="active")],
        )
        self.source = IdentitySource.objects.create(name="AD", kind="ad", config=self.c, enabled=True)
        self.rows = {
            str(i): dict(
                displayName="user", mail=f"u{i}@example.com", userAccountControl="512", status="active"
            )
            for i in range(21)
        }

    def test_lifecycle(self):
        s = self.source
        token = issue(s, "0", self.rows["0"])["jwt"]
        check = AppPermissionCheck(lambda r: None).jwt_permission_check_token
        self.assertFalse(check(token).has_usable_password())
        self.assertEqual(reconcile(s, self.rows, {})["success"], 21)
        self.rows["0"]["userAccountControl"] = "514"
        self.assertEqual(reconcile(s, self.rows, {})["disabled"], 1)
        with self.assertRaises(Exception):
            check(token)
        self.rows["0"]["userAccountControl"] = "512"
        reconcile(s, self.rows, {})
        self.assertFalse(User.objects.get(email="u0@example.com").is_active)

    def test_missing_and_guard(self):
        s = self.source
        reconcile(s, self.rows, {})
        self.assertTrue(reconcile(s, {}, {})["guarded"])
        del self.rows["0"]
        self.assertEqual(reconcile(s, self.rows, {})["disabled"], 0)
        self.assertEqual(reconcile(s, self.rows, {"delta": True})["missing"], 0)
        self.assertEqual(reconcile(s, self.rows, {})["disabled"], 1)
        self.rows["1"]["status"] = "left"
        self.rows["2"]["status"] = "left"
        self.assertTrue(reconcile(s, self.rows, {})["guarded"])
        self.assertEqual(User.objects.filter(is_active=True).count(), 20)

    def test_scope_partial_page(self):
        conn = MagicMock()
        self.c["exclude"] = ["OU=old,DC=example,DC=com"]
        conn.response = [dict(type="searchResEntry", dn="CN=A,OU=OLD,DC=example,DC=com")]
        conn.result = {"result": 0, "controls": {}}
        with self.assertRaises(KeyError):
            search(conn, self.source, "dc", "a*", None, False)
        self.assertIn(r"a\2a", conn.search.call_args.args[1])
        conn.result["controls"]["1.2.840.113556.1.4.319"] = {"value": {"cookie": b""}}
        self.assertEqual(search(conn, self.source, "dc", "a", None, False)[0], {})

    def test_expired_and_missing(self):
        data = self.rows["1"]
        self.assertFalse(mapped(self.source, dict(data, accountExpires="1"))[1])
        del data["status"]
        with self.assertRaises(KeyError):
            reconcile(self.source, self.rows, {})
        self.assertFalse(IdentityLink.objects.exists())

    def test_foreign_collision(self):
        User.objects.create(tenant_id=uuid.uuid4(), email=self.rows["0"]["mail"])
        with self.assertRaises(ValueError):
            issue(self.source, "0", self.rows["0"])

    def test_management(self):
        actor = User.objects.create(type="admin", email="a@example.com")
        headers = dict(
            HTTP_APPNAME="loonflow",
            HTTP_USERID=str(actor.pk),
            HTTP_TENANTID=str(actor.tenant_id),
            HTTP_AUTHORIZATION="Bearer test",
        )
        path = "/api/v1.0/manage/identity_sources"
        factory = RequestFactory()
        view = Sources.as_view()
        payload = dict(
            action="save",
            name="secondary",
            kind="ad",
            enabled=False,
            position=1,
            config=json.dumps(self.c),
            secret="private123",
        )
        res = view(factory.post(path, payload, content_type="application/json", **headers))
        self.assertEqual(json.loads(res.content)["code"], 0, res.content)
        self.assertEqual(secret(IdentitySource.objects.get(name="secondary")), "private123")
        self.assertNotIn(b"private123", view(factory.get(path, **headers)).content)
        self.assertEqual(
            json.loads(view(factory.get("/manage/identity_sources", **headers)).content)["code"], -1
        )

    @patch("service.manage.federation.cache")
    def test_state(self, cache):
        pipe = cache.return_value.pipeline.return_value.__enter__.return_value
        pipe.get.return_value.delete.return_value.execute.side_effect = [
            [json.dumps(["cookie", {}, "nonce", "verifier"]), 1],
            [None, 0],
        ]
        request = RequestFactory().get("/?state=lf_1")
        request.COOKIES["lf_oidc"] = "cookie"
        self.assertEqual(consume(request)[1], "nonce")
        with self.assertRaises(TypeError):
            consume(request)

    @patch("service.manage.federation.fetch")
    @override_settings(OIDC_ALLOWED_HOSTS=["login.example.com"])
    def test_signed_oidc(self, fetch):
        import time
        import jwt
        from cryptography.hazmat.primitives.asymmetric import rsa
        from service.manage.federation import exchange

        key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        issuer = "https://login.example.com"
        settings = dict(issuer=issuer, client="client", redirect="https://app.example.com/signIn")
        claims = dict(
            iss=issuer,
            aud="client",
            nonce="once",
            iat=int(time.time()),
            exp=int(time.time()) + 300,
            sub="subject",
            email_verified=True,
            email="test@example.com",
            name="Test",
        )
        token = jwt.encode(claims, key, algorithm="RS256", headers={"kid": "test"})
        jwk = json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(key.public_key()))
        discovery = dict(
            issuer=issuer,
            authorization_endpoint=issuer + "/login",
            token_endpoint=issuer + "/token",
            jwks_uri=issuer + "/keys",
        )
        fetch.side_effect = [discovery, dict(id_token=token), dict(keys=[dict(jwk, kid="test")])] * 2
        self.assertEqual(exchange(settings, "secret", "code", "once", "verifier")[0], claims)
        with self.assertRaises(ValueError):
            exchange(settings, "secret", "code", "wrong", "verifier")

    def test_preview_and_manual_disable(self):
        User.objects.create(type="normal", email=self.rows["0"]["mail"])
        result = reconcile(self.source, self.rows, {}, True)
        self.assertEqual(result["conflicts"], 1)
        self.assertTrue(result["guarded"])
        self.assertEqual(User.objects.count(), 1)
        user = User.objects.get()
        IdentityLink.objects.create(source=self.source, user=user, subject="0")
        user.is_active = False
        user.save()
        reconcile(self.source, self.rows, {})
        user.refresh_from_db()
        self.assertFalse(user.is_active)

    def test_oidc_verified_binding(self):
        s = self.source
        s.kind = "oidc"
        s.config = dict(
            match="email", fields=[dict(target="email", attr="email"), dict(target="name", attr="name")]
        )
        s.save()
        u = User.objects.create(type="normal", email="person@example.com")
        with self.assertRaises(ValueError):
            issue(s, "sub", dict(email=u.email, name="Test"))
        issue(s, "sub", dict(email=u.email, name="Test", email_verified=True))
        self.assertEqual(IdentityLink.objects.get().user_id, u.id)

    def test_ad_cursor_dc_change(self):
        conn = MagicMock()

        def query(base, *args, **kwargs):
            conn.response = (
                [] if base else [{"raw_attributes": dict(highestCommittedUSN=[b"42"], dnsHostName=[b"dc"])}]
            )
            conn.result = {"result": 0, "controls": {"1.2.840.113556.1.4.319": {"value": {"cookie": b""}}}}

        conn.search.side_effect = query
        _, mark = search(conn, self.source, "dc", "", dict(dc="dc@dc", high=35), False)
        self.assertTrue(mark["delta"])
        self.assertIn("uSNChanged>=36", conn.search.call_args.args[1])
        _, mark = search(conn, self.source, "backup", "", mark, False)
        self.assertNotIn("delta", mark)

    def test_http_access(self):
        from service.account.account_user_service import AccountUserService

        admin = User.objects.create(type="admin", email="admin@example.com")
        token = AccountUserService.get_user_jwt(admin.email)[1]
        path = "/api/v1.0/manage/identity_sources"
        response = self.client.get(path, HTTP_AUTHORIZATION="Bearer " + token)
        self.assertEqual(response.json()["code"], 0)
        self.assertEqual(
            self.client.get("/api/v1.0/manage/auth/external").json()["data"]["items"][0]["name"], "AD"
        )
        admin.type = "normal"
        admin.save()
        self.assertEqual(self.client.get(path, HTTP_AUTHORIZATION="Bearer " + token).json()["code"], -1)
