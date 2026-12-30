//go:build windows

package updater

import (
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
)

// hideOldExecutable marks a locked Windows .old executable with FILE_ATTRIBUTE_HIDDEN.
func hideOldExecutable(path string) error {
	name, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		return err
	}
	return syscall.SetFileAttributes(name, syscall.FILE_ATTRIBUTE_HIDDEN)
}

// Relaunch starts the replaced executable as a child process inheriting stdio on Windows.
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
	cmd := exec.Command(resolved, args...)
	cmd.Stdin = os.Stdin
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	return cmd.Start()
}
