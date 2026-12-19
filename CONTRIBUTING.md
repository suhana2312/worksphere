# Contributing to WorkSphere

1. Branch from `main` using `feat/<topic>`, `fix/<topic>`, or `prompt/<version>`.
2. Keep commits atomic and meaningful (Conventional Commits recommended: `feat(api): ...`, `fix(ai): ...`).
3. Ensure `.env` files and secrets are NEVER committed (`.gitignore` blocks them).
4. Run all local verification commands before opening a PR:
   - `npm.cmd run typecheck`
   - `npm.cmd run test:api`
   - `npm.cmd run test:web`
   - `services/processor`: `pytest -v`
   - `services/ai-analytics`: `pytest -v && python -m evals.run_eval`
5. Changes to `prompts/` require review from `@worksphere/ai-platform` and `@worksphere/security-team` per `.github/CODEOWNERS`.
