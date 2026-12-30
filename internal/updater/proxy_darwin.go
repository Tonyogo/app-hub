//go:build darwin

package updater

import "os/exec"

func osProxy(scheme string) string {
	output, err := exec.Command("scutil", "--proxy").Output()
	if err != nil {
		return ""
	}
	return scutilProxyURL(string(output), scheme)
}
