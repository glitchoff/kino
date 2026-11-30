import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

/**
 * Redirects the test suite's temp files into one directory that is deleted at
 * the end of the run.
 *
 * Why: the suite calls `mkdtempSync(join(tmpdir(), "kino-*"))` ~80 times, and
 * most of those never clean up. A full run left **572 directories (42.8 MB)**
 * in `%TEMP%` on C:, which is the smallest partition on this machine — the
 * exact failure `scratch.ts` was written to avoid for renders, reappearing in
 * the tests.
 *
 * Fixing each call site would be 80 edits and the next new test would forget
 * again. Overriding `TMPDIR`/`TEMP` before any worker starts means every
 * `os.tmpdir()` call lands here, including ones inside kino's own code, and one
 * teardown removes the lot.
 *
 * The directory lives under `.kino/` in the repo, not on C:, for the same
 * reason renders stage there.
 */

const TEST_TMP = join(process.cwd(), ".kino", "test-tmp");

export default function setup() {
  // `mkdtempSync` already cleared anything stale from an interrupted run.
  rmSync(TEST_TMP, { recursive: true, force: true });
  mkdirSync(TEST_TMP, { recursive: true });

  // Node reads `TMPDIR` on POSIX and `TEMP`/`TMP` on Windows; `os.tmpdir()`
  // consults all of them. Set every name so the redirect holds on any platform.
  process.env.TMPDIR = TEST_TMP;
  process.env.TEMP = TEST_TMP;
  process.env.TMP = TEST_TMP;

  return () => {
    // Keep the directory on failure so a crashed run can be inspected, but
    // remove it when everything passed.
    if (process.exitCode === 0 || process.exitCode === undefined) {
      rmSync(TEST_TMP, { recursive: true, force: true });
    } else if (existsSync(TEST_TMP)) {
      console.warn(`[kino] tests failed; temp files kept in ${TEST_TMP}`);
    }
  };
}
