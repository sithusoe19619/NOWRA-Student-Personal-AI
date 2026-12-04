import unittest
from starlette.requests import Request
from fastapi import HTTPException
from backend.security import require_local

class SecurityTests(unittest.TestCase):
    def request(self, host="127.0.0.1", origin=None):
        return Request({"type":"http", "client":(host,1234), "headers": [(b"origin",origin.encode())] if origin else []})
    def test_local(self):
        require_local(self.request(origin="http://127.0.0.1:8000"))
    def test_remote(self):
        with self.assertRaises(HTTPException): require_local(self.request("192.168.1.2"))
    def test_cross_origin(self):
        with self.assertRaises(HTTPException): require_local(self.request(origin="https://example.com"))
