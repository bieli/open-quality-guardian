.PHONY: dev down logs test test-backend test-backend-pg test-frontend check-concepts concepts mutate mutate-backend mutate-frontend

dev:
	docker compose up --build

down:
	docker compose down

logs:
	docker compose logs -f

# Run the same checks as CI, in throwaway containers (the source is mounted read-only).
test: test-backend test-frontend check-concepts

# Backend unit/API tests with branch coverage (in-memory SQLite, no running stack needed).
test-backend:
	docker run --rm -v "$(CURDIR)/backend":/app:ro -w /app -e PYTHONDONTWRITEBYTECODE=1 -e COVERAGE_FILE=/tmp/.coverage \
		python:3.12-slim sh -c "pip install -q --disable-pip-version-check --root-user-action=ignore -r requirements-dev.txt \
		&& pytest -p no:cacheprovider --cov --cov-report=term-missing:skip-covered --cov-report=json:/tmp/coverage.json \
		&& python scripts/branch_coverage.py /tmp/coverage.json --fail-under 98"

# Backend tests against a throwaway PostgreSQL 16 (same image as docker-compose.yml).
test-backend-pg:
	docker network create oqg-test-net >/dev/null
	docker run -d --rm --name oqg-test-pg --network oqg-test-net -e POSTGRES_USER=oqg -e POSTGRES_PASSWORD=oqg \
		-e POSTGRES_DB=oqg_test postgres:16-alpine >/dev/null
	until docker exec oqg-test-pg pg_isready -U oqg -d oqg_test >/dev/null 2>&1; do sleep 1; done
	docker run --rm --network oqg-test-net -v "$(CURDIR)/backend":/app:ro -w /app -e PYTHONDONTWRITEBYTECODE=1 \
		-e TEST_DATABASE_URL=postgresql+psycopg://oqg:oqg@oqg-test-pg:5432/oqg_test python:3.12-slim \
		sh -c "pip install -q --disable-pip-version-check --root-user-action=ignore -r requirements-dev.txt \
		&& pytest -p no:cacheprovider"; rc=$$?; docker rm -f oqg-test-pg >/dev/null; docker network rm oqg-test-net >/dev/null; exit $$rc

# Frontend typecheck, tests with branch coverage gate, and production build.
test-frontend:
	docker run --rm -e HOME=/tmp -v "$(CURDIR)/frontend":/src:ro node:22-slim sh -c "mkdir /w && cd /src \
		&& tar --exclude=node_modules --exclude=dist --exclude=coverage -cf - . | tar -xf - -C /w && cd /w \
		&& npm ci --no-audit --no-fund --loglevel=error && npm run typecheck && npm run test:coverage && npm run build"

# The concept registry (frontend/src/concepts/concepts.json) must match the backend's enums, rules and numbers,
# and docs/concepts.md must be generated from it. After editing the registry, run `make concepts`.
check-concepts:
	docker run --rm -v "$(CURDIR)":/repo:ro -w /repo -e PYTHONDONTWRITEBYTECODE=1 python:3.12-slim \
		sh -c "python -m unittest discover -q -s scripts -p 'test_*.py' && python scripts/concepts.py check"

concepts:
	docker run --rm --user "$$(id -u):$$(id -g)" -v "$(CURDIR)":/repo -w /repo -e PYTHONDONTWRITEBYTECODE=1 \
		python:3.12-slim python scripts/concepts.py write

# Mutation spot-check: mutate the core logic one change at a time and make sure some test fails each time.
# Slow (minutes per module), so not part of `make test`. Fails if any mutant survives.
#   make mutate-backend MUTATE_MODULES=app/services/quality.py MUTATE_TESTS=tests/test_quality.py
MUTATE_MODULES ?= app/services/config.py app/services/quality.py app/services/diagram_verify.py
MUTATE_TESTS ?= tests

mutate: mutate-backend mutate-frontend

mutate-backend:
	docker run --rm -v "$(CURDIR)/backend":/app:ro -w /app -e PYTHONDONTWRITEBYTECODE=1 python:3.12-slim \
		sh -c "pip install -q --disable-pip-version-check --root-user-action=ignore -r requirements-dev.txt \
		&& python scripts/mutate.py --tests $(MUTATE_TESTS) -- $(MUTATE_MODULES)"

mutate-frontend:
	docker run --rm -e HOME=/tmp -v "$(CURDIR)/frontend":/src:ro node:22-slim sh -c "mkdir /w && cd /src \
		&& tar --exclude=node_modules --exclude=dist --exclude=coverage -cf - . | tar -xf - -C /w && cd /w \
		&& npm ci --no-audit --no-fund --loglevel=error && node scripts/mutate.mjs"
