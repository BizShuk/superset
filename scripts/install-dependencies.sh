#!/usr/bin/env bash
# Install the terminal preview tools (macOS arm64); magick comes from Homebrew,
# the others go into ~/.local:
#   kitten         show images in Ghostty
#   mermaid-ascii  render Mermaid as text in any terminal
#   mmdc           render Mermaid to PNG / SVG / PDF with the installed Google Chrome
#   magick         show images as sixel in the VS Code integrated terminal
set -euo pipefail

KITTY_VERSION="0.51.1"
KITTY_SHA256="23ab050dd0143da094c01f1fcbb777ce470b53ce96c05e3798c94a90fca9d447"
MERMAID_ASCII_VERSION="1.6.2"
MERMAID_ASCII_SHA256="ee46ce2f41f83ef59830c541c23b99a7937cea278b7502218d079b973fd2ac1b"
MERMAID_CLI_VERSION="12.2.0"
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"

bin_dir="$HOME/.local/bin"
mmdc_dir="$HOME/.local/share/mermaid-cli"

if [[ "$(uname -sm)" != "Darwin arm64" ]]; then
    echo "Unsupported platform: $(uname -sm) (macOS arm64 only)" >&2
    exit 1
fi
if [[ ! -x "$CHROME" ]]; then
    echo "mmdc needs Google Chrome: $CHROME not found" >&2
    exit 1
fi

# An existing magick is kept: reinstalling would upgrade shared Homebrew libraries.
if ! command -v magick >/dev/null; then
    if ! command -v brew >/dev/null; then
        echo "magick needs Homebrew: brew not found" >&2
        exit 1
    fi
    brew install imagemagick
fi

tmp_dir="$(mktemp -d)"
trap 'rm -rf "$tmp_dir"' EXIT
mkdir -p "$bin_dir" "$mmdc_dir"

download() { # url sha256 output
    echo "Downloading $1"
    curl -fsSL --retry 3 -o "$3" "$1"
    echo "$2  $3" | shasum -a 256 -c - >/dev/null
}

download "https://github.com/kovidgoyal/kitty/releases/download/v$KITTY_VERSION/kitten-darwin-arm64" \
    "$KITTY_SHA256" "$tmp_dir/kitten"
install -m 755 "$tmp_dir/kitten" "$bin_dir/kitten"

download "https://github.com/AlexanderGrooff/mermaid-ascii/releases/download/$MERMAID_ASCII_VERSION/mermaid-ascii_Darwin_arm64.tar.gz" \
    "$MERMAID_ASCII_SHA256" "$tmp_dir/mermaid-ascii.tar.gz"
tar -xzf "$tmp_dir/mermaid-ascii.tar.gz" -C "$tmp_dir" mermaid-ascii
install -m 755 "$tmp_dir/mermaid-ascii" "$bin_dir/mermaid-ascii"

echo "Installing @mermaid-js/mermaid-cli@$MERMAID_CLI_VERSION"
# --ignore-scripts skips Puppeteer's own browser download; the wrapper uses Chrome.
npm install --prefix "$mmdc_dir" --ignore-scripts --no-audit --no-fund --loglevel=error \
    "@mermaid-js/mermaid-cli@$MERMAID_CLI_VERSION"
cat >"$tmp_dir/mmdc" <<EOF
#!/usr/bin/env bash
export PUPPETEER_EXECUTABLE_PATH="\${PUPPETEER_EXECUTABLE_PATH:-$CHROME}"
exec "$mmdc_dir/node_modules/.bin/mmdc" "\$@"
EOF
install -m 755 "$tmp_dir/mmdc" "$bin_dir/mmdc"

"$bin_dir/kitten" --version
echo "mermaid-ascii $MERMAID_ASCII_VERSION"
echo "mmdc $("$bin_dir/mmdc" --version)"
magick -version | head -n 1
