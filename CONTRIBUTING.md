# Contribute to Resumingo

Use the [development guide](docs/development.md) to run the app with mock data. Open an issue for a bug or a proposed change. For a bug, include your OS, how you launched the app, the shortest steps to reproduce it, and the relevant Doctor or test output.

Keep each pull request focused. Describe what changed and how you verified it. Use a short commit subject that describes the change. Use the fictional sample or a mock fixture in examples, tests, and screenshots. Keep personal resumes, workspaces, and run logs out of commits.

For code changes, run `npm run typecheck`, `npm test`, and `npm run build`. Run `node scripts/privacy-scan.mjs` before submitting. For renderer or handler changes, smoke-test the desktop and web entry points you touched.

Contributions are accepted under the same [Business Source License 1.1](LICENSE) as the project.
