# Contributing

Thank you for your interest in contributing to n8n-nodes-revenium-anthropic!

## Getting Started

1. Fork the repository and create a feature branch
2. Make your changes following existing code patterns
3. Test your changes
4. Submit a pull request with a clear description

## What to Contribute

- Bug fixes and improvements
- Documentation updates
- Test coverage improvements
- Performance optimizations

## Guidelines

- Follow the existing code style
- Include tests for new functionality when applicable
- Update documentation if needed
- Keep changes focused and atomic

## Development Setup

```bash
# Clone your fork
git clone https://github.com/YOUR_USERNAME/revenium-middleware-anthropic-n8n.git
cd revenium-middleware-anthropic-n8n

# Install dependencies
npm install

# Build the project
npm run build

# Run tests
npm test
```

## Releasing

Releases are published to npm only by the `Publish` workflow (`.github/workflows/publish.yml`) in `revenium/revenium-middleware-anthropic-n8n`. Do not run `npm publish` from a laptop.

1. Merge the release pull request, with the new `version` in `package.json` and its `CHANGELOG.md` entry, into `main` of the internal repository.
2. Export the internal repository with `export_public_repo_step_1.sh`, which prints the folder it exported to. Clone `revenium/revenium-middleware-anthropic-n8n`, create a branch from `main`, copy the export over it with `rsync -a --delete --exclude .git <export-folder>/ ./` so files that left the allowlist are removed, push the branch, open a pull request and merge it into `main`.
3. Push the tag `v<version>` on a commit on `main` of `revenium/revenium-middleware-anthropic-n8n`, normally the export merge commit, for example `git tag v0.2.0 <merge-commit> && git push origin v0.2.0`. Stop here: the workflow does the rest.

The workflow then:

- fails before building when the tag does not match `version` in `package.json` or when it points at a commit that is not on `main`;
- installs with `npm ci`, builds, lints, runs the unit tests, and packs the package once;
- resolves the dependencies a customer installs today, since customers do not get `package-lock.json`;
- scans the packed package, `package-lock.json` and the resolved dependency list with the shared Revenium malware scan, and stops when the scan finds a threat or cannot finish, for example with outdated virus definitions;
- publishes to npm with trusted publishing, without a stored token, only when the package has the exact checksum the scan recorded as clean, so npm attaches provenance to it;
- attaches the scan report `report.json` to the GitHub Release `v<version>`, creating the release when the tag has none.

A version that npm already has cannot be published again, so a tag pushed after a manual `npm publish` fails at the upload. For the same reason, when only the `release` job fails, use "Re-run failed jobs" on the same run while its artifacts are kept (90 days by default); "Re-run all jobs" fails at the upload.

A pull request that changes the workflow, `package.json` or `package-lock.json`, and every manual run from the Actions tab, rehearses the build and the scan without publishing. A manual run with `inject_eicar` packs the harmless EICAR anti-virus test file into the package; the scan step then fails, and the run passes only when the scan report shows the verdict `threat` for the EICAR test file in the package.

The workflow depends on settings outside this repository:

- npm: `n8n-nodes-revenium-anthropic` has a trusted publisher for the organization `revenium`, the repository `revenium-middleware-anthropic-n8n`, the workflow `publish.yml` and the environment `npm`, requires two-factor authentication, and disallows tokens. Renaming the workflow file or the environment makes npm refuse the upload.
- GitHub: `revenium/revenium-middleware-anthropic-n8n` has an environment `npm` with required reviewers, limited to `v*` tags, and a ruleset that keeps `v*` tags from being moved or deleted and lets only release maintainers create them, so a tag on a commit outside `main` cannot bring its own copy of the workflow.

## Questions?

- Check existing issues first
- For bugs: Create an issue with reproduction steps
- For questions: Email support@revenium.io

## Security

For security vulnerabilities, please follow our [Security Policy](https://github.com/revenium/revenium-middleware-anthropic-n8n/blob/HEAD/SECURITY.md) - do not create public issues.

## License

By contributing, you agree your contributions will be licensed under the same license as this project.
