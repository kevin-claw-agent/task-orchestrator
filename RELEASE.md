# Release Process

This document describes the release workflow for Task Orchestrator.

## Versioning

We follow [Semantic Versioning](https://semver.org/):
- **MAJOR**: Breaking changes
- **MINOR**: New features (backward compatible)
- **PATCH**: Bug fixes (backward compatible)

## Release Branches

### Standard Release

1. Create release branch from `develop`:
   ```bash
   git checkout -b release/v1.1.0 develop
   ```

2. Update version in `package.json`:
   ```bash
   npm version minor --no-git-tag-version  # or major/patch
   ```

3. Update `CHANGELOG.md` with release date and changes

4. Commit version bump:
   ```bash
   git add package.json CHANGELOG.md
   git commit -m "chore(release): prepare v1.1.0"
   ```

5. Push release branch and create PR to `master`

6. After PR merge, tag the release:
   ```bash
   git checkout master
   git pull origin master
   git tag -a v1.1.0 -m "Release v1.1.0"
   git push origin v1.1.0
   ```

7. CI will automatically:
   - Build Docker images
   - Push to GitHub Packages
   - Create GitHub Release
   - Deploy to production (if configured)

8. Merge `master` back to `develop`:
   ```bash
   git checkout develop
   git merge master
   git push origin develop
   ```

### Hotfix Release

For urgent production fixes:

1. Create hotfix branch from `master`:
   ```bash
   git checkout -b hotfix/v1.0.1 master
   ```

2. Fix the issue and commit

3. Update version (patch bump)

4. Create PRs to both `master` and `develop`

5. Fast-track review and merge to `master`

6. Tag and release as normal

## Pre-releases

For beta/alpha releases:

```bash
npm version prerelease --preid=beta
# Creates: 1.1.0-beta.0
git tag -a v1.1.0-beta.0 -m "Beta release v1.1.0-beta.0"
```

Pre-releases are published to GitHub Packages with the `beta` tag.

## Automated Release

The release workflow (`release.yml`) handles:

1. **Validation**: Runs full test suite
2. **Build**: Creates production build
3. **Docker**: Builds multi-platform images
4. **Publish**: Pushes to GitHub Container Registry
5. **Release Notes**: Auto-generates from CHANGELOG
6. **Artifacts**: Attaches build artifacts

## Docker Tags

| Tag | Description |
|-----|-------------|
| `latest` | Latest stable release |
| `v1.0.0` | Specific version |
| `v1.0` | Latest patch in minor version |
| `v1` | Latest in major version |
| `develop` | Latest develop branch build |
| `sha-abc123` | Specific commit |

## Checklist

Before releasing:

- [ ] All tests passing
- [ ] CHANGELOG.md updated
- [ ] Version bumped in package.json
- [ ] Documentation updated
- [ ] Migrations prepared (if database changes)
- [ ] No critical or high security vulnerabilities
- [ ] Performance benchmarks acceptable

## Post-Release

- [ ] Verify Docker images published
- [ ] Verify GitHub Release created
- [ ] Update deployment manifests
- [ ] Announce in discussions
- [ ] Monitor error rates
- [ ] Update demo site (if applicable)

## Rollback

If a release causes issues:

1. Identify last stable version
2. Update deployment to previous version:
   ```bash
   kubectl set image deployment/api api=ghcr.io/kevin-claw-agent/task-orchestrator:v1.0.0
   ```
3. Investigate and prepare hotfix
4. Communicate status to users
