# Contributing to `app-hub`

Thank you for your interest in contributing to `app-hub`!

## Getting Started

1. **Architecture Overview**: Please read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) to understand the system design, request flow, and cluster resilience models.
2. **Development Standards**: Please review [docs/DEVELOPMENT_GUIDE.md](docs/DEVELOPMENT_GUIDE.md) for code styling, TypeScript requirements, error format conventions, credential masking, and testing standards.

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
5. Follow [Conventional Commits](docs/DEVELOPMENT_GUIDE.md#51-提交信息规范-conventional-commits) for commit messages.
6. Submit a Pull Request targeting `main`.
