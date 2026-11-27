import os
import sqlite3
import time
import secrets
from contextlib import asynccontextmanager
from datetime import datetime

import bcrypt
import jwt
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, EmailStr, Field

load_dotenv()

BASE_DIR = os.path.dirname(__file__)
DATA_DIR = os.getenv("DATA_DIR", os.path.join(BASE_DIR, "data"))
DATABASE_PATH = os.getenv("DATABASE_PATH", os.path.join(DATA_DIR, "app.db"))
JWT_SECRET = os.getenv("JWT_SECRET", "change-this-in-development")
LIVEKIT_API_KEY = os.getenv("LIVEKIT_API_KEY", "")
LIVEKIT_API_SECRET = os.getenv("LIVEKIT_API_SECRET", "")

os.makedirs(DATA_DIR, exist_ok=True)


def db() -> sqlite3.Connection:
    connection = sqlite3.connect(DATABASE_PATH)
    connection.row_factory = sqlite3.Row
    return connection


def init_db() -> None:
    with db() as connection:
        connection.executescript("""
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            email TEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL,
            role TEXT NOT NULL CHECK(role IN ('doctor', 'patient'))
        );

        CREATE TABLE IF NOT EXISTS appointments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            doctor_id INTEGER NOT NULL,
            patient_id INTEGER NOT NULL,
            scheduled_at TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'scheduled',
            room_name TEXT NOT NULL,
            created_at TEXT NOT NULL,
            FOREIGN KEY (doctor_id) REFERENCES users(id),
            FOREIGN KEY (patient_id) REFERENCES users(id)
        );
        """)


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    yield


app = FastAPI(title="Doctor Consultation API", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=os.getenv("CORS_ORIGINS", "http://localhost:5173").split(","),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class RegisterRequest(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    role: str = Field(pattern="^(doctor|patient)$")


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class AppointmentRequest(BaseModel):
    doctor_id: int
    patient_id: int
    scheduled_at: str


class AuthResponse(BaseModel):
    access_token: str
    user: dict


class DeleteUserRequest(BaseModel):
    email: EmailStr


def encode_auth_token(user_id: int, email: str, role: str) -> str:
    payload = {
        "sub": str(user_id),
        "email": email,
        "role": role,
        "exp": int(time.time()) + 60 * 60 * 24,
    }
    return jwt.encode(payload, JWT_SECRET, algorithm="HS256")


def get_current_user(authorization: str = Header(default="")):
    if not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing access token")

    token = authorization.removeprefix("Bearer ").strip()
    try:
        payload = jwt.decode(token, JWT_SECRET, algorithms=["HS256"])
        user_id = int(payload["sub"])
    except (jwt.PyJWTError, KeyError, ValueError):
        raise HTTPException(status_code=401, detail="Invalid or expired access token")

    with db() as connection:
        row = connection.execute("SELECT id, name, email, role FROM users WHERE id = ?", (user_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=401, detail="User no longer exists")
    return dict(row)


@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/auth/register", response_model=AuthResponse)
def register(request: RegisterRequest):
    password_hash = bcrypt.hashpw(request.password.encode(), bcrypt.gensalt()).decode()
    try:
        with db() as connection:
            cursor = connection.execute(
                "INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)",
                (request.name, request.email.lower(), password_hash, request.role),
            )
            user_id = cursor.lastrowid
    except sqlite3.IntegrityError:
        raise HTTPException(status_code=409, detail="Email is already registered")

    user = {"id": user_id, "name": request.name, "email": request.email.lower(), "role": request.role}
    return AuthResponse(access_token=encode_auth_token(user_id, user["email"], request.role), user=user)


@app.post("/auth/login", response_model=AuthResponse)
def login(request: LoginRequest):
    with db() as connection:
        row = connection.execute(
            "SELECT id, name, email, password_hash, role FROM users WHERE email = ?",
            (request.email.lower(),),
        ).fetchone()

    if not row or not bcrypt.checkpw(request.password.encode(), row["password_hash"].encode()):
        raise HTTPException(status_code=401, detail="Invalid email or password")

    user = {"id": row["id"], "name": row["name"], "email": row["email"], "role": row["role"]}
    return AuthResponse(access_token=encode_auth_token(row["id"], row["email"], row["role"]), user=user)


@app.get("/users")
def list_users(role: str = "", user=Depends(get_current_user)):
    del user
    if role not in ("", "doctor", "patient"):
        raise HTTPException(status_code=400, detail="Invalid role")

    query = "SELECT id, name, email, role FROM users"
    params = ()
    if role:
        query += " WHERE role = ?"
        params = (role,)

    with db() as connection:
        rows = connection.execute(query, params).fetchall()
    return [dict(row) for row in rows]


@app.get("/appointments")
def list_appointments(user=Depends(get_current_user)):
    with db() as connection:
        if user["role"] == "doctor":
            rows = connection.execute(
                """SELECT a.*, d.name AS doctor_name, p.name AS patient_name
                   FROM appointments a
                   JOIN users d ON d.id = a.doctor_id
                   JOIN users p ON p.id = a.patient_id
                   WHERE a.doctor_id = ? ORDER BY a.scheduled_at DESC""",
                (user["id"],),
            ).fetchall()
        else:
            rows = connection.execute(
                """SELECT a.*, d.name AS doctor_name, p.name AS patient_name
                   FROM appointments a
                   JOIN users d ON d.id = a.doctor_id
                   JOIN users p ON p.id = a.patient_id
                   WHERE a.patient_id = ? ORDER BY a.scheduled_at DESC""",
                (user["id"],),
            ).fetchall()
    return [dict(row) for row in rows]


@app.post("/appointments", status_code=201)
def create_appointment(request: AppointmentRequest, user=Depends(get_current_user)):
    if user["role"] != "doctor":
        raise HTTPException(status_code=403, detail="Only doctors can create appointments")
    if request.doctor_id != user["id"]:
        raise HTTPException(status_code=403, detail="Doctor ID must match the logged-in user")

    with db() as connection:
        doctor = connection.execute("SELECT id FROM users WHERE id = ? AND role = 'doctor'", (request.doctor_id,)).fetchone()
        patient = connection.execute("SELECT id FROM users WHERE id = ? AND role = 'patient'", (request.patient_id,)).fetchone()
        if not doctor or not patient:
            raise HTTPException(status_code=400, detail="A valid doctor and patient are required")

        room_name = f"consultation-{secrets.token_urlsafe(12)}"
        cursor = connection.execute(
            """INSERT INTO appointments
               (doctor_id, patient_id, scheduled_at, status, room_name, created_at)
               VALUES (?, ?, ?, 'scheduled', ?, ?)""",
            (request.doctor_id, request.patient_id, request.scheduled_at, room_name, datetime.utcnow().isoformat()),
        )
        appointment_id = cursor.lastrowid

    return get_appointment(appointment_id, user)


@app.post("/appointments/{appointment_id}/join")
def join_appointment(appointment_id: int, user=Depends(get_current_user)):
    if not LIVEKIT_API_KEY or not LIVEKIT_API_SECRET:
        raise HTTPException(status_code=503, detail="LIVEKIT_API_KEY and LIVEKIT_API_SECRET are not configured")

    with db() as connection:
        row = connection.execute("SELECT * FROM appointments WHERE id = ?", (appointment_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Appointment not found")

    appointment = dict(row)
    if user["id"] not in (appointment["doctor_id"], appointment["patient_id"]):
        raise HTTPException(status_code=403, detail="You are not a participant in this appointment")

    now = int(time.time())
    payload = {
        "iss": LIVEKIT_API_KEY,
        "sub": str(user["id"]),
        "name": user["name"],
        "nbf": now,
        "exp": now + 60 * 60,
        "video": {
            "room": appointment["room_name"],
            "roomJoin": True,
            "canPublish": True,
            "canPublishSources": ["microphone", "camera"],
            "canSubscribe": True,
        },
    }
    token = jwt.encode(payload, LIVEKIT_API_SECRET, algorithm="HS256")

    return {
        "server_url": os.getenv("LIVEKIT_URL", ""),
        "token": token,
        "room_name": appointment["room_name"],
    }


@app.post("/appointments/{appointment_id}/complete")
def complete_appointment(appointment_id: int, user=Depends(get_current_user)):
    with db() as connection:
        row = connection.execute("SELECT * FROM appointments WHERE id = ?", (appointment_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Appointment not found")
        appointment = dict(row)
        if user["id"] not in (appointment["doctor_id"], appointment["patient_id"]):
            raise HTTPException(status_code=403, detail="You are not a participant in this appointment")
        connection.execute("UPDATE appointments SET status = 'completed' WHERE id = ?", (appointment_id,))
    return {"status": "completed"}


@app.delete("/users")
def delete_user(request: DeleteUserRequest, user=Depends(get_current_user)):
    if user["role"] != "doctor":
        raise HTTPException(status_code=403, detail="Only doctors can delete users")

    email = str(request.email).lower()
    with db() as connection:
        row = connection.execute("SELECT id, role FROM users WHERE email = ?", (email,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="User not found")

        if row["id"] == user["id"]:
            raise HTTPException(status_code=400, detail="You cannot delete your own account")

        connection.execute(
            "DELETE FROM appointments WHERE doctor_id = ? OR patient_id = ?",
            (row["id"], row["id"]),
        )
        connection.execute("DELETE FROM users WHERE id = ?", (row["id"],))

    return {"detail": "User deleted", "email": email}


def get_appointment(appointment_id: int, user: dict):
    with db() as connection:
        row = connection.execute(
            """SELECT a.*, d.name AS doctor_name, p.name AS patient_name
               FROM appointments a
               JOIN users d ON d.id = a.doctor_id
               JOIN users p ON p.id = a.patient_id
               WHERE a.id = ?""",
            (appointment_id,),
        ).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Appointment not found")
    appointment = dict(row)
    if user["id"] not in (appointment["doctor_id"], appointment["patient_id"]):
        raise HTTPException(status_code=403, detail="You are not a participant in this appointment")
    return appointment
