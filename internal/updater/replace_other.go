//go:build !windows

package updater

import (
	"os"
	"path/filepath"
	"syscall"
)

func hideOldExecutable(string) error {
	return nil
}

// Relaunch replaces the current process in-place with the updated executable on Unix systems.
func Relaunch(execPath string, args []string) error {
	if execPath == "" {
		if p, err := os.Executable(); err == nil {
			execPath = p
		}
	}
	resolved := execPath
	if evaluated, err := filepath.EvalSymlinks(execPath); err == nil {
		resolved = evaluated
	}
	argv := append([]string{resolved}, args...)
	return syscall.Exec(resolved, argv, os.Environ())
}
