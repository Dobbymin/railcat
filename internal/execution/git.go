package execution

import (
	"bytes"
	"crypto/sha256"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
)

// git runs a read-only command: no index refresh, filters of diff, or monitor.
func git(dir string, args ...string) ([]byte, error) {
	cmd := exec.Command("git", append([]string{"--no-optional-locks", "-c", "core.fsmonitor=false", "-C", dir}, args...)...)
	// Hooks export these, and they would name another repository.
	cmd.Env = slices.DeleteFunc(os.Environ(), func(v string) bool {
		return strings.HasPrefix(v, "GIT_DIR=") || strings.HasPrefix(v, "GIT_COMMON_DIR=") ||
			strings.HasPrefix(v, "GIT_WORK_TREE=") || strings.HasPrefix(v, "GIT_INDEX_FILE=")
	})
	return cmd.Output()
}

// Git runs the same read-only command for other packages.
func Git(dir string, args ...string) ([]byte, error) { return git(dir, args...) }

// Fingerprint identifies the commit and uncommitted content of a worktree. It
// is "" when that cannot be told, which never equals a stored version.
func Fingerprint(dir string) string {
	out, err := git(dir, "rev-parse", "--show-toplevel", "HEAD")
	top, head, ok := strings.Cut(strings.TrimSpace(string(out)), "\n")
	if err != nil || !ok {
		return ""
	}
	diff, err := git(top, "diff", "HEAD", "--binary", "--no-ext-diff", "--no-textconv")
	if err != nil {
		return ""
	}
	untracked, err := git(top, "ls-files", "--others", "--exclude-standard", "-z")
	if err != nil {
		return ""
	}
	if len(diff) == 0 && len(untracked) == 0 {
		return head
	}
	h := sha256.New()
	fmt.Fprintf(h, "%d\n", len(diff))
	h.Write(diff)
	for _, name := range bytes.Split(bytes.TrimSuffix(untracked, []byte{0}), []byte{0}) {
		if len(name) == 0 {
			continue
		}
		path := filepath.Join(top, string(name))
		info, err := os.Lstat(path)
		if err != nil {
			return ""
		}
		var content []byte
		switch {
		case info.Mode()&os.ModeSymlink != 0:
			target, err := os.Readlink(path)
			if err != nil {
				return ""
			}
			content = []byte(target)
		case info.Mode().IsRegular():
			f, err := os.Open(path)
			if err != nil {
				return ""
			}
			one := sha256.New()
			_, err = io.Copy(one, f)
			f.Close()
			if err != nil {
				return ""
			}
			content = one.Sum(nil)
		}
		fmt.Fprintf(h, "%q %o %x\n", name, info.Mode(), content)
	}
	return fmt.Sprintf("%s+%x", head, h.Sum(nil))
}
