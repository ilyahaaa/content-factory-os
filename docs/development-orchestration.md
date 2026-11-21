# Development orchestration v1 (opt-in)

This is **GitHub Actions + OpenAI Codex action**, **not** an unattended ChatGPT Codex Cloud task. GitHub executes Codex in a short-lived hosted runner. Using it requires a separately billed **OpenAI API key**. ChatGPT subscription access does not pay for the API. Neither this workflow nor the app is deployed as a SaaS.

## What is already configured
- Workflow: `.github/workflows/development-agent.yml`
- Agent policy: `.github/agent-instructions.md`
- Queue: trusted owner-authored open GitHub issues marked `agent:ready`
- Scheduled selection: at most **one issue per day** (02:15 UTC), only after opt-in
- Manual action: Actions → **Codex Development Agent (opt-in)** → Run workflow with an issue number
- Output: a separate Git branch and review-only PR; never automatic merge or deploy
- Guard: the agent can propose modifications only to `app/`, `lib/`, `tests/`, `docs/`, `supabase/` and `README.md`
- Checks: lint, typecheck, tests and build; failed checks produce a **draft** PR for inspection, if code was generated

## REQUIRED steps to activate (repository owner only)
1. Create a **project-limited API key** with a small budget and alerts at https://platform.openai.com/. API usage may incur charges. Budget alerts are not necessarily a hard stop; inspect provider controls.
2. In GitHub repo Settings → Secrets and variables → Actions → **Secrets**, add `OPENAI_API_KEY`. Never add it to code, issues, chat, or a .env file in Git.
3. Under **Variables**, add `CFOS_AGENT_ENABLED` = `true`. Until that variable exists and equals `true`, the workflow job is skipped and makes no Codex calls.
4. In Settings → Actions → General → Workflow permissions, ensure the workflow can create pull requests where supported, and verify repository policies. Do not grant broad third-party permissions.
5. Create label `agent:ready`. Apply only to issues authored by the owner and explicitly approved for unattended implementation.
6. First run should be manual on a small, harmless issue with clear acceptance criteria. Review the resulting PR and cost before enabling scheduled jobs.
7. Turn off unattended development by setting `CFOS_AGENT_ENABLED=false` or removing the queue label.

## Safety and operational limitations
- This is a *bounded single-issue runner*, not an endless autonomous development loop. Timeout 45 minutes. Cron may be delayed by GitHub.
- Actual API spending depends on prompt/context/model/token use; **45-minute timeout is not a hard dollar cap**.
- The GitHub workflow has a write-capable token in its own job, but checkout credentials are not persisted and the token is only exposed to preparation/publication steps, not intentionally to the Codex step. Treat agent code execution as untrusted and review threat model before enabling with real secrets.
- Some features (dependencies, workflow edits, deployments, billing, hosted databases) are deliberately excluded.
- Never put private customer data, passwords, tokens or production secrets in GitHub issues.
- Change access controls only after a human security review.
- GitHub Actions may be subject to plan limits.
- On `main`, normal CI still runs; PRs can be inspected by a human or external reviewer.
- A real spending cap and more rigorous bot sandboxing are required before increasing frequency, autonomy or write permissions.
