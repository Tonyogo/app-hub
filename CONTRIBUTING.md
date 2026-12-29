# Contributing to `app-hub`

Thank you for your interest in contributing to `app-hub`!

## Getting Started

1. **Architecture & Agent Standards**: Read [AGENTS.md](AGENTS.md) and [README.md](README.md) to understand the pure-Go (`CGO_ENABLED=0`) gateway architecture, dual-protocol fidelity, error format conventions, credential masking, and testing standards.
2. **Prerequisites**:
   - Go `1.26+`
   - Node.js `22+` (for building and typechecking `ui/`)

## Development Workflow

1. Fork and clone the repository.
2. Install UI dependencies (if working on `ui/` or building the embedded bundle):
   ```bash
   npm --prefix ui install
   ```
3. Create a feature branch:
   ```bash
   git checkout -b feature/your-feature-name
   ```
4. Run validation before committing:
   ```bash
   gofmt -l cmd internal
   make go-test
   npm --prefix ui run typecheck
   make go-build
   ```
5. Use Conventional Commits (e.g., `feat:`, `fix:`, `refactor:`, `docs:`, `test:`, `chore:`) for commit messages.
6. Submit a Pull Request targeting `main`.
