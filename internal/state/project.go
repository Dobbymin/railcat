package state

import (
	"crypto/rand"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
)

var uuid = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`)

// identify returns the project UUID and the directory that holds it, creating
// both on first use. dir is inside a Git project, or is the root of a project
// without Git.
func identify(dir string) (id, idDir string, err error) {
	if dir, err = filepath.Abs(dir); err != nil {
		return
	}
	if dir, err = filepath.EvalSymlinks(dir); err != nil {
		return
	}
	cmd := exec.Command("git", "-C", dir, "rev-parse", "--path-format=absolute", "--git-common-dir")
	// Hooks export these, and they would name another repository.
	cmd.Env = slices.DeleteFunc(os.Environ(), func(v string) bool {
		return strings.HasPrefix(v, "GIT_DIR=") || strings.HasPrefix(v, "GIT_COMMON_DIR=") || strings.HasPrefix(v, "GIT_WORK_TREE=")
	})
	out, gitErr := cmd.Output()
	if gitErr == nil {
		idDir = filepath.Join(strings.TrimSuffix(string(out), "\n"), "railcat")
	} else {
		// A broken repository must not quietly become a second, non-Git project.
		for p := dir; ; p = filepath.Dir(p) {
			if _, e := os.Lstat(filepath.Join(p, ".git")); e == nil {
				return "", "", fmt.Errorf("find Git common directory: %w", gitErr)
			} else if !errors.Is(e, fs.ErrNotExist) {
				return "", "", e
			}
			if filepath.Dir(p) == p {
				break
			}
		}
		idDir = filepath.Join(dir, ".railcat")
	}
	if err = privateDir(idDir); err != nil {
		return
	}
	id, err = readID(idDir)
	if errors.Is(err, fs.ErrNotExist) {
		if err = createID(idDir); err == nil {
			id, err = readID(idDir)
		}
	}
	return
}

func readID(idDir string) (string, error) {
	file := filepath.Join(idDir, "project-id")
	info, err := os.Lstat(file)
	if err != nil {
		return "", err
	}
	if !info.Mode().IsRegular() || info.Size() > 64 {
		return "", fmt.Errorf("invalid project id file %s", file)
	}
	b, err := os.ReadFile(file)
	if err != nil {
		return "", err
	}
	id := strings.TrimSpace(string(b))
	if !uuid.MatchString(id) {
		return "", fmt.Errorf("invalid project id file %s", file)
	}
	return id, nil
}

// createID publishes a complete file with link, which never replaces an
// existing one: every concurrent caller then reads the same winner.
func createID(idDir string) error {
	var b [16]byte
	rand.Read(b[:])
	b[6], b[8] = b[6]&0x0f|0x40, b[8]&0x3f|0x80
	f, err := os.CreateTemp(idDir, "project-id-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, err = fmt.Fprintf(f, "%x-%x-%x-%x-%x\n", b[:4], b[4:6], b[6:8], b[8:10], b[10:])
	if e := f.Sync(); err == nil {
		err = e
	}
	if e := f.Close(); err == nil {
		err = e
	}
	if err != nil {
		return err
	}
	if err = os.Link(f.Name(), filepath.Join(idDir, "project-id")); errors.Is(err, fs.ErrExist) {
		return nil
	}
	return err
}

// PrivateDir creates a directory below the state directory, one level at a time.
func (s *Store) PrivateDir(names ...string) (string, error) {
	dir := s.Dir
	for _, name := range names {
		dir = filepath.Join(dir, name)
		if err := privateDir(dir); err != nil {
			return "", err
		}
	}
	return dir, nil
}

// privateDir creates one directory level and refuses a link in its place.
func privateDir(dir string) error {
	if err := os.Mkdir(dir, 0700); err != nil && !errors.Is(err, fs.ErrExist) {
		return err
	}
	info, err := os.Lstat(dir)
	if err != nil {
		return err
	}
	if !info.IsDir() {
		return fmt.Errorf("not a directory: %s", dir)
	}
	return nil
}
