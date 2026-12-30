//go:build !windows && !darwin

package updater

func osProxy(string) string {
	return ""
}
