# Multi-Architecture Backend Images

The `.github/workflows/backend-multiarch.yml` workflow builds, verifies, and publishes multi-architecture backend Docker images (`linux/amd64` and `linux/arm64`) to `ghcr.io/<owner>/<repo>/backend`.

## How It Works

1. **Per-Architecture Verification (`verify-arch`)**:
   - Builds `backend/Dockerfile` for `linux/amd64` and `linux/arm64` using QEMU and Docker Buildx.
   - Starts each container and polls `http://127.0.0.1:3001/health` before allowing publication.
2. **Multi-Arch Publish (`publish`)**:
   - Runs on pushes to `main`, `v*` tags, and manual `workflow_dispatch` (skipped on pull requests).
   - Pushes a single manifest list containing both `linux/amd64` and `linux/arm64` for the same version/tag.
   - Verifies the published manifest with `docker buildx imagetools inspect`.

## Local Verification

```bash
docker buildx build --platform linux/amd64,linux/arm64 -f backend/Dockerfile ./backend
```
