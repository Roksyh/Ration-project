import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.api import app, remember


@patch("backend.auth.client_id", return_value="test.apps.googleusercontent.com")
class AuthTests(unittest.TestCase):
    def test_account(self, client_id):
        client = TestClient(app, headers={"Origin": "http://testserver"})
        self.assertEqual(client.get("/api/catalog").status_code, 401)
        self.assertEqual(client.post("/api/plan", json={"budget": 5000}).status_code, 401)
        nonce = client.get("/api/auth/session").json()["nonce"]
        claims = {"sub": "one", "name": "Test", "nonce": "wrong"}
        with patch("backend.auth.verify_oauth2_token", return_value=claims) as verify:
            data = {"credential": "test"}
            self.assertEqual(client.post("/api/auth/google", json=data).status_code, 401)
            claims["nonce"] = nonce
            self.assertEqual(client.post("/api/auth/google", json=data).status_code, 200)
            self.assertEqual(verify.call_args.args[2], client_id.return_value)
        self.assertEqual(client.get("/api/catalog").status_code, 200)
        foreign = remember({"days": []}, "two")
        swap = {"plan_id": foreign, "day": 1, "meal": "lunch"}
        self.assertEqual(client.post("/api/swap", json=swap).status_code, 404)
        self.assertEqual(client.post("/api/auth/logout", headers={"Origin": "https://example.org"}).status_code, 403)
        self.assertEqual(client.post("/api/auth/logout").status_code, 200)
        self.assertEqual(client.post("/api/swap", json=swap).status_code, 401)
