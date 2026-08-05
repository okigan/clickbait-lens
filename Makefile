# Override with `make serve PORT=9000` when 8787 is taken.
PORT ?= 8787

.PHONY: help install build extension serve test lint test-backend test-extension test-e2e clean

# Target names say what they do. `make extension` builds the extension; the
# test targets are all prefixed `test-`.
help:
	@echo "Setup"
	@echo "  make install         install backend, extension and e2e dependencies"
	@echo ""
	@echo "Run"
	@echo "  make build           build the extension into extension/dist"
	@echo "  make extension       alias for build"
	@echo "  make serve           run the backend on http://127.0.0.1:$(PORT)"
	@echo ""
	@echo "Test"
	@echo "  make test            lint + all three suites"
	@echo "  make test-backend    pytest"
	@echo "  make test-extension  typecheck only (no build)"
	@echo "  make test-e2e        Playwright, with the extension loaded"
	@echo "  make lint            ruff check + format check"
	@echo ""
	@echo "  make clean           remove build output and local databases"

install:
	cd backend && uv sync --group dev
	cd extension && npm install
	cd e2e && npm install

# Builds popup + service worker, then the content script as a standalone IIFE.
# Output lands in extension/dist — that is the directory Chrome loads unpacked.
build:
	@cd extension && [ -d node_modules ] || npm install
	cd extension && npm run build
	@echo
	@echo "Built extension/dist — load it at chrome://extensions (Developer mode → Load unpacked)."
	@ls extension/dist

extension: build

serve:
	cd backend && CBL_PORT=$(PORT) uv run clickbait-lens

test-backend:
	cd backend && uv run pytest -q

test-extension:
	cd extension && npm run typecheck

# Runs the documented build command from clean and checks that every file the
# manifest references actually exists. `make extension` once ran only a
# typecheck and produced no dist/ at all; nothing caught it, because the e2e
# suite built the extension through a different command. This target is the
# one that would have.
test-build:
	rm -rf extension/dist
	$(MAKE) --no-print-directory build

test-e2e:
	cd e2e && npm test

lint:
	cd backend && uv run ruff check . && uv run ruff format --check .

test: lint test-backend test-extension test-build test-e2e

clean:
	rm -rf extension/dist e2e/test-results e2e/playwright-report
	rm -f backend/*.db
