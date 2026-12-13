# Maestro'D ThreatModeling

Local-first AI threat modeling — upload an architecture diagram and description, build an editable STRIDE threat catalog in local PostgreSQL, spar critically with **Sentry**, and export an executive-ready PDF or JSON report without cloud lock-in.

See how it works : https://youtu.be/kzpFai_Hupc

Inspired by [AWS Threat Designer](https://github.com/awslabs/threat-designer).

## License

Licensed under the [Apache License 2.0](LICENSE). See [NOTICE](NOTICE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for attribution.

## Credits

Inspired by AWS Threat Designer · Co-created by **Dirk Verstraete (Maître D)** and multiple other alternative intelligences to amplify the implementations ·  
Built for local inference on Apple Silicon & OpenAI-compatible servers (`llama.cpp`, LM Studio, Ollama, MLX).

See [NOTICE](NOTICE) for formal attribution. AWS Threat Designer is a trademark of Amazon.com, Inc.; this project is not affiliated with AWS.

## What's New (Overhaul)

- **Runtime AI Settings UI:** Switch endpoints and models on the fly via **AI Settings** in the top bar (1-click presets for `llama.cpp :8080`, LM Studio `:1234`, Ollama `:11434`, MLX `:8002`, or Custom, with live **Test & Scan Models** and optional dedicated Sentry sparring model).
- **Direct Local Dev Stack (`./start-local.sh`):** Run `api`, `agent`, `sentry`, and `frontend` natively on `127.0.0.1` alongside PostgreSQL — talks directly to your local LLM on `127.0.0.1` with zero `0.0.0.0` LAN exposure.
- **Full Vision & Context Pipeline:** Structured Vision extraction (`Executive Summary` + `Architecture Visual Inventory`), full data flows and **Trust Boundaries** passed into threat generation, deduplication across gap-loop iterations, and `<think>`-tag stripping for local reasoning models.
- **Sentry 2.0 Sparring Partner:** Full model context (no artificial truncations), anti-sycophancy *nullius in verba* prompting, and human-readable threat references (`TM-01`, `TM-02`, …).
- **Executive PDF Report & Clean UI:** Human-readable `TM-xx` threat codes, embedded architecture diagram, Trust Boundaries table, High→Low risk sorting, sanitized Markdown rendering (OWASP A03/LLM05 + WeasyPrint SSRF/LFI guard), slugified download filenames, and zero raw 36-char UUID clutter.
- **Architectural Cleanup:** Early prototype scaffolding from the original Cursor/local-builder experiment (`scripts/local_builder.py`, `specsrebuild.md`, `slicedworkload.md`) was deliberately removed now that Maestro'D stands on its own as a clean, local-first product (preserved in git history).

## Who this is for (and not)

**For:** security champions, architects, and developers who want **STRIDE threat modeling** with **diagram + description → editable catalog → critical sparring → executive PDF/JSON export**, where **inference stays on your machine** and LLM output is treated as a **review starting point**, not audit sign-off.

**Not for:** enterprise GRC replacement, compliance certification, unattended production approval, or teams that prefer fully managed cloud AI over data residency. See [SECURITY.md](SECURITY.md).

**Honest limit:** local models vary in quality; human review of threats and mitigations remains mandatory.

## Quick start (Option 1 — Direct Local Stack, Recommended for Solo Dev)

Keeps your local LLM bound strictly to `127.0.0.1`:

```bash
cp .env.example .env
./start-local.sh
```

Open http://127.0.0.1:5173 and click **AI Settings** to connect to your running `llama.cpp`, LM Studio, Ollama, or MLX server. Stop with `./stop-local.sh`.

## Quick start (Option 2 — Docker Compose, Recommended for Teams)

```bash
cp .env.example .env
# In .env, point INFERENCE_BASE_URL to http://host.docker.internal:<port>/v1
docker compose --profile full up -d --build
cd frontend && npm install && npm run dev
```

Open http://localhost:5173 — API at http://127.0.0.1:8000.

## Data backup (disaster recovery)

Bulk catalog export/import (Postgres rows — diagram files stay on disk volume):

```bash
curl -s http://127.0.0.1:8000/admin/backup -o maestro-d-backup.json
curl -X POST http://127.0.0.1:8000/admin/restore \
  -H 'Content-Type: application/json' \
  -d "{\"mode\":\"replace\",\"backup\":$(cat maestro-d-backup.json)}"
```

Modes: `replace` (wipe local catalog then import) or `merge` (upsert by id).

## Verification

```bash
bash scripts/smoke.sh
bash scripts/verify-pass.sh
```

## Stack

| Component | Choice |
|-----------|--------|
| Backend | Python / FastAPI |
| Data | PostgreSQL (persistent, Alembic migrations) |
| Diagrams | Local filesystem volume (no MinIO/S3) |
| LLM | Any OpenAI-compatible endpoint (`llama.cpp`, LM Studio, Ollama, MLX, custom) configurable in UI |
| Frontend | Vite + React |
| Sentry | Critical security sparring partner with catalog mutation tools |
| Export | **PDF** (WeasyPrint, embedded diagram, hardened), JSON |
