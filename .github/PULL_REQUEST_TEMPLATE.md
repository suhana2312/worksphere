## Summary
- [ ] What change does this PR make?
- [ ] Which assessment / issue does it address?

## Engineering Checklist
- [ ] Inputs validated on server with Zod / Pydantic
- [ ] Tenant isolation (`org_id`) & server-side RBAC verified
- [ ] Automated tests added (success, invalid input, auth/boundary, failure path)
- [ ] No secrets, tokens, or stack traces exposed
- [ ] Docs / OpenAPI updated if contract changed

## AI / Prompt Change Checklist (if touching `prompts/`, `ai/`, or `evals/`)
- [ ] Prompt version incremented in `prompts/registry.json` with rationale
- [ ] Before/after evaluation comparison attached
- [ ] `python -m evals.run_eval` passes 100% safety checks & >=95% overall
- [ ] Rollback target version verified
