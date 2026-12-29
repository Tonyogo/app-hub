# Contributing to `app-hub`

Thank you for your interest in contributing to `app-hub`!

## Getting Started

1. **Architecture & Agent Standards**: Please read [AGENTS.md](AGENTS.md) and [README.md](README.md) to understand the local Node.js gateway architecture, dual-protocol fidelity, error format conventions, credential masking, and testing standards.

## Development Workflow

1. Fork and clone the repository.
2. Install dependencies:
   ```bash
   npm install
   npm --prefix ui install
   ```
3. Create a feature branch:
   ```bash
   git checkout -b feature/your-feature-name
   ```
4. Run validation before committing:
   ```bash
   npm run check
   npm run build
   ```
5. Use Conventional Commits (e.g., `feat:`, `fix:`, `refactor:`, `docs:`, `test:`) for commit messages.
6. Submit a Pull Request targeting `main`.
