.PHONY: go-sync go-test go-build go-build-all go-run

go-sync:
	bash scripts/build-go.sh --sync-only

go-test: go-sync
	cd go && go vet ./... && go test -race -count=1 ./...

go-build:
	bash scripts/build-go.sh --current

go-build-all:
	bash scripts/build-go.sh --all

go-run: go-sync
	cd go && go run ./cmd/app-hub
