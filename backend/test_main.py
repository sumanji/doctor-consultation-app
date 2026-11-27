import os
import tempfile

fd, database_path = tempfile.mkstemp(suffix=".db")
os.close(fd)
os.unlink(database_path)
os.environ["DATABASE_PATH"] = database_path
os.environ["JWT_SECRET"] = "test-secret-with-at-least-32-characters"

from fastapi.testclient import TestClient

from main import app


def test_health_and_registration():
    with TestClient(app) as client:
        health = client.get("/health")
        assert health.status_code == 200
        assert health.json() == {"status": "ok"}

        registered = client.post("/auth/register", json={
            "name": "Test Doctor",
            "email": "doctor@example.com",
            "password": "password123",
            "role": "doctor",
        })
        assert registered.status_code == 200
        assert registered.json()["user"]["role"] == "doctor"

        login = client.post("/auth/login", json={
            "email": "doctor@example.com",
            "password": "password123",
        })
        assert login.status_code == 200
        assert login.json()["access_token"]

        registered_patient = client.post("/auth/register", json={
            "name": "Test Patient",
            "email": "patient@example.com",
            "password": "password123",
            "role": "patient",
        })
        assert registered_patient.status_code == 200

        deleted = client.request(
            "DELETE",
            "/users",
            headers={"Authorization": f"Bearer {login.json()['access_token']}"},
            json={"email": "patient@example.com"},
        )
        assert deleted.status_code == 200
        assert deleted.json() == {"detail": "User deleted", "email": "patient@example.com"}

        deleted_login = client.post("/auth/login", json={
            "email": "patient@example.com",
            "password": "password123",
        })
        assert deleted_login.status_code == 401
