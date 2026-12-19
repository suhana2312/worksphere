# Prompt Registry & Rollback Guide

Every prompt in WorkSphere is versioned as a reviewed software artifact under `prompts/`.

## Version History
- **v1.0.0** (active): Added strict `<context>` data-boundary instructions, abstention rule for missing evidence, explicit separation between verified facts and AI suggestions, and human-approval requirement for write actions.
- **v0.9.0** (rollback target): Baseline concise grounded Q&A prompt retained for rapid rollback.

## Emergency Rollback Procedure
1. Set `AI_PROMPT_VERSION=v0.9.0` in environment config (or GitHub Actions `rollback.yml` workflow).
2. Restart `api` and `ai-analytics` services.
3. Verify `/health` reports `"promptVersion": "v0.9.0"`.
4. Run deterministic evaluation suite: `cd services/ai-analytics && python -m evals.run_eval`.
5. Log rollback event and correlation ID in `docs/incidents/`.
