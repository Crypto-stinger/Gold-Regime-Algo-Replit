$ErrorActionPreference = "Stop"

$python = "C:\Users\nigel\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe"
& $python -m unittest discover -s server\__tests__

