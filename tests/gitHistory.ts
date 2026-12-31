import {execFileSync} from 'node:child_process';

/** Migration proofs compare today's code with exact older commits. A copy of the repository without that history (a
 * shallow CI checkout, or a public repository started from a snapshot) cannot run them: the test says so and stops
 * without failing. GODS_EYE_REQUIRE_HISTORY=1 turns the skip into a failure where the history must be present. */
export function requireGitHistory(test: string, commits: string[]) {
  const missing = commits.filter((commit) => {
    try { execFileSync('git', ['cat-file', '-e', `${commit}^{commit}`], {stdio: 'ignore'}); return false; }
    catch { return true; }
  });
  if (!missing.length) return;
  const why = `${test}: compares the code with commit${missing.length > 1 ? 's' : ''} ${missing.join(', ')}, which this copy of the repository does not have.`;
  if (process.env.GODS_EYE_REQUIRE_HISTORY === '1') throw new Error(why);
  console.log(`Skipped. ${why} It needs the full project history.`);
  process.exit(0);
}
