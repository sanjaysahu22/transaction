package config

import (
	"bufio"
	"os"
	"strings"
)

// LoadDotEnv loads KEY=VALUE pairs from a .env file without overwriting
// variables that are already present in the process environment.
//
// It looks at ENV_FILE first, then .env and ../.env so the server works both
// from the repository root and from inside backend/.
func LoadDotEnv() {
	candidates := []string{}
	if p := strings.TrimSpace(os.Getenv("ENV_FILE")); p != "" {
		candidates = append(candidates, p)
	}
	candidates = append(candidates, ".env", "../.env", "../../.env")

	for _, path := range candidates {
		if err := loadFile(path); err == nil {
			return
		}
	}
}

func loadFile(path string) error {
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close()

	scanner := bufio.NewScanner(f)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		line = strings.TrimPrefix(line, "export ")
		key, value, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		key = strings.TrimSpace(key)
		value = strings.TrimSpace(value)
		value = strings.Trim(value, `"'`)
		if key == "" {
			continue
		}
		if _, exists := os.LookupEnv(key); exists {
			continue
		}
		_ = os.Setenv(key, value)
	}
	return scanner.Err()
}
