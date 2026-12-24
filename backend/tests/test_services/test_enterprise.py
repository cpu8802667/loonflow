from unittest.mock import patch
from django.test import TestCase, override_settings
from apps.manage.models import IdentitySource, IdentityLink
from apps.account.models import User, Tenant, Dept, UserDept
from service.manage.enterprise import cas_identity, validate, saml
from service.manage.identities import reconcile


@override_settings(SSO_PUBLIC_ORIGIN="https://app.example.com", SSO_ALLOWED_HOSTS=["login.example.com"])
class EnterpriseTests(TestCase):
    @patch("service.manage.enterprise.requests.get")
    def test_cas(self, get):
        config = {"issuer": "https://login.example.com/cas"}
        get.return_value.status_code = 200
        get.return_value.json.return_value = {"serviceResponse": {"authenticationSuccess": {"user": "alice"}}}
        self.assertEqual(cas_identity(config, "abc", "ST-one"), ("alice", {}))
        self.assertEqual(
            get.call_args.kwargs["params"]["service"],
            "https://app.example.com/api/v1.0/manage/auth/enterprise?state=abc",
        )
        with self.assertRaises(ValueError):
            cas_identity(config, "abc", "PT-one")
        with self.assertRaises(ValueError):
            validate("cas", {"issuer": "https://unknown.example.com/"})

    def test_saml_request(self):
        from cryptography import x509
        from cryptography.hazmat.primitives import hashes, serialization
        from cryptography.hazmat.primitives.asymmetric import rsa
        import datetime

        key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        who = x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME, "login.example.com")])
        now = datetime.datetime.now(datetime.timezone.utc)
        cert = (
            x509.CertificateBuilder()
            .subject_name(who)
            .issuer_name(who)
            .public_key(key.public_key())
            .serial_number(1)
            .not_valid_before(now)
            .not_valid_after(now + datetime.timedelta(days=1))
            .sign(key, hashes.SHA256())
        )
        config = dict(
            client="https://app.example.com/sp",
            issuer="https://login.example.com/login",
            entity="https://login.example.com/idp",
            cert=cert.public_bytes(serialization.Encoding.PEM).decode(),
        )
        auth = saml(config)
        self.assertIn("SAMLRequest=", auth.login(return_to="state"))
        self.assertTrue(auth.get_last_request_id())
        bad = saml(config, {"SAMLResponse": "PGJhZC8+"})
        bad.process_response(request_id=auth.get_last_request_id())
        self.assertFalse(bad.is_authenticated())
        from onelogin.saml2.utils import OneLogin_Saml2_Utils
        from base64 import b64encode

        rid = auth.get_last_request_id()
        acs = "https://app.example.com/api/v1.0/manage/auth/enterprise"
        start = (now - datetime.timedelta(seconds=60)).strftime("%Y-%m-%dT%H:%M:%SZ")
        end = (now + datetime.timedelta(seconds=180)).strftime("%Y-%m-%dT%H:%M:%SZ")
        assertion = f"""<saml:Assertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="_a1" Version="2.0" IssueInstant="{start}">
<saml:Issuer>{config['entity']}</saml:Issuer>
<saml:Subject><saml:NameID>alice</saml:NameID>
<saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer">
<saml:SubjectConfirmationData InResponseTo="{rid}" Recipient="{acs}" NotOnOrAfter="{end}"/>
</saml:SubjectConfirmation></saml:Subject>
<saml:Conditions NotBefore="{start}" NotOnOrAfter="{end}"><saml:AudienceRestriction><saml:Audience>{config['client']}</saml:Audience></saml:AudienceRestriction></saml:Conditions>
<saml:AuthnStatement AuthnInstant="{start}"><saml:AuthnContext><saml:AuthnContextClassRef>urn:oasis:names:tc:SAML:2.0:ac:classes:Password</saml:AuthnContextClassRef></saml:AuthnContext></saml:AuthnStatement>
</saml:Assertion>"""
        private = key.private_bytes(
            serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
        )
        signed = OneLogin_Saml2_Utils.add_sign(assertion, private.decode(), config["cert"]).decode()
        xml = f"""<p:Response xmlns:p="urn:oasis:names:tc:SAML:2.0:protocol" ID="_response" Version="2.0" InResponseTo="{rid}" IssueInstant="{start}" Destination="{acs}">
<saml:Issuer xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion">{config['entity']}</saml:Issuer>
<p:Status><p:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></p:Status>{signed}</p:Response>"""
        valid = saml(config, {"SAMLResponse": b64encode(xml.encode()).decode()})
        valid.process_response(request_id=rid)
        self.assertTrue(valid.is_authenticated(), valid.get_last_error_reason())
        self.assertEqual(valid.get_nameid(), "alice")

    def test_organization(self):
        t = Tenant.objects.create(name="company")
        boss = User.objects.create(tenant_id=t.id, email="boss@example.com", type="normal")
        fields = [dict(attr=k, target=k) for k in ["name", "email", "department", "manager"]]
        s = IdentitySource.objects.create(
            tenant_id=t.id,
            kind="ldap",
            config=dict(fields=fields, create=True, departments=True, managers=True, leader=boss.email),
        )
        IdentityLink.objects.create(source=s, subject="b", user=boss, profile={"_dn": "CN=Boss"})
        rows = {
            "a": dict(name="Alice", email="alice@example.com", department="业务/研发", manager="cn=boss"),
            "b": dict(name="Boss", email=boss.email, dn="CN=Boss"),
        }
        self.assertEqual(reconcile(s, rows, {}, True)["created"], 1)
        self.assertFalse(Dept.objects.exists())
        reconcile(s, rows, {})
        reconcile(s, rows, {})
        self.assertEqual(Dept.objects.count(), 2)
        self.assertEqual(UserDept.objects.get().dept.name, "研发")
        self.assertEqual(IdentityLink.objects.get(subject="a").profile["_manager"], str(boss.id))
