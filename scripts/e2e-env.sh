# Sourced, not run: exports and lists eas.json's e2e-simulator env, so native
# app and JavaScript can't drift. Read NUL-separated to avoid quoting bugs.
profile_env="$(mktemp)"
node -e '
  const env = require("./eas.json").build["e2e-simulator"].env ?? {};
  for (const [key, value] of Object.entries(env)) {
    if (!/^[A-Z_][A-Z0-9_]*$/.test(key)) throw new Error(`Unexpected env name in eas.json: ${key}`);
    process.stdout.write(`${key}=${value}\0`);
  }
' > "$profile_env"
while IFS= read -r -d '' pair; do
  export "$pair"
  echo "  ${pair%%=*}=${pair#*=}"
done < "$profile_env"
rm -f "$profile_env"
