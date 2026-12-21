// Conventional Commits as Ledge's history writes them: English, lowercase type, an optional scope
// (`fix(daemon): …`, `feat(desktop): …`, `chore: 0.80.0`).
export default {
  extends: ['@commitlint/config-conventional'],
  rules: {
    // A subject may open on a proper noun or an issue (`#66 — …`, `Windows …`).
    'subject-case': [0],
    // Subjects say why, and often run past 100 characters (about half of the last 200 commits).
    'header-max-length': [0],
    // Agent-written bodies carry long paths and URLs.
    'body-max-line-length': [0],
    'footer-max-line-length': [0]
  }
};
