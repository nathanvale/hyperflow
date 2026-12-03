# Repository commands

The kernel's skills are installed under `.agents/skills/` (and linked under `.claude/skills/`). Read the matching skill before working:

- Write commands on the agent-cli-kernel package: read `.agents/skills/agent-cli-kernel/SKILL.md`.
- Prove that a CLI built on agent-cli-kernel really works, the way a user meets it: read `.agents/skills/verify-cli/SKILL.md`.
- Set up HyperFlow on a Mac, choose storage folders, or verify a fresh installation: read `.agents/skills/setup-hyperflow/SKILL.md`.

Use the existing repository CLI at src/cli.ts. Add commands through src/commands.ts.
Keep domain implementation in separate files and preserve one public application CLI.

Before naming a file, folder or symbol, look in the glossary first ([glossary map](GLOSSARY-MAP.md)); if it has a word for this, use it.
Names check: bun run check:names --staged, or --against <base> for a pull request.

Check command: bun run check
PR check, before handing back or pushing: bun run check:pr (override the base with BASE=<commit>).
Every pull request that changes the package needs a changeset: run bunx changeset add (or --empty).
Smoke: bun run start --help
Source packet: https://github.com/nathanvale/hyperflow

## Comments

Lint refuses a comment in code, so say it in a name, a type or a test title.
A comment that opens with `Platform:` or `Interface:` makes a claim that a reviewer checks. It is not a way to keep a comment.

The lint rule files in config/ are the template's. Change a lint rule in the template, not here.
