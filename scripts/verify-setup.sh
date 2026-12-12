#!/bin/bash

# MediCare Voice Assistant - Setup Verification Script
# This script verifies that the application is properly set up and working

set -e

echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "  MediCare Voice Assistant - Setup Verification"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo ""

# Check Node.js version
echo "✓ Checking Node.js version..."
NODE_VERSION=$(node -v)
echo "  Node.js: $NODE_VERSION"
echo ""

# Check if dependencies are installed
echo "✓ Checking dependencies..."
if [ ! -d "node_modules" ]; then
  echo "  ⚠ Dependencies not installed. Run: npm install --legacy-peer-deps"
  exit 1
fi
echo "  Dependencies: Installed"
echo ""

# Check for API key
echo "✓ Checking API configuration..."
if [ -f ".env" ]; then
  if grep -q "OPENAI_API_KEY" .env || grep -q "GOOGLE_API_KEY" .env; then
    echo "  API Key: Configured ✓"
  else
    echo "  ⚠ No API key found in .env"
    echo "  Add: GOOGLE_API_KEY=AIza... (or OPENAI_API_KEY=sk-...)"
  fi
else
  echo "  ⚠ No .env file found"
  echo "  Create one with: echo 'GOOGLE_API_KEY=AIza...' > .env"
fi
echo ""

# Check knowledge base files
echo "✓ Checking knowledge base..."
KB_COUNT=$(ls -1 knowledge-base/*.txt 2>/dev/null | wc -l)
echo "  Knowledge base files: $KB_COUNT documents"
echo ""

# Run linting
echo "✓ Running ESLint..."
npm run lint > /dev/null 2>&1
if [ $? -eq 0 ]; then
  echo "  Linting: Passed ✓"
else
  echo "  ⚠ Linting has issues"
fi
echo ""

# Run type checking
echo "✓ Running TypeScript check..."
npx tsc --noEmit > /dev/null 2>&1
if [ $? -eq 0 ]; then
  echo "  Type check: Passed ✓"
else
  echo "  ⚠ Type check has issues"
fi
echo ""

# Run tests
echo "✓ Running tests..."
npm test > /dev/null 2>&1
if [ $? -eq 0 ]; then
  TEST_COUNT=$(npm test 2>&1 | grep -o "[0-9]* passed" | awk '{print $1}')
  echo "  Tests: $TEST_COUNT passing ✓"
else
  echo "  ⚠ Some tests failing"
fi
echo ""

# Try to build
echo "✓ Building application..."
npm run build > /dev/null 2>&1
if [ $? -eq 0 ]; then
  echo "  Build: Successful ✓"
else
  echo "  ⚠ Build failed"
fi
echo ""

echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "  Verification Complete!"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo ""
echo "Next steps:"
echo "  1. Set API key in .env (if not already done)"
echo "  2. Run: npm run dev"
echo "  3. Open: http://localhost:3000"
echo "  4. Test with your microphone in Chrome/Edge"
echo ""
