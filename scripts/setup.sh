#!/bin/bash
# TrendPods — one-time setup script for Lightsail
# Run: bash scripts/setup.sh

set -e

echo "=== TrendPods Setup ==="
echo ""

# 1. Install dependencies
echo "Installing npm dependencies..."
npm install
echo ""

# 2. Create .env if it doesn't exist
if [ ! -f .env ]; then
  cp .env.example .env
  echo "Created .env from .env.example"
  echo "Edit it now: nano .env"
  echo ""
  read -p "Press Enter after you've filled in .env, or Ctrl+C to do it later... "
else
  echo ".env already exists, skipping."
fi
echo ""

# 3. Check Claude CLI
echo "Checking Claude CLI..."
if command -v claude &> /dev/null; then
  echo "Claude CLI found: $(claude --version 2>/dev/null || echo 'installed')"
  echo "Testing claude --print..."
  RESULT=$(claude --print "say hello" 2>&1) || true
  if [ -n "$RESULT" ]; then
    echo "Claude CLI works!"
  else
    echo "Claude CLI returned empty. You may need to authenticate."
    echo "Run: claude"
    echo "(Copy the URL it prints, open in your browser, approve the login)"
  fi
else
  echo "Claude CLI not found. Install it:"
  echo "  sudo npm install -g @anthropic-ai/claude-code"
  echo "Then authenticate:"
  echo "  claude"
fi
echo ""

# 4. Test run
read -p "Run a test now? This will send a real email. (y/N) " -n 1 -r
echo ""
if [[ $REPLY =~ ^[Yy]$ ]]; then
  echo "Running TrendPods..."
  npm start
  echo ""
  echo "Check your inbox!"
fi
echo ""

# 5. Cron setup reminder
echo "=== Last step: set up cron ==="
echo ""
echo "Run: crontab -e"
echo "Add this line:"
echo ""
echo "  0 0 * * * cd $(pwd) && npx tsx src/index.ts >> logs/cron.log 2>&1"
echo ""
echo "That runs daily at midnight UTC (8am UTC+8)."
echo "Verify with: crontab -l"
echo ""
echo "Done! You'll get your first digest tomorrow morning."
