# Workspace instructions

- Keep the MVP simple and easy to debug.
- Use FastAPI and uv in `backend/`.
- Use SQLite until PostgreSQL is required.
- Use LiveKit Cloud instead of self-hosting WebRTC services.
- Keep one backend entry module in `backend/main.py` unless the code becomes difficult to maintain.
- Do not commit `.env` or database files.
- Run backend tests with `uv run pytest` and frontend builds with `npm run build`.
