package config

import (
	"bytes"
	"crypto/sha256"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
)

func save(f *os.File, data []byte) error {
	_, err := f.Write(data)
	if err == nil {
		err = f.Sync()
	}
	if e := f.Close(); err == nil {
		err = e
	}
	return err
}

// Only change the schema marker. Re-encoding legacy YAML could lose comments,
// custom keys or formatting used by the existing line-based hooks.
func Setup(preview bool) (string, error) {
	if _, e := Load(); e != nil {
		return "", e
	}
	root, e := root()
	if e != nil {
		return "", e
	}
	dir := filepath.Join(root, ".railcat")
	file := filepath.Join(dir, "config.yaml")
	old, e := read(file)
	if e != nil {
		return "", e
	}
	next := []byte("schema_version: 2\n")
	action := "CREATE"
	if old != nil {
		l, e := parse(old)
		if e != nil {
			return "", e
		}
		if l.Version == 2 {
			return "UNCHANGED", nil
		}
		action = "MIGRATE"
		if l.Version == 1 {
			next = regexp.MustCompile(`(?m)^(schema_version:[ \t]*)1([ \t]*(?:#.*)?\r?)$`).ReplaceAll(old, []byte("${1}2${2}"))
		} else {
			// Insert after a document marker, before the first mapping entry.
			pos := 0
			if marker := regexp.MustCompile(`(?m)^---[ \t]*(?:#.*)?\r?\n`).FindIndex(old); marker != nil {
				pos = marker[1]
			}
			if flow := regexp.MustCompile(`(?m)^[ \t]*\{`).FindIndex(old[pos:]); flow != nil && len(bytes.TrimSpace(old[pos:pos+flow[0]])) == 0 {
				pos += flow[1]
				next = []byte("schema_version: 2, ")
			}
			next = append(append(bytes.Clone(old[:pos]), next...), old[pos:]...)
		}
	}
	if l, e := parse(next); e != nil || l.Version != 2 || len(next) > 1<<20 {
		return "", invalid
	}
	if preview {
		return action, nil
	}
	if home, _ := os.UserHomeDir(); root == home {
		return "", invalid
	}
	if e = os.MkdirAll(dir, 0700); e != nil {
		return "", e
	}
	lock := filepath.Join(dir, ".setup-lock")
	if e = os.Mkdir(lock, 0700); e != nil {
		return "", e
	}
	defer os.Remove(lock)
	if old != nil {
		home, e := os.UserHomeDir()
		if e != nil {
			return "", e
		}
		backup := filepath.Join(home, ".railcat", "backups")
		for _, p := range []string{filepath.Dir(backup), backup} {
			if e = os.MkdirAll(p, 0700); e != nil {
				return "", e
			}
			if info, e := os.Lstat(p); e != nil || !info.IsDir() {
				return "", invalid
			}
		}
		name := filepath.Join(backup, fmt.Sprintf("%x-%x.yaml", sha256.Sum256([]byte(root)), sha256.Sum256(old)))
		f, e := os.OpenFile(name, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		if e == nil {
			if e = save(f, old); e != nil {
				return "", e
			}
		} else if !os.IsExist(e) {
			return "", e
		}
		if b, e := read(name); e != nil || !bytes.Equal(b, old) {
			return "", invalid
		}
	}
	replace := func(data, expected []byte) error {
		tmp, e := os.CreateTemp(dir, ".setup-*")
		if e != nil {
			return e
		}
		defer os.Remove(tmp.Name())
		if e = save(tmp, data); e != nil {
			return e
		}
		if b, e := read(tmp.Name()); e != nil || !bytes.Equal(data, b) {
			return invalid
		}
		if b, e := read(file); e != nil || (b == nil) != (expected == nil) || !bytes.Equal(b, expected) {
			return invalid
		}
		if expected == nil {
			return os.Link(tmp.Name(), file)
		}
		return os.Rename(tmp.Name(), file)
	}
	if e = replace(next, old); e != nil {
		return "", e
	}
	if b, e := read(file); e != nil || !bytes.Equal(b, next) {
		return "", invalid
	}
	if _, e = Load(); e != nil {
		if old != nil {
			if err := replace(old, next); err != nil {
				return "", err
			}
		} else if err := os.Remove(file); err != nil {
			return "", err
		}
		return "", e
	}
	return action, nil
}
