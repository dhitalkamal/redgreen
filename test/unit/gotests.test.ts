import { describe, expect, it } from 'vitest';
import { changedLines, SUITE_METHOD, testsAt } from '../../src/check/gotests';

// real `git diff -U0` output; the hunk headers name the function before the hunk, not the
// changed one (the helper change says TestA, the TestNew hunk says TestB), so they are not used
const DIFF = `diff --git a/a_test.go b/a_test.go
index efb9dcc..f8ef265 100644
--- a/a_test.go
+++ b/a_test.go
@@ -6 +6 @@ func TestA(t *testing.T) {
-	if 1 != 1 {
+	if 1 != 2 {
@@ -11 +11 @@ func TestA(t *testing.T) {
-func helper() int { return 1 }
+func helper() int { return 2 }
@@ -15,0 +16,4 @@ func TestB(t *testing.T) {
+
+func TestNew(t *testing.T) {
+	t.Run("sub", func(t *testing.T) {})
+}
`;

const SOURCE = `package m

import "testing"

func TestA(t *testing.T) {
	if 1 != 2 {
		t.Fatal("x")
	}
}

func helper() int { return 2 }

func TestB(t *testing.T) {
	_ = helper()
}

func TestNew(t *testing.T) {
	t.Run("sub", func(t *testing.T) {})
}
`;

describe('changedLines', () => {
  it('lists the new-side lines of every hunk', () => {
    expect(changedLines(DIFF)).toEqual([6, 11, 16, 17, 18, 19]);
  });

  it('places a pure deletion at the line before it', () => {
    expect(changedLines('@@ -7,2 +6,0 @@\n-a\n-b\n')).toEqual([6]);
  });
});

describe('testsAt', () => {
  it('names the test functions that hold changed lines, not helpers or blank lines', () => {
    expect(testsAt(SOURCE, changedLines(DIFF))).toEqual(['TestA', 'TestNew']);
  });

  it('names fuzz and example functions and skips comment lines above a function', () => {
    const src = 'package d\n\nfunc TestOld(t *testing.T) {}\n\n// FuzzDoc fuzzes\nfunc FuzzDoc(f *testing.F) {}\nfunc ExampleDoc() {}\n';
    expect(testsAt(src, [4, 5, 6, 7])).toEqual(['FuzzDoc', 'ExampleDoc']);
  });

  // go identifiers may hold any unicode letter or digit
  it('names test functions with non-ascii letters', () => {
    expect(testsAt('package d\n\nfunc TestÜber(t *testing.T) {}\n', [3])).toEqual(['TestÜber']);
  });

  // testify suite methods run as TestSuite/TestX under a runner the pr may not touch
  it('flags a change inside a test method it cannot name', () => {
    const src = 'package d\n\nfunc (s *S) TestX() {\n\ts.Equal(1, 1)\n}\n\nfunc TestPlain(t *testing.T) {}\n';
    expect(testsAt(src, [4, 7])).toEqual([SUITE_METHOD, 'TestPlain']);
  });

  it('names nothing when only types or helpers change', () => {
    const src = 'package d\n\ntype x struct{}\n\nfunc helper() {}\n';
    expect(testsAt(src, [3, 5])).toEqual([]);
  });
});
