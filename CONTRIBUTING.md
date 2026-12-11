# Contributing to CloudDesk

Thank you for helping to improve CloudDesk. This page explains how to propose a change.

## Reporting bugs and requesting features

Use GitHub Issues: https://github.com/fizahamayil/cloudesk/issues

- **Bug:** what you did, what you expected, what happened instead, and your setup (website / desktop app / Chrome
  extension, Windows version, Chrome version). Screenshots help.
- **Feature request:** the problem you want to solve and how you imagine it working.
- **Security problems:** do not open a public issue. See [SECURITY.md](SECURITY.md).

## Contribution process

1. **Fork** the repository on GitHub and clone your fork.
2. **Create a branch** for your change from `main`, for example `fix/login-error-message` or `feature/chat-emoji`.
3. **Make the change** and add or update tests in `tests/` where it makes sense.
4. **Run the tests** (see below) and make sure they pass.
5. **Open a pull request** against `main` in https://github.com/fizahamayil/cloudesk. Describe what you changed, why,
   and how you tested it. Link the issue it fixes (e.g. `Fixes #12`).
6. **Review:** a maintainer reviews the pull request. Please answer the comments and push follow-up commits to the
   same branch. The pull request is merged when the review is approved and the tests pass.

## Requirements

- **Follow the existing code style.** Plain JavaScript (no build step) for the website, backend, desktop app and
  extension. Match the formatting, naming and comment style of the file you are editing. Keep changes focused: one
  topic per pull request, no unrelated reformatting.
- **Run the tests in `tests/` before submitting:**
  ```
  cd backend && npm install
  cd ../tests && npm install
  node run-all.js            # every suite, or e.g.: node run-all.js api login pages-smoke
  ```
  Browser tests need Chrome for Testing / Chromium (`CHROME_PATH`); the desktop-app tests need Electron
  (`npm install` in `desktop`). See "Running the tests" in the README.
- **Test policy:** every new feature and every bug fix must come with automated tests in `tests/` (a new check in an
  existing suite or a new suite registered as `test:<name>` in `tests/package.json`). A bug fix should include a test
  that fails without the fix. **All tests must pass before a pull request is merged**; the CI workflow
  (`.github/workflows/ci.yml`) runs the lint check and the fast tests on every push and pull request.
- **Lint:** run `npm run lint` in the repository root and fix what it reports.
- **No secrets in commits.** Never commit `.env` files, private keys (`.pem`), passwords, tokens, database dumps,
  backups or credentials. Configuration goes in `backend/.env`, which is ignored by git (the README section
  "Configuration" lists the settings).
- **No build output.** Do not commit installers or other build binaries (`.exe`, `.dmg`, `.apk`, `node_modules`).
- **Clear commit messages.** A short summary line (what changed), then, if needed, a blank line and a few lines on
  why. Example: `Login: show "Caps Lock is on" under the password field`.
- **Security headers stay strict.** The website's Content-Security-Policy does not allow inline scripts: put page
  scripts in `js/` files, not in `<script>` blocks or `onclick="..."` attributes.

## License

By contributing, you agree that your contributions are licensed under the MIT License (see [LICENSE](LICENSE)).
